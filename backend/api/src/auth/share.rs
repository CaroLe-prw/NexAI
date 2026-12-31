use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{Request, State, rejection::JsonRejection},
    http::{Method, Uri, header::CONTENT_LENGTH},
    middleware::Next,
    response::Response,
};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    middleware::CurrentUser,
    redact::redact,
    session::{self, ShareLink},
};
use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const ALLOWED_DAYS: [u64; 3] = [1, 7, 30];
const ADMIN_ROLE: &str = "admin";
const DAY_SECS: u64 = 24 * 60 * 60;
const MAX_BODY_BYTES: usize = 64 * 1024 * 1024;
const CATALOG_PATH: &str = "/api/admin/model-catalog";
const CATALOG_LOOKUP_PATH: &str = "/api/admin/model-catalog/lookup";
const PRIVATE_FILTERS: [&str; 3] = ["q", "user_email", "negative_only"];

#[derive(Deserialize)]
pub struct CreateInput {
    days: u64,
}

#[derive(Serialize)]
pub struct CreatedShare {
    token: String,
    expires_at_ms: u64,
}

#[derive(Serialize)]
pub struct ShareStatus {
    active: Option<ShareView>,
}

#[derive(Serialize)]
pub struct ShareView {
    created_at_ms: u64,
    expires_at_ms: u64,
}

impl From<ShareLink> for ShareView {
    fn from(link: ShareLink) -> Self {
        Self {
            created_at_ms: link.created_at * 1000,
            expires_at_ms: link.expires_at * 1000,
        }
    }
}

pub async fn status(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<ShareStatus>, ApiError> {
    let link = session::load_share(&state.redis, current.user_id).await?;
    Ok(ApiResponse::ok(ShareStatus {
        active: link.map(ShareView::from),
    }))
}

pub async fn create(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<CreateInput>, JsonRejection>,
) -> Result<ApiResponse<CreatedShare>, ApiError> {
    let Json(input) = payload?;
    if !ALLOWED_DAYS.contains(&input.days) {
        return Err(ApiError::BadRequest);
    }
    let (token, link) = session::create_share(
        &state.redis,
        current.user_id,
        ADMIN_ROLE,
        input.days * DAY_SECS,
    )
    .await?;
    tracing::info!(user_id = %current.user_id, days = input.days, "read-only share link created");
    Ok(ApiResponse::created(CreatedShare {
        token,
        expires_at_ms: link.expires_at * 1000,
    }))
}

pub async fn revoke(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<ShareStatus>, ApiError> {
    session::revoke_share(&state.redis, current.user_id).await?;
    Ok(ApiResponse::ok(ShareStatus { active: None }))
}

pub async fn serve_read_only(mut request: Request, next: Next) -> Result<Response, ApiError> {
    let path = request.uri().path();
    let allowed = matches!(*request.method(), Method::GET | Method::HEAD)
        || (request.method() == Method::POST && path == CATALOG_LOOKUP_PATH);
    if !allowed {
        return Err(ApiError::ReadOnlyAccess);
    }
    if !path.starts_with(CATALOG_PATH) {
        let uri = without_private_filters(request.uri())?;
        *request.uri_mut() = uri;
    }
    let (mut parts, body) = next.run(request).await.into_parts();
    let bytes = to_bytes(body, MAX_BODY_BYTES)
        .await
        .map_err(internal("read response for redaction"))?;
    if bytes.is_empty() {
        return Ok(Response::from_parts(parts, Body::empty()));
    }
    let mut value: Value =
        serde_json::from_slice(&bytes).map_err(internal("parse response for redaction"))?;
    if let Some(data) = value.get_mut("data") {
        redact(data);
    }
    let body = serde_json::to_vec(&value).map_err(internal("serialize redacted response"))?;
    parts.headers.remove(CONTENT_LENGTH);
    Ok(Response::from_parts(parts, Body::from(body)))
}

fn without_private_filters(uri: &Uri) -> Result<Uri, ApiError> {
    let Some(query) = uri.query() else {
        return Ok(uri.clone());
    };
    let mut url = Url::parse("http://localhost").map_err(internal("build filter url"))?;
    url.set_query(Some(query));
    let kept: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(key, _)| !PRIVATE_FILTERS.contains(&key.as_ref()))
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();
    url.query_pairs_mut().clear().extend_pairs(kept);
    format!("{}?{}", uri.path(), url.query().unwrap_or_default())
        .parse()
        .map_err(|_| ApiError::BadRequest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_filters_are_dropped_even_when_encoded() {
        for (raw, expected) in [
            ("/api/admin/users", "/api/admin/users"),
            (
                "/api/admin/users?q=a%40b&page=2&role=user",
                "/api/admin/users?page=2&role=user",
            ),
            (
                "/api/admin/users?%71=a&user%5Femail=b&limit=20",
                "/api/admin/users?limit=20",
            ),
        ] {
            let uri = without_private_filters(&raw.parse().unwrap()).unwrap();
            assert_eq!(uri.to_string(), expected);
        }
    }
}
