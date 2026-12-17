use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
};
use serde::Deserialize;
use uuid::Uuid;

use super::{MerchantView, fetch_by_id, select_merchants, validate_application};
use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

#[derive(Deserialize)]
pub struct ApplicationInput {
    name: String,
    description: String,
    contact_email: String,
}

pub async fn mine(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<Option<MerchantView>>, ApiError> {
    let view: Option<MerchantView> =
        sqlx::query_as(select_merchants!("WHERE m.owner_user_id = $1"))
            .bind(current.user_id)
            .fetch_optional(&state.db)
            .await
            .map_err(internal("fetch my merchant"))?;
    Ok(ApiResponse::ok(view))
}

pub async fn submit(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<ApplicationInput>, JsonRejection>,
) -> Result<ApiResponse<MerchantView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate_application(&input.name, &input.description, &input.contact_email)?;
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin merchant application tx"))?;
    let default_fee_bps: Option<i32> =
        sqlx::query_scalar("SELECT default_merchant_fee_bps FROM platform_settings FOR SHARE")
            .fetch_optional(&mut *tx)
            .await
            .map_err(internal("load default merchant fee"))?;
    let default_fee_bps = default_fee_bps
        .ok_or_else(|| internal("load default merchant fee")("platform_settings row missing"))?;
    let id: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO merchants (owner_user_id, name, description, contact_email, fee_bps)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (owner_user_id) DO UPDATE
             SET name = EXCLUDED.name,
                 description = EXCLUDED.description,
                 contact_email = EXCLUDED.contact_email,
                 status = 'pending',
                 reject_reason = NULL,
                 reviewed_by = NULL,
                 reviewed_at = NULL
             WHERE merchants.status IN ('pending', 'rejected')
         RETURNING id",
    )
    .bind(current.user_id)
    .bind(&fields.name)
    .bind(&fields.description)
    .bind(&fields.contact_email)
    .bind(default_fee_bps)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("submit merchant application"))?;
    let id = id.ok_or(ApiError::MerchantAlreadyActive)?;
    let view = fetch_by_id(&mut *tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit merchant application"))?;
    Ok(ApiResponse::ok(view))
}
