use std::{collections::HashMap, sync::Arc, time::Duration};

use common::{redis, upstream::Protocol};
use sqlx::FromRow;
use tokio::{sync::Semaphore, task::JoinSet, time::MissedTickBehavior};
use uuid::Uuid;

use super::{Limits, REFUSED_PREFIX, Report, check, save, save_unsupported};
use crate::{
    probe::ChannelProber,
    state::MonitorState,
    subsidy::{self, SubsidyKind, TokenSpend},
};

const POLL_INTERVAL: Duration = Duration::from_secs(60);
const RETRY_FAILED_SECS: f64 = 3600.0;
const RETRY_REFUSED_SECS: f64 = 24.0 * 3600.0;
const BATCH: i64 = 100;
const CONCURRENCY: usize = 2;
const CLAIM_GRACE_SECS: u64 = 60;
const MIN_TIMEOUT: Duration = Duration::from_secs(300);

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
}

pub async fn run(state: Arc<MonitorState>) {
    tracing::info!(
        interval_secs = state.config.fingerprint_interval.as_secs(),
        "fingerprint worker started"
    );
    let mut ticker = tokio::time::interval(POLL_INTERVAL);
    ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        ticker.tick().await;
        match run_due(&state).await {
            Ok(0) => {}
            Ok(count) => tracing::info!(count, "fingerprint round finished"),
            Err(error) => tracing::warn!(%error, "fingerprint round failed"),
        }
        if let Err(error) = sqlx::query(
            "DELETE FROM listing_fingerprints WHERE created_at < now() - make_interval(days => $1)",
        )
        .bind(state.config.quality_retention_days)
        .execute(&state.db)
        .await
        {
            tracing::warn!(%error, "failed to delete expired fingerprints");
        }
    }
}

async fn run_due(state: &Arc<MonitorState>) -> Result<usize, sqlx::Error> {
    let targets: Vec<TargetRow> = sqlx::query_as(
        "SELECT l.id AS listing_id, l.channel_id, l.base_model_id, l.upstream_model,
                c.protocol, c.base_url, c.api_key_ciphertext, c.api_key_nonce
         FROM listings l
         JOIN channels c ON c.id = l.channel_id
         JOIN merchants m ON m.id = l.merchant_id
         JOIN base_models b ON b.id = l.base_model_id
         WHERE l.status = 'active' AND l.test_status IS DISTINCT FROM 'pending'
           AND c.status IN ('active', 'unhealthy')
           AND m.status = 'approved' AND b.is_active
           AND NOT b.is_image AND l.fingerprint_enabled
           AND NOT EXISTS (
               SELECT 1 FROM listing_fingerprints f
               WHERE f.listing_id = l.id AND f.upstream_model = l.upstream_model
                 AND f.created_at > now() - make_interval(
                     secs => CASE WHEN f.status = 'failed' AND starts_with(f.error, $4) THEN $5
                                  WHEN f.status = 'failed' THEN least($1, $2)
                                  ELSE $1 END))
         ORDER BY random()
         LIMIT $3",
    )
    .bind(state.config.fingerprint_interval.as_secs_f64())
    .bind(RETRY_FAILED_SECS)
    .bind(BATCH)
    .bind(REFUSED_PREFIX)
    .bind(RETRY_REFUSED_SECS)
    .fetch_all(&state.db)
    .await?;
    let count = targets.len();
    let mut channels: HashMap<Uuid, Vec<TargetRow>> = HashMap::new();
    for target in targets {
        channels.entry(target.channel_id).or_default().push(target);
    }
    let semaphore = Arc::new(Semaphore::new(CONCURRENCY));
    let mut tasks = JoinSet::new();
    for targets in channels.into_values() {
        let state = state.clone();
        let semaphore = semaphore.clone();
        tasks.spawn(async move {
            let Ok(_permit) = semaphore.acquire_owned().await else {
                return;
            };
            for target in targets {
                let _turn = state.channel_queue.background_turn(target.channel_id).await;
                if let Err(error) = run_target(&state, &target).await {
                    tracing::warn!(listing_id = %target.listing_id, %error, "failed to save fingerprint");
                }
            }
        });
    }
    while let Some(joined) = tasks.join_next().await {
        if let Err(error) = joined {
            tracing::error!(%error, "fingerprint task panicked");
        }
    }
    Ok(count)
}

async fn run_target(state: &MonitorState, target: &TargetRow) -> Result<(), sqlx::Error> {
    if !state.fingerprinter.supports(&target.base_model_id) {
        return save_unsupported(&state.db, target.listing_id, &target.upstream_model).await;
    }
    match claim(state, target.listing_id).await {
        Ok(true) => {}
        Ok(false) => return Ok(()),
        Err(error) => {
            tracing::warn!(%error, "failed to claim fingerprint check, skip");
            return Ok(());
        }
    }
    let mut spends = Vec::new();
    let result = measure(state, target, &mut spends).await;
    for spend in spends {
        subsidy::record(
            state,
            target.listing_id,
            SubsidyKind::Fingerprint,
            Some(spend),
        )
        .await;
    }
    if let Err(detail) = &result {
        tracing::info!(listing_id = %target.listing_id, detail, "fingerprint check failed");
    }
    save(
        &state.db,
        target.listing_id,
        &target.upstream_model,
        &result,
    )
    .await
}

async fn measure(
    state: &MonitorState,
    target: &TargetRow,
    spends: &mut Vec<TokenSpend>,
) -> Result<Report, String> {
    let protocol = Protocol::parse(&target.protocol).ok_or("渠道协议无效")?;
    let api_key = state
        .cipher
        .decrypt(&target.api_key_ciphertext, &target.api_key_nonce)
        .ok()
        .and_then(|plain| String::from_utf8(plain).ok())
        .ok_or("渠道密钥无法解密")?;
    let prober = ChannelProber::connect(protocol, &target.base_url, api_key)
        .await
        .map_err(|failure| {
            failure
                .error_message
                .unwrap_or_else(|| "无法连接上游".to_owned())
        })?;
    check(
        &state.fingerprinter,
        &prober,
        &target.base_model_id,
        &target.upstream_model,
        Limits {
            question: check_timeout(state),
            total: check_timeout(state),
        },
        spends,
    )
    .await
}

fn check_timeout(state: &MonitorState) -> Duration {
    state.config.fingerprint_timeout.max(MIN_TIMEOUT)
}

async fn claim(state: &MonitorState, listing_id: Uuid) -> Result<bool, String> {
    let mut conn = state.redis.get().await.map_err(|e| e.to_string())?;
    let claimed: Option<String> = redis::cmd("SET")
        .arg(format!("monitor:fingerprint:{listing_id}"))
        .arg("1")
        .arg("NX")
        .arg("EX")
        .arg(check_timeout(state).as_secs() + CLAIM_GRACE_SECS)
        .query_async(&mut conn)
        .await
        .map_err(|e| e.to_string())?;
    Ok(claimed.is_some())
}
