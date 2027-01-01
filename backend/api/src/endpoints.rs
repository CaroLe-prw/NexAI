use std::collections::HashSet;

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
};
use common::PgPool;
use reqwest::Url;
use serde::{Deserialize, Serialize};

use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_ENDPOINTS: usize = 10;
const MAX_NAME_CHARS: usize = 20;
const MAX_URL_LEN: usize = 200;
const ENDPOINTS_LOCK: i64 = 7_301_001;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, sqlx::FromRow)]
pub struct ApiEndpoint {
    name: String,
    url: String,
}

#[derive(Serialize)]
pub struct EndpointList {
    items: Vec<ApiEndpoint>,
}

#[derive(Deserialize)]
pub struct EndpointsInput {
    items: Vec<ApiEndpoint>,
}

pub async fn list(State(state): State<AppState>) -> Result<ApiResponse<EndpointList>, ApiError> {
    Ok(ApiResponse::ok(EndpointList {
        items: load(&state.db).await?,
    }))
}

pub async fn replace(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<EndpointsInput>, JsonRejection>,
) -> Result<ApiResponse<EndpointList>, ApiError> {
    let Json(input) = payload?;
    let items = validate(input.items)?;
    let (names, urls): (Vec<&str>, Vec<&str>) = items
        .iter()
        .map(|item| (item.name.as_str(), item.url.as_str()))
        .unzip();
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin replace api endpoints"))?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(ENDPOINTS_LOCK)
        .execute(&mut *tx)
        .await
        .map_err(internal("lock api endpoints"))?;
    sqlx::query("DELETE FROM api_endpoints")
        .execute(&mut *tx)
        .await
        .map_err(internal("clear api endpoints"))?;
    sqlx::query(
        "INSERT INTO api_endpoints (position, name, url)
         SELECT (v.ord - 1)::smallint, v.name, v.url
         FROM UNNEST($1::text[], $2::text[]) WITH ORDINALITY AS v(name, url, ord)",
    )
    .bind(&names)
    .bind(&urls)
    .execute(&mut *tx)
    .await
    .map_err(internal("insert api endpoints"))?;
    tx.commit()
        .await
        .map_err(internal("commit replace api endpoints"))?;
    tracing::info!(operator = %current.user_id, count = items.len(), "api endpoints updated");
    Ok(ApiResponse::ok(EndpointList { items }))
}

async fn load(db: &PgPool) -> Result<Vec<ApiEndpoint>, ApiError> {
    sqlx::query_as("SELECT name, url FROM api_endpoints ORDER BY position")
        .fetch_all(db)
        .await
        .map_err(internal("list api endpoints"))
}

fn validate(items: Vec<ApiEndpoint>) -> Result<Vec<ApiEndpoint>, ApiError> {
    if items.len() > MAX_ENDPOINTS {
        return Err(ApiError::ApiEndpointsInvalid);
    }
    let mut names = HashSet::new();
    let mut urls = HashSet::new();
    items
        .into_iter()
        .map(|item| {
            let name = item.name.trim();
            let url = normalize_origin(&item.url).ok_or(ApiError::ApiEndpointsInvalid)?;
            let valid = (1..=MAX_NAME_CHARS).contains(&name.chars().count())
                && !name.chars().any(char::is_control)
                && names.insert(name.to_lowercase())
                && urls.insert(url.clone());
            valid
                .then(|| ApiEndpoint {
                    name: name.to_owned(),
                    url,
                })
                .ok_or(ApiError::ApiEndpointsInvalid)
        })
        .collect()
}

fn normalize_origin(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.len() > MAX_URL_LEN {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    let plain = url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path() == "/";
    plain.then(|| url.origin().ascii_serialization())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn endpoint(name: &str, url: &str) -> ApiEndpoint {
        ApiEndpoint {
            name: name.into(),
            url: url.into(),
        }
    }

    #[test]
    fn endpoints_are_normalized_in_order() {
        let items = validate(vec![
            endpoint(" 主线路 ", " https://API.example.com/ "),
            endpoint("香港", "https://hk.example.com:8443"),
        ])
        .unwrap();
        assert_eq!(
            items,
            [
                endpoint("主线路", "https://api.example.com"),
                endpoint("香港", "https://hk.example.com:8443"),
            ]
        );
        assert_eq!(validate(Vec::new()).unwrap(), []);
    }

    #[test]
    fn invalid_endpoints_are_rejected() {
        for url in [
            "",
            "api.example.com",
            "http://api.example.com",
            "https://api.example.com/v1",
            "https://user:pass@api.example.com",
            "https://api.example.com/?a=1",
            "https://api.example.com/#x",
        ] {
            assert_eq!(
                validate(vec![endpoint("a", url)]),
                Err(ApiError::ApiEndpointsInvalid),
                "{url}"
            );
        }
        for items in [
            vec![endpoint(" ", "https://a.com")],
            vec![endpoint(&"名".repeat(21), "https://a.com")],
            vec![
                endpoint("A", "https://a.com"),
                endpoint("a", "https://b.com"),
            ],
            vec![
                endpoint("a", "https://a.com"),
                endpoint("b", "https://A.com/"),
            ],
            (0..11)
                .map(|i| endpoint(&format!("n{i}"), &format!("https://n{i}.com")))
                .collect(),
        ] {
            assert_eq!(validate(items), Err(ApiError::ApiEndpointsInvalid));
        }
    }
}
