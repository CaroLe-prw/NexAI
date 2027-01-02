use axum::extract::{Query, State, rejection::QueryRejection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::middleware::CurrentUser,
    catalog::handlers::escape_like,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const DEFAULT_PAGE_SIZE: i64 = 50;
const MAX_PAGE_SIZE: i64 = 100;
const MAX_QUERY_LEN: usize = 100;
const MAX_MODEL_LEN: usize = 128;
const PROTOCOLS: [&str; 3] = ["anthropic", "openai", "gemini"];

macro_rules! usage_from {
    () => {
        usage_from!(
            "",
            "u.user_id = $1",
            "OR k.name ILIKE $7 ESCAPE '\\' OR host(u.client_ip) ILIKE $7 ESCAPE '\\'"
        )
    };
    ($join:literal, $scope:literal, $search:literal) => {
        concat!(
            "FROM usage_logs u
         LEFT JOIN api_keys k ON k.id = u.api_key_id
         LEFT JOIN merchants m ON m.id = u.merchant_id
         LEFT JOIN listings l ON l.id = u.listing_id
         LEFT JOIN channels c ON c.id = l.channel_id
         LEFT JOIN base_models b ON b.id = u.base_model_id
         LEFT JOIN base_model_time_prices tp ON tp.id = u.time_price_id ",
            $join,
            " WHERE ",
            $scope,
            " AND ($2::int IS NULL OR u.created_at >= now() - make_interval(hours => $2))
           AND ($3::text IS NULL
                OR ($3 = 'ok' AND u.status_code BETWEEN 200 AND 299)
                OR ($3 = 'error' AND u.status_code >= 400)
                OR ($3 = '4xx' AND u.status_code BETWEEN 400 AND 499)
                OR ($3 = '5xx' AND u.status_code >= 500))
           AND ($4::uuid IS NULL OR u.api_key_id = $4)
           AND ($5::text IS NULL OR u.base_model_id = $5)
           AND ($6::text IS NULL OR u.protocol = $6)
           AND ($7::text IS NULL
                OR u.request_id ILIKE $7 ESCAPE '\\'
                OR u.base_model_id ILIKE $7 ESCAPE '\\'
                OR m.slug ILIKE $7 ESCAPE '\\'
                OR u.error_message ILIKE $7 ESCAPE '\\' ",
            $search,
            ") "
        )
    };
}

macro_rules! cache_saved {
    () => {
        "CASE WHEN u.status_code BETWEEN 200 AND 299
                   AND u.cache_read_tokens > 0
                   AND u.input_price_micros IS NOT NULL
                   AND u.cache_read_price_micros IS NOT NULL
              THEN GREATEST(0, round(
                   u.cache_read_tokens::numeric
                   * (u.input_price_micros - u.cache_read_price_micros)
                   * COALESCE(u.long_context_input_bps, 10000)
                   * COALESCE(u.time_input_bps, 10000)
                   * u.multiplier_bps
                   / 1000000000000000000))::bigint
         END"
    };
}

macro_rules! usage_columns {
    () => {
        concat!(
            "u.id, u.request_id, u.api_key_id, k.name AS api_key_name,
            k.key_prefix AS api_key_prefix, m.name AS merchant_name, m.slug AS merchant_slug,
            c.name AS channel_name, u.base_model_id, b.vendor, u.protocol, u.stream,
            u.prompt_tokens, u.completion_tokens, u.cache_read_tokens,
            u.cache_write_5m_tokens, u.cache_write_1h_tokens, u.multiplier_bps, u.long_context,
            tp.name AS time_price_name, u.input_price_micros, u.output_price_micros,
            u.cache_read_price_micros, u.cache_write_5m_price_micros,
            u.cache_write_1h_price_micros, u.long_context_input_bps, u.long_context_output_bps,
            u.time_input_bps, u.time_output_bps, u.image_count, u.image_size,
            u.image_price_micros, u.search_count, u.search_price_micros, u.search_kind, u.cost_micros, ",
            cache_saved!(),
            " AS cache_saved_micros, u.status_code, u.error_message, u.ttft_ms, u.latency_ms,
            host(u.client_ip) AS client_ip,
            (EXTRACT(EPOCH FROM u.created_at) * 1000)::bigint AS created_at_ms"
        )
    };
}

macro_rules! summary_columns {
    () => {
        concat!(
            "count(*) AS total,
            count(*) FILTER (WHERE u.status_code BETWEEN 200 AND 299) AS ok_count,
            count(*) FILTER (WHERE u.status_code >= 400) AS error_count,
            COALESCE(sum(u.cost_micros), 0)::bigint AS cost_micros,
            COALESCE(sum(",
            cache_saved!(),
            "), 0)::bigint AS cache_saved_micros,
            COALESCE(sum(u.prompt_tokens::bigint + u.cache_read_tokens
                         + u.cache_write_5m_tokens + u.cache_write_1h_tokens), 0)::bigint
                AS input_tokens,
            COALESCE(sum(u.completion_tokens::bigint), 0)::bigint AS output_tokens,
            COALESCE(sum(u.cache_read_tokens::bigint), 0)::bigint AS cache_read_tokens,
            round(avg(u.ttft_ms))::bigint AS avg_ttft_ms,
            round(avg(u.latency_ms))::bigint AS avg_latency_ms"
        )
    };
}

pub mod admin;
pub mod merchant;

#[derive(Deserialize)]
pub struct UsageParams {
    range: Option<String>,
    status: Option<String>,
    api_key_id: Option<String>,
    model: Option<String>,
    protocol: Option<String>,
    q: Option<String>,
    cursor: Option<String>,
    page: Option<i64>,
    limit: Option<i64>,
}

struct UsageFilter {
    hours: Option<i32>,
    status: Option<&'static str>,
    api_key_id: Option<Uuid>,
    model: Option<String>,
    protocol: Option<&'static str>,
    pattern: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct UsageLogView {
    id: i64,
    request_id: String,
    api_key_id: Option<Uuid>,
    api_key_name: Option<String>,
    api_key_prefix: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    merchant_name: Option<String>,
    merchant_slug: Option<String>,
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
    cache_saved_micros: Option<i64>,
    status_code: i32,
    error_message: Option<String>,
    ttft_ms: Option<i32>,
    latency_ms: Option<i32>,
    client_ip: Option<String>,
    created_at_ms: i64,
}

#[derive(Serialize)]
pub struct UsagePage<T> {
    items: Vec<T>,
    total: i64,
    next_cursor: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct UsageSummary {
    total: i64,
    ok_count: i64,
    error_count: i64,
    cost_micros: i64,
    cache_saved_micros: i64,
    input_tokens: i64,
    output_tokens: i64,
    cache_read_tokens: i64,
    avg_ttft_ms: Option<i64>,
    avg_latency_ms: Option<i64>,
}

#[derive(Serialize)]
pub struct ProtocolList {
    items: Vec<String>,
}

pub async fn protocols(
    State(state): State<AppState>,
    _current: CurrentUser,
) -> Result<ApiResponse<ProtocolList>, ApiError> {
    let items: Vec<String> =
        sqlx::query_scalar("SELECT DISTINCT protocol FROM channels ORDER BY protocol")
            .fetch_all(&state.db)
            .await
            .map_err(internal("list usage protocols"))?;
    Ok(ApiResponse::ok(ProtocolList { items }))
}

pub async fn list_logs(
    State(state): State<AppState>,
    current: CurrentUser,
    params: Result<Query<UsageParams>, QueryRejection>,
) -> Result<ApiResponse<UsagePage<UsageLogView>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let cursor = parse_cursor(params.cursor.clone())?;
    let limit = page_size(params.limit)?;
    let offset = crate::paging::offset(params.page, limit)?;
    let filter = parse_filter(params)?;

    let total: i64 = sqlx::query_scalar(concat!("SELECT count(*) ", usage_from!()))
        .bind(current.user_id)
        .bind(filter.hours)
        .bind(filter.status)
        .bind(filter.api_key_id)
        .bind(filter.model.as_deref())
        .bind(filter.protocol)
        .bind(filter.pattern.as_deref())
        .fetch_one(&state.db)
        .await
        .map_err(internal("count usage logs"))?;
    let mut items: Vec<UsageLogView> = sqlx::query_as(concat!(
        "SELECT ",
        usage_columns!(),
        " ",
        usage_from!(),
        "AND ($8::bigint IS NULL OR u.id < $8)
         ORDER BY u.id DESC
         LIMIT $9 OFFSET $10"
    ))
    .bind(current.user_id)
    .bind(filter.hours)
    .bind(filter.status)
    .bind(filter.api_key_id)
    .bind(filter.model.as_deref())
    .bind(filter.protocol)
    .bind(filter.pattern.as_deref())
    .bind(cursor)
    .bind(limit + 1)
    .bind(offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list usage logs"))?;
    let next_cursor = trim_page(&mut items, limit).map(|last| last.id.to_string());
    for item in &mut items {
        item.merchant_name = None;
    }
    Ok(ApiResponse::ok(UsagePage {
        items,
        total,
        next_cursor,
    }))
}

pub async fn summary(
    State(state): State<AppState>,
    current: CurrentUser,
    params: Result<Query<UsageParams>, QueryRejection>,
) -> Result<ApiResponse<UsageSummary>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let filter = parse_filter(params)?;
    let summary: UsageSummary =
        sqlx::query_as(concat!("SELECT ", summary_columns!(), " ", usage_from!()))
            .bind(current.user_id)
            .bind(filter.hours)
            .bind(filter.status)
            .bind(filter.api_key_id)
            .bind(filter.model.as_deref())
            .bind(filter.protocol)
            .bind(filter.pattern.as_deref())
            .fetch_one(&state.db)
            .await
            .map_err(internal("usage summary"))?;
    Ok(ApiResponse::ok(summary))
}

fn parse_filter(params: UsageParams) -> Result<UsageFilter, ApiError> {
    let hours = match non_blank(params.range).as_deref() {
        None | Some("all") => None,
        Some("24h") => Some(24),
        Some("7d") => Some(7 * 24),
        Some("30d") => Some(30 * 24),
        Some(_) => return Err(ApiError::BadRequest),
    };
    let status = match non_blank(params.status).as_deref() {
        None | Some("all") => None,
        Some("ok" | "2xx") => Some("ok"),
        Some("error") => Some("error"),
        Some("4xx") => Some("4xx"),
        Some("5xx") => Some("5xx"),
        Some(_) => return Err(ApiError::BadRequest),
    };
    let api_key_id = non_blank(params.api_key_id)
        .filter(|v| v != "all")
        .map(|raw| Uuid::parse_str(&raw).map_err(|_| ApiError::BadRequest))
        .transpose()?;
    let model = non_blank(params.model).filter(|v| v != "all");
    if model
        .as_ref()
        .is_some_and(|m| m.chars().count() > MAX_MODEL_LEN)
    {
        return Err(ApiError::BadRequest);
    }
    let protocol = match non_blank(params.protocol) {
        None => None,
        Some(v) if v == "all" => None,
        Some(v) => Some(
            PROTOCOLS
                .into_iter()
                .find(|p| *p == v)
                .ok_or(ApiError::BadRequest)?,
        ),
    };
    let q = non_blank(params.q);
    if q.as_ref()
        .is_some_and(|q| q.chars().count() > MAX_QUERY_LEN)
    {
        return Err(ApiError::BadRequest);
    }
    Ok(UsageFilter {
        hours,
        status,
        api_key_id,
        model,
        protocol,
        pattern: q.map(|q| format!("%{}%", escape_like(&q))),
    })
}

fn non_blank(raw: Option<String>) -> Option<String> {
    raw.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

fn parse_cursor(raw: Option<String>) -> Result<Option<i64>, ApiError> {
    non_blank(raw)
        .map(|raw| raw.parse().map_err(|_| ApiError::BadRequest))
        .transpose()
}

fn page_size(raw: Option<i64>) -> Result<i64, ApiError> {
    match raw {
        None => Ok(DEFAULT_PAGE_SIZE),
        Some(n @ 1..=MAX_PAGE_SIZE) => Ok(n),
        Some(_) => Err(ApiError::BadRequest),
    }
}

fn trim_page<T>(items: &mut Vec<T>, limit: i64) -> Option<&T> {
    let limit = usize::try_from(limit).unwrap_or(usize::MAX);
    if items.len() > limit {
        items.truncate(limit);
        items.last()
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params() -> UsageParams {
        UsageParams {
            range: None,
            status: None,
            api_key_id: None,
            model: None,
            protocol: None,
            q: None,
            cursor: None,
            page: None,
            limit: None,
        }
    }

    #[test]
    fn filter_defaults_to_everything() {
        let filter = parse_filter(params()).expect("default filter");
        assert_eq!(filter.hours, None);
        assert_eq!(filter.status, None);
        assert_eq!(filter.api_key_id, None);
        assert_eq!(filter.model, None);
        assert_eq!(filter.protocol, None);
        assert_eq!(filter.pattern, None);
    }

    #[test]
    fn filter_parses_values_and_treats_all_as_none() {
        let id = Uuid::from_u128(0x1234_5678_9abc_def0_1234_5678_9abc_def0);
        let filter = parse_filter(UsageParams {
            range: Some("7d".into()),
            status: Some("error".into()),
            api_key_id: Some(id.to_string()),
            model: Some("all".into()),
            protocol: Some("openai".into()),
            q: Some(" 50%_x ".into()),
            ..params()
        })
        .expect("valid filter");
        assert_eq!(filter.hours, Some(168));
        assert_eq!(filter.status, Some("error"));
        assert_eq!(filter.api_key_id, Some(id));
        assert_eq!(filter.model, None);
        assert_eq!(filter.protocol, Some("openai"));
        assert_eq!(filter.pattern.as_deref(), Some("%50\\%\\_x%"));
    }

    #[test]
    fn filter_maps_status_groups() {
        for (raw, expected) in [
            ("2xx", Some("ok")),
            ("4xx", Some("4xx")),
            ("5xx", Some("5xx")),
            ("all", None),
        ] {
            let filter = parse_filter(UsageParams {
                status: Some(raw.into()),
                ..params()
            })
            .expect("valid status");
            assert_eq!(filter.status, expected);
        }
    }

    #[test]
    fn filter_rejects_unknown_values() {
        for bad in [
            UsageParams {
                range: Some("1y".into()),
                ..params()
            },
            UsageParams {
                status: Some("3xx".into()),
                ..params()
            },
            UsageParams {
                api_key_id: Some("not-a-uuid".into()),
                ..params()
            },
            UsageParams {
                protocol: Some("azure".into()),
                ..params()
            },
            UsageParams {
                q: Some("x".repeat(MAX_QUERY_LEN + 1)),
                ..params()
            },
        ] {
            assert!(parse_filter(bad).is_err());
        }
    }
}
