use std::{
    fmt::Write as _,
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use common::{RedisPool, redis};
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::response::{ApiError, internal};

pub const SESSION_TTL_SECS: u64 = 7 * 24 * 60 * 60;
const REFRESH_AFTER_SECS: i64 = 60 * 60;
const TOKEN_BYTES: usize = 32;
const TOKEN_LEN: usize = 43;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Session {
    pub user_id: Uuid,
    pub role: String,
    pub created_at: u64,
}

fn token_digest(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .fold(String::with_capacity(64), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        })
}

fn session_key(digest: &str) -> String {
    format!("session:{digest}")
}

fn user_sessions_key(user_id: Uuid) -> String {
    format!("user_sessions:{user_id}")
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default()
}

pub fn is_well_formed(token: &str) -> bool {
    token.len() == TOKEN_LEN
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub async fn create(pool: &RedisPool, user_id: Uuid, role: &str) -> Result<String, ApiError> {
    let mut bytes = [0u8; TOKEN_BYTES];
    OsRng.fill_bytes(&mut bytes);
    let token = URL_SAFE_NO_PAD.encode(bytes);
    let digest = token_digest(&token);

    let session = Session {
        user_id,
        role: role.to_owned(),
        created_at: now_secs(),
    };
    let payload = serde_json::to_string(&session).map_err(internal("serialize session"))?;
    let user_key = user_sessions_key(user_id);

    let mut conn = pool.get().await.map_err(internal("redis pool"))?;
    redis::pipe()
        .atomic()
        .set_ex(session_key(&digest), payload, SESSION_TTL_SECS)
        .ignore()
        .sadd(&user_key, &digest)
        .ignore()
        .expire(&user_key, SESSION_TTL_SECS as i64)
        .ignore()
        .query_async::<()>(&mut conn)
        .await
        .map_err(internal("create session"))?;
    Ok(token)
}

pub async fn load(pool: &RedisPool, token: &str) -> Result<Option<Session>, ApiError> {
    if !is_well_formed(token) {
        return Ok(None);
    }
    let key = session_key(&token_digest(token));
    let mut conn = pool.get().await.map_err(internal("redis pool"))?;
    let (payload, ttl): (Option<String>, i64) = redis::pipe()
        .get(&key)
        .ttl(&key)
        .query_async(&mut conn)
        .await
        .map_err(internal("load session"))?;
    let Some(payload) = payload else {
        return Ok(None);
    };
    let session: Session = match serde_json::from_str(&payload) {
        Ok(session) => session,
        Err(error) => {
            tracing::warn!(%error, "discarding malformed session");
            return Ok(None);
        }
    };

    if ttl >= 0 && ttl < SESSION_TTL_SECS as i64 - REFRESH_AFTER_SECS {
        redis::pipe()
            .expire(&key, SESSION_TTL_SECS as i64)
            .ignore()
            .expire(user_sessions_key(session.user_id), SESSION_TTL_SECS as i64)
            .ignore()
            .query_async::<()>(&mut conn)
            .await
            .map_err(internal("refresh session"))?;
    }
    Ok(Some(session))
}

pub async fn revoke(pool: &RedisPool, token: &str, user_id: Uuid) -> Result<(), ApiError> {
    let digest = token_digest(token);
    let mut conn = pool.get().await.map_err(internal("redis pool"))?;
    redis::pipe()
        .atomic()
        .del(session_key(&digest))
        .ignore()
        .srem(user_sessions_key(user_id), &digest)
        .ignore()
        .query_async::<()>(&mut conn)
        .await
        .map_err(internal("revoke session"))
}
