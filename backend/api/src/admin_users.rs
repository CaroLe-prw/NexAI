use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::{
        admin::{AdminAccess, protect_admin_target},
        middleware::CurrentUser,
        session,
    },
    catalog::handlers::escape_like,
    finance::referral,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const DEFAULT_PAGE_SIZE: i64 = 50;
const MAX_PAGE_SIZE: i64 = 100;
const MAX_QUERY_LEN: usize = 100;
const MAX_ADJUST_MICROS: i64 = 1_000_000_000_000;
const MAX_REF_ID_CHARS: usize = 64;
const MIN_MEMO_CHARS: usize = 4;
const MAX_MEMO_CHARS: usize = 200;
const ADJUSTMENT_REF_TYPE: &str = "admin_adjustment";

macro_rules! user_filters {
    () => {
        "FROM users u
         LEFT JOIN merchants m ON m.owner_user_id = u.id
         LEFT JOIN wallets cw ON cw.user_id = u.id AND cw.kind = 'consumer'
         LEFT JOIN wallets mw ON mw.user_id = u.id AND mw.kind = 'merchant'
         WHERE ($1::text IS NULL OR u.role = $1)
           AND ($2::text IS NULL OR u.status = $2)
           AND (NOT $3 OR mw.id IS NOT NULL)
           AND (NOT $4 OR cw.balance_micros < 0)
           AND ($5::text IS NULL
                OR u.email ILIKE $5 ESCAPE '\\'
                OR u.display_name ILIKE $5 ESCAPE '\\'
                OR u.id::text ILIKE $5 ESCAPE '\\'
                OR m.name ILIKE $5 ESCAPE '\\'
                OR m.slug ILIKE $5 ESCAPE '\\') "
    };
}

macro_rules! select_users {
    ($($tail:tt)+) => {
        concat!(
            "SELECT u.id, u.email, u.display_name, u.role, u.status,
                (EXTRACT(EPOCH FROM u.last_login_at) * 1000)::bigint AS last_login_at_ms,
                (EXTRACT(EPOCH FROM u.created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM u.created_at) * 1000000)::bigint AS created_at_us,
                COALESCE((SELECT array_agg(o.provider ORDER BY o.provider)
                          FROM oauth_accounts o WHERE o.user_id = u.id), '{}'::text[])
                    AS oauth_providers,
                m.name AS merchant_name, m.slug AS merchant_slug,
                cw.id AS consumer_wallet_id, cw.balance_micros AS consumer_balance_micros,
                cw.frozen_micros AS consumer_frozen_micros,
                (EXTRACT(EPOCH FROM cw.updated_at) * 1000)::bigint AS consumer_updated_at_ms,
                mw.id AS merchant_wallet_id, mw.balance_micros AS merchant_balance_micros,
                mw.frozen_micros AS merchant_frozen_micros,
                (EXTRACT(EPOCH FROM mw.updated_at) * 1000)::bigint AS merchant_updated_at_ms ",
            $($tail)+
        )
    };
}

macro_rules! ledger_filters {
    () => {
        "FROM ledger_entries e
         JOIN wallets w ON w.id = e.wallet_id
         JOIN users u ON u.id = w.user_id
         LEFT JOIN users op ON op.id = e.operator_id
         WHERE ($1::uuid IS NULL OR w.user_id = $1)
           AND ($2::text IS NULL OR w.kind = $2)
           AND ($3::text[] IS NULL OR e.kind = ANY($3))
           AND ($4::text IS NULL
                OR u.email ILIKE $4 ESCAPE '\\'
                OR e.ref_id ILIKE $4 ESCAPE '\\'
                OR e.memo ILIKE $4 ESCAPE '\\'
                OR e.id = $5) "
    };
}

macro_rules! select_ledger {
    ($($tail:tt)+) => {
        concat!(
            "SELECT e.id, e.wallet_id, w.user_id, u.email AS user_email, w.kind AS wallet_kind,
                e.kind, e.amount_micros, e.balance_after_micros, e.ref_type, e.ref_id, e.memo,
                op.email AS operator_email,
                (EXTRACT(EPOCH FROM e.created_at) * 1000)::bigint AS created_at_ms ",
            $($tail)+
        )
    };
}

#[derive(Serialize)]
pub struct Page<T> {
    items: Vec<T>,
    total: i64,
    next_cursor: Option<String>,
}

#[derive(Serialize)]
pub struct AdminWallet {
    id: Uuid,
    kind: &'static str,
    balance_micros: i64,
    frozen_micros: i64,
    updated_at_ms: i64,
}

#[derive(sqlx::FromRow)]
struct UserRow {
    id: Uuid,
    email: String,
    display_name: Option<String>,
    role: String,
    status: String,
    last_login_at_ms: Option<i64>,
    created_at_ms: i64,
    created_at_us: i64,
    oauth_providers: Vec<String>,
    merchant_name: Option<String>,
    merchant_slug: Option<String>,
    consumer_wallet_id: Option<Uuid>,
    consumer_balance_micros: Option<i64>,
    consumer_frozen_micros: Option<i64>,
    consumer_updated_at_ms: Option<i64>,
    merchant_wallet_id: Option<Uuid>,
    merchant_balance_micros: Option<i64>,
    merchant_frozen_micros: Option<i64>,
    merchant_updated_at_ms: Option<i64>,
}

#[derive(Serialize)]
pub struct AdminUserView {
    id: Uuid,
    email: String,
    display_name: Option<String>,
    role: String,
    status: String,
    last_login_at_ms: Option<i64>,
    created_at_ms: i64,
    oauth_providers: Vec<String>,
    active_sessions: usize,
    merchant_name: Option<String>,
    merchant_slug: Option<String>,
    consumer_wallet: Option<AdminWallet>,
    merchant_wallet: Option<AdminWallet>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct AdminLedgerView {
    id: i64,
    wallet_id: Uuid,
    user_id: Uuid,
    user_email: String,
    wallet_kind: String,
    kind: String,
    amount_micros: i64,
    balance_after_micros: i64,
    ref_type: Option<String>,
    ref_id: Option<String>,
    memo: Option<String>,
    operator_email: Option<String>,
    created_at_ms: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct UserStats {
    total: i64,
    active: i64,
    disabled: i64,
    admins: i64,
    merchants: i64,
    negative_balance: i64,
    consumer_total_micros: i64,
    merchant_total_micros: i64,
    merchant_frozen_micros: i64,
    adjustment_count: i64,
    adjustment_net_micros: i64,
    #[sqlx(skip)]
    online_sessions: usize,
}

#[derive(Serialize)]
pub struct StatusChanged {
    id: Uuid,
    status: &'static str,
    revoked_sessions: usize,
}

#[derive(Serialize)]
pub struct SessionsRevoked {
    id: Uuid,
    revoked_sessions: usize,
}

#[derive(Serialize)]
pub struct AdjustmentResult {
    entry: AdminLedgerView,
    balance_micros: i64,
}

#[derive(Deserialize)]
pub struct UserParams {
    role: Option<String>,
    status: Option<String>,
    #[serde(default)]
    merchant_only: bool,
    #[serde(default)]
    negative_only: bool,
    q: Option<String>,
    cursor: Option<String>,
    page: Option<i64>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
pub struct LedgerParams {
    user_id: Option<Uuid>,
    wallet_kind: Option<String>,
    group: Option<String>,
    q: Option<String>,
    cursor: Option<String>,
    page: Option<i64>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
pub struct StatusInput {
    status: String,
}

#[derive(Deserialize)]
pub struct AdjustmentInput {
    user_id: Uuid,
    wallet_kind: String,
    amount_micros: i64,
    ref_id: String,
    memo: String,
}

#[derive(Debug, PartialEq, Eq)]
struct Adjustment {
    wallet_kind: &'static str,
    amount_micros: i64,
    ref_id: String,
    memo: String,
}

pub async fn list_users(
    State(state): State<AppState>,
    params: Result<Query<UserParams>, QueryRejection>,
) -> Result<ApiResponse<Page<AdminUserView>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let role = one_of(params.role, &["user", "admin"])?;
    let status = one_of(params.status, &["active", "disabled"])?;
    let pattern = parse_search(params.q)?.map(|q| format!("%{}%", escape_like(&q)));
    let cursor = non_blank(params.cursor)
        .map(|raw| parse_time_cursor(&raw).ok_or(ApiError::BadRequest))
        .transpose()?;
    let limit = page_size(params.limit)?;
    let offset = crate::paging::offset(params.page, limit)?;

    let total: i64 = sqlx::query_scalar(concat!("SELECT count(*) ", user_filters!()))
        .bind(role)
        .bind(status)
        .bind(params.merchant_only)
        .bind(params.negative_only)
        .bind(pattern.as_deref())
        .fetch_one(&state.db)
        .await
        .map_err(internal("count admin users"))?;
    let mut rows: Vec<UserRow> = sqlx::query_as(select_users!(
        user_filters!(),
        "AND ($6::bigint IS NULL
              OR (u.created_at, u.id) < ('epoch'::timestamptz + $6 * interval '1 microsecond', $7))
         ORDER BY u.created_at DESC, u.id DESC
         LIMIT $8 OFFSET $9"
    ))
    .bind(role)
    .bind(status)
    .bind(params.merchant_only)
    .bind(params.negative_only)
    .bind(pattern.as_deref())
    .bind(cursor.map(|(us, _)| us))
    .bind(cursor.map(|(_, id)| id))
    .bind(limit + 1)
    .bind(offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admin users"))?;
    let next_cursor =
        trim_page(&mut rows, limit).map(|last| format!("{}_{}", last.created_at_us, last.id));
    let items = with_sessions(&state, rows).await?;
    Ok(ApiResponse::ok(Page {
        items,
        total,
        next_cursor,
    }))
}

pub async fn get_user(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse<AdminUserView>, ApiError> {
    let row: Option<UserRow> = sqlx::query_as(select_users!(
        "FROM users u
         LEFT JOIN merchants m ON m.owner_user_id = u.id
         LEFT JOIN wallets cw ON cw.user_id = u.id AND cw.kind = 'consumer'
         LEFT JOIN wallets mw ON mw.user_id = u.id AND mw.kind = 'merchant'
         WHERE u.id = $1"
    ))
    .bind(id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("fetch admin user"))?;
    let row = row.ok_or(ApiError::UserNotFound)?;
    let user = with_sessions(&state, vec![row])
        .await?
        .pop()
        .ok_or(ApiError::UserNotFound)?;
    Ok(ApiResponse::ok(user))
}

pub async fn stats(State(state): State<AppState>) -> Result<ApiResponse<UserStats>, ApiError> {
    let mut stats: UserStats = sqlx::query_as(
        "SELECT
            (SELECT count(*) FROM users) AS total,
            (SELECT count(*) FROM users WHERE status = 'active') AS active,
            (SELECT count(*) FROM users WHERE status = 'disabled') AS disabled,
            (SELECT count(*) FROM users WHERE role = 'admin') AS admins,
            (SELECT count(*) FROM wallets WHERE kind = 'merchant') AS merchants,
            (SELECT count(*) FROM wallets WHERE kind = 'consumer' AND balance_micros < 0)
                AS negative_balance,
            (SELECT COALESCE(sum(balance_micros), 0)::bigint FROM wallets WHERE kind = 'consumer')
                AS consumer_total_micros,
            (SELECT COALESCE(sum(balance_micros), 0)::bigint FROM wallets WHERE kind = 'merchant')
                AS merchant_total_micros,
            (SELECT COALESCE(sum(frozen_micros), 0)::bigint FROM wallets WHERE kind = 'merchant')
                AS merchant_frozen_micros,
            (SELECT count(*) FROM ledger_entries WHERE kind = 'adjustment') AS adjustment_count,
            (SELECT COALESCE(sum(amount_micros), 0)::bigint FROM ledger_entries
             WHERE kind = 'adjustment') AS adjustment_net_micros",
    )
    .fetch_one(&state.db)
    .await
    .map_err(internal("admin user stats"))?;
    stats.online_sessions = session::count_all(&state.redis).await?;
    Ok(ApiResponse::ok(stats))
}

pub async fn list_ledger(
    State(state): State<AppState>,
    params: Result<Query<LedgerParams>, QueryRejection>,
) -> Result<ApiResponse<Page<AdminLedgerView>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let wallet_kind = one_of(params.wallet_kind, &["consumer", "merchant"])?;
    let kinds = ledger_group_kinds(params.group)?;
    let search = parse_search(params.q)?;
    let id_match = search
        .as_deref()
        .and_then(|q| q.strip_prefix('#').unwrap_or(q).parse::<i64>().ok());
    let pattern = search.map(|q| format!("%{}%", escape_like(&q)));
    let cursor = non_blank(params.cursor)
        .map(|raw| raw.parse::<i64>().map_err(|_| ApiError::BadRequest))
        .transpose()?;
    let limit = page_size(params.limit)?;
    let offset = crate::paging::offset(params.page, limit)?;

    let total: i64 = sqlx::query_scalar(concat!("SELECT count(*) ", ledger_filters!()))
        .bind(params.user_id)
        .bind(wallet_kind)
        .bind(kinds.as_deref())
        .bind(pattern.as_deref())
        .bind(id_match)
        .fetch_one(&state.db)
        .await
        .map_err(internal("count admin ledger"))?;
    let mut items: Vec<AdminLedgerView> = sqlx::query_as(select_ledger!(
        ledger_filters!(),
        "AND ($6::bigint IS NULL OR e.id < $6)
         ORDER BY e.id DESC
         LIMIT $7 OFFSET $8"
    ))
    .bind(params.user_id)
    .bind(wallet_kind)
    .bind(kinds.as_deref())
    .bind(pattern.as_deref())
    .bind(id_match)
    .bind(cursor)
    .bind(limit + 1)
    .bind(offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admin ledger"))?;
    let next_cursor = trim_page(&mut items, limit).map(|last| last.id.to_string());
    Ok(ApiResponse::ok(Page {
        items,
        total,
        next_cursor,
    }))
}

pub async fn update_status(
    State(state): State<AppState>,
    current: CurrentUser,
    access: AdminAccess,
    Path(id): Path<Uuid>,
    payload: Result<Json<StatusInput>, JsonRejection>,
) -> Result<ApiResponse<StatusChanged>, ApiError> {
    let Json(input) = payload?;
    let status = match input.status.trim() {
        "active" => "active",
        "disabled" => "disabled",
        _ => return Err(ApiError::BadRequest),
    };
    if id == current.user_id {
        return Err(ApiError::UserSelfModification);
    }
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin user status"))?;
    protect_admin_target(&mut tx, &access, current.user_id, id).await?;
    let updated: Option<Uuid> =
        sqlx::query_scalar("UPDATE users SET status = $2 WHERE id = $1 RETURNING id")
            .bind(id)
            .bind(status)
            .fetch_optional(&mut *tx)
            .await
            .map_err(internal("update user status"))?;
    updated.ok_or(ApiError::UserNotFound)?;
    tx.commit().await.map_err(internal("commit user status"))?;
    let revoked_sessions = if status == "disabled" {
        session::revoke_all(&state.redis, id).await?
    } else {
        0
    };
    tracing::info!(user_id = %id, status, operator = %current.user_id, "admin changed user status");
    Ok(ApiResponse::ok(StatusChanged {
        id,
        status,
        revoked_sessions,
    }))
}

pub async fn revoke_sessions(
    State(state): State<AppState>,
    current: CurrentUser,
    access: AdminAccess,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse<SessionsRevoked>, ApiError> {
    if id == current.user_id {
        return Err(ApiError::UserSelfModification);
    }
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = $1)")
        .bind(id)
        .fetch_one(&state.db)
        .await
        .map_err(internal("check user exists"))?;
    if !exists {
        return Err(ApiError::UserNotFound);
    }
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin session revoke"))?;
    protect_admin_target(&mut tx, &access, current.user_id, id).await?;
    let revoked_sessions = session::revoke_all(&state.redis, id).await?;
    tracing::info!(user_id = %id, revoked_sessions, operator = %current.user_id, "admin revoked user sessions");
    Ok(ApiResponse::ok(SessionsRevoked {
        id,
        revoked_sessions,
    }))
}

pub async fn adjust_wallet(
    State(state): State<AppState>,
    current: CurrentUser,
    access: AdminAccess,
    payload: Result<Json<AdjustmentInput>, JsonRejection>,
) -> Result<ApiResponse<AdjustmentResult>, ApiError> {
    let Json(input) = payload?;
    let user_id = input.user_id;
    let adjustment = validate_adjustment(input)?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin wallet adjustment"))?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = $1)")
        .bind(user_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(internal("check adjustment user"))?;
    if !exists {
        return Err(ApiError::UserNotFound);
    }
    protect_admin_target(&mut tx, &access, current.user_id, user_id).await?;
    if adjustment.wallet_kind == "consumer" {
        sqlx::query(
            "INSERT INTO wallets (user_id, kind) VALUES ($1, 'consumer')
             ON CONFLICT (user_id, kind) DO NOTHING",
        )
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(internal("ensure consumer wallet"))?;
    }
    let wallet: Option<(Uuid, i64)> = sqlx::query_as(
        "SELECT id, balance_micros FROM wallets WHERE user_id = $1 AND kind = $2 FOR UPDATE",
    )
    .bind(user_id)
    .bind(adjustment.wallet_kind)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("lock wallet for adjustment"))?;
    let (wallet_id, balance) = wallet.ok_or(ApiError::WalletNotFound)?;
    let balance_after = balance
        .checked_add(adjustment.amount_micros)
        .ok_or(ApiError::WalletAdjustmentInvalid)?;
    if adjustment.amount_micros < 0 && balance_after < 0 {
        return Err(ApiError::WalletInsufficientBalance);
    }
    sqlx::query("UPDATE wallets SET balance_micros = $2 WHERE id = $1")
        .bind(wallet_id)
        .bind(balance_after)
        .execute(&mut *tx)
        .await
        .map_err(internal("apply wallet adjustment"))?;
    let entry_id: Option<i64> = sqlx::query_scalar(
        "INSERT INTO ledger_entries (wallet_id, kind, amount_micros, balance_after_micros,
            ref_type, ref_id, memo, operator_id)
         VALUES ($1, 'adjustment', $2, $3, $4, $5, $6, $7)
         ON CONFLICT DO NOTHING
         RETURNING id",
    )
    .bind(wallet_id)
    .bind(adjustment.amount_micros)
    .bind(balance_after)
    .bind(ADJUSTMENT_REF_TYPE)
    .bind(&adjustment.ref_id)
    .bind(&adjustment.memo)
    .bind(current.user_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("insert adjustment ledger"))?;
    let entry_id = entry_id.ok_or(ApiError::WalletAdjustmentDuplicate)?;
    if adjustment.wallet_kind == "consumer" && adjustment.amount_micros > 0 {
        referral::reward(
            &mut tx,
            user_id,
            referral::Source::Adjustment(entry_id),
            adjustment.amount_micros,
        )
        .await
        .map_err(internal("grant referral reward"))?;
    }
    let entry: AdminLedgerView = sqlx::query_as(select_ledger!(
        "FROM ledger_entries e
         JOIN wallets w ON w.id = e.wallet_id
         JOIN users u ON u.id = w.user_id
         LEFT JOIN users op ON op.id = e.operator_id
         WHERE e.id = $1"
    ))
    .bind(entry_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(internal("fetch adjustment ledger"))?;
    tx.commit()
        .await
        .map_err(internal("commit wallet adjustment"))?;
    tracing::info!(
        %user_id,
        %wallet_id,
        entry_id,
        amount_micros = adjustment.amount_micros,
        operator = %current.user_id,
        "admin wallet adjustment"
    );
    Ok(ApiResponse::created(AdjustmentResult {
        entry,
        balance_micros: balance_after,
    }))
}

async fn with_sessions(
    state: &AppState,
    rows: Vec<UserRow>,
) -> Result<Vec<AdminUserView>, ApiError> {
    let ids: Vec<Uuid> = rows.iter().map(|r| r.id).collect();
    let counts = session::active_counts(&state.redis, &ids).await?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let active_sessions = counts.get(&row.id).copied().unwrap_or_default();
            into_view(row, active_sessions)
        })
        .collect())
}

fn into_view(row: UserRow, active_sessions: usize) -> AdminUserView {
    let consumer_wallet = row.consumer_wallet_id.map(|id| AdminWallet {
        id,
        kind: "consumer",
        balance_micros: row.consumer_balance_micros.unwrap_or_default(),
        frozen_micros: row.consumer_frozen_micros.unwrap_or_default(),
        updated_at_ms: row.consumer_updated_at_ms.unwrap_or_default(),
    });
    let merchant_wallet = row.merchant_wallet_id.map(|id| AdminWallet {
        id,
        kind: "merchant",
        balance_micros: row.merchant_balance_micros.unwrap_or_default(),
        frozen_micros: row.merchant_frozen_micros.unwrap_or_default(),
        updated_at_ms: row.merchant_updated_at_ms.unwrap_or_default(),
    });
    AdminUserView {
        id: row.id,
        email: row.email,
        display_name: row.display_name,
        role: row.role,
        status: row.status,
        last_login_at_ms: row.last_login_at_ms,
        created_at_ms: row.created_at_ms,
        oauth_providers: row.oauth_providers,
        active_sessions,
        merchant_name: row.merchant_name,
        merchant_slug: row.merchant_slug,
        consumer_wallet,
        merchant_wallet,
    }
}

fn validate_adjustment(input: AdjustmentInput) -> Result<Adjustment, ApiError> {
    let wallet_kind = match input.wallet_kind.trim() {
        "consumer" => "consumer",
        "merchant" => "merchant",
        _ => return Err(ApiError::WalletAdjustmentInvalid),
    };
    if input.amount_micros == 0 || input.amount_micros.unsigned_abs() > MAX_ADJUST_MICROS as u64 {
        return Err(ApiError::WalletAdjustmentInvalid);
    }
    let ref_id = input.ref_id.trim().to_owned();
    if ref_id.is_empty() || ref_id.chars().count() > MAX_REF_ID_CHARS {
        return Err(ApiError::WalletAdjustmentInvalid);
    }
    let memo = input.memo.trim().to_owned();
    let memo_len = memo.chars().count();
    if !(MIN_MEMO_CHARS..=MAX_MEMO_CHARS).contains(&memo_len) {
        return Err(ApiError::WalletAdjustmentInvalid);
    }
    Ok(Adjustment {
        wallet_kind,
        amount_micros: input.amount_micros,
        ref_id,
        memo,
    })
}

fn ledger_group_kinds(raw: Option<String>) -> Result<Option<Vec<String>>, ApiError> {
    let kinds: &[&str] = match non_blank(raw).as_deref() {
        None | Some("all") => return Ok(None),
        Some("adjustment") => &["adjustment"],
        Some("recharge") => &["recharge", "redeem"],
        Some("usage") => &["usage"],
        Some("earning") => &["earning"],
        Some("refund") => &["refund"],
        Some("subsidy") => &["probe_subsidy"],
        Some("referral") => &["referral_transfer", "referral_reversal"],
        Some("withdraw") => &["withdraw_freeze", "withdraw_release", "withdraw_paid"],
        Some(_) => return Err(ApiError::BadRequest),
    };
    Ok(Some(kinds.iter().map(|k| (*k).to_owned()).collect()))
}

fn one_of(raw: Option<String>, allowed: &[&'static str]) -> Result<Option<&'static str>, ApiError> {
    match non_blank(raw) {
        None => Ok(None),
        Some(value) => allowed
            .iter()
            .find(|a| **a == value)
            .copied()
            .map(Some)
            .ok_or(ApiError::BadRequest),
    }
}

fn non_blank(raw: Option<String>) -> Option<String> {
    raw.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

fn parse_search(raw: Option<String>) -> Result<Option<String>, ApiError> {
    let q = non_blank(raw);
    if q.as_ref()
        .is_some_and(|q| q.chars().count() > MAX_QUERY_LEN)
    {
        return Err(ApiError::BadRequest);
    }
    Ok(q)
}

fn parse_time_cursor(raw: &str) -> Option<(i64, Uuid)> {
    let (us, id) = raw.split_once('_')?;
    Some((us.parse().ok()?, Uuid::parse_str(id).ok()?))
}

fn page_size(raw: Option<i64>) -> Result<i64, ApiError> {
    match raw {
        None => Ok(DEFAULT_PAGE_SIZE),
        Some(n @ 1..=MAX_PAGE_SIZE) => Ok(n),
        Some(_) => Err(ApiError::BadRequest),
    }
}

fn trim_page<T>(items: &mut Vec<T>, limit: i64) -> Option<&T> {
    let limit = usize::try_from(limit).unwrap_or(usize::MAX);
    if items.len() > limit {
        items.truncate(limit);
        items.last()
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(kind: &str, amount: i64, ref_id: &str, memo: &str) -> AdjustmentInput {
        AdjustmentInput {
            user_id: Uuid::nil(),
            wallet_kind: kind.into(),
            amount_micros: amount,
            ref_id: ref_id.into(),
            memo: memo.into(),
        }
    }

    #[test]
    fn adjustment_accepts_and_trims() {
        let ok = validate_adjustment(input(
            " merchant ",
            -5_000_000,
            " adj_1 ",
            "  线下补录充值  ",
        ))
        .unwrap();
        assert_eq!(ok.wallet_kind, "merchant");
        assert_eq!(ok.amount_micros, -5_000_000);
        assert_eq!(ok.ref_id, "adj_1");
        assert_eq!(ok.memo, "线下补录充值");
    }

    #[test]
    fn adjustment_rejects_bad_input() {
        for bad in [
            input("other", 1, "r", "原因说明"),
            input("consumer", 0, "r", "原因说明"),
            input("consumer", MAX_ADJUST_MICROS + 1, "r", "原因说明"),
            input("consumer", 1, "  ", "原因说明"),
            input("consumer", 1, &"r".repeat(MAX_REF_ID_CHARS + 1), "原因说明"),
            input("consumer", 1, "r", "太短"),
            input("consumer", 1, "r", &"长".repeat(MAX_MEMO_CHARS + 1)),
        ] {
            assert_eq!(
                validate_adjustment(bad),
                Err(ApiError::WalletAdjustmentInvalid)
            );
        }
    }

    #[test]
    fn ledger_groups_map_to_kinds() {
        assert_eq!(ledger_group_kinds(None), Ok(None));
        assert_eq!(ledger_group_kinds(Some("all".into())), Ok(None));
        assert_eq!(
            ledger_group_kinds(Some("withdraw".into()))
                .unwrap()
                .unwrap()
                .len(),
            3
        );
        assert_eq!(
            ledger_group_kinds(Some("bogus".into())),
            Err(ApiError::BadRequest)
        );
        assert_eq!(
            one_of(Some("admin".into()), &["user", "admin"]),
            Ok(Some("admin"))
        );
        assert_eq!(
            one_of(Some("x".into()), &["user"]),
            Err(ApiError::BadRequest)
        );
    }
}
