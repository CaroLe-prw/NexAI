use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use super::{
    OwnedMerchant,
    channels::{ListingView, select_listings, validate_listing_status, validate_multiplier},
};
use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

#[derive(Deserialize)]
pub struct ListingPatch {
    #[serde(default)]
    multiplier_bps: Option<i32>,
    #[serde(default)]
    status: Option<String>,
}

#[derive(Serialize)]
pub struct DeletedListing {
    id: Uuid,
}

pub async fn update(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
    payload: Result<Json<ListingPatch>, JsonRejection>,
) -> Result<ApiResponse<ListingView>, ApiError> {
    let Json(input) = payload?;
    let listing_id = parse_listing_id(&id)?;
    if input.multiplier_bps.is_none() && input.status.is_none() {
        return Err(ApiError::BadRequest);
    }
    let multiplier_bps = input.multiplier_bps.map(validate_multiplier).transpose()?;
    let status = input
        .status
        .as_deref()
        .map(validate_listing_status)
        .transpose()?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;

    let updated: Option<Uuid> = sqlx::query_scalar(
        "UPDATE listings
         SET multiplier_bps = COALESCE($3, multiplier_bps),
             status = CASE WHEN $4::text = 'paused' THEN 'paused' ELSE status END,
             test_status = CASE
                 WHEN $4::text = 'paused' AND test_status = 'pending' THEN NULL
                 WHEN $4::text = 'active' AND status <> 'active' THEN 'pending'
                 ELSE test_status END,
             test_error = CASE
                 WHEN $4::text = 'active' AND status <> 'active' THEN NULL
                 ELSE test_error END,
             test_claimed_at = CASE
                 WHEN $4::text = 'paused' THEN NULL
                 WHEN $4::text = 'active' AND status <> 'active'
                      AND test_status IS DISTINCT FROM 'pending' THEN NULL
                 ELSE test_claimed_at END
         WHERE id = $1 AND merchant_id = $2 AND status <> 'banned'
         RETURNING id",
    )
    .bind(listing_id)
    .bind(merchant.id)
    .bind(multiplier_bps)
    .bind(status)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("update listing"))?;
    if updated.is_none() {
        return Err(missing_reason(&state.db, merchant.id, listing_id).await?);
    }

    Ok(ApiResponse::ok(fetch_view(&state.db, listing_id).await?))
}

pub async fn test(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<ListingView>, ApiError> {
    let listing_id = parse_listing_id(&id)?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;
    let updated: Option<Uuid> = sqlx::query_scalar(
        "UPDATE listings
         SET test_claimed_at = CASE WHEN test_status = 'pending' THEN test_claimed_at END,
             test_status = 'pending',
             test_error = NULL
         WHERE id = $1 AND merchant_id = $2 AND status <> 'banned'
         RETURNING id",
    )
    .bind(listing_id)
    .bind(merchant.id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("request listing test"))?;
    if updated.is_none() {
        return Err(missing_reason(&state.db, merchant.id, listing_id).await?);
    }

    Ok(ApiResponse::ok(fetch_view(&state.db, listing_id).await?))
}

async fn fetch_view(db: &PgPool, listing_id: Uuid) -> Result<ListingView, ApiError> {
    sqlx::query_as(select_listings!("WHERE l.id = $1"))
        .bind(listing_id)
        .fetch_one(db)
        .await
        .map_err(internal("fetch listing"))
}

pub async fn delete(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<DeletedListing>, ApiError> {
    let listing_id = parse_listing_id(&id)?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;
    let result = sqlx::query(
        "DELETE FROM listings WHERE id = $1 AND merchant_id = $2 AND status <> 'banned'",
    )
    .bind(listing_id)
    .bind(merchant.id)
    .execute(&state.db)
    .await
    .map_err(internal("delete listing"))?;
    if result.rows_affected() == 0 {
        return Err(missing_reason(&state.db, merchant.id, listing_id).await?);
    }
    Ok(ApiResponse::ok(DeletedListing { id: listing_id }))
}

async fn missing_reason(
    db: &PgPool,
    merchant_id: Uuid,
    listing_id: Uuid,
) -> Result<ApiError, ApiError> {
    let status: Option<String> =
        sqlx::query_scalar("SELECT status FROM listings WHERE id = $1 AND merchant_id = $2")
            .bind(listing_id)
            .bind(merchant_id)
            .fetch_optional(db)
            .await
            .map_err(internal("fetch listing status"))?;
    Ok(match status.as_deref() {
        Some("banned") => ApiError::ListingBanned,
        _ => ApiError::ListingNotFound,
    })
}

fn parse_listing_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| ApiError::ListingNotFound)
}
