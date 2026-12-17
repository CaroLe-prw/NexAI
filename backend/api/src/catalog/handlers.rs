use axum::{
    Json,
    extract::{Query, State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};

use super::sync::{self, SyncError, SyncOutcome, Trigger};
use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const DEFAULT_LIMIT: i64 = 50;
const MAX_LIMIT: i64 = 200;
const MAX_PROVIDER_LIMIT: i64 = 1000;
const MAX_LOOKUP_KEYS: usize = 500;

macro_rules! entry_columns {
    () => {
        "model_key, provider, mode, max_input_tokens, max_output_tokens, input_price_micros, output_price_micros, cache_read_price_micros, cache_write_5m_price_micros, cache_write_1h_price_micros, long_context_threshold, long_context_input_price_micros, long_context_output_price_micros, features, (EXTRACT(EPOCH FROM synced_at) * 1000)::bigint AS synced_at_ms"
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct CatalogEntryView {
    model_key: String,
    provider: String,
    mode: String,
    max_input_tokens: Option<i32>,
    max_output_tokens: Option<i32>,
    input_price_micros: i64,
    output_price_micros: i64,
    cache_read_price_micros: Option<i64>,
    cache_write_5m_price_micros: Option<i64>,
    cache_write_1h_price_micros: Option<i64>,
    long_context_threshold: Option<i32>,
    long_context_input_price_micros: Option<i64>,
    long_context_output_price_micros: Option<i64>,
    features: Vec<String>,
    synced_at_ms: i64,
}

#[derive(Deserialize)]
pub struct SearchParams {
    q: Option<String>,
    provider: Option<String>,
    limit: Option<i64>,
}

#[derive(Serialize)]
pub struct SearchResult {
    items: Vec<CatalogEntryView>,
}

pub async fn search(
    State(state): State<AppState>,
    Query(params): Query<SearchParams>,
) -> Result<ApiResponse<SearchResult>, ApiError> {
    let q = params.q.unwrap_or_default().trim().to_ascii_lowercase();
    if q.len() > 128 {
        return Err(ApiError::BadRequest);
    }
    let provider = params
        .provider
        .map(|p| p.trim().to_owned())
        .filter(|p| !p.is_empty());
    let max_limit = if provider.is_some() {
        MAX_PROVIDER_LIMIT
    } else {
        MAX_LIMIT
    };
    let limit = params.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, max_limit);
    let pattern = format!("%{}%", escape_like(&q));

    let items: Vec<CatalogEntryView> = sqlx::query_as(concat!(
        "SELECT ",
        entry_columns!(),
        " FROM model_price_catalog \
         WHERE lower(model_key) LIKE $1 ESCAPE '\\' AND ($2::text IS NULL OR provider = $2) \
         ORDER BY (lower(model_key) = $3) DESC, (lower(model_key) LIKE $4 ESCAPE '\\') DESC, length(model_key), model_key \
         LIMIT $5"
    ))
        .bind(&pattern)
        .bind(provider)
        .bind(&q)
        .bind(format!("{}%", escape_like(&q)))
        .bind(limit)
        .fetch_all(&state.db)
        .await
        .map_err(internal("search model catalog"))?;
    Ok(ApiResponse::ok(SearchResult { items }))
}

#[derive(Deserialize)]
pub struct LookupInput {
    keys: Vec<String>,
}

pub async fn lookup(
    State(state): State<AppState>,
    payload: Result<Json<LookupInput>, JsonRejection>,
) -> Result<ApiResponse<SearchResult>, ApiError> {
    let Json(input) = payload?;
    if input.keys.len() > MAX_LOOKUP_KEYS {
        return Err(ApiError::BadRequest);
    }
    let mut keys: Vec<String> = input
        .keys
        .into_iter()
        .map(|k| k.trim().to_owned())
        .filter(|k| !k.is_empty())
        .collect();
    keys.sort();
    keys.dedup();
    if keys.is_empty() {
        return Ok(ApiResponse::ok(SearchResult { items: Vec::new() }));
    }
    let items: Vec<CatalogEntryView> = sqlx::query_as(concat!(
        "SELECT ",
        entry_columns!(),
        " FROM model_price_catalog WHERE model_key = ANY($1) ORDER BY model_key"
    ))
    .bind(&keys)
    .fetch_all(&state.db)
    .await
    .map_err(internal("lookup model catalog"))?;
    Ok(ApiResponse::ok(SearchResult { items }))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct ProviderView {
    provider: String,
    count: i64,
}

pub async fn providers(
    State(state): State<AppState>,
) -> Result<ApiResponse<Vec<ProviderView>>, ApiError> {
    let items: Vec<ProviderView> = sqlx::query_as(
        "SELECT provider, count(*) AS count FROM model_price_catalog GROUP BY provider ORDER BY lower(provider), provider",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("list catalog providers"))?;
    Ok(ApiResponse::ok(items))
}

#[derive(Serialize, sqlx::FromRow)]
pub struct SyncRunView {
    id: i64,
    trigger: String,
    status: String,
    total_count: i32,
    error: Option<String>,
    started_at_ms: i64,
    finished_at_ms: Option<i64>,
}

#[derive(Serialize)]
pub struct CatalogStatus {
    enabled: bool,
    source_url: String,
    interval_secs: u64,
    total_count: i64,
    last_run: Option<SyncRunView>,
    last_success_at_ms: Option<i64>,
}

pub async fn status(State(state): State<AppState>) -> Result<ApiResponse<CatalogStatus>, ApiError> {
    Ok(ApiResponse::ok(load_status(&state).await?))
}

pub async fn trigger_sync(
    State(state): State<AppState>,
) -> Result<ApiResponse<CatalogStatus>, ApiError> {
    match sync::run(&state, Trigger::Manual).await {
        Ok(summary) => {
            tracing::info!(
                run_id = summary.run_id,
                total = summary.total_count,
                unchanged = summary.outcome == SyncOutcome::Unchanged,
                "manual model price sync finished"
            );
            Ok(ApiResponse::ok(load_status(&state).await?))
        }
        Err(SyncError::Busy) => Err(ApiError::CatalogSyncRunning),
        Err(error) => {
            tracing::warn!(%error, "manual model price sync failed");
            Err(ApiError::CatalogSyncFailed)
        }
    }
}

async fn load_status(state: &AppState) -> Result<CatalogStatus, ApiError> {
    let total_count: i64 = sqlx::query_scalar("SELECT count(*) FROM model_price_catalog")
        .fetch_one(&state.db)
        .await
        .map_err(internal("count model catalog"))?;
    let last_run: Option<SyncRunView> = sqlx::query_as(
        "SELECT id, trigger, status, total_count, error, \
         (EXTRACT(EPOCH FROM started_at) * 1000)::bigint AS started_at_ms, \
         (EXTRACT(EPOCH FROM finished_at) * 1000)::bigint AS finished_at_ms \
         FROM model_price_sync_runs ORDER BY started_at DESC LIMIT 1",
    )
    .fetch_optional(&state.db)
    .await
    .map_err(internal("load last sync run"))?;
    let last_success_at_ms: Option<i64> = sqlx::query_scalar(
        "SELECT (EXTRACT(EPOCH FROM max(finished_at)) * 1000)::bigint FROM model_price_sync_runs WHERE status IN ('success', 'unchanged')",
    )
    .fetch_one(&state.db)
    .await
    .map_err(internal("load last sync success"))?;
    Ok(CatalogStatus {
        enabled: state.catalog.enabled,
        source_url: state.catalog.source_url.clone(),
        interval_secs: state.catalog.interval.as_secs(),
        total_count,
        last_run,
        last_success_at_ms,
    })
}

pub(crate) fn escape_like(input: &str) -> String {
    input
        .chars()
        .flat_map(|c| match c {
            '%' | '_' | '\\' => vec!['\\', c],
            _ => vec![c],
        })
        .collect()
}
