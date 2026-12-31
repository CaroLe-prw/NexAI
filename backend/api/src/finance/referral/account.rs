use axum::extract::{Query, State, rejection::QueryRejection};
use serde::Serialize;
use uuid::Uuid;

use super::{
    REWARD_STATUSES, TRANSFER_REF_TYPE, credit_consumer, is_enabled, lock_account, random_code,
    reward_status,
};
use crate::{
    auth::middleware::CurrentUser,
    finance::{LedgerInsert, ListParams, Page, insert_ledger, parse_list, trim_page},
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_CODE_ATTEMPTS: usize = 5;

#[derive(Serialize)]
pub struct Entry {
    visible: bool,
}

#[derive(Serialize)]
pub struct Overview {
    invite_code: Option<String>,
    #[serde(flatten)]
    summary: Summary,
}

#[derive(Serialize, sqlx::FromRow)]
struct Summary {
    enabled: bool,
    rate_bps: i32,
    freeze_hours: i32,
    valid_days: i32,
    cap_micros: i64,
    invitees: i64,
    available_micros: i64,
    frozen_micros: i64,
    total_micros: i64,
}

#[derive(sqlx::FromRow)]
struct RewardRow {
    id: i64,
    invitee_email: String,
    source: String,
    base_micros: i64,
    rate_bps: i32,
    amount_micros: i64,
    status: String,
    available_at_ms: i64,
    created_at_ms: i64,
}

#[derive(Serialize)]
pub struct RewardView {
    id: i64,
    invitee_email: String,
    source: String,
    base_micros: i64,
    rate_bps: i32,
    amount_micros: i64,
    status: String,
    available_at_ms: i64,
    created_at_ms: i64,
}

#[derive(Serialize)]
pub struct Transferred {
    amount_micros: i64,
    balance_micros: i64,
}

pub async fn entry(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<Entry>, ApiError> {
    let visible: bool = sqlx::query_scalar(
        "SELECT referral_enabled
                OR EXISTS (SELECT 1 FROM referral_rewards WHERE inviter_id = $1)
         FROM platform_settings",
    )
    .bind(current.user_id)
    .fetch_one(&state.db)
    .await
    .map_err(internal("check referral entry"))?;
    Ok(ApiResponse::ok(Entry { visible }))
}

pub async fn overview(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<Overview>, ApiError> {
    let invite_code = if is_enabled(&state.db).await? {
        Some(ensure_code(&state, current.user_id).await?)
    } else {
        None
    };
    let summary: Summary = sqlx::query_as(
        "SELECT s.referral_enabled AS enabled, s.referral_rate_bps AS rate_bps,
                s.referral_freeze_hours AS freeze_hours, s.referral_valid_days AS valid_days,
                s.referral_cap_micros AS cap_micros,
                (SELECT count(*) FROM referrals WHERE inviter_id = $1) AS invitees,
                t.available_micros, t.frozen_micros, t.total_micros
         FROM platform_settings s
         CROSS JOIN (
             SELECT COALESCE(sum(amount_micros - used_micros)
                        FILTER (WHERE available_at <= now()), 0)::bigint AS available_micros,
                    COALESCE(sum(amount_micros - used_micros)
                        FILTER (WHERE available_at > now()), 0)::bigint AS frozen_micros,
                    COALESCE(sum(amount_micros), 0)::bigint AS total_micros
             FROM referral_rewards WHERE inviter_id = $1 AND reversed_at IS NULL
         ) t",
    )
    .bind(current.user_id)
    .fetch_one(&state.db)
    .await
    .map_err(internal("load referral overview"))?;
    Ok(ApiResponse::ok(Overview {
        invite_code,
        summary,
    }))
}

pub async fn rewards(
    State(state): State<AppState>,
    current: CurrentUser,
    params: Result<Query<ListParams>, QueryRejection>,
) -> Result<ApiResponse<Page<RewardView>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let parsed = parse_list(params, &REWARD_STATUSES)?;
    let total: i64 = sqlx::query_scalar(concat!(
        "SELECT count(*) FROM referral_rewards r
         WHERE r.inviter_id = $1 AND ($2::text IS NULL OR ",
        reward_status!(),
        " = $2)"
    ))
    .bind(current.user_id)
    .bind(parsed.status)
    .fetch_one(&state.db)
    .await
    .map_err(internal("count referral rewards"))?;
    let mut rows: Vec<RewardRow> = sqlx::query_as(concat!(
        "SELECT r.id, u.email AS invitee_email, r.source, r.base_micros, r.rate_bps,
                r.amount_micros, ",
        reward_status!(),
        " AS status,
                (EXTRACT(EPOCH FROM r.available_at) * 1000)::bigint AS available_at_ms,
                (EXTRACT(EPOCH FROM r.created_at) * 1000)::bigint AS created_at_ms
         FROM referral_rewards r JOIN users u ON u.id = r.invitee_id
         WHERE r.inviter_id = $1 AND ($2::text IS NULL OR ",
        reward_status!(),
        " = $2)
         ORDER BY r.id DESC
         LIMIT $3 OFFSET $4"
    ))
    .bind(current.user_id)
    .bind(parsed.status)
    .bind(parsed.limit + 1)
    .bind(parsed.offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list referral rewards"))?;
    trim_page(&mut rows, parsed.limit);
    let items = rows
        .into_iter()
        .map(|row| RewardView {
            id: row.id,
            invitee_email: mask_email(&row.invitee_email),
            source: row.source,
            base_micros: row.base_micros,
            rate_bps: row.rate_bps,
            amount_micros: row.amount_micros,
            status: row.status,
            available_at_ms: row.available_at_ms,
            created_at_ms: row.created_at_ms,
        })
        .collect();
    Ok(ApiResponse::ok(Page {
        items,
        total,
        next_cursor: None,
    }))
}

pub async fn transfer(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<Transferred>, ApiError> {
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin referral transfer"))?;
    let has_account = lock_account(&mut tx, current.user_id)
        .await
        .map_err(internal("lock referral account"))?;
    if !has_account {
        return Err(ApiError::ReferralNothingToTransfer);
    }
    let (amount_micros, transfer_id): (i64, Uuid) = sqlx::query_as(
        "WITH open AS (
             SELECT id, amount_micros - used_micros AS remaining FROM referral_rewards
             WHERE inviter_id = $1 AND reversed_at IS NULL AND used_micros < amount_micros
               AND available_at <= now()
         ), moved AS (
             UPDATE referral_rewards r SET used_micros = r.amount_micros
             FROM open WHERE r.id = open.id
             RETURNING open.remaining
         )
         SELECT COALESCE(sum(remaining), 0)::bigint, gen_random_uuid() FROM moved",
    )
    .bind(current.user_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(internal("take referral quota"))?;
    if amount_micros <= 0 {
        return Err(ApiError::ReferralNothingToTransfer);
    }
    let (wallet_id, balance_micros) =
        credit_consumer(&mut tx, current.user_id, amount_micros).await?;
    insert_ledger(
        &mut tx,
        LedgerInsert {
            wallet_id,
            kind: "referral_transfer",
            amount_micros,
            balance_after_micros: balance_micros,
            ref_type: TRANSFER_REF_TYPE,
            ref_id: transfer_id.to_string(),
            memo: "邀请返利转入余额",
            operator_id: None,
        },
        ApiError::Internal,
    )
    .await?;
    tx.commit()
        .await
        .map_err(internal("commit referral transfer"))?;
    tracing::info!(user_id = %current.user_id, amount_micros, "referral quota transferred");
    Ok(ApiResponse::ok(Transferred {
        amount_micros,
        balance_micros,
    }))
}

async fn ensure_code(state: &AppState, user_id: Uuid) -> Result<String, ApiError> {
    for _ in 0..MAX_CODE_ATTEMPTS {
        let existing: Option<String> =
            sqlx::query_scalar("SELECT code FROM referral_accounts WHERE user_id = $1")
                .bind(user_id)
                .fetch_optional(&state.db)
                .await
                .map_err(internal("load referral code"))?;
        if let Some(code) = existing {
            return Ok(code);
        }
        sqlx::query(
            "INSERT INTO referral_accounts (user_id, code) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        )
        .bind(user_id)
        .bind(random_code())
        .execute(&state.db)
        .await
        .map_err(internal("create referral code"))?;
    }
    Err(internal("create referral code")("too many collisions"))
}

fn mask_email(email: &str) -> String {
    match email.rsplit_once('@') {
        Some((name, domain)) => {
            let shown = if name.chars().count() > 2 { 2 } else { 1 };
            let head: String = name.chars().take(shown).collect();
            format!("{head}***@{domain}")
        }
        None => "***".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invitee_emails_are_masked() {
        assert_eq!(mask_email("alice@gmail.com"), "al***@gmail.com");
        assert_eq!(mask_email("ab@qq.com"), "a***@qq.com");
        assert_eq!(mask_email("a@qq.com"), "a***@qq.com");
        assert_eq!(mask_email("broken"), "***");
    }
}
