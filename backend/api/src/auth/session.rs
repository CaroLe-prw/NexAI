use std::{
    collections::HashMap,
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
    #[serde(default)]
    pub read_only: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareLink {
    digest: String,
    pub created_at: u64,
    pub expires_at: u64,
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

fn share_key(user_id: Uuid) -> String {
    format!("share_link:{user_id}")
}

fn new_token() -> String {
    let mut bytes = [0u8; TOKEN_BYTES];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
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
    let token = new_token();
    let digest = token_digest(&token);

    let session = Session {
        user_id,
        role: role.to_owned(),
        created_at: now_secs(),
        read_only: false,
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

    if session.read_only {
        drop(conn);
        let link = load_share(pool, session.user_id).await?;
        let digest = token_digest(token);
        return Ok(link
            .is_some_and(|link| link.digest == digest)
            .then_some(session));
    }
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

pub async fn revoke_others(
    pool: &RedisPool,
    user_id: Uuid,
    current_token: &str,
) -> Result<(), ApiError> {
    let user_key = user_sessions_key(user_id);
    let current = token_digest(current_token);
    let mut conn = pool.get().await.map_err(internal("redis pool"))?;
    let digests: Vec<String> = redis::cmd("SMEMBERS")
        .arg(&user_key)
        .query_async(&mut conn)
        .await
        .map_err(internal("list user sessions"))?;
    let mut pipe = redis::pipe();
    pipe.atomic();
    for digest in digests.iter().filter(|digest| **digest != current) {
        pipe.del(session_key(digest)).ignore();
        pipe.srem(&user_key, digest).ignore();
    }
    pipe.query_async::<()>(&mut conn)
        .await
        .map_err(internal("revoke other sessions"))?;
    revoke_share(pool, user_id).await
}

pub async fn load_share(pool: &RedisPool, user_id: Uuid) -> Result<Option<ShareLink>, ApiError> {
    let mut conn = pool.get().await.map_err(internal("redis pool"))?;
    let raw: Option<String> = redis::cmd("GET")
        .arg(share_key(user_id))
        .query_async(&mut conn)
        .await
        .map_err(internal("load share link"))?;
    Ok(raw.and_then(|raw| serde_json::from_str(&raw).ok()))
}

pub async fn create_share(
    pool: &RedisPool,
    user_id: Uuid,
    role: &str,
    ttl_secs: u64,
) -> Result<(String, ShareLink), ApiError> {
    let token = new_token();
    let created_at = now_secs();
    let session = Session {
        user_id,
        role: role.to_owned(),
        created_at,
        read_only: true,
    };
    let link = ShareLink {
        digest: token_digest(&token),
        created_at,
        expires_at: created_at + ttl_secs,
    };
    let session_json =
        serde_json::to_string(&session).map_err(internal("serialize share session"))?;
    let link_json = serde_json::to_string(&link).map_err(internal("serialize share link"))?;
    revoke_share(pool, user_id).await?;
    let mut conn = pool.get().await.map_err(internal("redis pool"))?;
    redis::pipe()
        .atomic()
        .set_ex(session_key(&link.digest), session_json, ttl_secs)
        .ignore()
        .set_ex(share_key(user_id), link_json, ttl_secs)
        .ignore()
        .query_async::<()>(&mut conn)
        .await
        .map_err(internal("create share link"))?;
    Ok((token, link))
}

pub async fn revoke_share(pool: &RedisPool, user_id: Uuid) -> Result<(), ApiError> {
    let Some(link) = load_share(pool, user_id).await? else {
        return Ok(());
    };
    let mut conn = pool.get().await.map_err(internal("redis pool"))?;
    redis::pipe()
        .atomic()
        .del(session_key(&link.digest))
        .ignore()
        .del(share_key(user_id))
        .ignore()
        .query_async::<()>(&mut conn)
        .await
        .map_err(internal("revoke share link"))
}

pub async fn revoke_all(pool: &RedisPool, user_id: Uuid) -> Result<usize, ApiError> {
    revoke_share(pool, user_id).await?;
    let user_key = user_sessions_key(user_id);
    let mut conn = pool.get().await.map_err(internal("redis pool"))?;
    let digests: Vec<String> = redis::cmd("SMEMBERS")
        .arg(&user_key)
        .query_async(&mut conn)
        .await
        .map_err(internal("list user sessions"))?;
    let mut pipe = redis::pipe();
    pipe.atomic();
    for digest in &digests {
        pipe.del(session_key(digest));
    }
    pipe.del(&user_key).ignore();
    let removed: Vec<usize> = pipe
        .query_async(&mut conn)
        .await
        .map_err(internal("revoke user sessions"))?;
    Ok(removed.into_iter().sum())
}

pub async fn active_counts(
    pool: &RedisPool,
    user_ids: &[Uuid],
) -> Result<HashMap<Uuid, usize>, ApiError> {
    if user_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let mut conn = pool.get().await.map_err(internal("redis pool"))?;
    let mut members = redis::pipe();
    for user_id in user_ids {
        members.smembers(user_sessions_key(*user_id));
    }
    let digests: Vec<Vec<String>> = members
        .query_async(&mut conn)
        .await
        .map_err(internal("list user sessions"))?;
    let pairs: Vec<(Uuid, &String)> = user_ids
        .iter()
        .zip(&digests)
        .flat_map(|(user_id, list)| list.iter().map(move |d| (*user_id, d)))
        .collect();
    let mut counts: HashMap<Uuid, usize> = user_ids.iter().map(|id| (*id, 0)).collect();
    if pairs.is_empty() {
        return Ok(counts);
    }
    let mut exists = redis::pipe();
    for (_, digest) in &pairs {
        exists.exists(session_key(digest));
    }
    let alive: Vec<bool> = exists
        .query_async(&mut conn)
        .await
        .map_err(internal("check user sessions"))?;
    let mut cleanup = redis::pipe();
    let mut stale = 0usize;
    for ((user_id, digest), alive) in pairs.iter().zip(alive) {
        if alive {
            *counts.entry(*user_id).or_default() += 1;
        } else {
            cleanup.srem(user_sessions_key(*user_id), *digest).ignore();
            stale += 1;
        }
    }
    if stale > 0
        && let Err(error) = cleanup.query_async::<()>(&mut conn).await
    {
        tracing::warn!(%error, "failed to prune stale user sessions");
    }
    Ok(counts)
}

pub async fn count_all(pool: &RedisPool) -> Result<usize, ApiError> {
    let mut conn = pool.get().await.map_err(internal("redis pool"))?;
    let mut cursor: u64 = 0;
    let mut total = 0usize;
    loop {
        let (next, keys): (u64, Vec<String>) = redis::cmd("SCAN")
            .arg(cursor)
            .arg("MATCH")
            .arg("session:*")
            .arg("COUNT")
            .arg(1000)
            .query_async(&mut conn)
            .await
            .map_err(internal("scan sessions"))?;
        total += keys.len();
        if next == 0 {
            return Ok(total);
        }
        cursor = next;
    }
}
