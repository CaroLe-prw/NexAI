use axum::{
    Json,
    extract::{Query, State, rejection::JsonRejection, rejection::QueryRejection},
};
use serde::{Deserialize, Serialize};

use super::{ListParams, Page, parse_list, trim_page};
use crate::{
    auth::middleware::CurrentUser,
    merchants::OwnedMerchant,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const SUBSIDY_KINDS: [&str; 4] = ["probe", "pelican", "candy", "fingerprint"];

#[derive(Serialize, sqlx::FromRow)]
pub struct SubsidyEntry {
    id: i64,
    channel_name: String,
    base_model_id: String,
    upstream_model: String,
    kind: String,
    input_tokens: i32,
    output_tokens: i32,
    billed_input_tokens: i32,
    billed_output_tokens: i32,
    multiplier_bps: i32,
    amount_micros: i64,
    created_at_ms: i64,
}

#[derive(Serialize)]
pub struct SubsidyPage {
    #[serde(flatten)]
    page: Page<SubsidyEntry>,
    total_amount_micros: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct SubsidySettings {
    enabled: bool,
    today_micros: i64,
    yesterday_micros: i64,
    last_30d_micros: i64,
}

#[derive(Deserialize)]
pub struct SubsidyInput {
    enabled: bool,
}

pub async fn merchant_list(
    State(state): State<AppState>,
    current: CurrentUser,
    params: Result<Query<ListParams>, QueryRejection>,
) -> Result<ApiResponse<SubsidyPage>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id).await?;
    let parsed = parse_list(params, &SUBSIDY_KINDS)?;
    let (total, total_amount_micros): (i64, i64) = sqlx::query_as(
        "SELECT count(*), COALESCE(sum(amount_micros), 0)::bigint FROM probe_subsidies
         WHERE merchant_id = $1 AND ($2::text IS NULL OR kind = $2)",
    )
    .bind(merchant.id)
    .bind(parsed.status)
    .fetch_one(&state.db)
    .await
    .map_err(internal("count merchant subsidies"))?;
    let mut items: Vec<SubsidyEntry> = sqlx::query_as(
        "SELECT id, channel_name, base_model_id, upstream_model, kind, input_tokens,
                output_tokens, billed_input_tokens, billed_output_tokens, multiplier_bps,
                amount_micros, (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at_ms
         FROM probe_subsidies
         WHERE merchant_id = $1 AND ($2::text IS NULL OR kind = $2)
         ORDER BY id DESC
         LIMIT $3 OFFSET $4",
    )
    .bind(merchant.id)
    .bind(parsed.status)
    .bind(parsed.limit + 1)
    .bind(parsed.offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list merchant subsidies"))?;
    trim_page(&mut items, parsed.limit);
    Ok(ApiResponse::ok(SubsidyPage {
        page: Page {
            items,
            total,
            next_cursor: None,
        },
        total_amount_micros,
    }))
}

pub async fn admin_get(
    State(state): State<AppState>,
) -> Result<ApiResponse<SubsidySettings>, ApiError> {
    Ok(ApiResponse::ok(load_settings(&state).await?))
}

pub async fn admin_update(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<SubsidyInput>, JsonRejection>,
) -> Result<ApiResponse<SubsidySettings>, ApiError> {
    let Json(input) = payload?;
    sqlx::query("UPDATE platform_settings SET probe_subsidy_enabled = $1, updated_by = $2")
        .bind(input.enabled)
        .bind(current.user_id)
        .execute(&state.db)
        .await
        .map_err(internal("update probe subsidy setting"))?;
    Ok(ApiResponse::ok(load_settings(&state).await?))
}

async fn load_settings(state: &AppState) -> Result<SubsidySettings, ApiError> {
    sqlx::query_as(
        "WITH today AS (
             SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai')
                    AT TIME ZONE 'Asia/Shanghai' AS start_at
         ), totals AS (
             SELECT sum(p.amount_micros) FILTER (WHERE p.created_at >= t.start_at) AS today,
                    sum(p.amount_micros) FILTER (
                        WHERE p.created_at < t.start_at
                          AND p.created_at >= t.start_at - interval '1 day') AS yesterday,
                    sum(p.amount_micros) AS last_30d
             FROM probe_subsidies p, today t
             WHERE p.created_at >= t.start_at - interval '29 days'
         )
         SELECT s.probe_subsidy_enabled AS enabled,
                COALESCE(totals.today, 0)::bigint AS today_micros,
                COALESCE(totals.yesterday, 0)::bigint AS yesterday_micros,
                COALESCE(totals.last_30d, 0)::bigint AS last_30d_micros
         FROM platform_settings s, totals",
    )
    .fetch_one(&state.db)
    .await
    .map_err(internal("load probe subsidy settings"))
}
