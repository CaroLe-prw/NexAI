use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    epay::{self, Gateway, SignKey},
    gmpay,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_NAME_CHARS: usize = 40;
const MAX_URL_LEN: usize = 200;
const MAX_PID_LEN: usize = 64;
const MD5_KEY_LEN: std::ops::RangeInclusive<usize> = 8..=128;
const HMAC_KEY_LEN: std::ops::RangeInclusive<usize> = 8..=256;
const MAX_PEM_LEN: usize = 8_192;
const SIGN_TYPES: [&str; 2] = ["md5", "rsa"];

macro_rules! select_gateways {
    ($tail:literal) => {
        concat!(
            "SELECT g.id, g.name, g.provider, g.variant, g.api_base_url, g.pid, g.sign_type, g.secret_hint,
                g.platform_public_key, g.notify_url, g.return_url, g.is_active,
                (SELECT count(*) FROM payment_methods m WHERE m.gateway_id = g.id) AS method_count,
                (EXTRACT(EPOCH FROM g.updated_at) * 1000)::bigint AS updated_at_ms
             FROM payment_gateways g ",
            $tail
        )
    };
}

#[derive(sqlx::FromRow)]
struct GatewayRow {
    id: Uuid,
    name: String,
    provider: String,
    variant: String,
    api_base_url: String,
    pid: String,
    sign_type: String,
    secret_hint: String,
    platform_public_key: Option<String>,
    notify_url: Option<String>,
    return_url: Option<String>,
    is_active: bool,
    method_count: i64,
    updated_at_ms: i64,
}

#[derive(Serialize)]
pub struct GatewayView {
    id: Uuid,
    name: String,
    provider: String,
    variant: String,
    api_base_url: String,
    pid: String,
    sign_type: String,
    secret_hint: String,
    platform_public_key: Option<String>,
    notify_url: Option<String>,
    return_url: Option<String>,
    is_active: bool,
    method_count: i64,
    updated_at_ms: i64,
}

#[derive(Serialize)]
pub struct GatewayList {
    items: Vec<GatewayView>,
}

#[derive(Serialize)]
pub struct DeletedGateway {
    id: Uuid,
}

#[derive(Deserialize)]
pub struct GatewayInput {
    name: String,
    #[serde(default = "default_variant")]
    variant: String,
    api_base_url: String,
    pid: String,
    sign_type: String,
    #[serde(default)]
    secret: Option<String>,
    #[serde(default)]
    platform_public_key: Option<String>,
    notify_url: String,
    return_url: String,
    is_active: bool,
}

#[derive(Deserialize)]
pub struct ActiveInput {
    is_active: bool,
}

#[derive(Debug)]
struct GatewayFields {
    name: String,
    variant: Variant,
    api_base_url: String,
    pid: String,
    sign_type: String,
    secret: Option<String>,
    platform_public_key: Option<String>,
    notify_url: String,
    return_url: String,
    is_active: bool,
}

struct SealedSecret {
    ciphertext: Vec<u8>,
    nonce: Vec<u8>,
    hint: String,
}

#[derive(sqlx::FromRow)]
struct SecretRow {
    api_base_url: String,
    pid: String,
    sign_type: String,
    secret_ciphertext: Vec<u8>,
    secret_nonce: Vec<u8>,
    platform_public_key: Option<String>,
    notify_url: Option<String>,
    return_url: Option<String>,
    is_active: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Variant {
    Epay,
    Epusdt,
}

impl Variant {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "epay" => Some(Self::Epay),
            "epusdt" => Some(Self::Epusdt),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Epay => "epay",
            Self::Epusdt => "epusdt",
        }
    }

    pub fn accepts_channel(self, channel: &str) -> bool {
        match self {
            Self::Epay => epay::CHANNELS.contains(&channel),
            Self::Epusdt => channel == gmpay::AUTO_CHANNEL || is_token_selector(channel),
        }
    }

    pub fn accepts_currency(self, pay_currency: &str) -> bool {
        match self {
            Self::Epay => pay_currency == "CNY",
            Self::Epusdt => matches!(pay_currency, "CNY" | "USD" | "USDT"),
        }
    }
}

pub(crate) fn is_token_selector(channel: &str) -> bool {
    let part_ok = |p: &str| {
        (2..=16).contains(&p.len())
            && p.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    };
    channel
        .split_once('.')
        .is_some_and(|(token, network)| part_ok(token) && part_ok(network))
}

pub(crate) enum GatewayKind {
    Epay(Gateway),
    Epusdt {
        base_url: String,
        pid: String,
        secret: String,
    },
}

pub(crate) struct LoadedGateway {
    pub kind: GatewayKind,
    pub notify_url: Option<String>,
    pub return_url: Option<String>,
    pub is_active: bool,
}

impl LoadedGateway {
    pub fn variant(&self) -> Variant {
        match self.kind {
            GatewayKind::Epay(_) => Variant::Epay,
            GatewayKind::Epusdt { .. } => Variant::Epusdt,
        }
    }
}

impl GatewayRow {
    fn into_view(self) -> GatewayView {
        GatewayView {
            id: self.id,
            name: self.name,
            provider: self.provider,
            variant: self.variant,
            api_base_url: self.api_base_url,
            pid: self.pid,
            sign_type: self.sign_type,
            secret_hint: self.secret_hint,
            platform_public_key: self.platform_public_key,
            notify_url: self.notify_url,
            return_url: self.return_url,
            is_active: self.is_active,
            method_count: self.method_count,
            updated_at_ms: self.updated_at_ms,
        }
    }
}

pub async fn list(State(state): State<AppState>) -> Result<ApiResponse<GatewayList>, ApiError> {
    let rows: Vec<GatewayRow> = sqlx::query_as(select_gateways!("ORDER BY g.created_at, g.id"))
        .fetch_all(&state.db)
        .await
        .map_err(internal("list payment gateways"))?;
    let items = rows.into_iter().map(GatewayRow::into_view).collect();
    Ok(ApiResponse::ok(GatewayList { items }))
}

pub async fn create(
    State(state): State<AppState>,
    payload: Result<Json<GatewayInput>, JsonRejection>,
) -> Result<ApiResponse<GatewayView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate_fields(input)?;
    let secret = fields
        .secret
        .as_deref()
        .ok_or(ApiError::PaymentGatewayKeyInvalid)?;
    let sealed = seal_secret(&state, &fields.sign_type, secret)?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO payment_gateways (name, variant, api_base_url, pid, sign_type, secret_ciphertext,
            secret_nonce, secret_hint, platform_public_key, notify_url, return_url,
            is_active)
         VALUES ($1, $12, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id",
    )
    .bind(&fields.name)
    .bind(&fields.api_base_url)
    .bind(&fields.pid)
    .bind(&fields.sign_type)
    .bind(&sealed.ciphertext)
    .bind(&sealed.nonce)
    .bind(&sealed.hint)
    .bind(&fields.platform_public_key)
    .bind(&fields.notify_url)
    .bind(&fields.return_url)
    .bind(fields.is_active)
    .bind(fields.variant.as_str())
    .fetch_one(&state.db)
    .await
    .map_err(internal("create payment gateway"))?;
    Ok(ApiResponse::created(fetch_view(&state, id).await?))
}

pub async fn update(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    payload: Result<Json<GatewayInput>, JsonRejection>,
) -> Result<ApiResponse<GatewayView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate_fields(input)?;
    let current_sign_type: Option<String> =
        sqlx::query_scalar("SELECT sign_type FROM payment_gateways WHERE id = $1")
            .bind(id)
            .fetch_optional(&state.db)
            .await
            .map_err(internal("load payment gateway sign type"))?;
    let current_sign_type = current_sign_type.ok_or(ApiError::PaymentGatewayNotFound)?;
    let sealed = match fields.secret.as_deref() {
        Some(secret) => Some(seal_secret(&state, &fields.sign_type, secret)?),
        None if current_sign_type != fields.sign_type => {
            return Err(ApiError::PaymentGatewayKeyInvalid);
        }
        None => None,
    };
    let result = sqlx::query(
        "UPDATE payment_gateways SET name = $2, api_base_url = $3, pid = $4, sign_type = $5,
            secret_ciphertext = COALESCE($6, secret_ciphertext),
            secret_nonce = COALESCE($7, secret_nonce),
            secret_hint = COALESCE($8, secret_hint),
            platform_public_key = $9, notify_url = $10, return_url = $11,
            is_active = $12, variant = $13
         WHERE id = $1",
    )
    .bind(id)
    .bind(&fields.name)
    .bind(&fields.api_base_url)
    .bind(&fields.pid)
    .bind(&fields.sign_type)
    .bind(sealed.as_ref().map(|s| s.ciphertext.as_slice()))
    .bind(sealed.as_ref().map(|s| s.nonce.as_slice()))
    .bind(sealed.as_ref().map(|s| s.hint.as_str()))
    .bind(&fields.platform_public_key)
    .bind(&fields.notify_url)
    .bind(&fields.return_url)
    .bind(fields.is_active)
    .bind(fields.variant.as_str())
    .execute(&state.db)
    .await
    .map_err(internal("update payment gateway"))?;
    if result.rows_affected() == 0 {
        return Err(ApiError::PaymentGatewayNotFound);
    }
    Ok(ApiResponse::ok(fetch_view(&state, id).await?))
}

pub async fn set_active(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    payload: Result<Json<ActiveInput>, JsonRejection>,
) -> Result<ApiResponse<GatewayView>, ApiError> {
    let Json(input) = payload?;
    let result = sqlx::query("UPDATE payment_gateways SET is_active = $2 WHERE id = $1")
        .bind(id)
        .bind(input.is_active)
        .execute(&state.db)
        .await
        .map_err(internal("set payment gateway active"))?;
    if result.rows_affected() == 0 {
        return Err(ApiError::PaymentGatewayNotFound);
    }
    Ok(ApiResponse::ok(fetch_view(&state, id).await?))
}

pub async fn delete(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse<DeletedGateway>, ApiError> {
    let result = sqlx::query("DELETE FROM payment_gateways WHERE id = $1")
        .bind(id)
        .execute(&state.db)
        .await
        .map_err(|error| match &error {
            sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
                ApiError::PaymentGatewayInUse
            }
            _ => internal("delete payment gateway")(error),
        })?;
    if result.rows_affected() == 0 {
        return Err(ApiError::PaymentGatewayNotFound);
    }
    Ok(ApiResponse::ok(DeletedGateway { id }))
}

pub(crate) async fn load_gateway(state: &AppState, id: Uuid) -> Result<LoadedGateway, ApiError> {
    let row: Option<SecretRow> = sqlx::query_as(
        "SELECT api_base_url, pid, sign_type, secret_ciphertext, secret_nonce,
            platform_public_key, notify_url, return_url, is_active
         FROM payment_gateways WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("load payment gateway"))?;
    let row = row.ok_or(ApiError::PaymentGatewayNotFound)?;
    let plain = state
        .cipher
        .decrypt(&row.secret_ciphertext, &row.secret_nonce)
        .map_err(internal("decrypt payment gateway secret"))?;
    let secret = String::from_utf8(plain).map_err(internal("decode payment gateway secret"))?;
    let key = match row.sign_type.as_str() {
        "hmac" => {
            return Ok(LoadedGateway {
                kind: GatewayKind::Epusdt {
                    base_url: row.api_base_url,
                    pid: row.pid,
                    secret,
                },
                notify_url: row.notify_url,
                return_url: row.return_url,
                is_active: row.is_active,
            });
        }
        "md5" => SignKey::Md5(secret),
        _ => {
            let private =
                epay::parse_private_key(&secret).map_err(|_| ApiError::PaymentGatewayKeyInvalid)?;
            let public = row
                .platform_public_key
                .as_deref()
                .ok_or(ApiError::PaymentGatewayKeyInvalid)
                .and_then(|pem| {
                    epay::parse_public_key(pem).map_err(|_| ApiError::PaymentGatewayKeyInvalid)
                })?;
            SignKey::Rsa {
                private: Box::new(private),
                platform_public: Box::new(public),
            }
        }
    };
    Ok(LoadedGateway {
        kind: GatewayKind::Epay(Gateway {
            base_url: row.api_base_url,
            pid: row.pid,
            key,
        }),
        notify_url: row.notify_url,
        return_url: row.return_url,
        is_active: row.is_active,
    })
}

async fn fetch_view(state: &AppState, id: Uuid) -> Result<GatewayView, ApiError> {
    let row: Option<GatewayRow> = sqlx::query_as(select_gateways!("WHERE g.id = $1"))
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(internal("fetch payment gateway"))?;
    row.map(GatewayRow::into_view)
        .ok_or(ApiError::PaymentGatewayNotFound)
}

fn seal_secret(state: &AppState, sign_type: &str, secret: &str) -> Result<SealedSecret, ApiError> {
    let hint = if sign_type == "md5" || sign_type == "hmac" {
        mask_secret(secret)
    } else {
        let key =
            epay::parse_private_key(secret).map_err(|_| ApiError::PaymentGatewayKeyInvalid)?;
        format!("RSA-{} 私钥", rsa::traits::PublicKeyParts::size(&key) * 8)
    };
    let sealed = state
        .cipher
        .encrypt(secret.as_bytes())
        .map_err(internal("encrypt payment gateway secret"))?;
    Ok(SealedSecret {
        ciphertext: sealed.ciphertext,
        nonce: sealed.nonce,
        hint,
    })
}

fn mask_secret(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    let head: String = chars.iter().take(3).collect();
    let tail: String = chars[chars.len().saturating_sub(4)..].iter().collect();
    format!("{head}***{tail}")
}

fn normalize_full_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LEN {
        return None;
    }
    let url = reqwest::Url::parse(trimmed).ok()?;
    let valid = matches!(url.scheme(), "https" | "http")
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none();
    valid.then(|| trimmed.to_owned())
}

fn normalize_base_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() || trimmed.len() > MAX_URL_LEN {
        return None;
    }
    let url = reqwest::Url::parse(trimmed).ok()?;
    let valid = matches!(url.scheme(), "https" | "http")
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none();
    valid.then(|| trimmed.to_owned())
}

fn default_variant() -> String {
    Variant::Epay.as_str().to_owned()
}

fn validate_fields(input: GatewayInput) -> Result<GatewayFields, ApiError> {
    let invalid = || ApiError::PaymentGatewayInvalid;
    let variant = Variant::parse(&input.variant).ok_or_else(invalid)?;
    let name = input.name.trim();
    let name_chars = name.chars().count();
    if name_chars == 0 || name_chars > MAX_NAME_CHARS {
        return Err(invalid());
    }
    let api_base_url = normalize_base_url(&input.api_base_url).ok_or_else(invalid)?;
    let notify_url = normalize_full_url(&input.notify_url).ok_or_else(invalid)?;
    let return_url = normalize_full_url(&input.return_url).ok_or_else(invalid)?;
    let pid = input.pid.trim();
    if pid.is_empty() || pid.len() > MAX_PID_LEN || pid.chars().any(char::is_whitespace) {
        return Err(invalid());
    }
    let sign_type = match variant {
        Variant::Epusdt => "hmac".to_owned(),
        Variant::Epay => input.sign_type.trim().to_ascii_lowercase(),
    };
    if variant == Variant::Epay && !SIGN_TYPES.contains(&sign_type.as_str()) {
        return Err(invalid());
    }
    let secret = input
        .secret
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let key_invalid = ApiError::PaymentGatewayKeyInvalid;
    let platform_public_key = if sign_type == "md5" || sign_type == "hmac" {
        let len_range = if sign_type == "md5" {
            MD5_KEY_LEN
        } else {
            HMAC_KEY_LEN
        };
        if let Some(secret) = secret.as_deref()
            && (!len_range.contains(&secret.len()) || secret.chars().any(char::is_whitespace))
        {
            return Err(key_invalid);
        }
        None
    } else {
        if let Some(secret) = secret.as_deref()
            && (secret.len() > MAX_PEM_LEN || epay::parse_private_key(secret).is_err())
        {
            return Err(key_invalid);
        }
        let public = input
            .platform_public_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or(key_invalid)?;
        if public.len() > MAX_PEM_LEN || epay::parse_public_key(public).is_err() {
            return Err(key_invalid);
        }
        Some(public.to_owned())
    };
    Ok(GatewayFields {
        name: name.to_owned(),
        variant,
        api_base_url,
        pid: pid.to_owned(),
        sign_type,
        secret,
        platform_public_key,
        notify_url,
        return_url,
        is_active: input.is_active,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn md5_input() -> GatewayInput {
        GatewayInput {
            name: " 主商户 ".into(),
            variant: "epay".into(),
            api_base_url: "https://pay.example.com/".into(),
            pid: "1001".into(),
            sign_type: "MD5".into(),
            secret: Some(" abcdefgh1234 ".into()),
            platform_public_key: Some("ignored".into()),
            notify_url: " https://api.example.com/api/payments/epay/notify ".into(),
            return_url: "https://example.com/console/wallet".into(),
            is_active: true,
        }
    }

    #[test]
    fn md5_gateway_fields_normalize() {
        let fields = validate_fields(md5_input()).unwrap();
        assert_eq!(fields.name, "主商户");
        assert_eq!(fields.api_base_url, "https://pay.example.com");
        assert_eq!(fields.sign_type, "md5");
        assert_eq!(fields.secret.as_deref(), Some("abcdefgh1234"));
        assert_eq!(fields.platform_public_key, None);
        assert_eq!(
            fields.notify_url,
            "https://api.example.com/api/payments/epay/notify"
        );
    }

    #[test]
    fn gateway_fields_reject_invalid() {
        let cases: [fn(&mut GatewayInput); 10] = [
            |i| i.variant = "stripe".into(),
            |i| i.notify_url = " ".into(),
            |i| i.return_url = "example.com/console/wallet".into(),
            |i| i.name = " ".into(),
            |i| i.api_base_url = "ftp://pay.example.com".into(),
            |i| i.api_base_url = "https://u:p@pay.example.com".into(),
            |i| i.api_base_url = "https://pay.example.com/?a=1".into(),
            |i| i.pid = "10 01".into(),
            |i| i.sign_type = "sha1".into(),
            |i| i.secret = Some("short".into()),
        ];
        for mutate in cases {
            let mut input = md5_input();
            mutate(&mut input);
            assert!(validate_fields(input).is_err());
        }
    }

    #[test]
    fn rsa_gateway_requires_valid_keys() {
        let mut input = md5_input();
        input.sign_type = "rsa".into();
        input.secret = None;
        input.platform_public_key = Some("not a key".into());
        assert_eq!(
            validate_fields(input).unwrap_err(),
            ApiError::PaymentGatewayKeyInvalid
        );
    }

    #[test]
    fn epusdt_gateway_forces_hmac_and_ignores_public_key() {
        let mut input = md5_input();
        input.variant = "epusdt".into();
        input.sign_type = "rsa".into();
        let fields = validate_fields(input).unwrap();
        assert_eq!(fields.variant, Variant::Epusdt);
        assert_eq!(fields.sign_type, "hmac");
        assert_eq!(fields.platform_public_key, None);
    }

    #[test]
    fn variant_channel_and_currency_rules() {
        assert!(Variant::Epay.accepts_channel("wxpay"));
        assert!(!Variant::Epay.accepts_channel("usdt.tron"));
        assert!(Variant::Epusdt.accepts_channel("usdt.tron"));
        assert!(Variant::Epusdt.accepts_channel("auto"));
        assert!(!Variant::Epusdt.accepts_channel("alipay"));
        for bad in [
            "usdt",
            "usdt.",
            ".tron",
            "USDT.tron",
            "u.tron",
            "usdt.tron.x",
        ] {
            assert!(!is_token_selector(bad), "{bad}");
        }
        assert!(Variant::Epay.accepts_currency("CNY"));
        assert!(!Variant::Epay.accepts_currency("USD"));
        assert!(Variant::Epusdt.accepts_currency("USDT"));
    }

    #[test]
    fn mask_secret_keeps_edges() {
        assert_eq!(mask_secret("abcdefgh1234"), "abc***1234");
    }
}
