use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use super::{
    channels::{channel_display_name_sql, run_probe},
    validate_reason,
};
use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_ROWS: i64 = 2000;

macro_rules! select_admin_listings {
    ($tail:literal) => {
        concat!(
            "SELECT l.id, l.merchant_id, m.name AS merchant_name, m.slug AS merchant_slug,
                m.status AS merchant_status, m.fee_bps,
                l.channel_id, ",
                channel_display_name_sql!(),
                " AS channel_name,
                c.status AS channel_status,
                l.base_model_id, b.display_name AS base_model_name, b.vendor AS base_model_vendor,
                b.is_active AS base_model_active, b.input_price_micros, b.output_price_micros,
                effective_image_prices(l.image_prices_micros, l.pending_image_prices_micros,
                    l.image_prices_effective_at) AS image_prices_micros, b.is_image,
                l.upstream_model, effective_multiplier_bps(l.multiplier_bps, c.pending_multiplier_bps,
                    c.multiplier_effective_at) AS multiplier_bps, l.rpm_limit, l.status, l.ban_reason,
                (EXTRACT(EPOCH FROM l.banned_at) * 1000)::bigint AS banned_at_ms,
                u.today_requests, u.avg_ttft_ms,
                (EXTRACT(EPOCH FROM l.updated_at) * 1000)::bigint AS updated_at_ms
             FROM listings l
             JOIN merchants m ON m.id = l.merchant_id
             JOIN channels c ON c.id = l.channel_id
             LEFT JOIN channel_tiers t ON t.id = c.tier_id
             JOIN base_models b ON b.id = l.base_model_id
             LEFT JOIN LATERAL (
                 SELECT count(*) AS today_requests, round(avg(ul.ttft_ms))::int AS avg_ttft_ms
                 FROM usage_logs ul
                 WHERE ul.listing_id = l.id AND ul.created_at >=
                     date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai'
             ) u ON true ",
            $tail
        )
    };
}

macro_rules! select_admin_channels {
    ($tail:literal) => {
        concat!(
            "SELECT c.id, c.merchant_id, m.name AS merchant_name, m.slug AS merchant_slug,
                m.status AS merchant_status, ",
                channel_display_name_sql!(),
                " AS name,
                c.tier_id, t.vendor AS tier_vendor, t.name AS tier_name, c.protocol, c.base_url, c.api_key_hint,
                c.rpm_limit, c.status, c.last_latency_ms, c.last_error,
                (EXTRACT(EPOCH FROM c.last_checked_at) * 1000)::bigint AS last_checked_at_ms,
                (SELECT count(*) FROM listings l WHERE l.channel_id = c.id) AS listing_count,
                (SELECT count(*) FROM listings l
                 WHERE l.channel_id = c.id AND l.status = 'active') AS active_listing_count
             FROM channels c
             JOIN merchants m ON m.id = c.merchant_id
             LEFT JOIN channel_tiers t ON t.id = c.tier_id ",
            $tail
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct AdminListingView {
    id: Uuid,
    merchant_id: Uuid,
    merchant_name: String,
    merchant_slug: Option<String>,
    merchant_status: String,
    fee_bps: i32,
    channel_id: Uuid,
    channel_name: String,
    channel_status: String,
    base_model_id: String,
    base_model_name: String,
    base_model_vendor: String,
    base_model_active: bool,
    input_price_micros: i64,
    output_price_micros: i64,
    image_prices_micros: Option<Vec<Option<i64>>>,
    is_image: bool,
    upstream_model: String,
    multiplier_bps: i32,
    rpm_limit: Option<i32>,
    status: String,
    ban_reason: Option<String>,
    banned_at_ms: Option<i64>,
    today_requests: i64,
    avg_ttft_ms: Option<i32>,
    updated_at_ms: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct AdminChannelView {
    id: Uuid,
    merchant_id: Uuid,
    merchant_name: String,
    merchant_slug: Option<String>,
    merchant_status: String,
    name: String,
    tier_id: Option<String>,
    tier_vendor: Option<String>,
    tier_name: Option<String>,
    protocol: String,
    base_url: String,
    api_key_hint: String,
    rpm_limit: Option<i32>,
    status: String,
    last_latency_ms: Option<i32>,
    last_error: Option<String>,
    last_checked_at_ms: Option<i64>,
    listing_count: i64,
    active_listing_count: i64,
}

#[derive(Serialize)]
pub struct ItemList<T> {
    items: Vec<T>,
}

#[derive(Deserialize)]
pub struct BanInput {
    banned: bool,
    #[serde(default)]
    reason: Option<String>,
}

pub async fn list_listings(
    State(state): State<AppState>,
) -> Result<ApiResponse<ItemList<AdminListingView>>, ApiError> {
    let items: Vec<AdminListingView> = sqlx::query_as(select_admin_listings!(
        "ORDER BY CASE l.status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 ELSE 2 END,
                  m.name, l.base_model_id, c.name
         LIMIT $1"
    ))
    .bind(MAX_ROWS)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admin listings"))?;
    Ok(ApiResponse::ok(ItemList { items }))
}

pub async fn set_listing_ban(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
    payload: Result<Json<BanInput>, JsonRejection>,
) -> Result<ApiResponse<AdminListingView>, ApiError> {
    let listing_id = Uuid::parse_str(&id).map_err(|_| ApiError::ListingNotFound)?;
    let Json(input) = payload?;
    let updated: Option<Uuid> = if input.banned {
        let reason = validate_reason(input.reason.as_deref().unwrap_or_default())?;
        sqlx::query_scalar(
            "UPDATE listings
             SET status = 'banned', ban_reason = $2, banned_by = $3, banned_at = now()
             WHERE id = $1 AND status <> 'banned'
             RETURNING id",
        )
        .bind(listing_id)
        .bind(&reason)
        .bind(current.user_id)
        .fetch_optional(&state.db)
        .await
        .map_err(internal("ban listing"))?
    } else {
        sqlx::query_scalar(
            "UPDATE listings l
             SET status = 'paused', ban_reason = NULL, banned_by = NULL, banned_at = NULL
             FROM merchants m
             WHERE l.id = $1 AND l.status = 'banned'
               AND m.id = l.merchant_id AND m.status = 'approved'
             RETURNING l.id",
        )
        .bind(listing_id)
        .fetch_optional(&state.db)
        .await
        .map_err(internal("unban listing"))?
    };
    if updated.is_none() {
        return Err(ban_failure(&state.db, listing_id, input.banned).await?);
    }
    let view: AdminListingView = sqlx::query_as(select_admin_listings!("WHERE l.id = $1"))
        .bind(listing_id)
        .fetch_one(&state.db)
        .await
        .map_err(internal("fetch admin listing"))?;
    Ok(ApiResponse::ok(view))
}

pub async fn list_channels(
    State(state): State<AppState>,
) -> Result<ApiResponse<ItemList<AdminChannelView>>, ApiError> {
    let items: Vec<AdminChannelView> = sqlx::query_as(select_admin_channels!(
        "ORDER BY CASE c.status WHEN 'unhealthy' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,
                  m.name, c.name
         LIMIT $1"
    ))
    .bind(MAX_ROWS)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admin channels"))?;
    Ok(ApiResponse::ok(ItemList { items }))
}

pub async fn probe_channel(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<ApiResponse<AdminChannelView>, ApiError> {
    let channel_id = Uuid::parse_str(&id).map_err(|_| ApiError::ChannelNotFound)?;
    run_probe(&state, None, channel_id).await?;
    let view: Option<AdminChannelView> = sqlx::query_as(select_admin_channels!("WHERE c.id = $1"))
        .bind(channel_id)
        .fetch_optional(&state.db)
        .await
        .map_err(internal("fetch admin channel"))?;
    view.map(ApiResponse::ok).ok_or(ApiError::ChannelNotFound)
}

async fn ban_failure(db: &PgPool, listing_id: Uuid, banning: bool) -> Result<ApiError, ApiError> {
    let row: Option<(String, String)> = sqlx::query_as(
        "SELECT l.status, m.status FROM listings l
         JOIN merchants m ON m.id = l.merchant_id
         WHERE l.id = $1",
    )
    .bind(listing_id)
    .fetch_optional(db)
    .await
    .map_err(internal("fetch listing ban state"))?;
    Ok(match row {
        None => ApiError::ListingNotFound,
        Some((status, _)) if banning && status == "banned" => ApiError::ListingBanned,
        Some((status, _)) if !banning && status != "banned" => ApiError::ListingNotBanned,
        Some(_) => ApiError::MerchantStatusConflict,
    })
}
