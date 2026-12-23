use axum::extract::{Query, State, rejection::QueryRejection};
use serde::{Deserialize, Serialize};

use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

pub(crate) const STATS_TIMEZONE: &str = "Asia/Shanghai";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Range {
    Today,
    Week,
    Month,
}

impl Range {
    fn parse(raw: Option<&str>) -> Option<Self> {
        match raw.map(str::trim).unwrap_or("today") {
            "" | "today" => Some(Self::Today),
            "7d" => Some(Self::Week),
            "30d" => Some(Self::Month),
            _ => None,
        }
    }

    fn key(self) -> &'static str {
        match self {
            Self::Today => "today",
            Self::Week => "7d",
            Self::Month => "30d",
        }
    }

    fn span_days(self) -> i32 {
        match self {
            Self::Today => 1,
            Self::Week => 7,
            Self::Month => 30,
        }
    }

    fn buckets(self) -> i32 {
        match self {
            Self::Today => 24,
            Self::Week => 7,
            Self::Month => 30,
        }
    }

    fn step(self) -> &'static str {
        match self {
            Self::Today => "1 hour",
            Self::Week | Self::Month => "1 day",
        }
    }

    fn label_format(self) -> &'static str {
        match self {
            Self::Today => "HH24:00",
            Self::Week | Self::Month => "MM-DD",
        }
    }
}

macro_rules! window {
    () => {
        "WITH b AS (
            SELECT (date_trunc('day', now() AT TIME ZONE $1) - make_interval(days => $2 - 1))
                       AT TIME ZONE $1 AS start_at,
                   make_interval(days => $2) AS span
         ) "
    };
}

#[derive(Deserialize)]
pub struct OverviewParams {
    range: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct OverviewTotals {
    gmv_micros: i64,
    fee_micros: i64,
    earning_micros: i64,
    requests: i64,
    error_requests: i64,
    tokens: i64,
    prompt_tokens: i64,
    cache_read_tokens: i64,
    prev_gmv_micros: i64,
    prev_fee_micros: i64,
    prev_requests: i64,
    prev_tokens: i64,
    start_at_ms: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct OverviewPoint {
    label: String,
    start_at_ms: i64,
    gmv_micros: i64,
    fee_micros: i64,
    earning_micros: i64,
    requests: i64,
    tokens: i64,
}

#[derive(Serialize)]
pub struct OverviewView {
    range: &'static str,
    timezone: &'static str,
    totals: OverviewTotals,
    series: Vec<OverviewPoint>,
}

pub async fn overview(
    State(state): State<AppState>,
    params: Result<Query<OverviewParams>, QueryRejection>,
) -> Result<ApiResponse<OverviewView>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let range = Range::parse(params.range.as_deref()).ok_or(ApiError::BadRequest)?;

    let totals: OverviewTotals = sqlx::query_as(concat!(
        window!(),
        "SELECT
            COALESCE(sum(u.cost_micros) FILTER (WHERE u.created_at >= b.start_at), 0)::bigint
                AS gmv_micros,
            COALESCE(sum(u.platform_fee_micros) FILTER (WHERE u.created_at >= b.start_at), 0)::bigint
                AS fee_micros,
            COALESCE(sum(u.merchant_earning_micros) FILTER (WHERE u.created_at >= b.start_at), 0)::bigint
                AS earning_micros,
            count(u.id) FILTER (WHERE u.created_at >= b.start_at) AS requests,
            count(u.id) FILTER (WHERE u.created_at >= b.start_at
                                  AND (u.status_code < 200 OR u.status_code >= 300))
                AS error_requests,
            COALESCE(sum(u.prompt_tokens::bigint + u.completion_tokens + u.cache_read_tokens
                         + u.cache_write_5m_tokens + u.cache_write_1h_tokens)
                     FILTER (WHERE u.created_at >= b.start_at), 0)::bigint AS tokens,
            COALESCE(sum(u.prompt_tokens::bigint) FILTER (WHERE u.created_at >= b.start_at), 0)::bigint
                AS prompt_tokens,
            COALESCE(sum(u.cache_read_tokens::bigint) FILTER (WHERE u.created_at >= b.start_at), 0)::bigint
                AS cache_read_tokens,
            COALESCE(sum(u.cost_micros) FILTER (WHERE u.created_at < b.start_at), 0)::bigint
                AS prev_gmv_micros,
            COALESCE(sum(u.platform_fee_micros) FILTER (WHERE u.created_at < b.start_at), 0)::bigint
                AS prev_fee_micros,
            count(u.id) FILTER (WHERE u.created_at < b.start_at) AS prev_requests,
            COALESCE(sum(u.prompt_tokens::bigint + u.completion_tokens + u.cache_read_tokens
                         + u.cache_write_5m_tokens + u.cache_write_1h_tokens)
                     FILTER (WHERE u.created_at < b.start_at), 0)::bigint AS prev_tokens,
            (EXTRACT(EPOCH FROM b.start_at) * 1000)::bigint AS start_at_ms
         FROM b
         LEFT JOIN usage_logs u
           ON u.created_at >= b.start_at - b.span
          AND u.created_at <= now()
          AND (u.created_at >= b.start_at OR u.created_at < now() - b.span)
         GROUP BY b.start_at"
    ))
    .bind(STATS_TIMEZONE)
    .bind(range.span_days())
    .fetch_one(&state.db)
    .await
    .map_err(internal("admin overview totals"))?;

    let series: Vec<OverviewPoint> = sqlx::query_as(concat!(
        window!(),
        ", s AS (
            SELECT idx, b.start_at + idx * $4::interval AS bucket_at
            FROM b, generate_series(0, $3 - 1) AS idx
         ),
         agg AS (
            SELECT floor(EXTRACT(EPOCH FROM u.created_at - b.start_at)
                         / EXTRACT(EPOCH FROM $4::interval))::int AS idx,
                COALESCE(sum(u.cost_micros), 0)::bigint AS gmv_micros,
                COALESCE(sum(u.platform_fee_micros), 0)::bigint AS fee_micros,
                COALESCE(sum(u.merchant_earning_micros), 0)::bigint AS earning_micros,
                count(*) AS requests,
                COALESCE(sum(u.prompt_tokens::bigint + u.completion_tokens + u.cache_read_tokens
                             + u.cache_write_5m_tokens + u.cache_write_1h_tokens), 0)::bigint
                    AS tokens
            FROM usage_logs u, b
            WHERE u.created_at >= b.start_at
            GROUP BY 1
         )
         SELECT to_char(s.bucket_at AT TIME ZONE $1, $5) AS label,
            (EXTRACT(EPOCH FROM s.bucket_at) * 1000)::bigint AS start_at_ms,
            COALESCE(agg.gmv_micros, 0)::bigint AS gmv_micros,
            COALESCE(agg.fee_micros, 0)::bigint AS fee_micros,
            COALESCE(agg.earning_micros, 0)::bigint AS earning_micros,
            COALESCE(agg.requests, 0)::bigint AS requests,
            COALESCE(agg.tokens, 0)::bigint AS tokens
         FROM s
         LEFT JOIN agg ON agg.idx = s.idx
         ORDER BY s.idx"
    ))
    .bind(STATS_TIMEZONE)
    .bind(range.span_days())
    .bind(range.buckets())
    .bind(range.step())
    .bind(range.label_format())
    .fetch_all(&state.db)
    .await
    .map_err(internal("admin overview series"))?;

    Ok(ApiResponse::ok(OverviewView {
        range: range.key(),
        timezone: STATS_TIMEZONE,
        totals,
        series,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn range_parses_known_values() {
        assert_eq!(Range::parse(None), Some(Range::Today));
        assert_eq!(Range::parse(Some(" 7d ")), Some(Range::Week));
        assert_eq!(Range::parse(Some("30d")), Some(Range::Month));
        assert_eq!(Range::parse(Some("90d")), None);
    }

    #[test]
    fn buckets_cover_the_window() {
        assert_eq!(Range::Today.buckets(), 24);
        assert_eq!(Range::Week.buckets(), Range::Week.span_days());
        assert_eq!(Range::Month.buckets(), Range::Month.span_days());
    }
}
