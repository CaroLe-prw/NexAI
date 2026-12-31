use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
};
use reqwest::Url;
use serde::{Deserialize, Serialize};

use super::template::{self, MailTemplates, TemplateDefaults};
use crate::{
    auth::middleware::CurrentUser,
    language::Language,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_HOST_CHARS: usize = 253;
const MAX_USERNAME_CHARS: usize = 254;
const MAX_PASSWORD_CHARS: usize = 256;
const MAX_FROM_NAME_CHARS: usize = 64;
const MAX_SITE_URL_CHARS: usize = 512;
const MAX_TTL_MINUTES: i32 = 1440;
const MAX_SUBJECT_CHARS: usize = 200;
const MAX_BODY_CHARS: usize = 8000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TlsMode {
    Tls,
    StartTls,
    None,
}

impl TlsMode {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw {
            "tls" => Some(Self::Tls),
            "starttls" => Some(Self::StartTls),
            "none" => Some(Self::None),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Tls => "tls",
            Self::StartTls => "starttls",
            Self::None => "none",
        }
    }
}

#[derive(Debug, Clone)]
pub struct MailConfig {
    pub host: String,
    pub port: u16,
    pub tls_mode: TlsMode,
    pub username: String,
    pub password: String,
    pub from_name: String,
    pub from_address: String,
    pub site_url: String,
    pub code_ttl_minutes: i64,
    pub reset_ttl_minutes: i64,
    templates_zh: MailTemplates,
    templates_en: MailTemplates,
}

impl MailConfig {
    pub fn templates(&self, language: Language) -> &MailTemplates {
        match language {
            Language::Zh => &self.templates_zh,
            Language::En => &self.templates_en,
        }
    }
}

#[derive(Serialize)]
pub struct EmailSettingsView {
    enabled: bool,
    host: Option<String>,
    port: Option<i32>,
    tls_mode: String,
    username: Option<String>,
    password_hint: Option<String>,
    has_password: bool,
    from_name: Option<String>,
    from_address: Option<String>,
    site_url: Option<String>,
    code_ttl_minutes: i32,
    reset_ttl_minutes: i32,
    code_subject: Option<String>,
    code_body: Option<String>,
    reset_subject: Option<String>,
    reset_body: Option<String>,
    code_subject_en: Option<String>,
    code_body_en: Option<String>,
    reset_subject_en: Option<String>,
    reset_body_en: Option<String>,
    defaults: TemplateDefaults,
    updated_at_ms: i64,
}

#[derive(Deserialize)]
pub struct EmailSettingsInput {
    host: String,
    port: i32,
    tls_mode: String,
    username: String,
    password: Option<String>,
    from_name: Option<String>,
    from_address: String,
    site_url: String,
    code_ttl_minutes: i32,
    reset_ttl_minutes: i32,
    code_subject: Option<String>,
    code_body: Option<String>,
    reset_subject: Option<String>,
    reset_body: Option<String>,
    #[serde(default)]
    code_subject_en: Option<String>,
    #[serde(default)]
    code_body_en: Option<String>,
    #[serde(default)]
    reset_subject_en: Option<String>,
    #[serde(default)]
    reset_body_en: Option<String>,
}

#[derive(Deserialize)]
pub struct EnabledInput {
    enabled: bool,
}

#[derive(Deserialize)]
pub struct TestInput {
    to: String,
}

#[derive(sqlx::FromRow)]
struct EmailSettingsRow {
    enabled: bool,
    host: Option<String>,
    port: Option<i32>,
    tls_mode: String,
    username: Option<String>,
    password_ciphertext: Option<Vec<u8>>,
    password_nonce: Option<Vec<u8>>,
    password_hint: Option<String>,
    from_name: Option<String>,
    from_address: Option<String>,
    site_url: Option<String>,
    code_ttl_minutes: i32,
    reset_ttl_minutes: i32,
    code_subject: Option<String>,
    code_body: Option<String>,
    reset_subject: Option<String>,
    reset_body: Option<String>,
    code_subject_en: Option<String>,
    code_body_en: Option<String>,
    reset_subject_en: Option<String>,
    reset_body_en: Option<String>,
    updated_at_ms: i64,
}

const SELECT_SQL: &str = "SELECT enabled, host, port, tls_mode, username, password_ciphertext,
        password_nonce, password_hint, from_name, from_address, site_url,
        code_ttl_minutes, reset_ttl_minutes,
        code_subject, code_body, reset_subject, reset_body,
        code_subject_en, code_body_en, reset_subject_en, reset_body_en,
        (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS updated_at_ms
    FROM email_settings WHERE id = TRUE";

pub async fn admin_get(
    State(state): State<AppState>,
) -> Result<ApiResponse<EmailSettingsView>, ApiError> {
    Ok(ApiResponse::ok(load_view(&state).await?))
}

pub async fn admin_update(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<EmailSettingsInput>, JsonRejection>,
) -> Result<ApiResponse<EmailSettingsView>, ApiError> {
    let Json(input) = payload?;
    let host = input.host.trim().to_owned();
    if host.is_empty()
        || host.chars().count() > MAX_HOST_CHARS
        || host.chars().any(char::is_whitespace)
    {
        return Err(ApiError::EmailSettingsInvalid);
    }
    if !(1..=65535).contains(&input.port) {
        return Err(ApiError::EmailSettingsInvalid);
    }
    let tls_mode = TlsMode::parse(input.tls_mode.trim()).ok_or(ApiError::EmailSettingsInvalid)?;
    let username = input.username.trim().to_owned();
    if username.is_empty() || username.chars().count() > MAX_USERNAME_CHARS {
        return Err(ApiError::EmailSettingsInvalid);
    }
    let from_address = input.from_address.trim().to_ascii_lowercase();
    if !is_valid_email(&from_address) {
        return Err(ApiError::EmailSettingsInvalid);
    }
    let from_name = input.from_name.unwrap_or_default().trim().to_owned();
    if from_name.chars().count() > MAX_FROM_NAME_CHARS {
        return Err(ApiError::EmailSettingsInvalid);
    }
    let site_url = validate_site_url(&input.site_url)?;
    if !(1..=MAX_TTL_MINUTES).contains(&input.code_ttl_minutes)
        || !(1..=MAX_TTL_MINUTES).contains(&input.reset_ttl_minutes)
    {
        return Err(ApiError::EmailSettingsInvalid);
    }
    let password = input
        .password
        .as_deref()
        .map(str::trim)
        .filter(|password| !password.is_empty());
    if let Some(password) = password
        && password.chars().count() > MAX_PASSWORD_CHARS
    {
        return Err(ApiError::EmailSettingsInvalid);
    }
    let has_existing: bool = sqlx::query_scalar(
        "SELECT password_ciphertext IS NOT NULL FROM email_settings WHERE id = TRUE",
    )
    .fetch_one(&state.db)
    .await
    .map_err(internal("load email settings secret"))?;
    let sealed = match password {
        Some(password) => Some(
            state
                .cipher
                .encrypt(password.as_bytes())
                .map_err(internal("encrypt smtp password"))?,
        ),
        None if !has_existing => return Err(ApiError::EmailPasswordRequired),
        None => None,
    };
    let hint = password.map(mask_secret);
    let code_subject = normalize_template(input.code_subject, MAX_SUBJECT_CHARS)?;
    let code_body = normalize_template(input.code_body, MAX_BODY_CHARS)?;
    let reset_subject = normalize_template(input.reset_subject, MAX_SUBJECT_CHARS)?;
    let reset_body = normalize_template(input.reset_body, MAX_BODY_CHARS)?;
    let code_subject_en = normalize_template(input.code_subject_en, MAX_SUBJECT_CHARS)?;
    let code_body_en = normalize_template(input.code_body_en, MAX_BODY_CHARS)?;
    let reset_subject_en = normalize_template(input.reset_subject_en, MAX_SUBJECT_CHARS)?;
    let reset_body_en = normalize_template(input.reset_body_en, MAX_BODY_CHARS)?;

    sqlx::query(
        "UPDATE email_settings
         SET host = $1, port = $2, tls_mode = $3, username = $4,
             password_ciphertext = COALESCE($5, password_ciphertext),
             password_nonce = COALESCE($6, password_nonce),
             password_hint = COALESCE($7, password_hint),
             from_name = $8, from_address = $9, site_url = $10,
             code_ttl_minutes = $11, reset_ttl_minutes = $12,
             code_subject = $14, code_body = $15,
             reset_subject = $16, reset_body = $17,
             code_subject_en = $18, code_body_en = $19,
             reset_subject_en = $20, reset_body_en = $21,
             updated_by = $13
         WHERE id = TRUE",
    )
    .bind(&host)
    .bind(input.port)
    .bind(tls_mode.as_str())
    .bind(&username)
    .bind(sealed.as_ref().map(|sealed| &sealed.ciphertext))
    .bind(sealed.as_ref().map(|sealed| &sealed.nonce))
    .bind(hint)
    .bind(&from_name)
    .bind(&from_address)
    .bind(&site_url)
    .bind(input.code_ttl_minutes)
    .bind(input.reset_ttl_minutes)
    .bind(current.user_id)
    .bind(&code_subject)
    .bind(&code_body)
    .bind(&reset_subject)
    .bind(&reset_body)
    .bind(&code_subject_en)
    .bind(&code_body_en)
    .bind(&reset_subject_en)
    .bind(&reset_body_en)
    .execute(&state.db)
    .await
    .map_err(internal("update email settings"))?;
    Ok(ApiResponse::ok(load_view(&state).await?))
}

pub async fn admin_set_enabled(
    State(state): State<AppState>,
    payload: Result<Json<EnabledInput>, JsonRejection>,
) -> Result<ApiResponse<EmailSettingsView>, ApiError> {
    let Json(input) = payload?;
    let row = load_row(&state).await?;
    let configured = is_configured(&row);
    if input.enabled && !configured {
        return Err(ApiError::EmailSettingsInvalid);
    }
    sqlx::query("UPDATE email_settings SET enabled = $1 WHERE id = TRUE")
        .bind(input.enabled)
        .execute(&state.db)
        .await
        .map_err(internal("toggle email settings"))?;
    Ok(ApiResponse::ok(load_view(&state).await?))
}

pub async fn admin_test(
    State(state): State<AppState>,
    payload: Result<Json<TestInput>, JsonRejection>,
) -> Result<ApiResponse<TestSent>, ApiError> {
    let Json(input) = payload?;
    let to = input.to.trim().to_ascii_lowercase();
    if !is_valid_email(&to) {
        return Err(ApiError::InvalidEmail);
    }
    let row = load_row(&state).await?;
    if !is_configured(&row) {
        return Err(ApiError::EmailSettingsInvalid);
    }
    let config = to_mail_config(&state, &row)?;
    let subject = "GoLLM 邮件配置测试";
    let text = "这是一封来自 GoLLM 的测试邮件，收到即表示 SMTP 配置可用。";
    let html = "<p>这是一封来自 GoLLM 的测试邮件，收到即表示 SMTP 配置可用。</p>";
    super::send::send_html(&config, &to, subject, text, html).await?;
    Ok(ApiResponse::ok(TestSent { to }))
}

#[derive(Serialize)]
pub struct TestSent {
    to: String,
}

pub async fn load_active(state: &AppState) -> Result<Option<MailConfig>, ApiError> {
    let row = load_row(state).await?;
    if !row.enabled || !is_configured(&row) {
        return Ok(None);
    }
    Ok(Some(to_mail_config(state, &row)?))
}

pub async fn require_active(state: &AppState) -> Result<MailConfig, ApiError> {
    load_active(state)
        .await?
        .ok_or(ApiError::EmailNotConfigured)
}

async fn load_view(state: &AppState) -> Result<EmailSettingsView, ApiError> {
    let row = load_row(state).await?;
    Ok(EmailSettingsView {
        enabled: row.enabled,
        host: row.host,
        port: row.port,
        tls_mode: row.tls_mode,
        username: row.username,
        password_hint: row.password_hint,
        has_password: row.password_ciphertext.is_some(),
        from_name: row.from_name,
        from_address: row.from_address,
        site_url: row.site_url,
        code_ttl_minutes: row.code_ttl_minutes,
        reset_ttl_minutes: row.reset_ttl_minutes,
        code_subject: row.code_subject,
        code_body: row.code_body,
        reset_subject: row.reset_subject,
        reset_body: row.reset_body,
        code_subject_en: row.code_subject_en,
        code_body_en: row.code_body_en,
        reset_subject_en: row.reset_subject_en,
        reset_body_en: row.reset_body_en,
        defaults: template::defaults(),
        updated_at_ms: row.updated_at_ms,
    })
}

async fn load_row(state: &AppState) -> Result<EmailSettingsRow, ApiError> {
    sqlx::query_as::<_, EmailSettingsRow>(SELECT_SQL)
        .fetch_optional(&state.db)
        .await
        .map_err(internal("load email settings"))?
        .ok_or_else(|| internal("load email settings")("email_settings row missing"))
}

fn is_configured(row: &EmailSettingsRow) -> bool {
    row.host.is_some()
        && row.port.is_some()
        && row.username.is_some()
        && row.password_ciphertext.is_some()
        && row.password_nonce.is_some()
        && row.from_address.is_some()
        && row.site_url.is_some()
}

fn to_mail_config(state: &AppState, row: &EmailSettingsRow) -> Result<MailConfig, ApiError> {
    let ciphertext = row
        .password_ciphertext
        .as_deref()
        .ok_or(ApiError::EmailSettingsInvalid)?;
    let nonce = row
        .password_nonce
        .as_deref()
        .ok_or(ApiError::EmailSettingsInvalid)?;
    let password = state
        .cipher
        .decrypt(ciphertext, nonce)
        .map_err(internal("decrypt smtp password"))?;
    let password = String::from_utf8(password).map_err(internal("decode smtp password"))?;
    let tls_mode = TlsMode::parse(&row.tls_mode).ok_or(ApiError::EmailSettingsInvalid)?;
    Ok(MailConfig {
        host: row.host.clone().ok_or(ApiError::EmailSettingsInvalid)?,
        port: u16::try_from(row.port.ok_or(ApiError::EmailSettingsInvalid)?)
            .map_err(|_| ApiError::EmailSettingsInvalid)?,
        tls_mode,
        username: row.username.clone().ok_or(ApiError::EmailSettingsInvalid)?,
        password,
        from_name: row.from_name.clone().unwrap_or_default(),
        from_address: row
            .from_address
            .clone()
            .ok_or(ApiError::EmailSettingsInvalid)?,
        site_url: row.site_url.clone().ok_or(ApiError::EmailSettingsInvalid)?,
        code_ttl_minutes: i64::from(row.code_ttl_minutes),
        reset_ttl_minutes: i64::from(row.reset_ttl_minutes),
        templates_zh: MailTemplates::from_row(
            Language::Zh,
            row.code_subject.clone(),
            row.code_body.clone(),
            row.reset_subject.clone(),
            row.reset_body.clone(),
        ),
        templates_en: MailTemplates::from_row(
            Language::En,
            row.code_subject_en.clone(),
            row.code_body_en.clone(),
            row.reset_subject_en.clone(),
            row.reset_body_en.clone(),
        ),
    })
}

fn validate_site_url(raw: &str) -> Result<String, ApiError> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() || trimmed.chars().count() > MAX_SITE_URL_CHARS {
        return Err(ApiError::EmailSettingsInvalid);
    }
    let url = Url::parse(trimmed).map_err(|_| ApiError::EmailSettingsInvalid)?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(ApiError::EmailSettingsInvalid);
    }
    Ok(trimmed.to_owned())
}

fn is_valid_email(email: &str) -> bool {
    !email.is_empty()
        && email.len() <= 254
        && email_address::EmailAddress::is_valid(email)
        && !email.contains(['<', '>'])
}

fn normalize_template(value: Option<String>, max_chars: usize) -> Result<Option<String>, ApiError> {
    let Some(value) = value else {
        return Ok(None);
    };
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > max_chars {
        return Err(ApiError::EmailSettingsInvalid);
    }
    Ok(Some(trimmed.to_owned()))
}

fn mask_secret(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() <= 4 {
        return "****".to_owned();
    }
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("****{tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn site_url_requires_http_root() {
        assert_eq!(
            validate_site_url("https://nexai.example.com/").unwrap(),
            "https://nexai.example.com"
        );
        assert_eq!(
            validate_site_url("http://localhost:5173").unwrap(),
            "http://localhost:5173"
        );
        assert_eq!(
            validate_site_url("ftp://example.com").unwrap_err(),
            ApiError::EmailSettingsInvalid
        );
        assert_eq!(
            validate_site_url("https://example.com?a=1").unwrap_err(),
            ApiError::EmailSettingsInvalid
        );
        assert_eq!(
            validate_site_url("https://user:pass@example.com").unwrap_err(),
            ApiError::EmailSettingsInvalid
        );
        assert_eq!(
            validate_site_url("not a url").unwrap_err(),
            ApiError::EmailSettingsInvalid
        );
    }

    #[test]
    fn tls_mode_parses_known_values() {
        assert_eq!(TlsMode::parse("tls"), Some(TlsMode::Tls));
        assert_eq!(TlsMode::parse("starttls"), Some(TlsMode::StartTls));
        assert_eq!(TlsMode::parse("none"), Some(TlsMode::None));
        assert_eq!(TlsMode::parse("ssl"), None);
    }

    #[test]
    fn template_normalization_blank_becomes_none() {
        assert_eq!(normalize_template(None, 10).unwrap(), None);
        assert_eq!(
            normalize_template(Some("   ".to_owned()), 10).unwrap(),
            None
        );
        assert_eq!(
            normalize_template(Some(" hello ".to_owned()), 10).unwrap(),
            Some("hello".to_owned())
        );
        assert_eq!(
            normalize_template(Some("01234567890".to_owned()), 10).unwrap_err(),
            ApiError::EmailSettingsInvalid
        );
    }

    #[test]
    fn mask_keeps_last_four() {
        assert_eq!(mask_secret("abcdefgh"), "****efgh");
        assert_eq!(mask_secret("abc"), "****");
    }
}
