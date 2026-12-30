use std::sync::Arc;

use common::upstream::Protocol;
use sqlx::FromRow;
use tokio::{sync::Semaphore, task::JoinSet};
use uuid::Uuid;

use crate::{
    fingerprint,
    probe::{ChannelProber, ChatSpec, ProbeResult},
    state::MonitorState,
};

const CLAIM_BATCH: i64 = 32;
const CLAIM_EXPIRE_GRACE_SECS: u64 = 60;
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
    loop {
        match run_once(&state).await {
            Ok(0) => tokio::time::sleep(state.config.test_poll).await,
            Ok(count) => tracing::info!(count, "listing tests finished"),
            Err(error) => {
                tracing::warn!(%error, "listing test batch failed");
                tokio::time::sleep(state.config.test_poll).await;
            }
        }
    }
}

async fn run_once(state: &Arc<MonitorState>) -> Result<usize, sqlx::Error> {
    let listing_secs =
        state.config.test_timeout.as_secs() + state.config.fingerprint_timeout.as_secs();
    let rounds = (CLAIM_BATCH as u64).div_ceil(state.config.test_concurrency as u64);
    let claim_expire_secs = listing_secs * rounds + CLAIM_EXPIRE_GRACE_SECS;
    let rows: Vec<ClaimedRow> = sqlx::query_as(
        "WITH picked AS (
             SELECT id FROM listings
             WHERE test_status = 'pending' AND status <> 'banned'
               AND (test_claimed_at IS NULL
                    OR test_claimed_at < now() - make_interval(secs => $2::double precision))
             ORDER BY updated_at
             LIMIT $1
             FOR UPDATE SKIP LOCKED
         )
         UPDATE listings l
         SET test_claimed_at = now()
         FROM picked, channels c
         WHERE l.id = picked.id AND c.id = l.channel_id
         RETURNING l.id, l.channel_id, l.base_model_id, l.upstream_model,
                   (EXTRACT(EPOCH FROM l.test_claimed_at) * 1000000)::bigint AS claim_us,
                   c.protocol, c.base_url, c.api_key_ciphertext, c.api_key_nonce",
    )
    .bind(CLAIM_BATCH)
    .bind(claim_expire_secs as f64)
    .fetch_all(&state.db)
    .await?;
    if rows.is_empty() {
        return Ok(0);
    }

    let count = rows.len();
    let semaphore = Arc::new(Semaphore::new(state.config.test_concurrency));
    let mut tasks = JoinSet::new();
    for row in rows {
        let state = state.clone();
        let semaphore = semaphore.clone();
        tasks.spawn(async move {
            let Ok(_permit) = semaphore.acquire_owned().await else {
                return;
            };
            let outcome = test_listing(&state, &row).await;
            if !outcome.passed {
                tracing::info!(
                    listing_id = %row.id,
                    channel_id = %row.channel_id,
                    detail = outcome.error.as_deref().unwrap_or_default(),
                    "listing test failed"
                );
            }
            if let Err(error) = save_outcome(&state, &row, &outcome).await {
                tracing::warn!(listing_id = %row.id, %error, "failed to save listing test");
            }
        });
    }
    while let Some(joined) = tasks.join_next().await {
        if let Err(error) = joined {
            tracing::error!(%error, "listing test task panicked");
        }
    }
    Ok(count)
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
        Ok(prober) => Arc::new(prober),
        Err(failure) => return Outcome::from_probe(&failure),
    };
    let result = prober
        .probe(&row.upstream_model, ChatSpec::listing_test(&state.config))
        .await;
    let outcome = Outcome::from_probe(&result);
    if !outcome.passed {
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
        prober,
        &row.base_model_id,
        &row.upstream_model,
        state.config.fingerprint_timeout,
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
}
