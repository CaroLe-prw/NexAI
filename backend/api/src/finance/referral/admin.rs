use axum::{
    Json,
    extract::{
        Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
};
use serde::{Deserialize, Serialize};

use super::{REWARD_STATUSES, reward_status};
use crate::{
    auth::middleware::CurrentUser,
    finance::{ListParams, Page, parse_list, trim_page},
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_RATE_BPS: i32 = 10_000;
const MAX_FREEZE_HOURS: i32 = 8_760;
const MAX_VALID_DAYS: i32 = 3_650;
const MAX_CAP_MICROS: i64 = 1_000_000_000_000;

macro_rules! admin_rewards {
    () => {
        concat!(
            "FROM referral_rewards r
             JOIN users a ON a.id = r.inviter_id
             JOIN users b ON b.id = r.invitee_id
             WHERE ($1::text IS NULL OR ",
            reward_status!(),
            " = $1)
               AND ($2::text IS NULL
                    OR a.email ILIKE $2 ESCAPE '\\'
                    OR b.email ILIKE $2 ESCAPE '\\'
                    OR r.source_ref ILIKE $2 ESCAPE '\\') "
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Settings {
    enabled: bool,
    admin_credit_enabled: bool,
    rate_bps: i32,
    freeze_hours: i32,
    valid_days: i32,
    cap_micros: i64,
    referred_users: i64,
    today_micros: i64,
    total_micros: i64,
    outstanding_micros: i64,
}

#[derive(Debug, Deserialize)]
pub struct SettingsInput {
    enabled: bool,
    admin_credit_enabled: bool,
    rate_bps: i32,
    freeze_hours: i32,
    valid_days: i32,
    cap_micros: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct AdminReward {
    id: i64,
    inviter_email: String,
    invitee_email: String,
    source: String,
    source_ref: String,
    base_micros: i64,
    rate_bps: i32,
    amount_micros: i64,
    status: String,
    available_at_ms: i64,
    created_at_ms: i64,
}

pub async fn get(State(state): State<AppState>) -> Result<ApiResponse<Settings>, ApiError> {
    Ok(ApiResponse::ok(load(&state).await?))
}

pub async fn update(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<SettingsInput>, JsonRejection>,
) -> Result<ApiResponse<Settings>, ApiError> {
    let Json(input) = payload?;
    if !is_valid(&input) {
        return Err(ApiError::ReferralSettingsInvalid);
    }
    sqlx::query(
        "UPDATE platform_settings
         SET referral_enabled = $1, referral_admin_credit_enabled = $2, referral_rate_bps = $3,
             referral_freeze_hours = $4, referral_valid_days = $5, referral_cap_micros = $6,
             updated_by = $7",
    )
    .bind(input.enabled)
    .bind(input.admin_credit_enabled)
    .bind(input.rate_bps)
    .bind(input.freeze_hours)
    .bind(input.valid_days)
    .bind(input.cap_micros)
    .bind(current.user_id)
    .execute(&state.db)
    .await
    .map_err(internal("update referral settings"))?;
    tracing::info!(operator = %current.user_id, ?input, "referral settings updated");
    Ok(ApiResponse::ok(load(&state).await?))
}

pub async fn rewards(
    State(state): State<AppState>,
    params: Result<Query<ListParams>, QueryRejection>,
) -> Result<ApiResponse<Page<AdminReward>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let parsed = parse_list(params, &REWARD_STATUSES)?;
    let total: i64 = sqlx::query_scalar(concat!("SELECT count(*) ", admin_rewards!()))
        .bind(parsed.status)
        .bind(parsed.pattern.as_deref())
        .fetch_one(&state.db)
        .await
        .map_err(internal("count admin referral rewards"))?;
    let mut items: Vec<AdminReward> = sqlx::query_as(concat!(
        "SELECT r.id, a.email AS inviter_email, b.email AS invitee_email, r.source, r.source_ref,
                r.base_micros, r.rate_bps, r.amount_micros, ",
        reward_status!(),
        " AS status,
                (EXTRACT(EPOCH FROM r.available_at) * 1000)::bigint AS available_at_ms,
                (EXTRACT(EPOCH FROM r.created_at) * 1000)::bigint AS created_at_ms ",
        admin_rewards!(),
        "ORDER BY r.id DESC LIMIT $3 OFFSET $4"
    ))
    .bind(parsed.status)
    .bind(parsed.pattern.as_deref())
    .bind(parsed.limit + 1)
    .bind(parsed.offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admin referral rewards"))?;
    trim_page(&mut items, parsed.limit);
    Ok(ApiResponse::ok(Page {
        items,
        total,
        next_cursor: None,
    }))
}

fn is_valid(input: &SettingsInput) -> bool {
    (0..=MAX_RATE_BPS).contains(&input.rate_bps)
        && (0..=MAX_FREEZE_HOURS).contains(&input.freeze_hours)
        && (0..=MAX_VALID_DAYS).contains(&input.valid_days)
        && (0..=MAX_CAP_MICROS).contains(&input.cap_micros)
}

async fn load(state: &AppState) -> Result<Settings, ApiError> {
    sqlx::query_as(
        "SELECT s.referral_enabled AS enabled,
                s.referral_admin_credit_enabled AS admin_credit_enabled,
                s.referral_rate_bps AS rate_bps, s.referral_freeze_hours AS freeze_hours,
                s.referral_valid_days AS valid_days, s.referral_cap_micros AS cap_micros,
                (SELECT count(*) FROM referrals) AS referred_users,
                t.today_micros, t.total_micros, t.outstanding_micros
         FROM platform_settings s
         CROSS JOIN (
             SELECT COALESCE(sum(amount_micros) FILTER (
                        WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai')
                                            AT TIME ZONE 'Asia/Shanghai'), 0)::bigint
                        AS today_micros,
                    COALESCE(sum(amount_micros), 0)::bigint AS total_micros,
                    COALESCE(sum(amount_micros - used_micros), 0)::bigint AS outstanding_micros
             FROM referral_rewards WHERE reversed_at IS NULL
         ) t",
    )
    .fetch_one(&state.db)
    .await
    .map_err(internal("load referral settings"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(rate_bps: i32, freeze_hours: i32, valid_days: i32, cap_micros: i64) -> SettingsInput {
        SettingsInput {
            enabled: true,
            admin_credit_enabled: false,
            rate_bps,
            freeze_hours,
            valid_days,
            cap_micros,
        }
    }

    #[test]
    fn settings_must_stay_in_range() {
        assert!(is_valid(&input(0, 0, 0, 0)));
        assert!(is_valid(&input(
            MAX_RATE_BPS,
            MAX_FREEZE_HOURS,
            MAX_VALID_DAYS,
            MAX_CAP_MICROS
        )));
        for bad in [
            input(-1, 0, 0, 0),
            input(MAX_RATE_BPS + 1, 0, 0, 0),
            input(0, -1, 0, 0),
            input(0, MAX_FREEZE_HOURS + 1, 0, 0),
            input(0, 0, MAX_VALID_DAYS + 1, 0),
            input(0, 0, 0, -1),
            input(0, 0, 0, MAX_CAP_MICROS + 1),
        ] {
            assert!(!is_valid(&bad), "{bad:?}");
        }
    }
}
