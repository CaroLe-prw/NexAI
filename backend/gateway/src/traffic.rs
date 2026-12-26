use std::collections::HashSet;

use common::{RedisPool, redis};
use uuid::Uuid;

use crate::routing::Candidate;

const SESSION_TTL_SECS: u64 = 3600;
const COOLDOWN_SECS: u64 = 30;
const RPM_KEY_TTL_SECS: u64 = 120;
const RPM_SCRIPT: &str = "for i = 1, #KEYS do
    if tonumber(redis.call('GET', KEYS[i]) or '0') >= tonumber(ARGV[i + 1]) then return 0 end
end
for i = 1, #KEYS do
    redis.call('INCR', KEYS[i])
    redis.call('EXPIRE', KEYS[i], ARGV[1])
end
return 1";

fn session_key(key_id: Uuid, session: &str) -> String {
    format!("gateway:session:{key_id}:{session}")
}

fn cooldown_key(listing_id: Uuid) -> String {
    format!("gateway:cooldown:{listing_id}")
}

pub async fn sticky_listing(pool: &RedisPool, key_id: Uuid, session: &str) -> Option<Uuid> {
    let value: Option<String> = query(
        pool,
        redis::cmd("GET").arg(session_key(key_id, session)),
        "load session",
    )
    .await?;
    value.and_then(|raw| Uuid::parse_str(&raw).ok())
}

pub async fn remember_session(pool: &RedisPool, key_id: Uuid, session: &str, listing_id: Uuid) {
    let _: Option<()> = query(
        pool,
        redis::cmd("SET")
            .arg(session_key(key_id, session))
            .arg(listing_id.to_string())
            .arg("EX")
            .arg(SESSION_TTL_SECS),
        "save session",
    )
    .await;
}

pub async fn cooling_listings(pool: &RedisPool, candidates: &[Candidate]) -> HashSet<Uuid> {
    if candidates.is_empty() {
        return HashSet::new();
    }
    let mut cmd = redis::cmd("MGET");
    for candidate in candidates {
        cmd.arg(cooldown_key(candidate.listing_id));
    }
    let values: Vec<Option<String>> = query(pool, &cmd, "load cooldown").await.unwrap_or_default();
    candidates
        .iter()
        .zip(values)
        .filter(|(_, value)| value.is_some())
        .map(|(candidate, _)| candidate.listing_id)
        .collect()
}

pub async fn cool_down(pool: &RedisPool, listing_id: Uuid) {
    let _: Option<()> = query(
        pool,
        redis::cmd("SET")
            .arg(cooldown_key(listing_id))
            .arg(1)
            .arg("EX")
            .arg(COOLDOWN_SECS),
        "save cooldown",
    )
    .await;
}

pub async fn acquire_rpm(pool: &RedisPool, candidate: &Candidate, minute: i64) -> bool {
    let limits: Vec<(String, i32)> = [
        ("channel", candidate.channel_id, candidate.channel_rpm),
        ("listing", candidate.listing_id, candidate.listing_rpm),
    ]
    .into_iter()
    .filter_map(|(scope, id, limit)| Some((format!("gateway:rpm:{scope}:{id}:{minute}"), limit?)))
    .collect();
    if limits.is_empty() {
        return true;
    }
    let mut cmd = redis::cmd("EVAL");
    cmd.arg(RPM_SCRIPT).arg(limits.len());
    for (key, _) in &limits {
        cmd.arg(key);
    }
    cmd.arg(RPM_KEY_TTL_SECS);
    for (_, limit) in &limits {
        cmd.arg(*limit);
    }
    query::<i64>(pool, &cmd, "acquire rpm").await != Some(0)
}

async fn query<T: redis::FromRedisValue>(
    pool: &RedisPool,
    cmd: &redis::Cmd,
    context: &'static str,
) -> Option<T> {
    let mut conn = match pool.get().await {
        Ok(conn) => conn,
        Err(error) => {
            tracing::warn!(%error, context, "redis unavailable");
            return None;
        }
    };
    match cmd.query_async(&mut conn).await {
        Ok(value) => Some(value),
        Err(error) => {
            tracing::warn!(%error, context, "redis command failed");
            None
        }
    }
}
