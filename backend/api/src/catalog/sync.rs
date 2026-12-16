use std::{fmt::Write as _, time::Duration};

use common::{PgPool, RedisPool, redis};
use rand_core::{OsRng, RngCore};
use sha2::{Digest, Sha256};
use sqlx::{Postgres, QueryBuilder};
use tokio::task::JoinHandle;

use super::{
    CatalogConfig,
    parse::{CatalogEntry, parse_catalog},
};
use crate::state::AppState;

const LOCK_KEY: &str = "model_catalog:sync_lock";
const LOCK_TTL_SECS: u64 = 15 * 60;
const MIN_EXPECTED_ENTRIES: usize = 200;
const MAX_BODY_BYTES: usize = 64 * 1024 * 1024;
const UPSERT_CHUNK: usize = 500;
const RELEASE_LOCK_SCRIPT: &str = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";
const BUSY_RETRY: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Copy)]
pub enum Trigger {
    Schedule,
    Manual,
}

impl Trigger {
    fn as_str(self) -> &'static str {
        match self {
            Self::Schedule => "schedule",
            Self::Manual => "manual",
        }
    }
}

#[derive(Debug)]
pub enum SyncError {
    Busy,
    Failed(String),
}

impl std::fmt::Display for SyncError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Busy => f.write_str("另一个价格同步任务正在运行"),
            Self::Failed(message) => f.write_str(message),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SyncOutcome {
    Updated,
    Unchanged,
}

#[derive(Debug, Clone)]
pub struct SyncSummary {
    pub run_id: i64,
    pub outcome: SyncOutcome,
    pub total_count: usize,
}

pub fn build_http_client(cfg: &CatalogConfig) -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(concat!("nexai-api/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(10))
        .timeout(cfg.fetch_timeout)
        .build()
        .unwrap_or_else(|error| {
            tracing::warn!(%error, "failed to build catalog http client, using default");
            reqwest::Client::new()
        })
}

pub fn spawn_scheduler(state: AppState) -> Option<JoinHandle<()>> {
    if !state.catalog.enabled {
        tracing::info!("model price sync scheduler disabled");
        return None;
    }
    Some(tokio::spawn(async move {
        tracing::info!(
            interval_secs = state.catalog.interval.as_secs(),
            source = %state.catalog.source_url,
            "model price sync scheduler started"
        );
        loop {
            let wait = match seconds_since_last_success(&state.db).await {
                Ok(Some(elapsed)) => state.catalog.interval.saturating_sub(elapsed),
                Ok(None) => Duration::ZERO,
                Err(error) => {
                    tracing::warn!(%error, "failed to read last model price sync, retry later");
                    state.catalog.retry_after
                }
            };
            if !wait.is_zero() {
                tokio::time::sleep(wait).await;
            }
            match run(&state, Trigger::Schedule).await {
                Ok(summary) => tracing::info!(
                    run_id = summary.run_id,
                    total = summary.total_count,
                    outcome = ?summary.outcome,
                    "scheduled model price sync finished"
                ),
                Err(SyncError::Busy) => tokio::time::sleep(BUSY_RETRY).await,
                Err(error) => {
                    tracing::warn!(%error, "scheduled model price sync failed");
                    tokio::time::sleep(state.catalog.retry_after).await;
                }
            }
        }
    }))
}

pub async fn run(state: &AppState, trigger: Trigger) -> Result<SyncSummary, SyncError> {
    let mut nonce = [0u8; 16];
    OsRng.fill_bytes(&mut nonce);
    let lock_value = sha256_hex(&nonce);
    if !acquire_lock(&state.redis, &lock_value).await? {
        return Err(SyncError::Busy);
    }
    let result = run_locked(state, trigger).await;
    release_lock(&state.redis, &lock_value).await;
    result
}

async fn run_locked(state: &AppState, trigger: Trigger) -> Result<SyncSummary, SyncError> {
    let source_url = state.catalog.source_url.as_str();
    let run_id: i64 = sqlx::query_scalar(
        "INSERT INTO model_price_sync_runs (trigger, status, source_url) VALUES ($1, 'running', $2) RETURNING id",
    )
    .bind(trigger.as_str())
    .bind(source_url)
    .fetch_one(&state.db)
    .await
    .map_err(db_failed("create sync run"))?;

    let result = fetch_and_store(state, source_url).await;
    let (status, hash, total, error) = match &result {
        Ok((summary_outcome, hash, total)) => (
            match summary_outcome {
                SyncOutcome::Updated => "success",
                SyncOutcome::Unchanged => "unchanged",
            },
            Some(hash.clone()),
            *total,
            None,
        ),
        Err(error) => ("failed", None, 0, Some(truncate(&error.to_string(), 1000))),
    };
    let finish = sqlx::query(
        "UPDATE model_price_sync_runs SET status = $2, content_hash = $3, total_count = $4, error = $5, finished_at = now() WHERE id = $1",
    )
    .bind(run_id)
    .bind(status)
    .bind(hash)
    .bind(i32::try_from(total).unwrap_or(i32::MAX))
    .bind(error)
    .execute(&state.db)
    .await;
    if let Err(error) = finish {
        tracing::error!(%error, run_id, "failed to finish model price sync run");
    }

    let (outcome, _, total_count) = result?;
    Ok(SyncSummary {
        run_id,
        outcome,
        total_count,
    })
}

async fn fetch_and_store(
    state: &AppState,
    source_url: &str,
) -> Result<(SyncOutcome, String, usize), SyncError> {
    let body = download(&state.http, source_url).await?;
    let hash = sha256_hex(&body);

    let previous_hash: Option<String> = sqlx::query_scalar(
        "SELECT content_hash FROM model_price_sync_runs WHERE status IN ('success', 'unchanged') AND content_hash IS NOT NULL ORDER BY finished_at DESC LIMIT 1",
    )
    .fetch_optional(&state.db)
    .await
    .map_err(db_failed("load previous hash"))?;
    if previous_hash.as_deref() == Some(hash.as_str()) {
        let total: i64 = sqlx::query_scalar("SELECT count(*) FROM model_price_catalog")
            .fetch_one(&state.db)
            .await
            .map_err(db_failed("count catalog"))?;
        if total > 0 {
            return Ok((SyncOutcome::Unchanged, hash, total as usize));
        }
    }

    let entries = tokio::task::spawn_blocking(move || parse_catalog(&body))
        .await
        .map_err(|e| SyncError::Failed(format!("解析任务异常: {e}")))?
        .map_err(SyncError::Failed)?;
    if entries.len() < MIN_EXPECTED_ENTRIES {
        return Err(SyncError::Failed(format!(
            "价格数据仅解析出 {} 个模型，低于阈值 {MIN_EXPECTED_ENTRIES}，已保留旧数据",
            entries.len()
        )));
    }
    store(&state.db, &entries, source_url).await?;
    Ok((SyncOutcome::Updated, hash, entries.len()))
}

async fn download(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, SyncError> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| SyncError::Failed(format!("拉取价格数据失败: {e}")))?;
    let status = response.status();
    if !status.is_success() {
        return Err(SyncError::Failed(format!(
            "拉取价格数据失败: HTTP {status}"
        )));
    }
    if response
        .content_length()
        .is_some_and(|len| len > MAX_BODY_BYTES as u64)
    {
        return Err(SyncError::Failed("价格数据体积超过上限".into()));
    }
    let body = response
        .bytes()
        .await
        .map_err(|e| SyncError::Failed(format!("读取价格数据失败: {e}")))?;
    if body.len() > MAX_BODY_BYTES {
        return Err(SyncError::Failed("价格数据体积超过上限".into()));
    }
    Ok(body.to_vec())
}

async fn store(db: &PgPool, entries: &[CatalogEntry], source: &str) -> Result<(), SyncError> {
    let mut tx = db.begin().await.map_err(db_failed("begin catalog tx"))?;
    for chunk in entries.chunks(UPSERT_CHUNK) {
        let mut builder: QueryBuilder<Postgres> = QueryBuilder::new(
            "INSERT INTO model_price_catalog (model_key, provider, mode, max_input_tokens, max_output_tokens, input_price_micros, output_price_micros, cache_read_price_micros, cache_write_5m_price_micros, cache_write_1h_price_micros, long_context_threshold, long_context_input_price_micros, long_context_output_price_micros, features, source, synced_at) ",
        );
        builder.push_values(chunk, |mut row, e| {
            row.push_bind(&e.model_key)
                .push_bind(&e.provider)
                .push_bind(&e.mode)
                .push_bind(e.max_input_tokens)
                .push_bind(e.max_output_tokens)
                .push_bind(e.input_price_micros)
                .push_bind(e.output_price_micros)
                .push_bind(e.cache_read_price_micros)
                .push_bind(e.cache_write_5m_price_micros)
                .push_bind(e.cache_write_1h_price_micros)
                .push_bind(e.long_context_threshold)
                .push_bind(e.long_context_input_price_micros)
                .push_bind(e.long_context_output_price_micros)
                .push_bind(&e.features)
                .push_bind(source)
                .push("now()");
        });
        builder.push(
            " ON CONFLICT (model_key) DO UPDATE SET provider = EXCLUDED.provider, mode = EXCLUDED.mode, max_input_tokens = EXCLUDED.max_input_tokens, max_output_tokens = EXCLUDED.max_output_tokens, input_price_micros = EXCLUDED.input_price_micros, output_price_micros = EXCLUDED.output_price_micros, cache_read_price_micros = EXCLUDED.cache_read_price_micros, cache_write_5m_price_micros = EXCLUDED.cache_write_5m_price_micros, cache_write_1h_price_micros = EXCLUDED.cache_write_1h_price_micros, long_context_threshold = EXCLUDED.long_context_threshold, long_context_input_price_micros = EXCLUDED.long_context_input_price_micros, long_context_output_price_micros = EXCLUDED.long_context_output_price_micros, features = EXCLUDED.features, source = EXCLUDED.source, synced_at = EXCLUDED.synced_at",
        );
        builder
            .build()
            .execute(&mut *tx)
            .await
            .map_err(db_failed("upsert catalog"))?;
    }
    sqlx::query("DELETE FROM model_price_catalog WHERE synced_at < now()")
        .execute(&mut *tx)
        .await
        .map_err(db_failed("prune catalog"))?;
    tx.commit().await.map_err(db_failed("commit catalog tx"))
}

async fn seconds_since_last_success(db: &PgPool) -> Result<Option<Duration>, sqlx::Error> {
    let elapsed: Option<f64> = sqlx::query_scalar(
        "SELECT EXTRACT(EPOCH FROM now() - max(finished_at))::float8 FROM model_price_sync_runs WHERE status IN ('success', 'unchanged')",
    )
    .fetch_one(db)
    .await?;
    Ok(elapsed.map(|secs| Duration::from_secs_f64(secs.max(0.0))))
}

async fn acquire_lock(pool: &RedisPool, value: &str) -> Result<bool, SyncError> {
    let mut conn = pool
        .get()
        .await
        .map_err(|e| SyncError::Failed(format!("redis 连接失败: {e}")))?;
    let acquired: Option<String> = redis::cmd("SET")
        .arg(LOCK_KEY)
        .arg(value)
        .arg("NX")
        .arg("EX")
        .arg(LOCK_TTL_SECS)
        .query_async(&mut conn)
        .await
        .map_err(|e| SyncError::Failed(format!("获取同步锁失败: {e}")))?;
    Ok(acquired.is_some())
}

async fn release_lock(pool: &RedisPool, value: &str) {
    let result = match pool.get().await {
        Ok(mut conn) => redis::cmd("EVAL")
            .arg(RELEASE_LOCK_SCRIPT)
            .arg(1)
            .arg(LOCK_KEY)
            .arg(value)
            .query_async::<i64>(&mut conn)
            .await
            .map(|_| ())
            .map_err(|e| e.to_string()),
        Err(e) => Err(e.to_string()),
    };
    if let Err(error) = result {
        tracing::warn!(%error, "failed to release model price sync lock");
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .fold(String::with_capacity(64), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        })
}

fn truncate(text: &str, max_chars: usize) -> String {
    text.chars().take(max_chars).collect()
}

fn db_failed(context: &'static str) -> impl FnOnce(sqlx::Error) -> SyncError {
    move |error| {
        tracing::error!(%error, context, "model price sync database error");
        SyncError::Failed(format!("数据库操作失败: {context}"))
    }
}
