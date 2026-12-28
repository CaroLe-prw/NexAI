use std::time::Duration;

use axum::{
    Json,
    extract::{Path, Query, State, rejection::JsonRejection, rejection::QueryRejection},
    http::header,
    response::{IntoResponse, Redirect, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use common::{PgPool, redis};
use rand_core::{OsRng, RngCore};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

use super::login::{self, LoginResult};
use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const STATE_TTL_SECS: u64 = 600;
const TICKET_TTL_SECS: u64 = 120;
const HTTP_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_CLIENT_ID_CHARS: usize = 128;
const MAX_SECRET_CHARS: usize = 256;
const MAX_NAME_CHARS: usize = 100;
const FRONTEND_CALLBACK_PATH: &str = "/auth/oauth/callback";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Provider {
    GitHub,
    Google,
}

impl Provider {
    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "github" => Some(Self::GitHub),
            "google" => Some(Self::Google),
            _ => None,
        }
    }

    fn key(self) -> &'static str {
        match self {
            Self::GitHub => "github",
            Self::Google => "google",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::GitHub => "GitHub",
            Self::Google => "Google",
        }
    }

    fn callback_path(self) -> String {
        format!("/api/auth/oauth/{}/callback", self.key())
    }

    fn urls(self) -> Endpoints {
        match self {
            Self::GitHub => Endpoints {
                authorize: "https://github.com/login/oauth/authorize",
                token: "https://github.com/login/oauth/access_token",
                user: "https://api.github.com/user",
                emails: Some("https://api.github.com/user/emails"),
            },
            Self::Google => Endpoints {
                authorize: "https://accounts.google.com/o/oauth2/v2/auth",
                token: "https://oauth2.googleapis.com/token",
                user: "https://openidconnect.googleapis.com/v1/userinfo",
                emails: None,
            },
        }
    }

    fn scope(self) -> &'static str {
        match self {
            Self::GitHub => "read:user user:email",
            Self::Google => "openid email profile",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Endpoints {
    authorize: &'static str,
    token: &'static str,
    user: &'static str,
    emails: Option<&'static str>,
}

#[derive(sqlx::FromRow)]
struct ProviderRow {
    provider: String,
    enabled: bool,
    client_id: Option<String>,
    secret_ciphertext: Option<Vec<u8>>,
    secret_nonce: Option<Vec<u8>>,
    secret_hint: Option<String>,
    redirect_url: Option<String>,
    updated_at_ms: i64,
}

struct Identity {
    id: String,
    email: Option<String>,
    email_verified: bool,
    name: Option<String>,
}

#[derive(Serialize)]
pub struct PublicProvider {
    provider: &'static str,
    name: &'static str,
}

#[derive(Serialize)]
pub struct PublicProviderList {
    items: Vec<PublicProvider>,
}

#[derive(Serialize)]
pub struct AdminProviderView {
    provider: String,
    name: &'static str,
    enabled: bool,
    client_id: Option<String>,
    secret_hint: Option<String>,
    has_secret: bool,
    redirect_url: Option<String>,
    callback_path: String,
    updated_at_ms: i64,
}

#[derive(Serialize)]
pub struct AdminProviderList {
    items: Vec<AdminProviderView>,
}

#[derive(Deserialize)]
pub struct UpdateInput {
    client_id: String,
    #[serde(default)]
    client_secret: Option<String>,
    redirect_url: String,
}

#[derive(Deserialize)]
pub struct EnabledInput {
    enabled: bool,
}

#[derive(Deserialize)]
pub struct CallbackParams {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

#[derive(Deserialize)]
pub struct ExchangeInput {
    ticket: String,
}

pub async fn public_providers(
    State(state): State<AppState>,
) -> Result<ApiResponse<PublicProviderList>, ApiError> {
    let keys: Vec<String> =
        sqlx::query_scalar("SELECT provider FROM oauth_providers WHERE enabled ORDER BY provider")
            .fetch_all(&state.db)
            .await
            .map_err(internal("list public oauth providers"))?;
    let items = keys
        .iter()
        .filter_map(|key| Provider::parse(key))
        .map(|provider| PublicProvider {
            provider: provider.key(),
            name: provider.name(),
        })
        .collect();
    Ok(ApiResponse::ok(PublicProviderList { items }))
}

pub async fn start(
    State(state): State<AppState>,
    Path(provider): Path<String>,
) -> Result<Response, ApiError> {
    let provider = Provider::parse(&provider).ok_or(ApiError::OAuthProviderNotFound)?;
    let row = load(&state.db, provider).await?;
    if !row.enabled {
        return Err(ApiError::OAuthProviderNotFound);
    }
    let (Some(client_id), Some(redirect_url)) = (row.client_id, row.redirect_url) else {
        return Err(ApiError::OAuthProviderNotFound);
    };
    let token = random_token();
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    redis::cmd("SET")
        .arg(state_key(&token))
        .arg(provider.key())
        .arg("EX")
        .arg(STATE_TTL_SECS)
        .query_async::<()>(&mut conn)
        .await
        .map_err(internal("store oauth state"))?;
    drop(conn);

    let mut url = Url::parse(provider.urls().authorize).map_err(internal("parse authorize url"))?;
    url.query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("redirect_uri", &redirect_url)
        .append_pair("response_type", "code")
        .append_pair("scope", provider.scope())
        .append_pair("state", &token);
    Ok(Redirect::temporary(url.as_str()).into_response())
}

pub async fn callback(
    State(state): State<AppState>,
    Path(provider): Path<String>,
    params: Result<Query<CallbackParams>, QueryRejection>,
) -> Response {
    let Some(provider) = Provider::parse(&provider) else {
        return ApiError::OAuthProviderNotFound.into_response();
    };
    let row = match load(&state.db, provider).await {
        Ok(row) => row,
        Err(error) => return error.into_response(),
    };
    let Some(origin) = row.redirect_url.as_deref().and_then(frontend_origin) else {
        return ApiError::OAuthProviderNotFound.into_response();
    };
    let Query(params) = match params {
        Ok(params) => params,
        Err(_) => return redirect(&origin, "error", "invalid_request"),
    };
    match finish(&state, provider, &row, &params).await {
        Ok(ticket) => redirect(&origin, "ticket", &ticket),
        Err(code) => redirect(&origin, "error", code),
    }
}

pub async fn exchange(
    State(state): State<AppState>,
    payload: Result<Json<ExchangeInput>, JsonRejection>,
) -> Result<ApiResponse<LoginResult>, ApiError> {
    let Json(input) = payload?;
    let ticket = input.ticket.trim();
    if !is_well_formed(ticket) {
        return Err(ApiError::Unauthorized);
    }
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    let raw: Option<String> = redis::cmd("GETDEL")
        .arg(ticket_key(ticket))
        .query_async(&mut conn)
        .await
        .map_err(internal("consume oauth ticket"))?;
    drop(conn);
    let user_id = raw
        .and_then(|raw| Uuid::parse_str(raw.trim()).ok())
        .ok_or(ApiError::Unauthorized)?;
    let result = login::establish_session(&state, user_id).await?;
    Ok(ApiResponse::ok(result))
}

pub async fn admin_list(
    State(state): State<AppState>,
) -> Result<ApiResponse<AdminProviderList>, ApiError> {
    let rows: Vec<ProviderRow> = sqlx::query_as(
        "SELECT provider, enabled, client_id, secret_ciphertext, secret_nonce, secret_hint,
                redirect_url, (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS updated_at_ms
         FROM oauth_providers ORDER BY provider",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("list oauth providers"))?;
    let items = rows
        .into_iter()
        .map(|row| {
            let provider = Provider::parse(&row.provider).unwrap_or(Provider::GitHub);
            AdminProviderView {
                callback_path: provider.callback_path(),
                name: provider.name(),
                provider: row.provider,
                enabled: row.enabled,
                client_id: row.client_id,
                secret_hint: row.secret_hint,
                has_secret: row.secret_ciphertext.is_some(),
                redirect_url: row.redirect_url,
                updated_at_ms: row.updated_at_ms,
            }
        })
        .collect();
    Ok(ApiResponse::ok(AdminProviderList { items }))
}

pub async fn admin_update(
    State(state): State<AppState>,
    Path(provider): Path<String>,
    payload: Result<Json<UpdateInput>, JsonRejection>,
) -> Result<ApiResponse<AdminProviderView>, ApiError> {
    let provider = Provider::parse(&provider).ok_or(ApiError::OAuthProviderNotFound)?;
    let Json(input) = payload?;
    let row = load(&state.db, provider).await?;

    let client_id = input.client_id.trim();
    if client_id.is_empty() || client_id.chars().count() > MAX_CLIENT_ID_CHARS {
        return Err(ApiError::OAuthProviderInvalid);
    }
    let redirect_url = validate_redirect(&input.redirect_url, provider, &allowed_hosts())?;
    let secret = input
        .client_secret
        .as_deref()
        .map(str::trim)
        .filter(|secret| !secret.is_empty());
    if let Some(secret) = secret
        && secret.chars().count() > MAX_SECRET_CHARS
    {
        return Err(ApiError::OAuthProviderInvalid);
    }
    let sealed = match secret {
        Some(secret) => Some(
            state
                .cipher
                .encrypt(secret.as_bytes())
                .map_err(internal("encrypt oauth secret"))?,
        ),
        None if row.secret_ciphertext.is_none() => return Err(ApiError::OAuthSecretRequired),
        None => None,
    };
    let hint = secret.map(mask_secret);

    sqlx::query(
        "UPDATE oauth_providers
         SET client_id = $2, redirect_url = $3,
             secret_ciphertext = COALESCE($4, secret_ciphertext),
             secret_nonce = COALESCE($5, secret_nonce),
             secret_hint = COALESCE($6, secret_hint)
         WHERE provider = $1",
    )
    .bind(provider.key())
    .bind(client_id)
    .bind(&redirect_url)
    .bind(sealed.as_ref().map(|sealed| &sealed.ciphertext))
    .bind(sealed.as_ref().map(|sealed| &sealed.nonce))
    .bind(hint)
    .execute(&state.db)
    .await
    .map_err(internal("update oauth provider"))?;
    Ok(ApiResponse::ok(admin_view(&state, provider).await?))
}

pub async fn admin_set_enabled(
    State(state): State<AppState>,
    Path(provider): Path<String>,
    payload: Result<Json<EnabledInput>, JsonRejection>,
) -> Result<ApiResponse<AdminProviderView>, ApiError> {
    let provider = Provider::parse(&provider).ok_or(ApiError::OAuthProviderNotFound)?;
    let Json(input) = payload?;
    let row = load(&state.db, provider).await?;
    let configured =
        row.client_id.is_some() && row.secret_ciphertext.is_some() && row.redirect_url.is_some();
    if input.enabled && !configured {
        return Err(ApiError::OAuthProviderInvalid);
    }
    sqlx::query("UPDATE oauth_providers SET enabled = $2 WHERE provider = $1")
        .bind(provider.key())
        .bind(input.enabled)
        .execute(&state.db)
        .await
        .map_err(internal("toggle oauth provider"))?;
    Ok(ApiResponse::ok(admin_view(&state, provider).await?))
}

async fn finish(
    state: &AppState,
    provider: Provider,
    row: &ProviderRow,
    params: &CallbackParams,
) -> Result<String, &'static str> {
    if params.error.is_some() {
        return Err("cancelled");
    }
    let (Some(code), Some(state_token)) = (params.code.as_deref(), params.state.as_deref()) else {
        return Err("invalid_request");
    };
    if !is_well_formed(state_token) {
        return Err("invalid_state");
    }
    let mut conn = state.redis.get().await.map_err(|error| {
        tracing::error!(%error, "redis pool");
        "internal"
    })?;
    let stored: Option<String> = redis::cmd("GETDEL")
        .arg(state_key(state_token))
        .query_async(&mut conn)
        .await
        .map_err(|error| {
            tracing::error!(%error, "consume oauth state");
            "internal"
        })?;
    drop(conn);
    if stored.as_deref() != Some(provider.key()) {
        return Err("invalid_state");
    }
    if !row.enabled {
        return Err("provider_disabled");
    }
    let (Some(client_id), Some(redirect_url), Some(ciphertext), Some(nonce)) = (
        row.client_id.as_deref(),
        row.redirect_url.as_deref(),
        row.secret_ciphertext.as_deref(),
        row.secret_nonce.as_deref(),
    ) else {
        return Err("provider_disabled");
    };
    let secret = state
        .cipher
        .decrypt(ciphertext, nonce)
        .ok()
        .and_then(|plain| String::from_utf8(plain).ok())
        .ok_or("provider_disabled")?;
    let endpoints = provider.urls();
    let access_token = exchange_token(
        &state.http,
        endpoints.token,
        client_id,
        &secret,
        code,
        redirect_url,
    )
    .await
    .ok_or("token_exchange_failed")?;
    let identity = fetch_identity(&state.http, provider, endpoints, &access_token)
        .await
        .ok_or("userinfo_failed")?;
    let user_id = resolve_user(&state.db, provider, &identity)
        .await
        .inspect_err(|code| {
            tracing::info!(provider = provider.key(), code, "oauth login rejected")
        })?;
    let status: Option<String> = sqlx::query_scalar("SELECT status FROM users WHERE id = $1")
        .bind(user_id)
        .fetch_optional(&state.db)
        .await
        .map_err(|error| {
            tracing::error!(%error, "load oauth user status");
            "internal"
        })?;
    if status.as_deref() != Some("active") {
        return Err("account_disabled");
    }
    let ticket = random_token();
    let mut conn = state.redis.get().await.map_err(|error| {
        tracing::error!(%error, "redis pool");
        "internal"
    })?;
    redis::cmd("SET")
        .arg(ticket_key(&ticket))
        .arg(user_id.to_string())
        .arg("EX")
        .arg(TICKET_TTL_SECS)
        .query_async::<()>(&mut conn)
        .await
        .map_err(|error| {
            tracing::error!(%error, "store oauth ticket");
            "internal"
        })?;
    tracing::info!(provider = provider.key(), %user_id, "oauth login succeeded");
    Ok(ticket)
}

async fn exchange_token(
    http: &reqwest::Client,
    token_url: &str,
    client_id: &str,
    secret: &str,
    code: &str,
    redirect_url: &str,
) -> Option<String> {
    let form = [
        ("client_id", client_id),
        ("client_secret", secret),
        ("code", code),
        ("redirect_uri", redirect_url),
        ("grant_type", "authorization_code"),
    ];
    let request = http
        .post(token_url)
        .header(header::ACCEPT, "application/json")
        .form(&form);
    let body = send_json(request).await?;
    body.get("access_token")?
        .as_str()
        .filter(|token| !token.is_empty())
        .map(str::to_owned)
}

async fn fetch_identity(
    http: &reqwest::Client,
    provider: Provider,
    endpoints: Endpoints,
    access_token: &str,
) -> Option<Identity> {
    let get = |url: &str| {
        http.get(url)
            .header(header::AUTHORIZATION, format!("Bearer {access_token}"))
            .header(header::ACCEPT, "application/json")
    };
    let body = send_json(get(endpoints.user)).await?;
    let id = match provider {
        Provider::GitHub => scalar_text(&body, "id")?,
        Provider::Google => body.get("sub")?.as_str()?.to_owned(),
    };
    if id.is_empty() || id.len() > 128 {
        return None;
    }
    let name = ["name", "login"]
        .iter()
        .find_map(|key| body.get(*key).and_then(Value::as_str))
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(|name| name.chars().take(MAX_NAME_CHARS).collect::<String>());
    let (email, email_verified) = match provider {
        Provider::Google => (
            body.get("email")
                .and_then(Value::as_str)
                .map(|email| email.trim().to_ascii_lowercase()),
            truthy(body.get("email_verified")),
        ),
        Provider::GitHub => {
            let emails = send_json(get(endpoints.emails?)).await?;
            let verified = emails
                .as_array()?
                .iter()
                .find(|entry| truthy(entry.get("verified")) && truthy(entry.get("primary")));
            let verified = verified.or_else(|| {
                emails
                    .as_array()?
                    .iter()
                    .find(|entry| truthy(entry.get("verified")))
            })?;
            (
                verified
                    .get("email")
                    .and_then(Value::as_str)
                    .map(|email| email.trim().to_ascii_lowercase()),
                true,
            )
        }
    };
    Some(Identity {
        id,
        email,
        email_verified,
        name,
    })
}

async fn send_json(request: reqwest::RequestBuilder) -> Option<Value> {
    let response = tokio::time::timeout(HTTP_TIMEOUT, request.send())
        .await
        .ok()?
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let text = tokio::time::timeout(HTTP_TIMEOUT, response.text())
        .await
        .ok()?
        .ok()?;
    serde_json::from_str(&text).ok()
}

async fn resolve_user(
    db: &PgPool,
    provider: Provider,
    identity: &Identity,
) -> Result<Uuid, &'static str> {
    let mut tx = db.begin().await.map_err(|error| {
        tracing::error!(%error, "begin oauth user resolution");
        "internal"
    })?;
    let existing: Option<Uuid> = sqlx::query_scalar(
        "SELECT user_id FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2",
    )
    .bind(provider.key())
    .bind(&identity.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|error| {
        tracing::error!(%error, "load oauth account");
        "internal"
    })?;
    if let Some(user_id) = existing {
        tx.commit().await.map_err(|error| {
            tracing::error!(%error, "commit oauth user resolution");
            "internal"
        })?;
        return Ok(user_id);
    }

    let Some(email) = identity
        .email
        .as_deref()
        .filter(|email| is_valid_email(email))
    else {
        return Err("email_missing");
    };
    if !identity.email_verified {
        return Err("email_unverified");
    }
    let created: Option<Uuid> = sqlx::query_scalar(
        "WITH new_user AS (
             INSERT INTO users (email, display_name) VALUES ($1, $2)
             ON CONFLICT (lower(email)) DO NOTHING RETURNING id
         ), new_wallet AS (
             INSERT INTO wallets (user_id, kind) SELECT id, 'consumer' FROM new_user
         )
         SELECT id FROM new_user",
    )
    .bind(email)
    .bind(identity.name.as_deref())
    .fetch_optional(&mut *tx)
    .await
    .map_err(|error| {
        tracing::error!(%error, "create oauth user");
        "internal"
    })?;
    let candidate = match created {
        Some(user_id) => user_id,
        None => sqlx::query_scalar("SELECT id FROM users WHERE lower(email) = $1")
            .bind(email)
            .fetch_one(&mut *tx)
            .await
            .map_err(|error| {
                tracing::error!(%error, "load user by email");
                "internal"
            })?,
    };
    sqlx::query(
        "INSERT INTO oauth_accounts (user_id, provider, provider_user_id) VALUES ($1, $2, $3)
         ON CONFLICT (provider, provider_user_id) DO NOTHING",
    )
    .bind(candidate)
    .bind(provider.key())
    .bind(&identity.id)
    .execute(&mut *tx)
    .await
    .map_err(|error| {
        tracing::error!(%error, "bind oauth account");
        "internal"
    })?;
    let bound: Uuid = sqlx::query_scalar(
        "SELECT user_id FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2",
    )
    .bind(provider.key())
    .bind(&identity.id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|error| {
        tracing::error!(%error, "load bound oauth account");
        "internal"
    })?;
    tx.commit().await.map_err(|error| {
        tracing::error!(%error, "commit oauth user resolution");
        "internal"
    })?;
    Ok(bound)
}

async fn load(db: &PgPool, provider: Provider) -> Result<ProviderRow, ApiError> {
    sqlx::query_as(
        "SELECT provider, enabled, client_id, secret_ciphertext, secret_nonce, secret_hint,
                redirect_url, (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS updated_at_ms
         FROM oauth_providers WHERE provider = $1",
    )
    .bind(provider.key())
    .fetch_optional(db)
    .await
    .map_err(internal("load oauth provider"))?
    .ok_or(ApiError::OAuthProviderNotFound)
}

async fn admin_view(state: &AppState, provider: Provider) -> Result<AdminProviderView, ApiError> {
    let row = load(&state.db, provider).await?;
    Ok(AdminProviderView {
        callback_path: provider.callback_path(),
        name: provider.name(),
        provider: row.provider,
        enabled: row.enabled,
        client_id: row.client_id,
        secret_hint: row.secret_hint,
        has_secret: row.secret_ciphertext.is_some(),
        redirect_url: row.redirect_url,
        updated_at_ms: row.updated_at_ms,
    })
}

fn validate_redirect(
    raw: &str,
    provider: Provider,
    allowed_hosts: &[String],
) -> Result<String, ApiError> {
    let trimmed = raw.trim();
    let url = Url::parse(trimmed).map_err(|_| ApiError::OAuthProviderInvalid)?;
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let local = matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]");
    let scheme_ok = url.scheme() == "https" || (url.scheme() == "http" && local);
    let host_ok = local || allowed_hosts.iter().any(|allowed| allowed == &host);
    if !scheme_ok
        || url.host_str().is_none()
        || !host_ok
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != provider.callback_path()
    {
        return Err(ApiError::OAuthProviderInvalid);
    }
    Ok(trimmed.to_owned())
}

/// 允许作为回调地址的域名。未配置 OAUTH_ALLOWED_HOSTS 时只允许本机地址，
/// 这样线上不会误把授权码回调到别人的域名。
pub fn allowed_hosts() -> Vec<String> {
    allowed_hosts_from(&std::env::var("OAUTH_ALLOWED_HOSTS").unwrap_or_default())
}

fn allowed_hosts_from(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(|host| {
            host.trim()
                .trim_start_matches('[')
                .trim_end_matches(']')
                .to_ascii_lowercase()
        })
        .filter(|host| !host.is_empty())
        .collect()
}

fn frontend_origin(redirect_url: &str) -> Option<String> {
    let url = Url::parse(redirect_url).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.origin().ascii_serialization())
}

fn redirect(origin: &str, key: &str, value: &str) -> Response {
    Redirect::temporary(&format!("{origin}{FRONTEND_CALLBACK_PATH}?{key}={value}")).into_response()
}

fn state_key(token: &str) -> String {
    format!("oauth:state:{token}")
}

fn ticket_key(token: &str) -> String {
    format!("oauth:ticket:{token}")
}

fn random_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

fn is_well_formed(token: &str) -> bool {
    token.len() == 43
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn scalar_text(value: &Value, key: &str) -> Option<String> {
    match value.get(key)? {
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

fn truthy(value: Option<&Value>) -> bool {
    match value {
        Some(Value::Bool(flag)) => *flag,
        Some(Value::String(text)) => text == "true",
        _ => false,
    }
}

fn is_valid_email(email: &str) -> bool {
    !email.is_empty()
        && email.len() <= 254
        && email_address::EmailAddress::is_valid(email)
        && !email.contains(['<', '>'])
}

fn mask_secret(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() <= 8 {
        return "••••".to_owned();
    }
    let head: String = chars.iter().take(4).collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{head}••••{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn providers_are_known_and_bounded() {
        assert_eq!(Provider::parse("github"), Some(Provider::GitHub));
        assert_eq!(Provider::parse("google"), Some(Provider::Google));
        assert_eq!(Provider::parse("linuxdo"), None);
        assert_eq!(
            Provider::GitHub.callback_path(),
            "/api/auth/oauth/github/callback"
        );
        for provider in [Provider::GitHub, Provider::Google] {
            let endpoints = provider.urls();
            for url in [endpoints.authorize, endpoints.token, endpoints.user] {
                let parsed = Url::parse(url).unwrap();
                assert_eq!(parsed.scheme(), "https");
                assert!(parsed.host_str().is_some());
            }
        }
        let github_emails = Provider::GitHub
            .urls()
            .emails
            .map(|url| Url::parse(url).unwrap());
        assert_eq!(
            github_emails.as_ref().and_then(|url| url.host_str()),
            Some("api.github.com")
        );
        assert_eq!(Provider::Google.urls().emails, None);
    }

    #[test]
    fn redirect_must_be_the_exact_callback_url() {
        let hosts = vec!["site.example".to_owned()];
        let ok = |raw: &str, provider| validate_redirect(raw, provider, &hosts);
        for raw in [
            "https://site.example/api/auth/oauth/github/callback",
            "https://SITE.example/api/auth/oauth/github/callback",
            "http://localhost:5173/api/auth/oauth/github/callback",
            "http://127.0.0.1:18081/api/auth/oauth/github/callback",
        ] {
            assert_eq!(ok(raw, Provider::GitHub).unwrap(), raw);
        }
        for raw in [
            "https://evil.example/api/auth/oauth/github/callback",
            "http://site.example/api/auth/oauth/github/callback",
            "https://site.example/api/auth/oauth/google/callback",
            "https://site.example/api/auth/oauth/github/callback?x=1",
            "https://site.example/api/auth/oauth/github/callback#f",
            "https://user:pw@site.example/api/auth/oauth/github/callback",
            "https://site.example/other",
            "javascript:alert(1)",
            "not a url",
        ] {
            assert!(ok(raw, Provider::GitHub).is_err(), "{raw}");
        }
    }

    #[test]
    fn without_allowed_hosts_only_local_callbacks_pass() {
        let ok = |raw: &str| validate_redirect(raw, Provider::Google, &[]);
        assert!(ok("http://localhost:5173/api/auth/oauth/google/callback").is_ok());
        assert!(ok("https://site.example/api/auth/oauth/google/callback").is_err());
    }

    #[test]
    fn allowed_hosts_parses_a_comma_separated_list() {
        assert!(
            allowed_hosts_from(" a.example , B.example ,, ")
                .iter()
                .eq(&["a.example".to_owned(), "b.example".to_owned()])
        );
        assert!(allowed_hosts_from("").is_empty());
    }

    #[test]
    fn frontend_origin_comes_from_the_redirect_url() {
        assert_eq!(
            frontend_origin("https://site.example/api/auth/oauth/github/callback").as_deref(),
            Some("https://site.example")
        );
        assert_eq!(
            frontend_origin("http://localhost:5173/api/auth/oauth/google/callback").as_deref(),
            Some("http://localhost:5173")
        );
        assert_eq!(frontend_origin("ftp://x/y"), None);
    }

    #[test]
    fn tokens_are_url_safe_and_well_formed() {
        let token = random_token();
        assert!(is_well_formed(&token));
        assert!(!is_well_formed("short"));
        assert!(!is_well_formed(&"a".repeat(44)));
    }

    fn leak(text: String) -> &'static str {
        Box::leak(text.into_boxed_str())
    }

    async fn serve(app: axum::Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        origin
    }

    fn fixed_body(routes: Vec<(&'static str, &'static str, &'static str)>) -> axum::Router {
        axum::Router::new().fallback(move |uri: axum::http::Uri| {
            let routes = routes.clone();
            async move {
                let (status, body) = routes
                    .iter()
                    .find(|(path, _, _)| *path == uri.path())
                    .map(|(_, status, body)| (*status, (*body).to_owned()))
                    .unwrap_or(("404", "not found".to_owned()));
                (
                    axum::http::StatusCode::from_bytes(status.as_bytes()).unwrap(),
                    [(header::CONTENT_TYPE, "application/json")],
                    body,
                )
            }
        })
    }

    #[tokio::test]
    async fn token_exchange_keeps_the_secret_out_of_the_url() {
        let app = axum::Router::new().fallback(|uri: axum::http::Uri, body: String| async move {
            let ok = uri.query().is_none()
                && body.contains("client_id=cid")
                && body.contains("client_secret=secret")
                && body.contains("code=code")
                && body.contains("redirect_uri=")
                && body.contains("grant_type=authorization_code");
            let status = if ok {
                axum::http::StatusCode::OK
            } else {
                axum::http::StatusCode::BAD_REQUEST
            };
            (
                status,
                [(header::CONTENT_TYPE, "application/json")],
                r#"{"access_token":"gho_abc"}"#.to_owned(),
            )
        });
        let origin = serve(app).await;
        let http = reqwest::Client::new();
        let token = exchange_token(
            &http,
            &format!("{origin}/token"),
            "cid",
            "secret",
            "code",
            "https://x/cb",
        )
        .await;
        assert_eq!(token.as_deref(), Some("gho_abc"));

        let denied = serve(fixed_body(vec![("/token", "400", "{}")])).await;
        assert_eq!(
            exchange_token(
                &http,
                &format!("{denied}/token"),
                "cid",
                "secret",
                "code",
                "https://x/cb"
            )
            .await,
            None
        );
        let not_json = serve(fixed_body(vec![("/token", "200", "not json")])).await;
        assert_eq!(
            exchange_token(
                &http,
                &format!("{not_json}/token"),
                "cid",
                "secret",
                "code",
                "https://x/cb"
            )
            .await,
            None
        );
    }

    #[tokio::test]
    async fn github_identity_uses_a_verified_email() {
        let origin = serve(fixed_body(vec![
            (
                "/user",
                "200",
                r#"{"id":42,"login":"carole","name":"Carole"}"#,
            ),
            (
                "/emails",
                "200",
                r#"[{"email":"other@example.com","primary":false,"verified":true},
                    {"email":"carole@example.com","primary":true,"verified":true},
                    {"email":"unverified@example.com","primary":false,"verified":false}]"#,
            ),
            (
                "/unverified",
                "200",
                r#"[{"email":"a@example.com","primary":true,"verified":false}]"#,
            ),
        ]))
        .await;
        let endpoints = Endpoints {
            authorize: "",
            token: "",
            user: leak(format!("{origin}/user")),
            emails: Some(leak(format!("{origin}/emails"))),
        };
        let http = reqwest::Client::new();
        let identity = fetch_identity(&http, Provider::GitHub, endpoints, "tok")
            .await
            .unwrap();
        assert_eq!(identity.id, "42");
        assert_eq!(identity.email.as_deref(), Some("carole@example.com"));
        assert!(identity.email_verified);
        assert_eq!(identity.name.as_deref(), Some("Carole"));

        let unverified = Endpoints {
            emails: Some(leak(format!("{origin}/unverified"))),
            ..endpoints
        };
        assert!(
            fetch_identity(&http, Provider::GitHub, unverified, "tok")
                .await
                .is_none()
        );
    }

    #[tokio::test]
    async fn google_identity_respects_email_verification() {
        let origin = serve(fixed_body(vec![
            (
                "/verified",
                "200",
                r#"{"sub":"1234567890","email":"Carole@Example.com","email_verified":true,"name":"Carole"}"#,
            ),
            (
                "/unverified",
                "200",
                r#"{"sub":"1","email":"a@example.com","email_verified":false}"#,
            ),
            ("/noemail", "200", r#"{"sub":"1"}"#),
            ("/forbidden", "403", "denied"),
        ]))
        .await;
        let endpoints = |path| Endpoints {
            authorize: "",
            token: "",
            user: leak(format!("{origin}{path}")),
            emails: None,
        };
        let http = reqwest::Client::new();
        let identity = fetch_identity(&http, Provider::Google, endpoints("/verified"), "tok")
            .await
            .unwrap();
        assert_eq!(identity.id, "1234567890");
        assert_eq!(identity.email.as_deref(), Some("carole@example.com"));
        assert!(identity.email_verified);

        let identity = fetch_identity(&http, Provider::Google, endpoints("/unverified"), "tok")
            .await
            .unwrap();
        assert!(!identity.email_verified);

        let identity = fetch_identity(&http, Provider::Google, endpoints("/noemail"), "tok")
            .await
            .unwrap();
        assert_eq!(identity.email, None);

        assert!(
            fetch_identity(&http, Provider::Google, endpoints("/forbidden"), "tok")
                .await
                .is_none()
        );
    }

    #[test]
    fn secrets_are_masked_and_fields_parsed() {
        assert_eq!(mask_secret("abcdefghijkl"), "abcd••••ijkl");
        assert_eq!(mask_secret("short"), "••••");
        assert!(truthy(Some(&Value::Bool(true))));
        assert!(truthy(Some(&Value::String("true".into()))));
        assert!(!truthy(Some(&Value::String("false".into()))));
        assert!(!truthy(None));
        assert_eq!(
            scalar_text(&serde_json::json!({"id": 7}), "id").as_deref(),
            Some("7")
        );
        assert!(is_valid_email("carole@example.com"));
        assert!(!is_valid_email(""));
        assert!(!is_valid_email("a<b>@example.com"));
        assert!(!is_valid_email(&format!("{}@example.com", "a".repeat(250))));
    }
}
