use axum::{
    extract::{Query, State, rejection::QueryRejection},
    http::HeaderMap,
};
use serde::{Deserialize, Serialize};

use super::guest;
use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    secure::limit,
    state::AppState,
};

const MAX_IDS: usize = 12;
const SUPERSEDED_GRACE_SECS: f64 = 900.0;

#[derive(Deserialize)]
pub struct DrawingParams {
    ids: String,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Drawing {
    id: i64,
    svg: String,
}

#[derive(Serialize)]
pub struct DrawingList {
    items: Vec<Drawing>,
}

pub async fn list(
    State(state): State<AppState>,
    _current: CurrentUser,
    params: Result<Query<DrawingParams>, QueryRejection>,
) -> Result<ApiResponse<DrawingList>, ApiError> {
    load(&state, parse(params)?).await
}

pub async fn guest_list(
    State(state): State<AppState>,
    headers: HeaderMap,
    params: Result<Query<DrawingParams>, QueryRejection>,
) -> Result<ApiResponse<DrawingList>, ApiError> {
    limit::guest_drawings(&state, &headers).await?;
    let ids = parse(params)?;
    guest::ensure_enabled(&state.db).await?;
    load(&state, ids).await
}

fn parse(params: Result<Query<DrawingParams>, QueryRejection>) -> Result<Vec<i64>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    parse_ids(&params.ids).ok_or(ApiError::BadRequest)
}

fn parse_ids(raw: &str) -> Option<Vec<i64>> {
    let ids: Vec<i64> = raw
        .split(',')
        .map(|id| id.trim().parse().ok())
        .collect::<Option<_>>()?;
    (ids.len() <= MAX_IDS).then_some(ids)
}

async fn load(state: &AppState, ids: Vec<i64>) -> Result<ApiResponse<DrawingList>, ApiError> {
    let items: Vec<Drawing> = sqlx::query_as(
        "SELECT q.id, q.svg
         FROM listing_quality_probes q
         JOIN channels c ON c.id = q.channel_id
         JOIN merchants m ON m.id = c.merchant_id
         WHERE q.id = ANY($1) AND q.kind = 'pelican' AND q.svg IS NOT NULL
           AND m.status = 'approved'
           AND NOT EXISTS (
               SELECT 1 FROM listing_quality_probes newer
               WHERE newer.channel_id = q.channel_id AND newer.kind = 'pelican'
                 AND newer.svg IS NOT NULL AND newer.created_at > q.created_at
                 AND newer.created_at < now() - make_interval(secs => $2)
           )",
    )
    .bind(ids)
    .bind(SUPERSEDED_GRACE_SECS)
    .fetch_all(&state.db)
    .await
    .map_err(internal("load market drawings"))?;
    Ok(ApiResponse::ok(DrawingList { items }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_limited_and_numeric() {
        assert_eq!(parse_ids("1, 2"), Some(vec![1, 2]));
        let many = vec!["1"; MAX_IDS + 1].join(",");
        for bad in ["", "a", "1,", "1;2", &many] {
            assert_eq!(parse_ids(bad), None);
        }
    }
}
