use std::fmt::Write as _;

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use common::redis;
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::{password, session};
use crate::mail::template::escape_html;
use crate::{
    language::Language,
    mail,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const CODE_COOLDOWN_SECS: u64 = 60;
const CODE_DAILY_LIMIT: u64 = 10;
const CODE_MAX_ATTEMPTS: u32 = 5;
const RESET_COOLDOWN_SECS: u64 = 60;
const RESET_DAILY_LIMIT: u64 = 5;
const TOKEN_BYTES: usize = 32;
const TOKEN_LEN: usize = 43;
const DAILY_TTL_SECS: u64 = 24 * 60 * 60;

#[derive(Serialize)]
pub struct AuthFeatures {
    email_enabled: bool,
    password_reset_enabled: bool,
    referral_enabled: bool,
}

pub async fn features(
    State(state): State<AppState>,
) -> Result<ApiResponse<AuthFeatures>, ApiError> {
    let enabled = mail::settings::load_active(&state).await?.is_some();
    Ok(ApiResponse::ok(AuthFeatures {
        email_enabled: enabled,
        password_reset_enabled: enabled,
        referral_enabled: crate::finance::referral::is_enabled(&state.db).await?,
    }))
}

#[derive(Deserialize)]
pub struct EmailOnly {
    email: String,
    #[serde(default)]
    language: Option<String>,
}

impl EmailOnly {
    fn language(&self) -> Language {
        self.language
            .as_deref()
            .and_then(Language::parse)
            .unwrap_or_default()
    }
}

pub async fn send_register_code(
    State(state): State<AppState>,
    payload: Result<Json<EmailOnly>, JsonRejection>,
) -> Result<ApiResponse<Empty>, ApiError> {
    let Json(input) = payload?;
    let config = mail::settings::require_active(&state).await?;
    let email = normalize_email(&input.email)?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE lower(email) = $1)")
            .bind(&email)
            .fetch_one(&state.db)
            .await
            .map_err(internal("check email exists"))?;
    if exists {
        return Err(ApiError::EmailTaken);
    }
    claim_rate_limit(
        &state,
        &format!("email:rl:code:cooldown:{email}"),
        CODE_COOLDOWN_SECS,
        &format!("email:rl:code:daily:{email}"),
        CODE_DAILY_LIMIT,
    )
    .await?;

    let code = generate_code();
    let key = register_code_key(&email);
    let ttl = config.code_ttl_minutes * 60;
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    redis::cmd("SET")
        .arg(&key)
        .arg(format!("{code}:0"))
        .arg("EX")
        .arg(ttl)
        .query_async::<()>(&mut conn)
        .await
        .map_err(internal("store register code"))?;

    let site_name = escape_html(site_name(&config));
    let minutes = config.code_ttl_minutes.to_string();
    let vars = [
        ("site_name", site_name.as_str()),
        ("code", code.as_str()),
        ("minutes", minutes.as_str()),
    ];
    let templates = config.templates(input.language());
    let subject = mail::template::render(&templates.code_subject, &vars);
    let html = mail::template::render(&templates.code_body, &vars);
    let text = mail::template::html_to_text(&html);
    if let Err(error) = mail::send::send_html(&config, &email, &subject, &text, &html).await {
        let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
        let _: Result<i64, _> = redis::cmd("DEL").arg(&key).query_async(&mut conn).await;
        tracing::error!(?error, "send register code failed");
        return Err(ApiError::EmailSendFailed);
    }
    Ok(ApiResponse::ok(Empty {}))
}

pub async fn verify_register_code(
    state: &AppState,
    email: &str,
    code: &str,
) -> Result<(), ApiError> {
    let key = register_code_key(email);
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    let raw: Option<String> = redis::cmd("GET")
        .arg(&key)
        .query_async(&mut conn)
        .await
        .map_err(internal("load register code"))?;
    let Some(raw) = raw else {
        return Err(ApiError::EmailCodeInvalid);
    };
    let Some((expected, attempts)) = raw.split_once(':') else {
        return Err(ApiError::EmailCodeInvalid);
    };
    let attempts: u32 = attempts.parse().unwrap_or(CODE_MAX_ATTEMPTS);
    if attempts >= CODE_MAX_ATTEMPTS {
        let _: Result<i64, _> = redis::cmd("DEL").arg(&key).query_async(&mut conn).await;
        return Err(ApiError::EmailCodeInvalid);
    }
    if expected != code.trim() {
        let _: Result<String, _> = redis::cmd("SET")
            .arg(&key)
            .arg(format!("{expected}:{}", attempts + 1))
            .arg("KEEPTTL")
            .query_async(&mut conn)
            .await;
        return Err(ApiError::EmailCodeInvalid);
    }
    let _: Result<i64, _> = redis::cmd("DEL").arg(&key).query_async(&mut conn).await;
    Ok(())
}

pub async fn forgot(
    State(state): State<AppState>,
    payload: Result<Json<EmailOnly>, JsonRejection>,
) -> Result<ApiResponse<Empty>, ApiError> {
    let Json(input) = payload?;
    let config = mail::settings::require_active(&state).await?;
    let email = normalize_email(&input.email)?;
    claim_rate_limit(
        &state,
        &format!("email:rl:reset:cooldown:{email}"),
        RESET_COOLDOWN_SECS,
        &format!("email:rl:reset:daily:{email}"),
        RESET_DAILY_LIMIT,
    )
    .await?;

    let user: Option<(Uuid, Option<String>)> = sqlx::query_as(
        "SELECT id, language FROM users WHERE lower(email) = $1 AND status = 'active'",
    )
    .bind(&email)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("lookup reset user"))?;
    let Some((user_id, saved_language)) = user else {
        return Ok(ApiResponse::ok(Empty {}));
    };
    let language = saved_language
        .as_deref()
        .and_then(Language::parse)
        .unwrap_or_else(|| input.language());

    let token = random_token();
    let key = reset_key(&token);
    let ttl = config.reset_ttl_minutes * 60;
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    redis::cmd("SET")
        .arg(&key)
        .arg(user_id.to_string())
        .arg("EX")
        .arg(ttl)
        .query_async::<()>(&mut conn)
        .await
        .map_err(internal("store reset token"))?;

    let link = format!("{}/reset-password?token={token}", config.site_url);
    let site_name = escape_html(site_name(&config));
    let minutes = config.reset_ttl_minutes.to_string();
    let vars = [
        ("site_name", site_name.as_str()),
        ("reset_link", link.as_str()),
        ("minutes", minutes.as_str()),
    ];
    let templates = config.templates(language);
    let subject = mail::template::render(&templates.reset_subject, &vars);
    let html = mail::template::render(&templates.reset_body, &vars);
    let text = mail::template::html_to_text(&html);
    if let Err(error) = mail::send::send_html(&config, &email, &subject, &text, &html).await {
        tracing::error!(error = ?error, "send password reset email failed");
        let _: Result<i64, _> = redis::cmd("DEL").arg(&key).query_async(&mut conn).await;
    }
    Ok(ApiResponse::ok(Empty {}))
}

#[derive(Deserialize)]
pub struct ResetInput {
    token: String,
    password: String,
}

pub async fn reset(
    State(state): State<AppState>,
    payload: Result<Json<ResetInput>, JsonRejection>,
) -> Result<ApiResponse<Empty>, ApiError> {
    let Json(input) = payload?;
    password::validate(&input.password)?;
    let token = input.token.trim();
    if !is_well_formed(token) {
        return Err(ApiError::ResetTokenInvalid);
    }
    let key = reset_key(token);
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    let user_id: Option<String> = redis::cmd("GETDEL")
        .arg(&key)
        .query_async(&mut conn)
        .await
        .map_err(internal("consume reset token"))?;
    let user_id = user_id
        .and_then(|raw| Uuid::parse_str(raw.trim()).ok())
        .ok_or(ApiError::ResetTokenInvalid)?;
    let hash = password::hash(input.password).await?;
    let updated =
        sqlx::query("UPDATE users SET password_hash = $1 WHERE id = $2 AND status = 'active'")
            .bind(hash)
            .bind(user_id)
            .execute(&state.db)
            .await
            .map_err(internal("reset password"))?;
    if updated.rows_affected() != 1 {
        return Err(ApiError::ResetTokenInvalid);
    }
    session::revoke_all(&state.redis, user_id).await?;
    Ok(ApiResponse::ok(Empty {}))
}

#[derive(Serialize)]
pub struct Empty {}

async fn claim_rate_limit(
    state: &AppState,
    cooldown_key: &str,
    cooldown_secs: u64,
    daily_key: &str,
    daily_limit: u64,
) -> Result<(), ApiError> {
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    let claimed: Option<String> = redis::cmd("SET")
        .arg(cooldown_key)
        .arg("1")
        .arg("NX")
        .arg("EX")
        .arg(cooldown_secs)
        .query_async(&mut conn)
        .await
        .map_err(internal("claim email cooldown"))?;
    if claimed.is_none() {
        return Err(ApiError::TooManyRequests);
    }
    let count: u64 = redis::cmd("INCR")
        .arg(daily_key)
        .query_async(&mut conn)
        .await
        .map_err(internal("count email daily limit"))?;
    if count == 1 {
        let _: Result<bool, _> = redis::cmd("EXPIRE")
            .arg(daily_key)
            .arg(DAILY_TTL_SECS)
            .query_async(&mut conn)
            .await;
    }
    if count > daily_limit {
        let _: Result<i64, _> = redis::cmd("DEL")
            .arg(cooldown_key)
            .query_async(&mut conn)
            .await;
        return Err(ApiError::TooManyRequests);
    }
    Ok(())
}

fn site_name(config: &mail::settings::MailConfig) -> &str {
    if config.from_name.is_empty() {
        "GoLLM"
    } else {
        &config.from_name
    }
}

pub(super) fn normalize_email(raw: &str) -> Result<String, ApiError> {
    let email = raw.trim().to_ascii_lowercase();
    if email.len() > 254
        || !email_address::EmailAddress::is_valid(&email)
        || email.contains(['<', '>'])
    {
        return Err(ApiError::InvalidEmail);
    }
    Ok(email)
}

fn register_code_key(email: &str) -> String {
    format!("email:code:register:{email}")
}

fn reset_key(token: &str) -> String {
    let digest =
        Sha256::digest(token.as_bytes())
            .iter()
            .fold(String::with_capacity(64), |mut out, byte| {
                let _ = write!(out, "{byte:02x}");
                out
            });
    format!("password:reset:{digest}")
}

fn random_token() -> String {
    let mut bytes = [0u8; TOKEN_BYTES];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

fn is_well_formed(token: &str) -> bool {
    token.len() == TOKEN_LEN
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn generate_code() -> String {
    let value = OsRng.next_u32() % 1_000_000;
    format!("{value:06}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_codes_are_six_digits() {
        for _ in 0..50 {
            let code = generate_code();
            assert_eq!(code.len(), 6);
            assert!(code.bytes().all(|b| b.is_ascii_digit()));
        }
    }

    #[test]
    fn normalize_email_rejects_invalid() {
        assert_eq!(
            normalize_email("  User@Example.COM ").unwrap(),
            "user@example.com"
        );
        assert_eq!(
            normalize_email("bad<email>").unwrap_err(),
            ApiError::InvalidEmail
        );
        assert_eq!(
            normalize_email("no-at").unwrap_err(),
            ApiError::InvalidEmail
        );
    }

    #[test]
    fn reset_key_hashes_token() {
        let token = random_token();
        assert!(is_well_formed(&token));
        let key = reset_key(&token);
        assert!(key.starts_with("password:reset:"));
        assert!(!key.contains(&token));
    }
}
