use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
};
use serde::{Deserialize, Serialize};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{
    LedgerInsert, ListParams, Page, WITHDRAWAL_REF_TYPE, WITHDRAWAL_STATUSES, WithdrawalRow,
    WithdrawalView, fetch_withdrawal, format_usd, insert_ledger, lock_merchant_wallet, parse_list,
    referral, select_withdrawals, trim_page, withdrawal_from, withdrawal_page,
};
use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const RECHARGE_STATUSES: [&str; 5] = ["pending", "paid", "failed", "closed", "refunded"];
const RECHARGE_REF_TYPE: &str = "recharge_order";
const MIN_REASON_CHARS: usize = 4;
const MAX_REASON_CHARS: usize = 200;
const MAX_PAYOUT_REF_CHARS: usize = 128;

macro_rules! admin_withdrawal_filters {
    () => {
        "WHERE ($1::text IS NULL OR w.status = $1)
           AND ($2::text IS NULL
                OR w.id::text ILIKE $2 ESCAPE '\\'
                OR m.name ILIKE $2 ESCAPE '\\'
                OR m.slug ILIKE $2 ESCAPE '\\'
                OR u.email ILIKE $2 ESCAPE '\\'
                OR wm.name ILIKE $2 ESCAPE '\\'
                OR w.account_info::text ILIKE $2 ESCAPE '\\'
                OR w.payout_ref ILIKE $2 ESCAPE '\\') "
    };
}

macro_rules! recharge_from {
    () => {
        "FROM recharge_orders o
         JOIN users u ON u.id = o.user_id
         LEFT JOIN payment_methods pm ON pm.code = o.pay_method
         LEFT JOIN users rb ON rb.id = o.refunded_by
         WHERE ($1::text IS NULL OR o.status = $1)
           AND ($2::text IS NULL
                OR o.id::text ILIKE $2 ESCAPE '\\'
                OR u.email ILIKE $2 ESCAPE '\\'
                OR o.pay_method ILIKE $2 ESCAPE '\\'
                OR pm.name ILIKE $2 ESCAPE '\\'
                OR o.provider_trade_no ILIKE $2 ESCAPE '\\') "
    };
}

macro_rules! select_recharges {
    ($($tail:tt)+) => {
        concat!(
            "SELECT o.id, o.user_id, u.email AS user_email, o.amount_micros, o.pay_method,
                COALESCE(pm.name, o.pay_method) AS pay_method_name, o.pay_currency,
                o.exchange_rate_micros, o.fee_micros, o.pay_amount_micros, o.status,
                o.provider_trade_no, o.gateway_channel, o.refund_reason,
                rb.email AS refunded_by,
                (o.status = 'pending' AND o.expires_at < now()) AS expired,
                (EXTRACT(EPOCH FROM o.paid_at) * 1000)::bigint AS paid_at_ms,
                (EXTRACT(EPOCH FROM o.refunded_at) * 1000)::bigint AS refunded_at_ms,
                (EXTRACT(EPOCH FROM o.created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM o.created_at) * 1000000)::bigint AS created_at_us ",
            $($tail)+
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct FinanceStats {
    pending_count: i64,
    pending_micros: i64,
    approved_count: i64,
    approved_micros: i64,
    paid_count: i64,
    paid_micros: i64,
    paid_fee_micros: i64,
    rejected_count: i64,
    recharge_paid_count: i64,
    recharge_paid_micros: i64,
    recharge_pending_count: i64,
    recharge_refunded_count: i64,
    recharge_refunded_micros: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct AdminRechargeView {
    id: Uuid,
    user_id: Uuid,
    user_email: String,
    amount_micros: i64,
    pay_method: String,
    pay_method_name: String,
    pay_currency: String,
    exchange_rate_micros: i64,
    fee_micros: i64,
    pay_amount_micros: i64,
    status: String,
    provider_trade_no: Option<String>,
    gateway_channel: Option<String>,
    refund_reason: Option<String>,
    refunded_by: Option<String>,
    expired: bool,
    paid_at_ms: Option<i64>,
    refunded_at_ms: Option<i64>,
    created_at_ms: i64,
    #[serde(skip)]
    created_at_us: i64,
}

#[derive(Deserialize)]
pub struct RejectInput {
    reason: String,
}

#[derive(Deserialize)]
pub struct PayInput {
    #[serde(default)]
    payout_ref: Option<String>,
}

#[derive(Deserialize)]
pub struct RefundInput {
    reason: String,
}

#[derive(sqlx::FromRow)]
struct LockedWithdrawal {
    merchant_id: Uuid,
    amount_micros: i64,
    status: String,
}

#[derive(sqlx::FromRow)]
struct LockedOrder {
    user_id: Uuid,
    amount_micros: i64,
    status: String,
}

pub async fn stats(State(state): State<AppState>) -> Result<ApiResponse<FinanceStats>, ApiError> {
    let stats: FinanceStats = sqlx::query_as(
        "SELECT w.*, r.*
         FROM (
            SELECT
                count(*) FILTER (WHERE status = 'pending') AS pending_count,
                COALESCE(sum(amount_micros) FILTER (WHERE status = 'pending'), 0)::bigint
                    AS pending_micros,
                count(*) FILTER (WHERE status = 'approved') AS approved_count,
                COALESCE(sum(amount_micros) FILTER (WHERE status = 'approved'), 0)::bigint
                    AS approved_micros,
                count(*) FILTER (WHERE status = 'paid') AS paid_count,
                COALESCE(sum(amount_micros) FILTER (WHERE status = 'paid'), 0)::bigint
                    AS paid_micros,
                COALESCE(sum(fee_micros) FILTER (WHERE status = 'paid'), 0)::bigint
                    AS paid_fee_micros,
                count(*) FILTER (WHERE status = 'rejected') AS rejected_count
            FROM withdrawals
         ) w
         CROSS JOIN (
            SELECT
                count(*) FILTER (WHERE status = 'paid') AS recharge_paid_count,
                COALESCE(sum(amount_micros) FILTER (WHERE status = 'paid'), 0)::bigint
                    AS recharge_paid_micros,
                count(*) FILTER (WHERE status = 'pending' AND expires_at >= now())
                    AS recharge_pending_count,
                count(*) FILTER (WHERE status = 'refunded') AS recharge_refunded_count,
                COALESCE(sum(amount_micros) FILTER (WHERE status = 'refunded'), 0)::bigint
                    AS recharge_refunded_micros
            FROM recharge_orders
         ) r",
    )
    .fetch_one(&state.db)
    .await
    .map_err(internal("finance stats"))?;
    Ok(ApiResponse::ok(stats))
}

pub async fn list_withdrawals(
    State(state): State<AppState>,
    params: Result<Query<ListParams>, QueryRejection>,
) -> Result<ApiResponse<Page<WithdrawalView>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let parsed = parse_list(params, &WITHDRAWAL_STATUSES)?;
    let total: i64 = sqlx::query_scalar(concat!(
        "SELECT count(*) ",
        withdrawal_from!(),
        admin_withdrawal_filters!()
    ))
    .bind(parsed.status)
    .bind(parsed.pattern.as_deref())
    .fetch_one(&state.db)
    .await
    .map_err(internal("count admin withdrawals"))?;
    let rows: Vec<WithdrawalRow> = sqlx::query_as(select_withdrawals!(
        admin_withdrawal_filters!(),
        "AND ($3::bigint IS NULL
              OR (w.created_at, w.id) < ('epoch'::timestamptz + $3 * interval '1 microsecond', $4))
         ORDER BY w.created_at DESC, w.id DESC
         LIMIT $5 OFFSET $6"
    ))
    .bind(parsed.status)
    .bind(parsed.pattern.as_deref())
    .bind(parsed.cursor.map(|(us, _)| us))
    .bind(parsed.cursor.map(|(_, id)| id))
    .bind(parsed.limit + 1)
    .bind(parsed.offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admin withdrawals"))?;
    Ok(ApiResponse::ok(withdrawal_page(rows, total, parsed.limit)))
}

pub async fn approve_withdrawal(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse<WithdrawalView>, ApiError> {
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin approve withdrawal"))?;
    let locked = lock_withdrawal(&mut tx, id).await?;
    if locked.status != "pending" {
        return Err(ApiError::WithdrawalStatusConflict);
    }
    sqlx::query(
        "UPDATE withdrawals SET status = 'approved', reviewed_by = $2, reviewed_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(current.user_id)
    .execute(&mut *tx)
    .await
    .map_err(internal("approve withdrawal"))?;
    let view = fetch_withdrawal(&mut tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit approve withdrawal"))?;
    tracing::info!(withdrawal_id = %id, operator = %current.user_id, "withdrawal approved");
    Ok(ApiResponse::ok(view))
}

pub async fn reject_withdrawal(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<Uuid>,
    payload: Result<Json<RejectInput>, JsonRejection>,
) -> Result<ApiResponse<WithdrawalView>, ApiError> {
    let Json(input) = payload?;
    let reason = validate_reason(&input.reason).ok_or(ApiError::WithdrawalReviewInvalid)?;
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin reject withdrawal"))?;
    let locked = lock_withdrawal(&mut tx, id).await?;
    if locked.status != "pending" && locked.status != "approved" {
        return Err(ApiError::WithdrawalStatusConflict);
    }
    let wallet = lock_merchant_wallet(&mut tx, locked.merchant_id).await?;
    let frozen_after = wallet.frozen_micros - locked.amount_micros;
    if frozen_after < 0 {
        tracing::error!(withdrawal_id = %id, wallet_id = %wallet.id, "frozen balance below withdrawal amount");
        return Err(ApiError::Internal);
    }
    let balance_after = wallet
        .balance_micros
        .checked_add(locked.amount_micros)
        .ok_or(ApiError::Internal)?;
    sqlx::query("UPDATE wallets SET balance_micros = $2, frozen_micros = $3 WHERE id = $1")
        .bind(wallet.id)
        .bind(balance_after)
        .bind(frozen_after)
        .execute(&mut *tx)
        .await
        .map_err(internal("release merchant wallet"))?;
    sqlx::query(
        "UPDATE withdrawals
         SET status = 'rejected', reject_reason = $2, reviewed_by = $3, reviewed_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(&reason)
    .bind(current.user_id)
    .execute(&mut *tx)
    .await
    .map_err(internal("reject withdrawal"))?;
    let memo = format!(
        "提现驳回解冻 {}：{reason}",
        format_usd(locked.amount_micros)
    );
    insert_ledger(
        &mut tx,
        LedgerInsert {
            wallet_id: wallet.id,
            kind: "withdraw_release",
            amount_micros: locked.amount_micros,
            balance_after_micros: balance_after,
            ref_type: WITHDRAWAL_REF_TYPE,
            ref_id: id.to_string(),
            memo: &memo,
            operator_id: Some(current.user_id),
        },
        ApiError::WithdrawalStatusConflict,
    )
    .await?;
    let view = fetch_withdrawal(&mut tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit reject withdrawal"))?;
    tracing::info!(withdrawal_id = %id, operator = %current.user_id, "withdrawal rejected");
    Ok(ApiResponse::ok(view))
}

pub async fn pay_withdrawal(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<Uuid>,
    payload: Result<Json<PayInput>, JsonRejection>,
) -> Result<ApiResponse<WithdrawalView>, ApiError> {
    let Json(input) = payload?;
    let payout_ref = validate_payout_ref(input.payout_ref)?;
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin pay withdrawal"))?;
    let locked = lock_withdrawal(&mut tx, id).await?;
    if locked.status != "approved" {
        return Err(ApiError::WithdrawalStatusConflict);
    }
    let wallet = lock_merchant_wallet(&mut tx, locked.merchant_id).await?;
    let frozen_after = wallet.frozen_micros - locked.amount_micros;
    if frozen_after < 0 {
        tracing::error!(withdrawal_id = %id, wallet_id = %wallet.id, "frozen balance below withdrawal amount");
        return Err(ApiError::Internal);
    }
    sqlx::query("UPDATE wallets SET frozen_micros = $2 WHERE id = $1")
        .bind(wallet.id)
        .bind(frozen_after)
        .execute(&mut *tx)
        .await
        .map_err(internal("settle merchant wallet"))?;
    sqlx::query(
        "UPDATE withdrawals SET status = 'paid', paid_at = now(), paid_by = $2, payout_ref = $3
         WHERE id = $1",
    )
    .bind(id)
    .bind(current.user_id)
    .bind(payout_ref.as_deref())
    .execute(&mut *tx)
    .await
    .map_err(internal("mark withdrawal paid"))?;
    let memo = match payout_ref.as_deref() {
        Some(r) => format!(
            "提现已打款，核销冻结 {}（流水号 {r}）",
            format_usd(locked.amount_micros)
        ),
        None => format!("提现已打款，核销冻结 {}", format_usd(locked.amount_micros)),
    };
    insert_ledger(
        &mut tx,
        LedgerInsert {
            wallet_id: wallet.id,
            kind: "withdraw_paid",
            amount_micros: 0,
            balance_after_micros: wallet.balance_micros,
            ref_type: WITHDRAWAL_REF_TYPE,
            ref_id: id.to_string(),
            memo: &memo,
            operator_id: Some(current.user_id),
        },
        ApiError::WithdrawalStatusConflict,
    )
    .await?;
    let view = fetch_withdrawal(&mut tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit pay withdrawal"))?;
    tracing::info!(withdrawal_id = %id, operator = %current.user_id, "withdrawal paid");
    Ok(ApiResponse::ok(view))
}

pub async fn list_recharges(
    State(state): State<AppState>,
    params: Result<Query<ListParams>, QueryRejection>,
) -> Result<ApiResponse<Page<AdminRechargeView>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let parsed = parse_list(params, &RECHARGE_STATUSES)?;
    let total: i64 = sqlx::query_scalar(concat!("SELECT count(*) ", recharge_from!()))
        .bind(parsed.status)
        .bind(parsed.pattern.as_deref())
        .fetch_one(&state.db)
        .await
        .map_err(internal("count admin recharge orders"))?;
    let mut items: Vec<AdminRechargeView> = sqlx::query_as(select_recharges!(
        recharge_from!(),
        "AND ($3::bigint IS NULL
              OR (o.created_at, o.id) < ('epoch'::timestamptz + $3 * interval '1 microsecond', $4))
         ORDER BY o.created_at DESC, o.id DESC
         LIMIT $5 OFFSET $6"
    ))
    .bind(parsed.status)
    .bind(parsed.pattern.as_deref())
    .bind(parsed.cursor.map(|(us, _)| us))
    .bind(parsed.cursor.map(|(_, id)| id))
    .bind(parsed.limit + 1)
    .bind(parsed.offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admin recharge orders"))?;
    let next_cursor = trim_page(&mut items, parsed.limit)
        .map(|last| format!("{}_{}", last.created_at_us, last.id));
    Ok(ApiResponse::ok(Page {
        items,
        total,
        next_cursor,
    }))
}

pub async fn refund_recharge(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<Uuid>,
    payload: Result<Json<RefundInput>, JsonRejection>,
) -> Result<ApiResponse<AdminRechargeView>, ApiError> {
    let Json(input) = payload?;
    let reason = validate_reason(&input.reason).ok_or(ApiError::RechargeRefundInvalid)?;
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin refund recharge"))?;
    let order: Option<LockedOrder> = sqlx::query_as(
        "SELECT user_id, amount_micros, status FROM recharge_orders WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("lock recharge order"))?;
    let order = order.ok_or(ApiError::RechargeOrderNotFound)?;
    if order.status != "paid" {
        return Err(ApiError::RechargeOrderNotRefundable);
    }
    sqlx::query(
        "INSERT INTO wallets (user_id, kind) VALUES ($1, 'consumer')
         ON CONFLICT (user_id, kind) DO NOTHING",
    )
    .bind(order.user_id)
    .execute(&mut *tx)
    .await
    .map_err(internal("ensure consumer wallet"))?;
    let (wallet_id, balance): (Uuid, i64) = sqlx::query_as(
        "SELECT id, balance_micros FROM wallets
         WHERE user_id = $1 AND kind = 'consumer' FOR UPDATE",
    )
    .bind(order.user_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(internal("lock consumer wallet"))?;
    let balance_after = balance
        .checked_sub(order.amount_micros)
        .ok_or(ApiError::Internal)?;
    sqlx::query("UPDATE wallets SET balance_micros = $2 WHERE id = $1")
        .bind(wallet_id)
        .bind(balance_after)
        .execute(&mut *tx)
        .await
        .map_err(internal("debit consumer wallet for refund"))?;
    sqlx::query(
        "UPDATE recharge_orders
         SET status = 'refunded', refunded_at = now(), refunded_by = $2, refund_reason = $3
         WHERE id = $1",
    )
    .bind(id)
    .bind(current.user_id)
    .bind(&reason)
    .execute(&mut *tx)
    .await
    .map_err(internal("mark recharge refunded"))?;
    let memo = format!("充值订单退款 {}：{reason}", format_usd(order.amount_micros));
    insert_ledger(
        &mut tx,
        LedgerInsert {
            wallet_id,
            kind: "refund",
            amount_micros: -order.amount_micros,
            balance_after_micros: balance_after,
            ref_type: RECHARGE_REF_TYPE,
            ref_id: id.to_string(),
            memo: &memo,
            operator_id: Some(current.user_id),
        },
        ApiError::RechargeOrderNotRefundable,
    )
    .await?;
    referral::reverse(&mut tx, referral::Source::RechargeOrder(id)).await?;
    let view = fetch_recharge(&mut tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit refund recharge"))?;
    tracing::info!(
        order_id = %id,
        user_id = %order.user_id,
        amount_micros = order.amount_micros,
        balance_after,
        operator = %current.user_id,
        "recharge order refunded"
    );
    Ok(ApiResponse::ok(view))
}

async fn lock_withdrawal(conn: &mut PgConnection, id: Uuid) -> Result<LockedWithdrawal, ApiError> {
    let locked: Option<LockedWithdrawal> = sqlx::query_as(
        "SELECT merchant_id, amount_micros, status FROM withdrawals WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(internal("lock withdrawal"))?;
    locked.ok_or(ApiError::WithdrawalNotFound)
}

async fn fetch_recharge(conn: &mut PgConnection, id: Uuid) -> Result<AdminRechargeView, ApiError> {
    let view: Option<AdminRechargeView> = sqlx::query_as(select_recharges!(
        "FROM recharge_orders o
         JOIN users u ON u.id = o.user_id
         LEFT JOIN payment_methods pm ON pm.code = o.pay_method
         LEFT JOIN users rb ON rb.id = o.refunded_by
         WHERE o.id = $1"
    ))
    .bind(id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(internal("fetch admin recharge order"))?;
    view.ok_or(ApiError::RechargeOrderNotFound)
}

fn validate_reason(raw: &str) -> Option<String> {
    let reason = raw.trim();
    let len = reason.chars().count();
    (MIN_REASON_CHARS..=MAX_REASON_CHARS)
        .contains(&len)
        .then(|| reason.to_owned())
}

fn validate_payout_ref(raw: Option<String>) -> Result<Option<String>, ApiError> {
    let value = raw.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
    if value
        .as_ref()
        .is_some_and(|v| v.chars().count() > MAX_PAYOUT_REF_CHARS)
    {
        return Err(ApiError::WithdrawalReviewInvalid);
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reason_requires_four_to_two_hundred_chars() {
        assert_eq!(validate_reason("  通过审核  ").as_deref(), Some("通过审核"));
        assert!(validate_reason("abc").is_none());
        assert!(validate_reason(&"字".repeat(MAX_REASON_CHARS + 1)).is_none());
    }

    #[test]
    fn payout_ref_is_optional_and_bounded() {
        assert_eq!(validate_payout_ref(None).ok(), Some(None));
        assert_eq!(validate_payout_ref(Some("   ".into())).ok(), Some(None));
        assert_eq!(
            validate_payout_ref(Some(" tx123 ".into())).ok(),
            Some(Some("tx123".into()))
        );
        assert!(validate_payout_ref(Some("x".repeat(MAX_PAYOUT_REF_CHARS + 1))).is_err());
    }
}
