use std::net::IpAddr;

use axum::http::HeaderMap;
use common::redis;
use uuid::Uuid;

use super::cloudflare;
use crate::{response::ApiError, state::AppState};

const MINUTE_SECS: u64 = 60;
const IP_PER_MINUTE: u64 = 1_200;
const HANDSHAKE_PER_MINUTE: u64 = 120;
const USER_PER_MINUTE: u64 = 300;
const MARKET_PER_MINUTE: u64 = 60;
const GUEST_MARKET_PER_MINUTE: u64 = 30;
const LOGIN_WINDOW_SECS: u64 = 15 * 60;
const LOGIN_PER_ACCOUNT_AND_IP: u64 = 5;
const LOGIN_PER_ACCOUNT: u64 = 50;
const LOGIN_PER_IP: u64 = 50;
const REDEEM_WINDOW_SECS: u64 = 15 * 60;
const REDEEM_FAILURES_PER_USER: u64 = 10;
const COUNT_SCRIPT: &str = "local n = redis.call('INCR', KEYS[1]) if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end return n";

pub fn client_ip(headers: &HeaderMap) -> Option<IpAddr> {
    let nearest = nearest_public_hop(headers)?;
    if cloudflare::is_edge(nearest) {
        return cloudflare::visitor(headers).or(Some(nearest));
    }
    Some(nearest)
}

fn nearest_public_hop(headers: &HeaderMap) -> Option<IpAddr> {
    headers
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .filter_map(|raw| raw.trim().parse::<IpAddr>().ok())
        .map(|ip| ip.to_canonical())
        .rfind(|ip| is_public(*ip))
}

fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            !(ip.is_private() || ip.is_loopback() || ip.is_link_local() || ip.is_unspecified())
        }
        IpAddr::V6(ip) => {
            !(ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_unique_local()
                || ip.is_unicast_link_local())
        }
    }
}

pub async fn ip(state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
    match client_ip(headers) {
        Some(ip) => check(state, &format!("ip:{ip}"), MINUTE_SECS, IP_PER_MINUTE).await,
        None => Ok(()),
    }
}

pub async fn handshake(state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
    match client_ip(headers) {
        Some(ip) => {
            let key = format!("handshake:{ip}");
            check(state, &key, MINUTE_SECS, HANDSHAKE_PER_MINUTE).await
        }
        None => Ok(()),
    }
}

pub async fn guest_market(state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
    match client_ip(headers) {
        Some(ip) => {
            let key = format!("guest-market:{ip}");
            check(state, &key, MINUTE_SECS, GUEST_MARKET_PER_MINUTE).await
        }
        None => Ok(()),
    }
}

pub async fn user(state: &AppState, user_id: Uuid, path: &str) -> Result<(), ApiError> {
    check(
        state,
        &format!("user:{user_id}"),
        MINUTE_SECS,
        USER_PER_MINUTE,
    )
    .await?;
    if path.starts_with("/api/market/") {
        let key = format!("market:{user_id}");
        check(state, &key, MINUTE_SECS, MARKET_PER_MINUTE).await?;
    }
    Ok(())
}

async fn check(state: &AppState, key: &str, window: u64, limit: u64) -> Result<(), ApiError> {
    match count(state, key, window).await {
        Ok(count) if count > limit => Err(ApiError::TooManyRequests),
        Ok(_) => Ok(()),
        Err(error) => {
            tracing::warn!(%error, key, "rate limiter unavailable, request allowed");
            Ok(())
        }
    }
}

async fn count(state: &AppState, key: &str, window: u64) -> Result<u64, String> {
    let mut conn = state.redis.get().await.map_err(|e| e.to_string())?;
    redis::cmd("EVAL")
        .arg(COUNT_SCRIPT)
        .arg(1)
        .arg(limit_key(key))
        .arg(window)
        .query_async(&mut conn)
        .await
        .map_err(|e| e.to_string())
}

fn limit_key(key: &str) -> String {
    format!("limit:{key}")
}

fn login_keys(email: &str, ip: Option<IpAddr>) -> Vec<(String, u64)> {
    let place = ip.map_or_else(|| "unknown".to_owned(), |ip| ip.to_string());
    let mut keys = vec![
        (
            format!("login:pair:{email}:{place}"),
            LOGIN_PER_ACCOUNT_AND_IP,
        ),
        (format!("login:account:{email}"), LOGIN_PER_ACCOUNT),
    ];
    if ip.is_some() {
        keys.push((format!("login:ip:{place}"), LOGIN_PER_IP));
    }
    keys
}

async fn failures(state: &AppState, key: &str) -> Result<Option<u64>, String> {
    let mut conn = state.redis.get().await.map_err(|e| e.to_string())?;
    redis::cmd("GET")
        .arg(limit_key(key))
        .query_async(&mut conn)
        .await
        .map_err(|e| e.to_string())
}

fn redeem_key(user_id: Uuid) -> String {
    format!("redeem:{user_id}")
}

pub async fn redeem_allowed(state: &AppState, user_id: Uuid) -> Result<(), ApiError> {
    match failures(state, &redeem_key(user_id)).await {
        Ok(Some(failures)) if failures >= REDEEM_FAILURES_PER_USER => Err(ApiError::RedeemLocked),
        Ok(_) => Ok(()),
        Err(error) => {
            tracing::warn!(%error, "redeem limiter unavailable, attempt allowed");
            Ok(())
        }
    }
}

pub async fn redeem_failed(state: &AppState, user_id: Uuid) {
    if let Err(error) = count(state, &redeem_key(user_id), REDEEM_WINDOW_SECS).await {
        tracing::warn!(%error, "failed to count redeem failure");
    }
}

pub async fn login_allowed(
    state: &AppState,
    email: &str,
    ip: Option<IpAddr>,
) -> Result<(), ApiError> {
    for (key, limit) in login_keys(email, ip) {
        match failures(state, &key).await {
            Ok(Some(failures)) if failures >= limit => return Err(ApiError::LoginLocked),
            Ok(_) => {}
            Err(error) => tracing::warn!(%error, "login limiter unavailable, attempt allowed"),
        }
    }
    Ok(())
}

pub async fn login_failed(state: &AppState, email: &str, ip: Option<IpAddr>) {
    for (key, _) in login_keys(email, ip) {
        if let Err(error) = count(state, &key, LOGIN_WINDOW_SECS).await {
            tracing::warn!(%error, "failed to count login failure");
        }
    }
}

pub async fn login_succeeded(state: &AppState, email: &str, ip: Option<IpAddr>) {
    let Some((key, _)) = login_keys(email, ip).into_iter().next() else {
        return;
    };
    let cleared: Result<(), String> = async {
        let mut conn = state.redis.get().await.map_err(|e| e.to_string())?;
        redis::cmd("DEL")
            .arg(limit_key(&key))
            .query_async(&mut conn)
            .await
            .map_err(|e| e.to_string())
    }
    .await;
    if let Err(error) = cleared {
        tracing::warn!(%error, "failed to clear login failures");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip_of(values: &[&str]) -> Option<String> {
        let mut headers = HeaderMap::new();
        for value in values {
            headers.append("x-forwarded-for", value.parse().unwrap());
        }
        client_ip(&headers).map(|ip| ip.to_string())
    }

    #[test]
    fn the_last_public_hop_is_the_client() {
        assert_eq!(ip_of(&["1.2.3.4, 172.18.0.1"]).as_deref(), Some("1.2.3.4"));
        assert_eq!(
            ip_of(&["9.9.9.9, 1.2.3.4, 127.0.0.1"]).as_deref(),
            Some("1.2.3.4")
        );
        assert_eq!(
            ip_of(&["9.9.9.9", "1.2.3.4, 10.0.0.2"]).as_deref(),
            Some("1.2.3.4")
        );
        assert_eq!(ip_of(&["::ffff:1.2.3.4"]).as_deref(), Some("1.2.3.4"));
        assert_eq!(ip_of(&["172.18.0.1, junk"]), None);
        assert_eq!(ip_of(&[]), None);
    }

    fn ip_with_visitor(forwarded: &str, visitor: &str) -> Option<String> {
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", forwarded.parse().unwrap());
        headers.insert("cf-connecting-ip", visitor.parse().unwrap());
        client_ip(&headers).map(|ip| ip.to_string())
    }

    #[test]
    fn cloudflare_visitors_are_told_apart() {
        for forwarded in [
            "1.2.3.4, 162.158.10.20, 172.18.0.1",
            "9.9.9.9, 1.2.3.4, 162.158.10.20",
            "162.158.10.20",
            "2606:4700::1, 172.18.0.1",
        ] {
            assert_eq!(
                ip_with_visitor(forwarded, "1.2.3.4").as_deref(),
                Some("1.2.3.4"),
                "{forwarded}"
            );
        }
        assert_eq!(
            ip_with_visitor("162.158.10.20", "junk").as_deref(),
            Some("162.158.10.20")
        );
    }

    #[test]
    fn visitor_header_is_ignored_when_cloudflare_was_bypassed() {
        assert_eq!(
            ip_with_visitor("5.6.7.8, 172.18.0.1", "1.2.3.4").as_deref(),
            Some("5.6.7.8")
        );
        assert_eq!(
            ip_with_visitor("162.158.10.20, 5.6.7.8", "1.2.3.4").as_deref(),
            Some("5.6.7.8")
        );
    }
}
