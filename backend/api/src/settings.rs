use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};

use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_FEE_BPS: i32 = 10_000;

#[derive(Serialize, sqlx::FromRow)]
pub struct PlatformSettingsView {
    default_merchant_fee_bps: i32,
    updated_at_ms: i64,
}

#[derive(Serialize)]
pub struct UpdatedPlatformSettings {
    #[serde(flatten)]
    settings: PlatformSettingsView,
    affected_merchants: u64,
}

#[derive(Deserialize)]
pub struct PlatformSettingsInput {
    default_merchant_fee_bps: i32,
}

pub async fn get(
    State(state): State<AppState>,
) -> Result<ApiResponse<PlatformSettingsView>, ApiError> {
    let view: Option<PlatformSettingsView> = sqlx::query_as(
        "SELECT default_merchant_fee_bps,
            (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS updated_at_ms
         FROM platform_settings",
    )
    .fetch_optional(&state.db)
    .await
    .map_err(internal("get platform settings"))?;
    view.map(ApiResponse::ok)
        .ok_or_else(|| internal("get platform settings")("platform_settings row missing"))
}

pub async fn update(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<PlatformSettingsInput>, JsonRejection>,
) -> Result<ApiResponse<UpdatedPlatformSettings>, ApiError> {
    let Json(input) = payload?;
    let fee_bps = validate_fee(input.default_merchant_fee_bps)?;
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin platform settings tx"))?;
    let settings: Option<PlatformSettingsView> = sqlx::query_as(
        "UPDATE platform_settings
         SET default_merchant_fee_bps = $1, updated_by = $2
         RETURNING default_merchant_fee_bps,
             (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS updated_at_ms",
    )
    .bind(fee_bps)
    .bind(current.user_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("update platform settings"))?;
    let settings = settings
        .ok_or_else(|| internal("update platform settings")("platform_settings row missing"))?;
    let affected = sqlx::query("UPDATE merchants SET fee_bps = $1 WHERE fee_bps <> $1")
        .bind(fee_bps)
        .execute(&mut *tx)
        .await
        .map_err(internal("sync merchant fees"))?
        .rows_affected();
    tx.commit()
        .await
        .map_err(internal("commit platform settings"))?;
    Ok(ApiResponse::ok(UpdatedPlatformSettings {
        settings,
        affected_merchants: affected,
    }))
}

fn validate_fee(fee_bps: i32) -> Result<i32, ApiError> {
    if (0..=MAX_FEE_BPS).contains(&fee_bps) {
        Ok(fee_bps)
    } else {
        Err(ApiError::PlatformSettingsInvalid)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_fee_checks_range() {
        assert_eq!(validate_fee(0).unwrap(), 0);
        assert_eq!(validate_fee(1000).unwrap(), 1000);
        assert_eq!(validate_fee(10_000).unwrap(), 10_000);
        assert_eq!(
            validate_fee(-1).unwrap_err(),
            ApiError::PlatformSettingsInvalid
        );
        assert_eq!(
            validate_fee(10_001).unwrap_err(),
            ApiError::PlatformSettingsInvalid
        );
    }
}
