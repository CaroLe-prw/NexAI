use std::net::IpAddr;

use axum::http::{HeaderMap, StatusCode};
use common::PgPool;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{
    error::{GatewayError, internal},
    ip,
    routing::RoutingPolicy,
};

const KEY_SCHEMES: [&str; 2] = ["sk-", "nx-live-"];

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct AuthedKey {
    pub id: Uuid,
    pub user_id: Uuid,
    status: String,
    expired: bool,
    user_status: String,
    ip_whitelist: Vec<String>,
    ip_blacklist: Vec<String>,
    pub allowed_models: Option<Vec<String>>,
    monthly_limit_micros: Option<i64>,
    monthly_spent_micros: i64,
    balance_micros: i64,
    allow_balance_query: bool,
    #[sqlx(flatten)]
    pub policy: RoutingPolicy,
}

#[derive(Debug, Clone, Copy)]
pub struct Funds {
    pub balance_micros: i64,
    pub monthly_limit_micros: Option<i64>,
    pub monthly_spent_micros: i64,
}

impl AuthedKey {
    pub fn funds(&self) -> Result<Funds, GatewayError> {
        if !self.allow_balance_query {
            return Err(forbidden(
                "balance_query_not_allowed",
                "Balance queries are turned off for this API key",
            ));
        }
        Ok(Funds {
            balance_micros: self.balance_micros,
            monthly_limit_micros: self.monthly_limit_micros,
            monthly_spent_micros: self.monthly_spent_micros,
        })
    }

    pub fn allows_model(&self, model: &str) -> bool {
        self.allowed_models
            .as_ref()
            .is_none_or(|models| models.iter().any(|m| m == model))
    }

    pub fn ensure_funds(&self) -> Result<(), GatewayError> {
        if self
            .monthly_limit_micros
            .is_some_and(|limit| self.monthly_spent_micros >= limit)
        {
            return Err(GatewayError::new(
                StatusCode::PAYMENT_REQUIRED,
                "monthly_limit_exceeded",
                "This API key has reached its monthly spending limit",
            ));
        }
        if self.balance_micros <= 0 {
            return Err(GatewayError::new(
                StatusCode::PAYMENT_REQUIRED,
                "insufficient_balance",
                "Insufficient balance. Please top up and try again",
            ));
        }
        Ok(())
    }
}

pub async fn authenticate(
    db: &PgPool,
    headers: &HeaderMap,
    query_key: Option<&str>,
    client_ip: IpAddr,
) -> Result<AuthedKey, GatewayError> {
    let raw = extract_key(headers, query_key).ok_or_else(|| {
        unauthorized("Missing API key. Send it as Authorization: Bearer or x-api-key")
    })?;
    if !has_known_scheme(&raw) {
        return Err(unauthorized("Invalid API key"));
    }
    let hash = Sha256::digest(raw.as_bytes()).to_vec();
    let key: Option<AuthedKey> = sqlx::query_as(
        "SELECT k.id, k.user_id, k.status, COALESCE(k.expires_at <= now(), false) AS expired,
            u.status AS user_status, k.ip_whitelist, k.ip_blacklist, k.allowed_models,
            k.monthly_limit_micros, k.allow_balance_query,
            CASE WHEN k.monthly_limit_micros IS NULL THEN 0
                 ELSE COALESCE((
                    SELECT sum(ul.cost_micros) FROM usage_logs ul
                    WHERE ul.api_key_id = k.id
                      AND ul.created_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Shanghai')
                                           AT TIME ZONE 'Asia/Shanghai'), 0)
            END::bigint AS monthly_spent_micros,
            COALESCE(w.balance_micros, 0) AS balance_micros,
            COALESCE(r.mode, 'smart') AS mode,
            COALESCE(r.smart_preset, 'recommended') AS smart_preset,
            r.smart_min_multiplier_bps, r.smart_max_multiplier_bps, r.smart_min_cache_hit_bps,
            r.smart_min_success_rate_bps, r.smart_max_ttft_ms, r.smart_session_cache_margin_bps,
            r.smart_session_success_margin_bps,
            COALESCE(r.dispatch_strategy, 'session_first') AS dispatch_strategy,
            r.max_acceptable_multiplier_bps, COALESCE(r.auto_fallback, false) AS auto_fallback,
            r.fallback_min_multiplier_bps, r.max_image_price_micros
         FROM api_keys k
         JOIN users u ON u.id = k.user_id
         LEFT JOIN wallets w ON w.user_id = k.user_id AND w.kind = 'consumer'
         LEFT JOIN api_key_routing r ON r.api_key_id = k.id
         WHERE k.key_hash = $1",
    )
    .bind(hash)
    .fetch_optional(db)
    .await
    .map_err(internal("load api key"))?;
    let key = key.ok_or_else(|| unauthorized("Invalid API key"))?;
    check_key(&key, client_ip)?;
    Ok(key)
}

pub async fn touch_last_used(db: &PgPool, key_id: Uuid) {
    let result = sqlx::query(
        "UPDATE api_keys SET last_used_at = now()
         WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')",
    )
    .bind(key_id)
    .execute(db)
    .await;
    if let Err(error) = result {
        tracing::warn!(%error, %key_id, "update api key last_used_at failed");
    }
}

fn check_key(key: &AuthedKey, client_ip: IpAddr) -> Result<(), GatewayError> {
    if key.status != "active" {
        return Err(unauthorized("This API key is disabled or revoked"));
    }
    if key.expired {
        return Err(unauthorized("This API key has expired"));
    }
    if key.user_status != "active" {
        return Err(forbidden("account_disabled", "This account is disabled"));
    }
    if !ip::allowed(client_ip, &key.ip_whitelist, &key.ip_blacklist) {
        return Err(forbidden(
            "ip_not_allowed",
            format!("IP address {client_ip} is not allowed to use this API key"),
        ));
    }
    Ok(())
}

fn extract_key(headers: &HeaderMap, query_key: Option<&str>) -> Option<String> {
    let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
    let bearer = header("authorization").and_then(|value| {
        let (scheme, token) = value.split_once(' ')?;
        scheme.eq_ignore_ascii_case("bearer").then_some(token)
    });
    [
        bearer,
        header("x-api-key"),
        header("x-goog-api-key"),
        query_key,
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .find(|key| !key.is_empty())
    .map(str::to_owned)
}

fn has_known_scheme(key: &str) -> bool {
    KEY_SCHEMES.iter().any(|scheme| key.starts_with(scheme))
}

fn unauthorized(message: impl Into<String>) -> GatewayError {
    GatewayError::new(StatusCode::UNAUTHORIZED, "invalid_api_key", message)
}

pub fn forbidden(code: &'static str, message: impl Into<String>) -> GatewayError {
    GatewayError::new(StatusCode::FORBIDDEN, code, message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_and_legacy_schemes_are_accepted() {
        assert!(has_known_scheme("sk-abc"));
        assert!(has_known_scheme("nx-live-abc"));
        assert!(!has_known_scheme("abc"));
    }

    #[test]
    fn key_is_read_from_every_supported_place() {
        let mut headers = HeaderMap::new();
        assert_eq!(extract_key(&headers, None), None);
        assert_eq!(extract_key(&headers, Some("q")).as_deref(), Some("q"));
        headers.insert("x-goog-api-key", "g".parse().unwrap());
        assert_eq!(extract_key(&headers, Some("q")).as_deref(), Some("g"));
        headers.insert("x-api-key", "a".parse().unwrap());
        assert_eq!(extract_key(&headers, None).as_deref(), Some("a"));
        headers.insert("authorization", "bearer b".parse().unwrap());
        assert_eq!(extract_key(&headers, None).as_deref(), Some("b"));
        headers.insert("authorization", "Basic zzz".parse().unwrap());
        assert_eq!(extract_key(&headers, None).as_deref(), Some("a"));
    }
}
