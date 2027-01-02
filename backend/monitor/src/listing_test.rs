use std::{collections::HashMap, sync::Arc};

use common::upstream::Protocol;
use sqlx::FromRow;
use tokio::{
    sync::Semaphore,
    task::{self, JoinSet},
    time::MissedTickBehavior,
};
use uuid::Uuid;

use crate::{
    fingerprint::{self, CHALLENGE_COUNT, Limits},
    probe::{ChannelProber, ChatSpec, ProbeResult},
    state::MonitorState,
};

const CHANNEL_CONCURRENCY: usize = 3;
const CLAIM_EXPIRE_GRACE_SECS: f64 = 60.0;
const MAX_ERROR_CHARS: usize = 300;

#[derive(Debug, FromRow)]
struct ClaimedRow {
    id: Uuid,
    channel_id: Uuid,
    base_model_id: String,
    upstream_model: String,
    claim_us: i64,
    protocol: String,
    base_url: String,
    api_key_ciphertext: Vec<u8>,
    api_key_nonce: Vec<u8>,
    fingerprint_enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Outcome {
    passed: bool,
    error: Option<String>,
}

impl Outcome {
    fn from_probe(result: &ProbeResult) -> Self {
        if result.ok() {
            Self {
                passed: true,
                error: None,
            }
        } else {
            Self::failed(result.error_message.as_deref().unwrap_or("上游未正常响应"))
        }
    }

    fn failed(detail: &str) -> Self {
        Self {
            passed: false,
            error: Some(detail.chars().take(MAX_ERROR_CHARS).collect()),
        }
    }
}

pub async fn run(state: Arc<MonitorState>) {
    tracing::info!(
        poll_secs = state.config.test_poll.as_secs(),
        concurrency = state.config.test_concurrency,
        "listing test worker started"
    );
    let semaphore = Arc::new(Semaphore::new(state.config.test_concurrency));
    let mut tasks: JoinSet<()> = JoinSet::new();
    let mut running: HashMap<task::Id, Uuid> = HashMap::new();
    let mut ticker = tokio::time::interval(state.config.test_poll);
    ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        tokio::select! {
            _ = ticker.tick() => {
                let channels = match pending_channels(&state).await {
                    Ok(channels) => channels,
                    Err(error) => {
                        tracing::warn!(%error, "failed to list pending listing tests");
                        continue;
                    }
                };
                for channel_id in channels {
                    if running.values().any(|id| *id == channel_id) {
                        continue;
                    }
                    let handle =
                        tasks.spawn(test_channel(state.clone(), semaphore.clone(), channel_id));
                    running.insert(handle.id(), channel_id);
                }
            }
            Some(joined) = tasks.join_next_with_id() => match joined {
                Ok((id, ())) => {
                    running.remove(&id);
                }
                Err(error) => {
                    running.remove(&error.id());
                    tracing::error!(%error, "listing test task panicked");
                }
            },
        }
    }
}

fn claim_expire_secs(state: &MonitorState) -> f64 {
    let limits = fingerprint_limits(state);
    (state.config.test_timeout + limits.total).as_secs_f64() + CLAIM_EXPIRE_GRACE_SECS
}

fn fingerprint_limits(state: &MonitorState) -> Limits {
    let question = state.config.fingerprint_timeout;
    Limits {
        question,
        total: question * CHALLENGE_COUNT as u32,
    }
}

async fn pending_channels(state: &MonitorState) -> Result<Vec<Uuid>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT channel_id FROM listings
         WHERE test_status = 'pending' AND status <> 'banned'
           AND (test_claimed_at IS NULL
                OR test_claimed_at < now() - make_interval(secs => $1))
         GROUP BY channel_id
         ORDER BY min(updated_at)",
    )
    .bind(claim_expire_secs(state))
    .fetch_all(&state.db)
    .await
}

async fn claim_next(
    state: &MonitorState,
    channel_id: Uuid,
) -> Result<Option<ClaimedRow>, sqlx::Error> {
    sqlx::query_as(
        "WITH picked AS (
             SELECT id FROM listings
             WHERE channel_id = $1 AND test_status = 'pending' AND status <> 'banned'
               AND (test_claimed_at IS NULL
                    OR test_claimed_at < now() - make_interval(secs => $2))
             ORDER BY updated_at, base_model_id
             LIMIT 1
             FOR UPDATE SKIP LOCKED
         )
         UPDATE listings l
         SET test_claimed_at = now()
         FROM picked, channels c, base_models b
         WHERE l.id = picked.id AND c.id = l.channel_id AND b.id = l.base_model_id
         RETURNING l.id, l.channel_id, l.base_model_id, l.upstream_model,
                   (EXTRACT(EPOCH FROM l.test_claimed_at) * 1000000)::bigint AS claim_us,
                   c.protocol, c.base_url, c.api_key_ciphertext, c.api_key_nonce,
                   b.fingerprint_enabled",
    )
    .bind(channel_id)
    .bind(claim_expire_secs(state))
    .fetch_optional(&state.db)
    .await
}

async fn test_channel(state: Arc<MonitorState>, semaphore: Arc<Semaphore>, channel_id: Uuid) {
    let _turn = state.channel_queue.urgent_turn(channel_id).await;
    run_lanes(CHANNEL_CONCURRENCY, || {
        test_pending(state.clone(), semaphore.clone(), channel_id)
    })
    .await;
}

async fn run_lanes<F>(count: usize, lane: impl Fn() -> F)
where
    F: Future<Output = ()> + Send + 'static,
{
    let mut lanes = JoinSet::new();
    for _ in 0..count {
        lanes.spawn(lane());
    }
    while let Some(joined) = lanes.join_next().await {
        if let Err(error) = joined {
            tracing::error!(%error, "listing test lane panicked");
        }
    }
}

async fn test_pending(state: Arc<MonitorState>, semaphore: Arc<Semaphore>, channel_id: Uuid) {
    loop {
        let Ok(_permit) = semaphore.acquire().await else {
            return;
        };
        let row = match claim_next(&state, channel_id).await {
            Ok(Some(row)) => row,
            Ok(None) => return,
            Err(error) => {
                tracing::warn!(%channel_id, %error, "failed to claim listing test");
                return;
            }
        };
        let outcome = test_listing(&state, &row).await;
        tracing::info!(
            listing_id = %row.id,
            channel_id = %row.channel_id,
            passed = outcome.passed,
            detail = outcome.error.as_deref().unwrap_or_default(),
            "listing test finished"
        );
        if let Err(error) = save_outcome(&state, &row, &outcome).await {
            tracing::warn!(listing_id = %row.id, %error, "failed to save listing test");
        }
    }
}

async fn test_listing(state: &MonitorState, row: &ClaimedRow) -> Outcome {
    let Some(protocol) = Protocol::parse(&row.protocol) else {
        return Outcome::failed("渠道协议无效，请编辑渠道后重新检测");
    };
    let api_key = match state
        .cipher
        .decrypt(&row.api_key_ciphertext, &row.api_key_nonce)
        .ok()
        .and_then(|plain| String::from_utf8(plain).ok())
    {
        Some(key) => key,
        None => {
            tracing::error!(channel_id = %row.channel_id, "failed to decrypt channel key");
            return Outcome::failed("渠道密钥无法解密，请重新填写 API Key 后再检测");
        }
    };
    let prober = match ChannelProber::connect(protocol, &row.base_url, api_key).await {
        Ok(prober) => prober,
        Err(failure) => return Outcome::from_probe(&failure),
    };
    let result = prober
        .probe(&row.upstream_model, ChatSpec::listing_test(&state.config))
        .await;
    let outcome = Outcome::from_probe(&result);
    if !outcome.passed {
        return outcome;
    }
    if !row.fingerprint_enabled {
        return outcome;
    }
    if !state.fingerprinter.supports(&row.base_model_id) {
        tracing::info!(
            listing_id = %row.id,
            model = %row.base_model_id,
            "model has no reference fingerprint, skip fingerprint check"
        );
        return outcome;
    }
    let result = fingerprint::check(
        &state.fingerprinter,
        &prober,
        &row.base_model_id,
        &row.upstream_model,
        fingerprint_limits(state),
        &mut Vec::new(),
    )
    .await;
    if let Err(error) = fingerprint::save(&state.db, row.id, &row.upstream_model, &result).await {
        tracing::warn!(listing_id = %row.id, %error, "failed to save fingerprint");
    }
    match result.and_then(|report| report.ensure_match(&row.base_model_id)) {
        Ok(()) => outcome,
        Err(detail) => Outcome::failed(&detail),
    }
}

async fn save_outcome(
    state: &MonitorState,
    row: &ClaimedRow,
    outcome: &Outcome,
) -> Result<(), sqlx::Error> {
    let result = sqlx::query(
        "UPDATE listings
         SET status = CASE WHEN $2 THEN 'active' ELSE 'paused' END,
             test_status = CASE WHEN $2 THEN 'passed' ELSE 'failed' END,
             test_error = $3,
             tested_at = now(),
             test_claimed_at = NULL
         WHERE id = $1
           AND status <> 'banned'
           AND test_status = 'pending'
           AND upstream_model = $4
           AND (EXTRACT(EPOCH FROM test_claimed_at) * 1000000)::bigint = $5",
    )
    .bind(row.id)
    .bind(outcome.passed)
    .bind(outcome.error.as_deref())
    .bind(&row.upstream_model)
    .bind(row.claim_us)
    .execute(&state.db)
    .await?;
    if result.rows_affected() == 0 {
        tracing::debug!(listing_id = %row.id, "listing changed during test, result discarded");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::{
        sync::atomic::{AtomicUsize, Ordering},
        time::Duration,
    };

    use super::*;
    use crate::probe::ErrorKind;

    #[test]
    fn outcome_from_probe() {
        let ok = ProbeResult {
            error_kind: None,
            status_code: Some(200),
            error_message: None,
            ttft_ms: Some(100),
            latency_ms: Some(200),
            prompt_tokens: None,
            completion_tokens: Some(2),
            tokens_estimated: false,
            output: None,
            truncated: false,
        };
        assert_eq!(
            Outcome::from_probe(&ok),
            Outcome {
                passed: true,
                error: None
            }
        );
        let bad = ProbeResult::failure(ErrorKind::Http, None, "上游返回 HTTP 404: not found");
        assert_eq!(
            Outcome::from_probe(&bad),
            Outcome {
                passed: false,
                error: Some("上游返回 HTTP 404: not found".into())
            }
        );
        assert_eq!(
            Outcome::failed(&"x".repeat(1000))
                .error
                .unwrap()
                .chars()
                .count(),
            MAX_ERROR_CHARS
        );
    }

    #[tokio::test]
    async fn lanes_share_the_queue_up_to_the_limit() {
        let left = Arc::new(AtomicUsize::new(7));
        let done = Arc::new(AtomicUsize::new(0));
        let active = Arc::new(AtomicUsize::new(0));
        let peak = Arc::new(AtomicUsize::new(0));
        run_lanes(CHANNEL_CONCURRENCY, || {
            let (left, done) = (left.clone(), done.clone());
            let (active, peak) = (active.clone(), peak.clone());
            async move {
                while left
                    .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
                    .is_ok()
                {
                    let now = active.fetch_add(1, Ordering::SeqCst) + 1;
                    peak.fetch_max(now, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_millis(20)).await;
                    active.fetch_sub(1, Ordering::SeqCst);
                    done.fetch_add(1, Ordering::SeqCst);
                }
            }
        })
        .await;
        assert_eq!(done.load(Ordering::SeqCst), 7);
        assert_eq!(peak.load(Ordering::SeqCst), CHANNEL_CONCURRENCY);
    }
}
