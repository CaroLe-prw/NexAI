use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use common::{RedisPool, redis, upstream::Protocol};
use sqlx::FromRow;
use tokio::{sync::Semaphore, task::JoinSet};
use uuid::Uuid;

use crate::{
    metrics,
    probe::{ChannelProber, ChatSpec, ErrorKind, ProbeResult},
    state::MonitorState,
    subsidy::{self, SubsidyKind, TokenSpend},
};

const LOCK_KEY: &str = "monitor:probe_round:lock";
const UNSUPPORTED_DELIST_ROUNDS: i64 = 3;
const RELEASE_LOCK_SCRIPT: &str = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";

#[derive(Debug, FromRow)]
struct TargetRow {
    listing_id: Uuid,
    channel_id: Uuid,
    base_model_id: String,
    upstream_model: String,
    protocol: String,
    base_url: String,
    api_key_ciphertext: Vec<u8>,
    api_key_nonce: Vec<u8>,
    rpm_limit: Option<i32>,
}

struct ListingTarget {
    listing_id: Uuid,
    base_model_id: String,
    upstream_model: String,
}

struct ChannelJob {
    channel_id: Uuid,
    protocol: String,
    base_url: String,
    api_key_ciphertext: Vec<u8>,
    api_key_nonce: Vec<u8>,
    rpm_limit: Option<i32>,
    listings: Vec<ListingTarget>,
}

#[derive(Default)]
struct RoundStats {
    probes: usize,
    failures: usize,
}

pub async fn run(state: Arc<MonitorState>) {
    let token = Uuid::new_v4().to_string();
    let lock_ttl = state.config.interval.as_secs();
    match acquire_lock(&state.redis, &token, lock_ttl).await {
        Ok(true) => {}
        Ok(false) => {
            tracing::info!("another monitor instance holds the probe lock, skip this round");
            return;
        }
        Err(error) => {
            tracing::warn!(%error, "failed to acquire probe lock, skip this round");
            return;
        }
    }

    let started = Instant::now();
    match probe_all(state.clone()).await {
        Ok(stats) => tracing::info!(
            probes = stats.probes,
            failures = stats.failures,
            elapsed_ms = started.elapsed().as_millis() as u64,
            "probe round finished"
        ),
        Err(error) => tracing::warn!(%error, "probe round failed"),
    }
    if let Err(error) = metrics::refresh(&state.db).await {
        tracing::warn!(%error, "failed to refresh listing metrics");
    }
    match metrics::cleanup(&state.db, state.config.retention_days).await {
        Ok(0) => {}
        Ok(deleted) => tracing::debug!(deleted, "expired probes deleted"),
        Err(error) => tracing::warn!(%error, "failed to delete expired probes"),
    }

    release_lock(&state.redis, &token).await;
}

async fn probe_all(state: Arc<MonitorState>) -> Result<RoundStats, sqlx::Error> {
    let rows: Vec<TargetRow> = sqlx::query_as(
        "SELECT l.id AS listing_id, l.channel_id, l.base_model_id, l.upstream_model,
                c.protocol, c.base_url, c.api_key_ciphertext, c.api_key_nonce, c.rpm_limit
         FROM listings l
         JOIN channels c ON c.id = l.channel_id
         JOIN merchants m ON m.id = l.merchant_id
         JOIN base_models b ON b.id = l.base_model_id
         WHERE l.status = 'active'
           AND c.status IN ('active', 'unhealthy')
           AND m.status = 'approved'
           AND b.is_active AND b.image_prices_micros IS NULL
         ORDER BY l.channel_id, l.base_model_id",
    )
    .fetch_all(&state.db)
    .await?;

    let jobs = group_by_channel(rows);
    let semaphore = Arc::new(Semaphore::new(state.config.concurrency));
    let mut tasks = JoinSet::new();
    for job in jobs {
        let state = state.clone();
        let semaphore = semaphore.clone();
        tasks.spawn(async move {
            let Ok(_permit) = semaphore.acquire_owned().await else {
                return RoundStats::default();
            };
            probe_channel(&state, job).await
        });
    }

    let mut stats = RoundStats::default();
    while let Some(joined) = tasks.join_next().await {
        match joined {
            Ok(channel) => {
                stats.probes += channel.probes;
                stats.failures += channel.failures;
            }
            Err(error) => tracing::error!(%error, "channel probe task panicked"),
        }
    }
    Ok(stats)
}

fn group_by_channel(rows: Vec<TargetRow>) -> Vec<ChannelJob> {
    let mut jobs: Vec<ChannelJob> = Vec::new();
    for row in rows {
        let target = ListingTarget {
            listing_id: row.listing_id,
            base_model_id: row.base_model_id,
            upstream_model: row.upstream_model,
        };
        match jobs.last_mut() {
            Some(job) if job.channel_id == row.channel_id => job.listings.push(target),
            _ => jobs.push(ChannelJob {
                channel_id: row.channel_id,
                protocol: row.protocol,
                base_url: row.base_url,
                api_key_ciphertext: row.api_key_ciphertext,
                api_key_nonce: row.api_key_nonce,
                rpm_limit: row.rpm_limit,
                listings: vec![target],
            }),
        }
    }
    jobs
}

async fn probe_channel(state: &MonitorState, job: ChannelJob) -> RoundStats {
    let Some(protocol) = Protocol::parse(&job.protocol) else {
        tracing::warn!(channel_id = %job.channel_id, protocol = %job.protocol, "unknown channel protocol, skip");
        return RoundStats::default();
    };
    let api_key = match state
        .cipher
        .decrypt(&job.api_key_ciphertext, &job.api_key_nonce)
        .map_err(|error| error.to_string())
        .and_then(|plain| String::from_utf8(plain).map_err(|error| error.to_string()))
    {
        Ok(key) => key,
        Err(error) => {
            tracing::error!(channel_id = %job.channel_id, %error, "failed to decrypt channel key, skip");
            return RoundStats::default();
        }
    };

    let prober = ChannelProber::connect(protocol, &job.base_url, api_key).await;
    let spec = ChatSpec::probe(&state.config);
    let spacing = job
        .rpm_limit
        .filter(|rpm| *rpm > 0)
        .map(|rpm| Duration::from_millis(60_000 / u64::from(rpm.unsigned_abs())));

    let mut results: Vec<ProbeResult> = Vec::with_capacity(job.listings.len());
    for (index, listing) in job.listings.iter().enumerate() {
        let result = match &prober {
            Ok(prober) => {
                if index > 0
                    && let Some(spacing) = spacing
                {
                    tokio::time::sleep(spacing).await;
                }
                prober.probe(&listing.upstream_model, spec).await
            }
            Err(failure) => failure.clone(),
        };
        if !result.ok() {
            tracing::debug!(
                channel_id = %job.channel_id,
                listing_id = %listing.listing_id,
                kind = result.error_kind.map(ErrorKind::as_str),
                detail = result.error_message.as_deref().unwrap_or_default(),
                "probe failed"
            );
        }
        results.push(result);
    }

    if let Err(error) = save_probes(state, job.channel_id, &job.listings, &results).await {
        tracing::warn!(channel_id = %job.channel_id, %error, "failed to save probes");
    }

    for (listing, result) in job.listings.iter().zip(&results) {
        subsidy::record(
            state,
            listing.listing_id,
            SubsidyKind::Probe,
            TokenSpend::of(result),
        )
        .await;
    }

    if let Err(error) = update_channel_health(state, job.channel_id, &results).await {
        tracing::warn!(channel_id = %job.channel_id, %error, "failed to update channel health");
    }

    if results.iter().any(ProbeResult::ok) {
        for (listing, result) in job.listings.iter().zip(&results) {
            if result.error_kind != Some(ErrorKind::ModelUnsupported) {
                continue;
            }
            match delist_unsupported(state, listing, result).await {
                Ok(true) => tracing::warn!(
                    channel_id = %job.channel_id,
                    listing_id = %listing.listing_id,
                    model = %listing.base_model_id,
                    "listing paused, upstream does not support the model"
                ),
                Ok(false) => {}
                Err(error) => {
                    tracing::warn!(listing_id = %listing.listing_id, %error, "failed to delist unsupported model");
                }
            }
        }
    }

    let failures = results.iter().filter(|r| !r.ok()).count();
    RoundStats {
        probes: results.len(),
        failures,
    }
}

async fn delist_unsupported(
    state: &MonitorState,
    listing: &ListingTarget,
    result: &ProbeResult,
) -> Result<bool, sqlx::Error> {
    let reason = format!(
        "连续 {UNSUPPORTED_DELIST_ROUNDS} 轮监测上游都不支持该模型，已自动下架。{}",
        result.error_message.as_deref().unwrap_or_default()
    );
    let updated = sqlx::query(
        "UPDATE listings l
         SET status = 'paused', test_status = 'failed', test_error = $3, tested_at = now(),
             test_claimed_at = NULL
         WHERE l.id = $1 AND l.upstream_model = $2 AND l.status = 'active'
           AND l.test_status IS DISTINCT FROM 'pending'
           AND (SELECT count(*) = $4
                       AND bool_and(recent.error_kind IS NOT DISTINCT FROM 'model_unsupported')
                FROM (SELECT p.error_kind FROM listing_probes p
                      WHERE p.listing_id = l.id AND p.upstream_model = l.upstream_model
                        AND p.created_at > COALESCE(l.tested_at, '-infinity')
                      ORDER BY p.created_at DESC
                      LIMIT $4) recent)",
    )
    .bind(listing.listing_id)
    .bind(&listing.upstream_model)
    .bind(reason)
    .bind(UNSUPPORTED_DELIST_ROUNDS)
    .execute(&state.db)
    .await?;
    Ok(updated.rows_affected() > 0)
}

async fn save_probes(
    state: &MonitorState,
    channel_id: Uuid,
    listings: &[ListingTarget],
    results: &[ProbeResult],
) -> Result<(), sqlx::Error> {
    let mut tx = state.db.begin().await?;
    for (listing, result) in listings.iter().zip(results) {
        sqlx::query(
            "INSERT INTO listing_probes
                (listing_id, channel_id, base_model_id, upstream_model, ok, error_kind, status_code,
                 error_message, ttft_ms, latency_ms, completion_tokens, tokens_estimated,
                 injected_tokens)
             SELECT l.id, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
             FROM listings l WHERE l.id = $1
             FOR KEY SHARE",
        )
        .bind(listing.listing_id)
        .bind(channel_id)
        .bind(&listing.base_model_id)
        .bind(&listing.upstream_model)
        .bind(result.ok())
        .bind(result.error_kind.map(ErrorKind::as_str))
        .bind(result.status_code)
        .bind(result.error_message.as_deref())
        .bind(result.ttft_ms)
        .bind(result.latency_ms)
        .bind(result.completion_tokens)
        .bind(result.tokens_estimated)
        .bind(result.injected_tokens())
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

#[derive(Debug, PartialEq)]
struct RoundHealth {
    tripped: bool,
    last_error: Option<String>,
}

fn channel_health(results: &[ProbeResult], trip_below_pct: f64) -> Option<RoundHealth> {
    let considered = results
        .iter()
        .filter(|r| r.error_kind != Some(ErrorKind::RateLimited))
        .count();
    if considered == 0 {
        return None;
    }
    let ok = results.iter().filter(|r| r.ok()).count();
    let success_pct = ok as f64 * 100.0 / considered as f64;
    let last_error = results
        .iter()
        .find(|r| !r.ok() && r.error_kind != Some(ErrorKind::RateLimited))
        .and_then(|r| r.error_message.clone());
    Some(RoundHealth {
        tripped: success_pct < trip_below_pct,
        last_error,
    })
}

async fn update_channel_health(
    state: &MonitorState,
    channel_id: Uuid,
    results: &[ProbeResult],
) -> Result<(), sqlx::Error> {
    let Some(health) = channel_health(results, state.config.breaker_trip_below_pct) else {
        return Ok(());
    };
    sqlx::query(
        "UPDATE channels
         SET last_error = $2, last_checked_at = now(),
             breaker_tripped_at = CASE WHEN $3 AND status <> 'disabled' THEN now()
                                       ELSE breaker_tripped_at END,
             breaker_reason = CASE WHEN $3 AND status <> 'disabled' THEN $2
                                   ELSE breaker_reason END,
             status = CASE
                 WHEN status = 'disabled' THEN status
                 WHEN $3 THEN 'disabled'
                 WHEN status = 'unhealthy' THEN 'active'
                 ELSE status END
         WHERE id = $1",
    )
    .bind(channel_id)
    .bind(health.last_error)
    .bind(health.tripped)
    .execute(&state.db)
    .await?;
    Ok(())
}

async fn acquire_lock(pool: &RedisPool, token: &str, ttl_secs: u64) -> Result<bool, String> {
    let mut conn = pool.get().await.map_err(|e| e.to_string())?;
    let acquired: Option<String> = redis::cmd("SET")
        .arg(LOCK_KEY)
        .arg(token)
        .arg("NX")
        .arg("EX")
        .arg(ttl_secs)
        .query_async(&mut conn)
        .await
        .map_err(|e| e.to_string())?;
    Ok(acquired.is_some())
}

async fn release_lock(pool: &RedisPool, token: &str) {
    let result = match pool.get().await {
        Ok(mut conn) => redis::cmd("EVAL")
            .arg(RELEASE_LOCK_SCRIPT)
            .arg(1)
            .arg(LOCK_KEY)
            .arg(token)
            .query_async::<i64>(&mut conn)
            .await
            .map(|_| ())
            .map_err(|e| e.to_string()),
        Err(e) => Err(e.to_string()),
    };
    if let Err(error) = result {
        tracing::warn!(%error, "failed to release probe lock");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok() -> ProbeResult {
        ProbeResult {
            error_kind: None,
            status_code: Some(200),
            error_message: None,
            ttft_ms: Some(300),
            latency_ms: Some(900),
            prompt_tokens: None,
            completion_tokens: Some(40),
            tokens_estimated: false,
            output: None,
            truncated: false,
        }
    }

    fn fail(kind: ErrorKind, msg: &str) -> ProbeResult {
        ProbeResult::failure(kind, None, msg)
    }

    #[test]
    fn health_trips_below_threshold() {
        let half = [
            fail(ErrorKind::Http, "x"),
            ok(),
            ok(),
            fail(ErrorKind::Timeout, "t"),
        ];
        let health = channel_health(&half, 50.0).unwrap();
        assert!(!health.tripped);
        assert_eq!(health.last_error.as_deref(), Some("x"));
        let mostly_bad = [fail(ErrorKind::Http, "x"), fail(ErrorKind::Http, "y"), ok()];
        assert!(channel_health(&mostly_bad, 50.0).unwrap().tripped);
    }

    #[test]
    fn health_all_ok_round() {
        let health = channel_health(&[ok(), ok()], 50.0).unwrap();
        assert_eq!(
            health,
            RoundHealth {
                tripped: false,
                last_error: None
            }
        );
    }

    #[test]
    fn health_rate_limits_are_ignored() {
        assert_eq!(
            channel_health(&[fail(ErrorKind::RateLimited, "429")], 50.0),
            None
        );
        assert_eq!(channel_health(&[], 50.0), None);
        let health = channel_health(&[fail(ErrorKind::RateLimited, "429"), ok()], 50.0).unwrap();
        assert!(!health.tripped);
        assert_eq!(health.last_error, None);
    }

    #[test]
    fn health_all_failed_reports_first_real_error() {
        let health = channel_health(
            &[
                fail(ErrorKind::RateLimited, "429"),
                fail(ErrorKind::Auth, "bad key"),
            ],
            50.0,
        )
        .unwrap();
        assert!(health.tripped);
        assert_eq!(health.last_error.as_deref(), Some("bad key"));
    }

    #[test]
    fn group_keeps_channel_order() {
        let row = |channel: u128, model: &str| TargetRow {
            listing_id: Uuid::new_v4(),
            channel_id: Uuid::from_u128(channel),
            base_model_id: model.into(),
            upstream_model: model.into(),
            protocol: "openai".into(),
            base_url: "https://a.example.com/v1".into(),
            api_key_ciphertext: vec![],
            api_key_nonce: vec![],
            rpm_limit: None,
        };
        let jobs = group_by_channel(vec![row(1, "a"), row(1, "b"), row(2, "c")]);
        assert_eq!(jobs.len(), 2);
        assert_eq!(jobs[0].listings.len(), 2);
        assert_eq!(jobs[1].listings[0].base_model_id, "c");
    }
}
