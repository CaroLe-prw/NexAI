use std::{collections::HashMap, time::Duration};

use common::{InfraError, PgPool, RedisPool, redis};
use serde::{Deserialize, Serialize};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::{hold, state::AppState};
use common::billing::{Bill, ImageUsage, SearchUsage, TokenUsage};

const PENDING_KEY: &str = "gateway:settle:pending";
const RECOVERY_INTERVAL: Duration = Duration::from_secs(60);
const RECOVERY_MIN_AGE_MS: i64 = 60_000;
const DIRECT_RETRIES: u32 = 3;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsageRecord {
    pub request_id: String,
    pub user_id: Uuid,
    pub api_key_id: Uuid,
    pub merchant_id: Option<Uuid>,
    pub merchant_user_id: Option<Uuid>,
    pub listing_id: Option<Uuid>,
    pub base_model_id: String,
    pub protocol: String,
    pub stream: bool,
    pub usage: TokenUsage,
    #[serde(default)]
    pub images: Option<ImageUsage>,
    #[serde(default)]
    pub searches: Option<SearchUsage>,
    pub bill: Bill,
    pub status_code: i32,
    pub error_message: Option<String>,
    pub ttft_ms: Option<i32>,
    pub latency_ms: Option<i32>,
    #[serde(default)]
    pub injected_tokens: Option<i32>,
    pub client_ip: String,
    pub received_at_ms: i64,
    pub queued_at_ms: i64,
}

pub async fn finalize(state: &AppState, mut record: UsageRecord) -> bool {
    record.queued_at_ms = now_ms();
    let billable = record.bill.cost_micros > 0;
    if billable && let Err(error) = enqueue(&state.redis, &record).await {
        tracing::error!(%error, request_id = record.request_id, "queue settlement failed");
    }
    for attempt in 1..=DIRECT_RETRIES {
        match settle(&state.db, &record).await {
            Ok(_) => {
                if billable {
                    dequeue(&state.redis, &record.request_id).await;
                }
                return true;
            }
            Err(error) => {
                tracing::error!(%error, attempt, request_id = record.request_id, "settle failed");
                tokio::time::sleep(Duration::from_millis(200 * u64::from(attempt))).await;
            }
        }
    }
    !billable
}

pub async fn recover_loop(state: AppState) {
    loop {
        if let Err(error) = recover(&state).await {
            tracing::error!(%error, "recover pending settlements failed");
        }
        tokio::time::sleep(RECOVERY_INTERVAL).await;
    }
}

async fn recover(state: &AppState) -> Result<(), InfraError> {
    let mut conn = state.redis.get().await?;
    let pending: HashMap<String, String> = redis::cmd("HGETALL")
        .arg(PENDING_KEY)
        .query_async(&mut conn)
        .await?;
    drop(conn);
    for (request_id, raw) in pending {
        let record: UsageRecord = match serde_json::from_str(&raw) {
            Ok(record) => record,
            Err(error) => {
                tracing::error!(%error, request_id, "pending settlement is unreadable");
                continue;
            }
        };
        if now_ms() - record.queued_at_ms < RECOVERY_MIN_AGE_MS {
            continue;
        }
        match settle(&state.db, &record).await {
            Ok(inserted) => {
                tracing::info!(request_id, inserted, "pending settlement recovered");
                dequeue(&state.redis, &request_id).await;
                hold::release(&state.redis, &request_id, record.user_id, record.api_key_id).await;
            }
            Err(error) => tracing::error!(%error, request_id, "pending settlement still failing"),
        }
    }
    Ok(())
}

async fn enqueue(pool: &RedisPool, record: &UsageRecord) -> Result<(), String> {
    let raw = serde_json::to_string(record).map_err(|error| error.to_string())?;
    let mut conn = pool.get().await.map_err(|error| error.to_string())?;
    redis::cmd("HSET")
        .arg(PENDING_KEY)
        .arg(&record.request_id)
        .arg(raw)
        .query_async(&mut conn)
        .await
        .map_err(|error| error.to_string())
}

async fn dequeue(pool: &RedisPool, request_id: &str) {
    let result: Result<(), String> = async {
        let mut conn = pool.get().await.map_err(|error| error.to_string())?;
        redis::cmd("HDEL")
            .arg(PENDING_KEY)
            .arg(request_id)
            .query_async(&mut conn)
            .await
            .map_err(|error| error.to_string())
    }
    .await;
    if let Err(error) = result {
        tracing::warn!(%error, request_id, "remove pending settlement failed");
    }
}

pub async fn settle(db: &PgPool, record: &UsageRecord) -> Result<bool, sqlx::Error> {
    let mut tx = db.begin().await?;
    if !insert_usage_log(&mut tx, record).await? {
        return Ok(false);
    }
    if record.bill.cost_micros > 0 {
        move_funds(&mut tx, record).await?;
    }
    tx.commit().await?;
    Ok(true)
}

async fn insert_usage_log(
    tx: &mut Transaction<'_, Postgres>,
    record: &UsageRecord,
) -> Result<bool, sqlx::Error> {
    let bill = &record.bill;
    let usage = &record.usage;
    let inserted: Option<i64> = sqlx::query_scalar(
        "INSERT INTO usage_logs (request_id, user_id, api_key_id, merchant_id, listing_id,
            base_model_id, protocol, stream, prompt_tokens, completion_tokens, cache_read_tokens,
            cache_write_5m_tokens, cache_write_1h_tokens, multiplier_bps, long_context,
            time_price_id, cost_micros, merchant_earning_micros, platform_fee_micros, status_code,
            error_message, ttft_ms, latency_ms, client_ip, created_at, input_price_micros,
            output_price_micros, cache_read_price_micros, cache_write_5m_price_micros,
            cache_write_1h_price_micros, long_context_input_bps, long_context_output_bps,
            time_input_bps, time_output_bps, injected_tokens, image_count, image_size,
            image_price_micros, search_count, search_price_micros, search_kind)
         VALUES ($1, $2, (SELECT id FROM api_keys WHERE id = $3), $4,
            (SELECT id FROM listings WHERE id = $5), $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
            (SELECT id FROM base_model_time_prices WHERE id = $16), $17, $18, $19, $20, $21, $22,
            $23, $24::inet, 'epoch'::timestamptz + $25 * interval '1 millisecond', $26, $27, $28,
            $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40, $41)
         ON CONFLICT (request_id) DO NOTHING
         RETURNING id",
    )
    .bind(&record.request_id)
    .bind(record.user_id)
    .bind(record.api_key_id)
    .bind(record.merchant_id)
    .bind(record.listing_id)
    .bind(&record.base_model_id)
    .bind(&record.protocol)
    .bind(record.stream)
    .bind(usage.prompt)
    .bind(usage.completion)
    .bind(usage.cache_read)
    .bind(usage.cache_write_5m)
    .bind(usage.cache_write_1h)
    .bind(bill.multiplier_bps)
    .bind(bill.long_context)
    .bind(bill.time_price_id)
    .bind(bill.cost_micros)
    .bind(bill.merchant_earning_micros)
    .bind(bill.platform_fee_micros)
    .bind(record.status_code)
    .bind(record.error_message.as_deref())
    .bind(record.ttft_ms)
    .bind(record.latency_ms)
    .bind(&record.client_ip)
    .bind(record.received_at_ms)
    .bind(bill.input_price_micros)
    .bind(bill.output_price_micros)
    .bind(bill.cache_read_price_micros)
    .bind(bill.cache_write_5m_price_micros)
    .bind(bill.cache_write_1h_price_micros)
    .bind(bill.long_context_input_bps)
    .bind(bill.long_context_output_bps)
    .bind(bill.time_input_bps)
    .bind(bill.time_output_bps)
    .bind(record.injected_tokens)
    .bind(record.images.map(|images| images.count))
    .bind(record.images.map(|images| images.size.as_str()))
    .bind(record.images.map(|images| images.price_micros))
    .bind(record.searches.map(|searches| searches.count))
    .bind(record.searches.map(|searches| searches.price_micros))
    .bind(
        record
            .searches
            .map(|searches| if searches.fetch { "fetch" } else { "search" }),
    )
    .fetch_optional(&mut **tx)
    .await?;
    Ok(inserted.is_some())
}

async fn move_funds(
    tx: &mut Transaction<'_, Postgres>,
    record: &UsageRecord,
) -> Result<(), sqlx::Error> {
    let merchant_user_id = record.merchant_user_id.ok_or(sqlx::Error::RowNotFound)?;
    sqlx::query(
        "INSERT INTO wallets (user_id, kind) VALUES ($1, 'consumer'), ($2, 'merchant')
         ON CONFLICT (user_id, kind) DO NOTHING",
    )
    .bind(record.user_id)
    .bind(merchant_user_id)
    .execute(&mut **tx)
    .await?;
    let wallets: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT id, kind FROM wallets
         WHERE (user_id = $1 AND kind = 'consumer') OR (user_id = $2 AND kind = 'merchant')
         ORDER BY id
         FOR UPDATE",
    )
    .bind(record.user_id)
    .bind(merchant_user_id)
    .fetch_all(&mut **tx)
    .await?;
    let wallet = |kind: &str| {
        wallets
            .iter()
            .find(|(_, k)| k == kind)
            .map(|(id, _)| *id)
            .ok_or(sqlx::Error::RowNotFound)
    };
    let memo = format!("模型调用 {}", record.base_model_id);
    apply_entry(
        tx,
        wallet("consumer")?,
        "usage",
        -record.bill.cost_micros,
        record,
        &memo,
    )
    .await?;
    if record.bill.merchant_earning_micros > 0 {
        apply_entry(
            tx,
            wallet("merchant")?,
            "earning",
            record.bill.merchant_earning_micros,
            record,
            &memo,
        )
        .await?;
    }
    Ok(())
}

async fn apply_entry(
    tx: &mut Transaction<'_, Postgres>,
    wallet_id: Uuid,
    kind: &str,
    amount_micros: i64,
    record: &UsageRecord,
    memo: &str,
) -> Result<(), sqlx::Error> {
    let balance_after: i64 = sqlx::query_scalar(
        "UPDATE wallets SET balance_micros = balance_micros + $2 WHERE id = $1
         RETURNING balance_micros",
    )
    .bind(wallet_id)
    .bind(amount_micros)
    .fetch_one(&mut **tx)
    .await?;
    sqlx::query(
        "INSERT INTO ledger_entries (wallet_id, kind, amount_micros, balance_after_micros,
            ref_type, ref_id, memo)
         VALUES ($1, $2, $3, $4, 'usage_log', $5, $6)",
    )
    .bind(wallet_id)
    .bind(kind)
    .bind(amount_micros)
    .bind(balance_after)
    .bind(&record.request_id)
    .bind(memo)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}
