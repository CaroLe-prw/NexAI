pub mod link;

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

use super::{
    email,
    login::{self, LoginResult},
    password,
};
use crate::{
    finance::referral,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const STATE_TTL_SECS: u64 = 600;
const TICKET_TTL_SECS: u64 = 120;
const PENDING_TTL_SECS: u64 = 30 * 60;
const LINK_TTL_SECS: u64 = 300;
const HTTP_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_CLIENT_ID_CHARS: usize = 128;
const MAX_SECRET_CHARS: usize = 256;
const MAX_NAME_CHARS: usize = 100;
const MAX_ACCOUNT_NAME_CHARS: usize = 254;
const LINK_STATE_PREFIX: &str = "link:";
const FRONTEND_CALLBACK_PATH: &str = "/auth/oauth/callback";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Provider {
    GitHub,
    Google,
    LinuxDo,
}

impl Provider {
    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "github" => Some(Self::GitHub),
            "google" => Some(Self::Google),
            "linuxdo" => Some(Self::LinuxDo),
            _ => None,
        }
    }

    fn key(self) -> &'static str {
        match self {
            Self::GitHub => "github",
            Self::Google => "google",
            Self::LinuxDo => "linuxdo",
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::GitHub => "GitHub",
            Self::Google => "Google",
            Self::LinuxDo => "Linux.do",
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
            Self::LinuxDo => Endpoints {
                authorize: "https://connect.linux.do/oauth2/authorize",
                token: "https://connect.linux.do/oauth2/token",
                user: "https://connect.linux.do/api/user",
                emails: None,
            },
        }
    }

    fn scope(self) -> &'static str {
        match self {
            Self::GitHub => "read:user user:email",
            Self::Google => "openid email profile",
            Self::LinuxDo => "openid profile",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Intent {
    Login,
    Link(Uuid),
}

impl Intent {
    fn encode(self, provider: Provider) -> String {
        match self {
            Self::Login => provider.key().to_owned(),
            Self::Link(user_id) => format!("{LINK_STATE_PREFIX}{}:{user_id}", provider.key()),
        }
    }

    fn decode(raw: &str, provider: Provider) -> Option<Self> {
        if raw == provider.key() {
            return Some(Self::Login);
        }
        let (key, user_id) = raw.strip_prefix(LINK_STATE_PREFIX)?.split_once(':')?;
        if key != provider.key() {
            return None;
        }
        Uuid::parse_str(user_id).ok().map(Self::Link)
    }
}

pub fn provider_name(key: &str) -> Option<&'static str> {
    Provider::parse(key).map(Provider::name)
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
    account_name: Option<String>,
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
    let url = authorize_url(&state, provider, Intent::Login).await?;
    Ok(Redirect::temporary(url.as_str()).into_response())
}

async fn authorize_url(
    state: &AppState,
    provider: Provider,
    intent: Intent,
) -> Result<Url, ApiError> {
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
        .arg(intent.encode(provider))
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
    if intent != Intent::Login && provider != Provider::LinuxDo {
        url.query_pairs_mut()
            .append_pair("prompt", "select_account");
    }
    Ok(url)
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
    let intent = match consume_state(&state, provider, &params).await {
        Ok(intent) => intent,
        Err(code) => return redirect(&origin, "error", code),
    };
    match finish(&state, provider, intent, &row, &params).await {
        Ok(Outcome::Ticket(ticket)) => redirect(&origin, "ticket", &ticket),
        Ok(Outcome::Pending(token)) => redirect(&origin, "pending", &token),
        Ok(Outcome::Link(token)) => redirect(&origin, "link", &token),
        Err(code) if intent == Intent::Login => redirect(&origin, "error", code),
        Err(code) => redirect(&origin, "link_error", code),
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

enum Outcome {
    Ticket(String),
    Pending(String),
    Link(String),
}

enum Resolution {
    Login(Uuid),
    Pending(PendingSignup),
    Disabled,
}

#[derive(sqlx::FromRow)]
struct AccountRow {
    id: Uuid,
    email: String,
    status: String,
    has_password: bool,
}

#[derive(Serialize, Deserialize)]
struct PendingSignup {
    provider: String,
    provider_user_id: String,
    display_name: Option<String>,
    email: Option<String>,
    user_id: Option<Uuid>,
    #[serde(default)]
    account_name: Option<String>,
}

#[derive(Serialize)]
pub struct PendingView {
    provider_name: &'static str,
    email: Option<String>,
    email_locked: bool,
}

#[derive(Deserialize)]
pub struct CompleteInput {
    ticket: String,
    #[serde(default)]
    email: String,
    #[serde(default)]
    code: String,
    password: String,
    #[serde(default)]
    invite_code: Option<String>,
}

pub async fn pending(
    State(state): State<AppState>,
    payload: Result<Json<ExchangeInput>, JsonRejection>,
) -> Result<ApiResponse<PendingView>, ApiError> {
    let Json(input) = payload?;
    let signup = load_pending(&state, input.ticket.trim()).await?;
    let provider = Provider::parse(&signup.provider).ok_or(ApiError::OAuthPendingInvalid)?;
    Ok(ApiResponse::ok(PendingView {
        provider_name: provider.name(),
        email: signup.email,
        email_locked: signup.user_id.is_some(),
    }))
}

pub async fn complete(
    State(state): State<AppState>,
    payload: Result<Json<CompleteInput>, JsonRejection>,
) -> Result<ApiResponse<LoginResult>, ApiError> {
    let Json(input) = payload?;
    let ticket = input.ticket.trim();
    let signup = load_pending(&state, ticket).await?;
    password::validate(&input.password)?;
    let user_id = match signup.user_id {
        Some(user_id) => {
            let hash = password::hash(input.password).await?;
            let updated = sqlx::query(
                "UPDATE users SET password_hash = $1
                 WHERE id = $2 AND password_hash IS NULL AND status = 'active'",
            )
            .bind(hash)
            .bind(user_id)
            .execute(&state.db)
            .await
            .map_err(internal("set oauth user password"))?;
            if updated.rows_affected() != 1 {
                return Err(ApiError::OAuthPendingInvalid);
            }
            user_id
        }
        None => {
            let email = email::normalize_email(&input.email)?;
            let inviter_id =
                referral::resolve_inviter(&state.db, input.invite_code.as_deref()).await?;
            if signup.email.as_deref() != Some(email.as_str()) {
                email::verify_register_code(&state, &email, &input.code).await?;
            }
            let hash = password::hash(input.password).await?;
            create_user(&state.db, &signup, &email, &hash, inviter_id).await?
        }
    };
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    redis::cmd("DEL")
        .arg(pending_key(ticket))
        .query_async::<()>(&mut conn)
        .await
        .map_err(internal("consume pending oauth signup"))?;
    drop(conn);
    tracing::info!(provider = signup.provider, %user_id, "oauth signup completed");
    Ok(ApiResponse::ok(
        login::establish_session(&state, user_id).await?,
    ))
}

async fn load_pending(state: &AppState, ticket: &str) -> Result<PendingSignup, ApiError> {
    if !is_well_formed(ticket) {
        return Err(ApiError::OAuthPendingInvalid);
    }
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    let raw: Option<String> = redis::cmd("GET")
        .arg(pending_key(ticket))
        .query_async(&mut conn)
        .await
        .map_err(internal("load pending oauth signup"))?;
    raw.and_then(|raw| serde_json::from_str(&raw).ok())
        .ok_or(ApiError::OAuthPendingInvalid)
}

async fn create_user(
    db: &PgPool,
    signup: &PendingSignup,
    email: &str,
    password_hash: &str,
    inviter_id: Option<Uuid>,
) -> Result<Uuid, ApiError> {
    let mut tx = db.begin().await.map_err(internal("begin oauth signup"))?;
    let user_id: Uuid = sqlx::query_scalar(
        "WITH new_user AS (
             INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3)
             ON CONFLICT (lower(email)) DO NOTHING RETURNING id
         ), new_wallet AS (
             INSERT INTO wallets (user_id, kind) SELECT id, 'consumer' FROM new_user
         ), new_referral AS (
             INSERT INTO referrals (invitee_id, inviter_id)
             SELECT id, $4 FROM new_user WHERE $4::uuid IS NOT NULL
         )
         SELECT id FROM new_user",
    )
    .bind(email)
    .bind(signup.display_name.as_deref())
    .bind(password_hash)
    .bind(inviter_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("create oauth user"))?
    .ok_or(ApiError::EmailTaken)?;
    let linked = sqlx::query(
        "INSERT INTO oauth_accounts (user_id, provider, provider_user_id, account_name)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (provider, provider_user_id) DO NOTHING",
    )
    .bind(user_id)
    .bind(&signup.provider)
    .bind(&signup.provider_user_id)
    .bind(signup.account_name.as_deref())
    .execute(&mut *tx)
    .await
    .map_err(internal("link oauth account"))?;
    if linked.rows_affected() != 1 {
        return Err(ApiError::OAuthPendingInvalid);
    }
    tx.commit().await.map_err(internal("commit oauth signup"))?;
    Ok(user_id)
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
    let redirect_url = validate_redirect(&input.redirect_url, provider)?;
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

async fn consume_state(
    state: &AppState,
    provider: Provider,
    params: &CallbackParams,
) -> Result<Intent, &'static str> {
    let Some(state_token) = params.state.as_deref() else {
        return Err(if params.error.is_some() {
            "cancelled"
        } else {
            "invalid_request"
        });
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
    stored
        .and_then(|raw| Intent::decode(&raw, provider))
        .ok_or("invalid_state")
}

async fn finish(
    state: &AppState,
    provider: Provider,
    intent: Intent,
    row: &ProviderRow,
    params: &CallbackParams,
) -> Result<Outcome, &'static str> {
    if params.error.is_some() {
        return Err("cancelled");
    }
    let code = params.code.as_deref().ok_or("invalid_request")?;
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
    let token = random_token();
    if let Intent::Link(user_id) = intent {
        let link = link::PendingLink::new(user_id, provider, identity);
        store_ticket(
            state,
            link::link_key(&token),
            to_json(&link)?,
            LINK_TTL_SECS,
        )
        .await?;
        return Ok(Outcome::Link(token));
    }
    let resolution = resolve_user(&state.db, provider, &identity)
        .await
        .map_err(|error| {
            tracing::error!(%error, "resolve oauth user");
            "internal"
        })?;
    let (key, value, ttl, outcome) = match resolution {
        Resolution::Disabled => return Err("account_disabled"),
        Resolution::Login(user_id) => {
            tracing::info!(provider = provider.key(), %user_id, "oauth login succeeded");
            (
                ticket_key(&token),
                user_id.to_string(),
                TICKET_TTL_SECS,
                Outcome::Ticket(token),
            )
        }
        Resolution::Pending(pending) => (
            pending_key(&token),
            to_json(&pending)?,
            PENDING_TTL_SECS,
            Outcome::Pending(token),
        ),
    };
    store_ticket(state, key, value, ttl).await?;
    Ok(outcome)
}

fn to_json<T: Serialize>(value: &T) -> Result<String, &'static str> {
    serde_json::to_string(value).map_err(|error| {
        tracing::error!(%error, "serialize oauth ticket");
        "internal"
    })
}

async fn store_ticket(
    state: &AppState,
    key: String,
    value: String,
    ttl: u64,
) -> Result<(), &'static str> {
    let mut conn = state.redis.get().await.map_err(|error| {
        tracing::error!(%error, "redis pool");
        "internal"
    })?;
    redis::cmd("SET")
        .arg(key)
        .arg(value)
        .arg("EX")
        .arg(ttl)
        .query_async::<()>(&mut conn)
        .await
        .map_err(|error| {
            tracing::error!(%error, "store oauth ticket");
            "internal"
        })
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
        Provider::LinuxDo => scalar_text(&body, "id").or_else(|| scalar_text(&body, "sub"))?,
    };
    if id.is_empty() || id.len() > 128 {
        return None;
    }
    let name = ["name", "login", "username"]
        .iter()
        .filter_map(|key| body.get(*key).and_then(Value::as_str))
        .map(str::trim)
        .find(|name| !name.is_empty())
        .map(|name| name.chars().take(MAX_NAME_CHARS).collect::<String>());
    let (email, email_verified) = match provider {
        Provider::LinuxDo => (None, false),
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
    let account_name = match provider {
        Provider::GitHub => body.get("login").and_then(Value::as_str).map(str::to_owned),
        Provider::Google => email.clone(),
        Provider::LinuxDo => body
            .get("username")
            .or_else(|| body.get("login"))
            .and_then(Value::as_str)
            .map(str::to_owned),
    }
    .filter(|name| !name.is_empty())
    .map(|name| name.chars().take(MAX_ACCOUNT_NAME_CHARS).collect());
    Some(Identity {
        id,
        account_name,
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
) -> Result<Resolution, sqlx::Error> {
    let linked: Option<AccountRow> = sqlx::query_as(
        "SELECT u.id, u.email, u.status, u.password_hash IS NOT NULL AS has_password
         FROM oauth_accounts a JOIN users u ON u.id = a.user_id
         WHERE a.provider = $1 AND a.provider_user_id = $2",
    )
    .bind(provider.key())
    .bind(&identity.id)
    .fetch_optional(db)
    .await?;
    if let Some(account) = linked {
        sqlx::query(
            "UPDATE oauth_accounts SET account_name = $3
             WHERE provider = $1 AND provider_user_id = $2 AND account_name IS DISTINCT FROM $3",
        )
        .bind(provider.key())
        .bind(&identity.id)
        .bind(identity.account_name.as_deref())
        .execute(db)
        .await?;
        return Ok(resolve_account(provider, identity, account));
    }

    let email = identity
        .email
        .as_deref()
        .filter(|email| identity.email_verified && is_valid_email(email));
    if let Some(email) = email {
        let owner: Option<AccountRow> = sqlx::query_as(
            "SELECT id, email, status, password_hash IS NOT NULL AS has_password
             FROM users WHERE lower(email) = lower($1)",
        )
        .bind(email)
        .fetch_optional(db)
        .await?;
        if let Some(account) = owner {
            sqlx::query(
                "INSERT INTO oauth_accounts (user_id, provider, provider_user_id, account_name)
                 VALUES ($1, $2, $3, $4) ON CONFLICT (provider, provider_user_id) DO NOTHING",
            )
            .bind(account.id)
            .bind(provider.key())
            .bind(&identity.id)
            .bind(identity.account_name.as_deref())
            .execute(db)
            .await?;
            return Ok(resolve_account(provider, identity, account));
        }
    }
    Ok(Resolution::Pending(PendingSignup {
        provider: provider.key().to_owned(),
        provider_user_id: identity.id.clone(),
        display_name: identity.name.clone(),
        email: email.map(str::to_ascii_lowercase),
        user_id: None,
        account_name: identity.account_name.clone(),
    }))
}

fn resolve_account(provider: Provider, identity: &Identity, account: AccountRow) -> Resolution {
    if account.status != "active" {
        return Resolution::Disabled;
    }
    if account.has_password {
        return Resolution::Login(account.id);
    }
    Resolution::Pending(PendingSignup {
        provider: provider.key().to_owned(),
        provider_user_id: identity.id.clone(),
        display_name: identity.name.clone(),
        email: Some(account.email),
        user_id: Some(account.id),
        account_name: identity.account_name.clone(),
    })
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

fn validate_redirect(raw: &str, provider: Provider) -> Result<String, ApiError> {
    let trimmed = raw.trim();
    let url = Url::parse(trimmed).map_err(|_| ApiError::OAuthProviderInvalid)?;
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let local = matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]");
    let scheme_ok = url.scheme() == "https" || (url.scheme() == "http" && local);
    if !scheme_ok
        || url.host_str().is_none()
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

fn pending_key(token: &str) -> String {
    format!("oauth:pending:{token}")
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
        assert_eq!(Provider::parse("linuxdo"), Some(Provider::LinuxDo));
        assert_eq!(Provider::parse("gitlab"), None);
        assert_eq!(
            Provider::GitHub.callback_path(),
            "/api/auth/oauth/github/callback"
        );
        for provider in [Provider::GitHub, Provider::Google, Provider::LinuxDo] {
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
    fn state_carries_intent_for_one_provider() {
        let user_id = Uuid::from_u128(7);
        for intent in [Intent::Login, Intent::Link(user_id)] {
            let raw = intent.encode(Provider::GitHub);
            assert_eq!(Intent::decode(&raw, Provider::GitHub), Some(intent));
            assert_eq!(Intent::decode(&raw, Provider::Google), None);
        }
        for raw in ["", "link:", "link:github", "link:github:nope", "githubx"] {
            assert_eq!(Intent::decode(raw, Provider::GitHub), None, "{raw}");
        }
    }

    #[test]
    fn redirect_must_be_the_exact_callback_url() {
        let ok = |raw: &str, provider| validate_redirect(raw, provider);
        for raw in [
            "https://site.example/api/auth/oauth/github/callback",
            "https://SITE.example/api/auth/oauth/github/callback",
            "http://localhost:5173/api/auth/oauth/github/callback",
            "http://127.0.0.1:18081/api/auth/oauth/github/callback",
        ] {
            assert_eq!(ok(raw, Provider::GitHub).unwrap(), raw);
        }
        for raw in [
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
    fn plain_http_callbacks_are_local_only() {
        let check = |raw: &str| validate_redirect(raw, Provider::Google);
        assert!(check("http://localhost:5173/api/auth/oauth/google/callback").is_ok());
        assert!(check("https://site.example/api/auth/oauth/google/callback").is_ok());
        assert!(check("http://site.example/api/auth/oauth/google/callback").is_err());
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

    #[tokio::test]
    async fn linuxdo_identity_never_trusts_the_email() {
        let origin = serve(fixed_body(vec![
            (
                "/user",
                "200",
                r#"{"id":7,"sub":"7","username":"neo","name":"","email":"victim@example.com",
                    "email_verified":true,"active":true,"trust_level":0,"silenced":false}"#,
            ),
            ("/oidc", "200", r#"{"sub":"8","login":"trinity"}"#),
            ("/anonymous", "200", r#"{"username":"neo"}"#),
        ]))
        .await;
        let endpoints = |path| Endpoints {
            authorize: "",
            token: "",
            user: leak(format!("{origin}{path}")),
            emails: None,
        };
        let http = reqwest::Client::new();
        let identity = fetch_identity(&http, Provider::LinuxDo, endpoints("/user"), "tok")
            .await
            .unwrap();
        assert_eq!(identity.id, "7");
        assert_eq!(identity.account_name.as_deref(), Some("neo"));
        assert_eq!(identity.name.as_deref(), Some("neo"));
        assert_eq!(identity.email, None);
        assert!(!identity.email_verified);

        let identity = fetch_identity(&http, Provider::LinuxDo, endpoints("/oidc"), "tok")
            .await
            .unwrap();
        assert_eq!(identity.id, "8");
        assert_eq!(identity.account_name.as_deref(), Some("trinity"));

        assert!(
            fetch_identity(&http, Provider::LinuxDo, endpoints("/anonymous"), "tok")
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
