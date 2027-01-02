use axum::extract::{Query, State, rejection::QueryRejection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{
    UsagePage, UsageParams, UsageSummary, non_blank, page_size, parse_cursor, parse_filter,
    trim_page,
};
use crate::{
    auth::middleware::CurrentUser,
    merchants::OwnedMerchant,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

macro_rules! merchant_usage_from {
    () => {
        usage_from!(
            "",
            "u.merchant_id = $1 AND $4::uuid IS NULL AND ($8::uuid IS NULL OR l.channel_id = $8)",
            ""
        )
    };
}

#[derive(Deserialize)]
pub struct ChannelParam {
    channel_id: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct MerchantUsageLogView {
    id: i64,
    request_id: String,
    channel_name: Option<String>,
    base_model_id: String,
    vendor: Option<String>,
    protocol: String,
    stream: bool,
    prompt_tokens: i32,
    completion_tokens: i32,
    cache_read_tokens: i32,
    cache_write_5m_tokens: i32,
    cache_write_1h_tokens: i32,
    multiplier_bps: i32,
    long_context: bool,
    time_price_name: Option<String>,
    input_price_micros: Option<i64>,
    output_price_micros: Option<i64>,
    cache_read_price_micros: Option<i64>,
    cache_write_5m_price_micros: Option<i64>,
    cache_write_1h_price_micros: Option<i64>,
    long_context_input_bps: Option<i32>,
    long_context_output_bps: Option<i32>,
    time_input_bps: Option<i32>,
    time_output_bps: Option<i32>,
    image_count: Option<i32>,
    image_size: Option<String>,
    image_price_micros: Option<i64>,
    search_count: Option<i32>,
    search_price_micros: Option<i64>,
    search_kind: Option<String>,
    cost_micros: i64,
    merchant_earning_micros: i64,
    platform_fee_micros: i64,
    status_code: i32,
    error_message: Option<String>,
    ttft_ms: Option<i32>,
    latency_ms: Option<i32>,
    created_at_ms: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct MerchantUsageSummary {
    #[serde(flatten)]
    #[sqlx(flatten)]
    usage: UsageSummary,
    merchant_earning_micros: i64,
    platform_fee_micros: i64,
}

pub async fn list_logs(
    State(state): State<AppState>,
    current: CurrentUser,
    channel: Result<Query<ChannelParam>, QueryRejection>,
    params: Result<Query<UsageParams>, QueryRejection>,
) -> Result<ApiResponse<UsagePage<MerchantUsageLogView>>, ApiError> {
    let Query(channel) = channel.map_err(|_| ApiError::BadRequest)?;
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id).await?;
    let channel_id = parse_channel(channel)?;
    let cursor = parse_cursor(params.cursor.clone())?;
    let limit = page_size(params.limit)?;
    let offset = crate::paging::offset(params.page, limit)?;
    let filter = parse_filter(params)?;

    let total: i64 = sqlx::query_scalar(concat!("SELECT count(*) ", merchant_usage_from!()))
        .bind(merchant.id)
        .bind(filter.hours)
        .bind(filter.status)
        .bind(None::<Uuid>)
        .bind(filter.model.as_deref())
        .bind(filter.protocol)
        .bind(filter.pattern.as_deref())
        .bind(channel_id)
        .fetch_one(&state.db)
        .await
        .map_err(internal("count merchant usage logs"))?;
    let mut items: Vec<MerchantUsageLogView> = sqlx::query_as(concat!(
        "SELECT ",
        usage_columns!(),
        ", u.merchant_earning_micros, u.platform_fee_micros ",
        merchant_usage_from!(),
        "AND ($9::bigint IS NULL OR u.id < $9)
         ORDER BY u.id DESC
         LIMIT $10 OFFSET $11"
    ))
    .bind(merchant.id)
    .bind(filter.hours)
    .bind(filter.status)
    .bind(None::<Uuid>)
    .bind(filter.model.as_deref())
    .bind(filter.protocol)
    .bind(filter.pattern.as_deref())
    .bind(channel_id)
    .bind(cursor)
    .bind(limit + 1)
    .bind(offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list merchant usage logs"))?;
    let next_cursor = trim_page(&mut items, limit).map(|last| last.id.to_string());
    Ok(ApiResponse::ok(UsagePage {
        items,
        total,
        next_cursor,
    }))
}

pub async fn summary(
    State(state): State<AppState>,
    current: CurrentUser,
    channel: Result<Query<ChannelParam>, QueryRejection>,
    params: Result<Query<UsageParams>, QueryRejection>,
) -> Result<ApiResponse<MerchantUsageSummary>, ApiError> {
    let Query(channel) = channel.map_err(|_| ApiError::BadRequest)?;
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id).await?;
    let channel_id = parse_channel(channel)?;
    let filter = parse_filter(params)?;
    let summary: MerchantUsageSummary = sqlx::query_as(concat!(
        "SELECT ",
        summary_columns!(),
        ", COALESCE(sum(u.merchant_earning_micros), 0)::bigint AS merchant_earning_micros,
            COALESCE(sum(u.platform_fee_micros), 0)::bigint AS platform_fee_micros ",
        merchant_usage_from!()
    ))
    .bind(merchant.id)
    .bind(filter.hours)
    .bind(filter.status)
    .bind(None::<Uuid>)
    .bind(filter.model.as_deref())
    .bind(filter.protocol)
    .bind(filter.pattern.as_deref())
    .bind(channel_id)
    .fetch_one(&state.db)
    .await
    .map_err(internal("merchant usage summary"))?;
    Ok(ApiResponse::ok(summary))
}

fn parse_channel(params: ChannelParam) -> Result<Option<Uuid>, ApiError> {
    non_blank(params.channel_id)
        .filter(|v| v != "all")
        .map(|raw| Uuid::parse_str(&raw).map_err(|_| ApiError::BadRequest))
        .transpose()
}
