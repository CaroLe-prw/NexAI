mod cloudflare;
mod crypto;
pub mod limit;

use std::sync::Arc;

use axum::{
    Json,
    body::{Body, to_bytes},
    extract::{Request, State, rejection::JsonRejection},
    http::{
        HeaderMap, HeaderValue, Method, Uri,
        header::{AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE},
    },
    middleware::Next,
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use common::redis;
use serde::{Deserialize, Serialize};

use self::crypto::{Keys, Part};
use crate::{
    api_keys::now_ms,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const HEADER: &str = "x-secure";
const VERSION: &str = "v1";
const HANDSHAKE_PATH: &str = "/api/secure/handshake";
const SESSION_TTL_SECS: u64 = 2 * 60 * 60;
const MAX_CLOCK_SKEW_MS: i64 = 60_000;
const NONCE_TTL_SECS: u64 = 150;
const MAX_REQUEST_BYTES: usize = 10 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 64 * 1024 * 1024;
const MAX_NONCE_LEN: usize = 32;

#[derive(Debug, Clone, Copy)]
pub struct SecurePolicy {
    pub required: bool,
}

#[derive(Deserialize)]
pub struct HandshakeInput {
    key: String,
}

#[derive(Serialize)]
pub struct HandshakeView {
    id: String,
    key: String,
    expires_in: u64,
    server_time_ms: i64,
}

#[derive(Serialize, Deserialize)]
struct StoredKeys {
    ciphertext: String,
    nonce: String,
}

#[derive(Deserialize)]
struct Head {
    #[serde(default)]
    query: String,
    #[serde(default)]
    token: Option<String>,
    has_body: bool,
}

struct Envelope<'a> {
    id: &'a str,
    time_ms: i64,
    time: &'a str,
    nonce: &'a str,
    head: Vec<u8>,
}

impl<'a> Envelope<'a> {
    fn parse(raw: &'a str) -> Option<Self> {
        let mut parts = raw.split('.');
        let (version, id, time, nonce, head) = (
            parts.next()?,
            parts.next()?,
            parts.next()?,
            parts.next()?,
            parts.next()?,
        );
        let well_formed = version == VERSION
            && parts.next().is_none()
            && id.len() == crypto::ID_LEN
            && (1..=MAX_NONCE_LEN).contains(&nonce.len());
        if !well_formed {
            return None;
        }
        Some(Self {
            id,
            time_ms: time.parse().ok()?,
            time,
            nonce,
            head: URL_SAFE_NO_PAD.decode(head).ok()?,
        })
    }
}

pub async fn handshake(
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<HandshakeInput>, JsonRejection>,
) -> Result<ApiResponse<HandshakeView>, ApiError> {
    limit::handshake(&state, &headers).await?;
    let Json(input) = payload?;
    let client_key = URL_SAFE_NO_PAD
        .decode(input.key.trim())
        .map_err(|_| ApiError::BadRequest)?;
    let agreed = crypto::agree(&client_key).ok_or(ApiError::BadRequest)?;
    let sealed = state
        .cipher
        .encrypt(&agreed.keys.to_bytes())
        .map_err(internal("seal secure session"))?;
    let stored = serde_json::to_string(&StoredKeys {
        ciphertext: URL_SAFE_NO_PAD.encode(&sealed.ciphertext),
        nonce: URL_SAFE_NO_PAD.encode(&sealed.nonce),
    })
    .map_err(internal("serialize secure session"))?;
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    redis::cmd("SET")
        .arg(session_key(&agreed.id))
        .arg(stored)
        .arg("EX")
        .arg(SESSION_TTL_SECS)
        .query_async::<()>(&mut conn)
        .await
        .map_err(internal("store secure session"))?;
    Ok(ApiResponse::ok(HandshakeView {
        id: agreed.id,
        key: URL_SAFE_NO_PAD.encode(agreed.server_key),
        expires_in: SESSION_TTL_SECS,
        server_time_ms: now_ms(),
    }))
}

pub async fn protect(
    State((state, policy)): State<(AppState, SecurePolicy)>,
    request: Request,
    next: Next,
) -> Response {
    if is_exempt(request.uri().path()) {
        return next.run(request).await;
    }
    if let Err(error) = limit::ip(&state, request.headers()).await {
        return error.into_response();
    }
    let Some(header) = request.headers().get(HEADER).cloned() else {
        if policy.required {
            return ApiError::SecureRequired.into_response();
        }
        return next.run(request).await;
    };
    serve_encrypted(&state, header, request, next)
        .await
        .unwrap_or_else(IntoResponse::into_response)
}

fn is_exempt(path: &str) -> bool {
    matches!(path, "/api/health" | "/api/ready" | HANDSHAKE_PATH)
        || path.starts_with("/api/payments/")
        || path
            .strip_prefix("/api/auth/oauth/")
            .and_then(|rest| rest.split_once('/'))
            .is_some_and(|(_, action)| matches!(action, "start" | "callback"))
}

async fn serve_encrypted(
    state: &AppState,
    header: HeaderValue,
    request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let envelope = header
        .to_str()
        .ok()
        .and_then(Envelope::parse)
        .ok_or(ApiError::SecureRejected)?;
    if (now_ms() - envelope.time_ms).abs() > MAX_CLOCK_SKEW_MS {
        return Err(ApiError::SecureExpired);
    }
    let keys = load_keys(state, envelope.id)
        .await?
        .ok_or(ApiError::SecureExpired)?;
    let (mut parts, body) = request.into_parts();
    let context = Arc::<str>::from(format!(
        "{VERSION}\n{}\n{}\n{}\n{}",
        parts.method,
        parts.uri.path(),
        envelope.time,
        envelope.nonce
    ));
    let head = keys
        .open(Part::RequestHead, &context, &envelope.head)
        .ok_or(ApiError::SecureRejected)?;
    let head: Head = serde_json::from_slice(&head).map_err(|_| ApiError::SecureRejected)?;
    claim_nonce(state, envelope.id, envelope.nonce).await?;

    let sealed_body = to_bytes(body, MAX_REQUEST_BYTES)
        .await
        .map_err(|_| ApiError::BadRequest)?;
    let body = match (head.has_body, sealed_body.is_empty()) {
        (true, false) => keys
            .open(Part::RequestBody, &context, &sealed_body)
            .ok_or(ApiError::SecureRejected)?,
        (false, true) => Vec::new(),
        _ => return Err(ApiError::SecureRejected),
    };
    parts.uri = with_query(&parts.uri, &head.query)?;
    parts.headers.remove(HEADER);
    parts.headers.remove(CONTENT_LENGTH);
    parts.headers.remove(CONTENT_TYPE);
    parts.headers.remove(AUTHORIZATION);
    if head.has_body {
        parts
            .headers
            .insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    }
    if let Some(token) = head.token.filter(|token| !token.is_empty()) {
        let value = HeaderValue::from_str(&format!("Bearer {token}"))
            .map_err(|_| ApiError::SecureRejected)?;
        parts.headers.insert(AUTHORIZATION, value);
    }
    let is_head = parts.method == Method::HEAD;
    let response = next.run(Request::from_parts(parts, Body::from(body))).await;

    let (mut parts, body) = response.into_parts();
    if is_head {
        return Ok(Response::from_parts(parts, Body::empty()));
    }
    let plain = to_bytes(body, MAX_RESPONSE_BYTES)
        .await
        .map_err(internal("read response for encryption"))?;
    let sealed = keys
        .seal_response(&context, parts.status.as_u16(), &plain)
        .ok_or_else(|| internal("encrypt response")("cipher failure"))?;
    parts.headers.remove(CONTENT_LENGTH);
    parts.headers.insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    parts
        .headers
        .insert(HEADER, HeaderValue::from_static(VERSION));
    Ok(Response::from_parts(parts, Body::from(sealed)))
}

fn with_query(uri: &Uri, query: &str) -> Result<Uri, ApiError> {
    if query.is_empty() {
        uri.path().parse()
    } else {
        format!("{}?{query}", uri.path()).parse()
    }
    .map_err(|_| ApiError::SecureRejected)
}

fn session_key(id: &str) -> String {
    format!("secure:session:{}", crypto::digest(id))
}

async fn load_keys(state: &AppState, id: &str) -> Result<Option<Keys>, ApiError> {
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    let raw: Option<String> = redis::cmd("GET")
        .arg(session_key(id))
        .query_async(&mut conn)
        .await
        .map_err(internal("load secure session"))?;
    drop(conn);
    let keys = raw
        .and_then(|raw| serde_json::from_str::<StoredKeys>(&raw).ok())
        .and_then(|stored| {
            let ciphertext = URL_SAFE_NO_PAD.decode(stored.ciphertext).ok()?;
            let nonce = URL_SAFE_NO_PAD.decode(stored.nonce).ok()?;
            state.cipher.decrypt(&ciphertext, &nonce).ok()
        })
        .and_then(|bytes| Keys::from_bytes(&bytes));
    Ok(keys)
}

async fn claim_nonce(state: &AppState, id: &str, nonce: &str) -> Result<(), ApiError> {
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    let claimed: Option<String> = redis::cmd("SET")
        .arg(format!("secure:nonce:{}:{nonce}", crypto::digest(id)))
        .arg("1")
        .arg("NX")
        .arg("EX")
        .arg(NONCE_TTL_SECS)
        .query_async(&mut conn)
        .await
        .map_err(internal("claim request nonce"))?;
    claimed.map(|_| ()).ok_or(ApiError::SecureRejected)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_external_callers_are_exempt() {
        for path in [
            "/api/health",
            "/api/ready",
            "/api/secure/handshake",
            "/api/payments/epay/notify",
            "/api/auth/oauth/github/start",
            "/api/auth/oauth/linuxdo/callback",
        ] {
            assert!(is_exempt(path), "{path}");
        }
        for path in [
            "/api/auth/login",
            "/api/auth/oauth/providers",
            "/api/auth/oauth/exchange",
            "/api/account/oauth/github/link",
            "/api/market/merchants",
            "/api/admin/users",
        ] {
            assert!(!is_exempt(path), "{path}");
        }
    }

    #[test]
    fn envelopes_must_be_complete() {
        let id = "a".repeat(crypto::ID_LEN);
        assert!(Envelope::parse(&format!("v1.{id}.123.nonce.AAAA")).is_some());
        for raw in [
            format!("v2.{id}.123.nonce.AAAA"),
            "v1.short.123.nonce.AAAA".into(),
            format!("v1.{id}.x.nonce.AAAA"),
            format!("v1.{id}.123..AAAA"),
            format!("v1.{id}.123.nonce"),
            format!("v1.{id}.123.nonce.AAAA.more"),
            format!("v1.{id}.123.{}.AAAA", "n".repeat(MAX_NONCE_LEN + 1)),
        ] {
            assert!(Envelope::parse(&raw).is_none(), "{raw}");
        }
    }

    #[test]
    fn query_replaces_whatever_was_in_the_url() {
        let uri: Uri = "/api/x?a=1".parse().unwrap();
        assert_eq!(with_query(&uri, "").unwrap().to_string(), "/api/x");
        assert_eq!(with_query(&uri, "b=2").unwrap().to_string(), "/api/x?b=2");
        assert!(with_query(&uri, "b= 2").is_err());
    }
}
