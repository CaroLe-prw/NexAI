use std::{
    collections::{HashMap, HashSet},
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
};

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const KEY_SCHEME: &str = "sk-";
const KEY_RANDOM_LEN: usize = 32;
const KEY_PREFIX_LEN: usize = 7;
const BASE62: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const MAX_KEYS_PER_USER: i64 = 50;
const MAX_NAME_CHARS: usize = 64;
const MAX_ALLOWED_MODELS: usize = 100;
const MAX_MODEL_ID_CHARS: usize = 128;
const MAX_IP_RULES: usize = 100;
const MAX_BINDINGS: usize = 20;
const MULTIPLIER_RANGE: std::ops::RangeInclusive<i32> = 10..=50_000;
const PCT_BPS_RANGE: std::ops::RangeInclusive<i32> = 0..=10_000;
const TTFT_MS_RANGE: std::ops::RangeInclusive<i32> = 1..=600_000;
const IMAGE_PRICE_RANGE: std::ops::RangeInclusive<i64> = 1..=1_000_000_000;
const WEIGHT_RANGE: std::ops::RangeInclusive<i32> = 1..=1000;
const MONTH_TIMEZONE: &str = "Asia/Shanghai";

macro_rules! select_keys {
    ($tail:literal) => {
        concat!(
            "WITH month AS (
                 SELECT date_trunc('month', now() AT TIME ZONE $1) AT TIME ZONE $1 AS start
             )
             SELECT k.id, k.name, k.key_prefix, k.monthly_limit_micros, k.allowed_models,
                    k.ip_whitelist, k.ip_blacklist, k.allow_balance_query, k.status,
                    k.key_ciphertext IS NOT NULL AS can_reveal,
                    COALESCE(u.spent, 0)::bigint AS monthly_spent_micros,
                    COALESCE(u.requests, 0)::bigint AS monthly_requests,
                    (EXTRACT(EPOCH FROM k.last_used_at) * 1000)::bigint AS last_used_at_ms,
                    (EXTRACT(EPOCH FROM k.expires_at) * 1000)::bigint AS expires_at_ms,
                    (EXTRACT(EPOCH FROM k.created_at) * 1000)::bigint AS created_at_ms,
                    (EXTRACT(EPOCH FROM k.updated_at) * 1000)::bigint AS updated_at_ms,
                    COALESCE(r.mode, 'smart') AS mode,
                    COALESCE(r.smart_preset, 'recommended') AS smart_preset,
                    r.smart_min_multiplier_bps, r.smart_max_multiplier_bps,
                    r.smart_min_cache_hit_bps, r.smart_min_success_rate_bps, r.smart_max_ttft_ms,
                    r.smart_session_cache_margin_bps, r.smart_session_success_margin_bps,
                    COALESCE(r.dispatch_strategy, 'session_first') AS dispatch_strategy,
                    r.max_acceptable_multiplier_bps,
                    COALESCE(r.auto_fallback, false) AS auto_fallback,
                    r.fallback_min_multiplier_bps, r.max_image_price_micros
             FROM api_keys k
             CROSS JOIN month
             LEFT JOIN api_key_routing r ON r.api_key_id = k.id
             LEFT JOIN LATERAL (
                 SELECT sum(ul.cost_micros) AS spent, count(*) AS requests
                 FROM usage_logs ul
                 WHERE ul.api_key_id = k.id AND ul.created_at >= month.start
             ) u ON true ",
            $tail
        )
    };
}

#[derive(sqlx::FromRow)]
struct KeyRow {
    id: Uuid,
    name: String,
    key_prefix: String,
    monthly_limit_micros: Option<i64>,
    allowed_models: Option<Vec<String>>,
    ip_whitelist: Vec<String>,
    ip_blacklist: Vec<String>,
    allow_balance_query: bool,
    status: String,
    can_reveal: bool,
    monthly_spent_micros: i64,
    monthly_requests: i64,
    last_used_at_ms: Option<i64>,
    expires_at_ms: Option<i64>,
    created_at_ms: i64,
    updated_at_ms: i64,
    mode: String,
    smart_preset: String,
    smart_min_multiplier_bps: Option<i32>,
    smart_max_multiplier_bps: Option<i32>,
    smart_min_cache_hit_bps: Option<i32>,
    smart_min_success_rate_bps: Option<i32>,
    smart_max_ttft_ms: Option<i32>,
    smart_session_cache_margin_bps: Option<i32>,
    smart_session_success_margin_bps: Option<i32>,
    dispatch_strategy: String,
    max_acceptable_multiplier_bps: Option<i32>,
    auto_fallback: bool,
    fallback_min_multiplier_bps: Option<i32>,
    max_image_price_micros: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SmartRouting {
    preset: String,
    #[serde(default)]
    min_multiplier_bps: Option<i32>,
    #[serde(default)]
    max_multiplier_bps: Option<i32>,
    #[serde(default)]
    min_cache_hit_bps: Option<i32>,
    #[serde(default)]
    min_success_rate_bps: Option<i32>,
    #[serde(default)]
    max_ttft_ms: Option<i32>,
    #[serde(default)]
    session_cache_margin_bps: Option<i32>,
    #[serde(default)]
    session_success_margin_bps: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, sqlx::FromRow)]
pub struct Binding {
    channel_id: Uuid,
    weight: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChannelRouting {
    dispatch_strategy: String,
    #[serde(default)]
    max_acceptable_multiplier_bps: Option<i32>,
    #[serde(default)]
    auto_fallback: bool,
    #[serde(default)]
    fallback_min_multiplier_bps: Option<i32>,
    #[serde(default)]
    bindings: Vec<Binding>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Routing {
    mode: String,
    smart: SmartRouting,
    channels: ChannelRouting,
    #[serde(default)]
    max_image_price_micros: Option<i64>,
}

#[derive(Serialize)]
pub struct ApiKeyView {
    id: Uuid,
    name: String,
    key_prefix: String,
    monthly_limit_micros: Option<i64>,
    monthly_spent_micros: i64,
    monthly_requests: i64,
    allowed_models: Option<Vec<String>>,
    ip_whitelist: Vec<String>,
    ip_blacklist: Vec<String>,
    allow_balance_query: bool,
    status: String,
    can_reveal: bool,
    routing: Routing,
    last_used_at_ms: Option<i64>,
    expires_at_ms: Option<i64>,
    created_at_ms: i64,
    updated_at_ms: i64,
}

#[derive(Serialize)]
pub struct ApiKeyList {
    items: Vec<ApiKeyView>,
}

#[derive(Serialize)]
pub struct CreatedApiKey {
    key: ApiKeyView,
    plaintext: String,
}

#[derive(Serialize)]
pub struct RevealedApiKey {
    plaintext: String,
}

#[derive(Serialize)]
pub struct DeletedApiKey {
    id: Uuid,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct ModelOption {
    id: String,
    display_name: String,
    vendor: String,
}

#[derive(Serialize)]
pub struct ModelOptionList {
    items: Vec<ModelOption>,
}

#[derive(Deserialize)]
pub struct ApiKeyInput {
    name: String,
    #[serde(default)]
    monthly_limit_micros: Option<i64>,
    #[serde(default)]
    allowed_models: Option<Vec<String>>,
    #[serde(default)]
    ip_whitelist: Option<Vec<String>>,
    #[serde(default)]
    ip_blacklist: Option<Vec<String>>,
    #[serde(default = "default_true")]
    allow_balance_query: bool,
    #[serde(default)]
    expires_at_ms: Option<i64>,
    routing: Routing,
}

#[derive(Deserialize)]
pub struct StatusInput {
    status: String,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, PartialEq, Eq)]
struct KeyFields {
    name: String,
    monthly_limit_micros: Option<i64>,
    allowed_models: Option<Vec<String>>,
    ip_whitelist: Vec<String>,
    ip_blacklist: Vec<String>,
    allow_balance_query: bool,
    expires_at_ms: Option<i64>,
    routing: Routing,
}

pub async fn list(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<ApiKeyList>, ApiError> {
    let rows: Vec<KeyRow> = sqlx::query_as(select_keys!(
        "WHERE k.user_id = $2 ORDER BY k.created_at DESC"
    ))
    .bind(MONTH_TIMEZONE)
    .bind(current.user_id)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list api keys"))?;
    let ids: Vec<Uuid> = rows.iter().map(|r| r.id).collect();
    let mut bindings = load_bindings(&state, &ids).await?;
    let items = rows
        .into_iter()
        .map(|row| {
            let list = bindings.remove(&row.id).unwrap_or_default();
            to_view(row, list)
        })
        .collect();
    Ok(ApiResponse::ok(ApiKeyList { items }))
}

pub async fn create(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<ApiKeyInput>, JsonRejection>,
) -> Result<ApiResponse<CreatedApiKey>, ApiError> {
    let Json(input) = payload?;
    let fields = validate(input, now_ms())?;
    ensure_references(&state, &fields).await?;

    let plaintext = generate_key();
    let prefix: String = plaintext.chars().take(KEY_PREFIX_LEN).collect();
    let digest = hash_key(&plaintext);
    let sealed = state
        .cipher
        .encrypt(plaintext.as_bytes())
        .map_err(internal("encrypt api key"))?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin create api key"))?;
    let count: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM api_keys WHERE user_id = $1 AND status <> 'revoked'",
    )
    .bind(current.user_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(internal("count api keys"))?;
    if count >= MAX_KEYS_PER_USER {
        return Err(ApiError::ApiKeyLimitReached);
    }
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO api_keys
            (user_id, name, key_prefix, key_hash, monthly_limit_micros, allowed_models,
             ip_whitelist, ip_blacklist, allow_balance_query, expires_at,
             key_ciphertext, key_nonce)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
                 CASE WHEN $10::bigint IS NULL THEN NULL ELSE to_timestamp($10::bigint / 1000.0) END,
                 $11, $12)
         RETURNING id",
    )
    .bind(current.user_id)
    .bind(&fields.name)
    .bind(&prefix)
    .bind(&digest)
    .bind(fields.monthly_limit_micros)
    .bind(fields.allowed_models.as_deref())
    .bind(&fields.ip_whitelist)
    .bind(&fields.ip_blacklist)
    .bind(fields.allow_balance_query)
    .bind(fields.expires_at_ms)
    .bind(&sealed.ciphertext)
    .bind(&sealed.nonce)
    .fetch_one(&mut *tx)
    .await
    .map_err(internal("insert api key"))?;
    save_routing(&mut tx, id, &fields.routing).await?;
    tx.commit()
        .await
        .map_err(internal("commit create api key"))?;

    let key = fetch_view(&state, current.user_id, id).await?;
    Ok(ApiResponse::created(CreatedApiKey { key, plaintext }))
}

pub async fn update(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
    payload: Result<Json<ApiKeyInput>, JsonRejection>,
) -> Result<ApiResponse<ApiKeyView>, ApiError> {
    let Json(input) = payload?;
    let id = parse_id(&id)?;
    let current_status = load_status(&state, current.user_id, id).await?;
    if current_status == "revoked" {
        return Err(ApiError::ApiKeyRevoked);
    }
    let fields = validate(input, now_ms())?;
    ensure_references(&state, &fields).await?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin update api key"))?;
    let updated: Option<Uuid> = sqlx::query_scalar(
        "UPDATE api_keys
         SET name = $3, monthly_limit_micros = $4, allowed_models = $5,
             ip_whitelist = $6, ip_blacklist = $7, allow_balance_query = $8,
             expires_at = CASE WHEN $9::bigint IS NULL THEN NULL
                               ELSE to_timestamp($9::bigint / 1000.0) END
         WHERE id = $1 AND user_id = $2 AND status <> 'revoked'
         RETURNING id",
    )
    .bind(id)
    .bind(current.user_id)
    .bind(&fields.name)
    .bind(fields.monthly_limit_micros)
    .bind(fields.allowed_models.as_deref())
    .bind(&fields.ip_whitelist)
    .bind(&fields.ip_blacklist)
    .bind(fields.allow_balance_query)
    .bind(fields.expires_at_ms)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("update api key"))?;
    if updated.is_none() {
        return Err(ApiError::ApiKeyRevoked);
    }
    save_routing(&mut tx, id, &fields.routing).await?;
    tx.commit()
        .await
        .map_err(internal("commit update api key"))?;

    Ok(ApiResponse::ok(
        fetch_view(&state, current.user_id, id).await?,
    ))
}

pub async fn set_status(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
    payload: Result<Json<StatusInput>, JsonRejection>,
) -> Result<ApiResponse<ApiKeyView>, ApiError> {
    let Json(input) = payload?;
    let id = parse_id(&id)?;
    let status = match input.status.trim() {
        "active" => "active",
        "disabled" => "disabled",
        _ => return Err(ApiError::ApiKeyInvalid),
    };
    let updated: Option<Uuid> = sqlx::query_scalar(
        "UPDATE api_keys SET status = $3
         WHERE id = $1 AND user_id = $2 AND status <> 'revoked'
         RETURNING id",
    )
    .bind(id)
    .bind(current.user_id)
    .bind(status)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("update api key status"))?;
    if updated.is_none() {
        return Err(missing_or_revoked(&state, current.user_id, id).await?);
    }
    Ok(ApiResponse::ok(
        fetch_view(&state, current.user_id, id).await?,
    ))
}

pub async fn revoke(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<ApiKeyView>, ApiError> {
    let id = parse_id(&id)?;
    let updated: Option<Uuid> = sqlx::query_scalar(
        "UPDATE api_keys SET status = 'revoked', key_ciphertext = NULL, key_nonce = NULL
         WHERE id = $1 AND user_id = $2 AND status <> 'revoked'
         RETURNING id",
    )
    .bind(id)
    .bind(current.user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("revoke api key"))?;
    if updated.is_none() {
        return Err(missing_or_revoked(&state, current.user_id, id).await?);
    }
    Ok(ApiResponse::ok(
        fetch_view(&state, current.user_id, id).await?,
    ))
}

pub async fn reveal(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<RevealedApiKey>, ApiError> {
    type SecretRow = (String, Vec<u8>, Option<Vec<u8>>, Option<Vec<u8>>);
    let id = parse_id(&id)?;
    let row: Option<SecretRow> = sqlx::query_as(
        "SELECT status, key_hash, key_ciphertext, key_nonce
         FROM api_keys WHERE id = $1 AND user_id = $2",
    )
    .bind(id)
    .bind(current.user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("load api key secret"))?;
    let (status, digest, ciphertext, nonce) = row.ok_or(ApiError::ApiKeyNotFound)?;
    if status == "revoked" {
        return Err(ApiError::ApiKeyRevoked);
    }
    let (ciphertext, nonce) = ciphertext
        .zip(nonce)
        .ok_or(ApiError::ApiKeySecretUnavailable)?;
    let plaintext = state
        .cipher
        .decrypt(&ciphertext, &nonce)
        .map_err(internal("decrypt api key"))?;
    let plaintext = String::from_utf8(plaintext).map_err(internal("decode api key"))?;
    if hash_key(&plaintext) != digest {
        return Err(internal("verify api key")(
            "decrypted key does not match hash",
        ));
    }
    tracing::info!(api_key_id = %id, user_id = %current.user_id, "api key revealed");
    Ok(ApiResponse::ok(RevealedApiKey { plaintext }))
}

pub async fn delete(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<DeletedApiKey>, ApiError> {
    let id = parse_id(&id)?;
    let status = load_status(&state, current.user_id, id).await?;
    if status != "revoked" {
        return Err(ApiError::ApiKeyNotRevoked);
    }
    sqlx::query("DELETE FROM api_keys WHERE id = $1 AND user_id = $2 AND status = 'revoked'")
        .bind(id)
        .bind(current.user_id)
        .execute(&state.db)
        .await
        .map_err(internal("delete api key"))?;
    Ok(ApiResponse::ok(DeletedApiKey { id }))
}

pub async fn models(
    State(state): State<AppState>,
    _current: CurrentUser,
) -> Result<ApiResponse<ModelOptionList>, ApiError> {
    let items: Vec<ModelOption> = sqlx::query_as(
        "SELECT id, display_name, vendor FROM base_models WHERE is_active ORDER BY vendor, id",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("list model options"))?;
    Ok(ApiResponse::ok(ModelOptionList { items }))
}

async fn fetch_view(state: &AppState, user_id: Uuid, id: Uuid) -> Result<ApiKeyView, ApiError> {
    let row: Option<KeyRow> = sqlx::query_as(select_keys!("WHERE k.id = $2 AND k.user_id = $3"))
        .bind(MONTH_TIMEZONE)
        .bind(id)
        .bind(user_id)
        .fetch_optional(&state.db)
        .await
        .map_err(internal("fetch api key"))?;
    let row = row.ok_or(ApiError::ApiKeyNotFound)?;
    let mut bindings = load_bindings(state, &[id]).await?;
    Ok(to_view(row, bindings.remove(&id).unwrap_or_default()))
}

async fn load_bindings(
    state: &AppState,
    ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<Binding>>, ApiError> {
    if ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows: Vec<(Uuid, Uuid, i32)> = sqlx::query_as(
        "SELECT api_key_id, channel_id, weight FROM api_key_bindings
         WHERE api_key_id = ANY($1)
         ORDER BY api_key_id, position",
    )
    .bind(ids)
    .fetch_all(&state.db)
    .await
    .map_err(internal("load api key bindings"))?;
    let mut map: HashMap<Uuid, Vec<Binding>> = HashMap::new();
    for (key_id, channel_id, weight) in rows {
        map.entry(key_id)
            .or_default()
            .push(Binding { channel_id, weight });
    }
    Ok(map)
}

async fn load_status(state: &AppState, user_id: Uuid, id: Uuid) -> Result<String, ApiError> {
    let status: Option<String> =
        sqlx::query_scalar("SELECT status FROM api_keys WHERE id = $1 AND user_id = $2")
            .bind(id)
            .bind(user_id)
            .fetch_optional(&state.db)
            .await
            .map_err(internal("fetch api key status"))?;
    status.ok_or(ApiError::ApiKeyNotFound)
}

async fn missing_or_revoked(
    state: &AppState,
    user_id: Uuid,
    id: Uuid,
) -> Result<ApiError, ApiError> {
    Ok(match load_status(state, user_id, id).await {
        Ok(_) => ApiError::ApiKeyRevoked,
        Err(error) => error,
    })
}

async fn ensure_references(state: &AppState, fields: &KeyFields) -> Result<(), ApiError> {
    if let Some(models) = &fields.allowed_models {
        let found: i64 = sqlx::query_scalar("SELECT count(*) FROM base_models WHERE id = ANY($1)")
            .bind(models)
            .fetch_one(&state.db)
            .await
            .map_err(internal("check api key models"))?;
        if found != models.len() as i64 {
            return Err(ApiError::ApiKeyInvalid);
        }
    }
    let channel_ids: Vec<Uuid> = fields
        .routing
        .channels
        .bindings
        .iter()
        .map(|b| b.channel_id)
        .collect();
    if !channel_ids.is_empty() {
        let found: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM channels c
             JOIN merchants m ON m.id = c.merchant_id
             WHERE c.id = ANY($1) AND m.status = 'approved'",
        )
        .bind(&channel_ids)
        .fetch_one(&state.db)
        .await
        .map_err(internal("check api key channels"))?;
        if found != channel_ids.len() as i64 {
            return Err(ApiError::ApiKeyChannelUnavailable);
        }
    }
    Ok(())
}

async fn save_routing(
    conn: &mut PgConnection,
    id: Uuid,
    routing: &Routing,
) -> Result<(), ApiError> {
    let smart = &routing.smart;
    let channels = &routing.channels;
    sqlx::query(
        "INSERT INTO api_key_routing
            (api_key_id, mode, smart_preset, smart_min_multiplier_bps, smart_max_multiplier_bps,
             smart_min_cache_hit_bps, smart_min_success_rate_bps, smart_max_ttft_ms,
             smart_session_cache_margin_bps, smart_session_success_margin_bps,
             dispatch_strategy, max_acceptable_multiplier_bps, auto_fallback,
             fallback_min_multiplier_bps, max_image_price_micros)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (api_key_id) DO UPDATE SET
             mode = EXCLUDED.mode,
             smart_preset = EXCLUDED.smart_preset,
             smart_min_multiplier_bps = EXCLUDED.smart_min_multiplier_bps,
             smart_max_multiplier_bps = EXCLUDED.smart_max_multiplier_bps,
             smart_min_cache_hit_bps = EXCLUDED.smart_min_cache_hit_bps,
             smart_min_success_rate_bps = EXCLUDED.smart_min_success_rate_bps,
             smart_max_ttft_ms = EXCLUDED.smart_max_ttft_ms,
             smart_session_cache_margin_bps = EXCLUDED.smart_session_cache_margin_bps,
             smart_session_success_margin_bps = EXCLUDED.smart_session_success_margin_bps,
             dispatch_strategy = EXCLUDED.dispatch_strategy,
             max_acceptable_multiplier_bps = EXCLUDED.max_acceptable_multiplier_bps,
             auto_fallback = EXCLUDED.auto_fallback,
             fallback_min_multiplier_bps = EXCLUDED.fallback_min_multiplier_bps,
             max_image_price_micros = EXCLUDED.max_image_price_micros",
    )
    .bind(id)
    .bind(&routing.mode)
    .bind(&smart.preset)
    .bind(smart.min_multiplier_bps)
    .bind(smart.max_multiplier_bps)
    .bind(smart.min_cache_hit_bps)
    .bind(smart.min_success_rate_bps)
    .bind(smart.max_ttft_ms)
    .bind(smart.session_cache_margin_bps)
    .bind(smart.session_success_margin_bps)
    .bind(&channels.dispatch_strategy)
    .bind(channels.max_acceptable_multiplier_bps)
    .bind(channels.auto_fallback)
    .bind(channels.fallback_min_multiplier_bps)
    .bind(routing.max_image_price_micros)
    .execute(&mut *conn)
    .await
    .map_err(internal("save api key routing"))?;

    sqlx::query("DELETE FROM api_key_bindings WHERE api_key_id = $1")
        .bind(id)
        .execute(&mut *conn)
        .await
        .map_err(internal("clear api key bindings"))?;
    if !channels.bindings.is_empty() {
        let channel_ids: Vec<Uuid> = channels.bindings.iter().map(|b| b.channel_id).collect();
        let weights: Vec<i32> = channels.bindings.iter().map(|b| b.weight).collect();
        sqlx::query(
            "INSERT INTO api_key_bindings (api_key_id, channel_id, position, weight)
             SELECT $1, v.channel_id, (v.ord - 1)::int, v.weight
             FROM UNNEST($2::uuid[], $3::int[]) WITH ORDINALITY AS v(channel_id, weight, ord)",
        )
        .bind(id)
        .bind(&channel_ids)
        .bind(&weights)
        .execute(&mut *conn)
        .await
        .map_err(internal("insert api key bindings"))?;
    }
    Ok(())
}

fn to_view(row: KeyRow, bindings: Vec<Binding>) -> ApiKeyView {
    ApiKeyView {
        id: row.id,
        name: row.name,
        key_prefix: row.key_prefix,
        monthly_limit_micros: row.monthly_limit_micros,
        monthly_spent_micros: row.monthly_spent_micros,
        monthly_requests: row.monthly_requests,
        allowed_models: row.allowed_models,
        ip_whitelist: row.ip_whitelist,
        ip_blacklist: row.ip_blacklist,
        allow_balance_query: row.allow_balance_query,
        status: row.status,
        can_reveal: row.can_reveal,
        routing: Routing {
            mode: row.mode,
            smart: SmartRouting {
                preset: row.smart_preset,
                min_multiplier_bps: row.smart_min_multiplier_bps,
                max_multiplier_bps: row.smart_max_multiplier_bps,
                min_cache_hit_bps: row.smart_min_cache_hit_bps,
                min_success_rate_bps: row.smart_min_success_rate_bps,
                max_ttft_ms: row.smart_max_ttft_ms,
                session_cache_margin_bps: row.smart_session_cache_margin_bps,
                session_success_margin_bps: row.smart_session_success_margin_bps,
            },
            channels: ChannelRouting {
                dispatch_strategy: row.dispatch_strategy,
                max_acceptable_multiplier_bps: row.max_acceptable_multiplier_bps,
                auto_fallback: row.auto_fallback,
                fallback_min_multiplier_bps: row.fallback_min_multiplier_bps,
                bindings,
            },
            max_image_price_micros: row.max_image_price_micros,
        },
        last_used_at_ms: row.last_used_at_ms,
        expires_at_ms: row.expires_at_ms,
        created_at_ms: row.created_at_ms,
        updated_at_ms: row.updated_at_ms,
    }
}

fn validate(input: ApiKeyInput, now_ms: i64) -> Result<KeyFields, ApiError> {
    let fields = validate_common(input)?;
    if fields.expires_at_ms.is_some_and(|ms| ms <= now_ms) {
        return Err(ApiError::ApiKeyInvalid);
    }
    Ok(fields)
}

fn validate_common(input: ApiKeyInput) -> Result<KeyFields, ApiError> {
    let name = input.name.trim().to_owned();
    if !(1..=MAX_NAME_CHARS).contains(&name.chars().count()) {
        return Err(ApiError::ApiKeyInvalid);
    }
    if input.monthly_limit_micros.is_some_and(|v| v <= 0) {
        return Err(ApiError::ApiKeyInvalid);
    }
    let allowed_models = match input.allowed_models {
        None => None,
        Some(models) => {
            let mut seen = HashSet::new();
            let mut cleaned = Vec::with_capacity(models.len());
            for raw in models {
                let id = raw.trim().to_owned();
                if id.is_empty()
                    || id.chars().count() > MAX_MODEL_ID_CHARS
                    || !seen.insert(id.clone())
                {
                    return Err(ApiError::ApiKeyInvalid);
                }
                cleaned.push(id);
            }
            if cleaned.is_empty() || cleaned.len() > MAX_ALLOWED_MODELS {
                return Err(ApiError::ApiKeyInvalid);
            }
            Some(cleaned)
        }
    };
    let ip_whitelist = validate_ip_list(input.ip_whitelist)?;
    let ip_blacklist = validate_ip_list(input.ip_blacklist)?;
    let whitelist_set: HashSet<&str> = ip_whitelist.iter().map(String::as_str).collect();
    if ip_blacklist
        .iter()
        .any(|rule| whitelist_set.contains(rule.as_str()))
    {
        return Err(ApiError::ApiKeyInvalid);
    }
    Ok(KeyFields {
        name,
        monthly_limit_micros: input.monthly_limit_micros,
        allowed_models,
        ip_whitelist,
        ip_blacklist,
        allow_balance_query: input.allow_balance_query,
        expires_at_ms: input.expires_at_ms,
        routing: validate_routing(input.routing)?,
    })
}

fn validate_ip_list(input: Option<Vec<String>>) -> Result<Vec<String>, ApiError> {
    let Some(entries) = input else {
        return Ok(Vec::new());
    };
    if entries.len() > MAX_IP_RULES {
        return Err(ApiError::ApiKeyInvalid);
    }
    let mut seen = HashSet::with_capacity(entries.len());
    let mut cleaned = Vec::with_capacity(entries.len());
    for raw in entries {
        let normalized = normalize_ip_rule(raw.trim()).ok_or(ApiError::ApiKeyInvalid)?;
        if !seen.insert(normalized.clone()) {
            return Err(ApiError::ApiKeyInvalid);
        }
        cleaned.push(normalized);
    }
    Ok(cleaned)
}

fn normalize_ip_rule(raw: &str) -> Option<String> {
    if raw.is_empty() {
        return None;
    }
    if let Some((ip_part, prefix_part)) = raw.split_once('/') {
        if prefix_part.is_empty() || !prefix_part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let prefix: u8 = prefix_part.parse().ok()?;
        let addr: IpAddr = ip_part.parse().ok()?;
        match addr {
            IpAddr::V4(v4) if prefix <= 32 => {
                let bits = u32::from(v4);
                let mask = if prefix == 0 {
                    0
                } else {
                    u32::MAX << (32 - prefix)
                };
                Some(format!("{}/{prefix}", Ipv4Addr::from(bits & mask)))
            }
            IpAddr::V6(v6) if prefix <= 128 => {
                let bits = u128::from(v6);
                let mask = if prefix == 0 {
                    0
                } else {
                    u128::MAX << (128 - prefix)
                };
                Some(format!("{}/{prefix}", Ipv6Addr::from(bits & mask)))
            }
            _ => None,
        }
    } else {
        let addr: IpAddr = raw.parse().ok()?;
        Some(addr.to_string())
    }
}

fn validate_routing(routing: Routing) -> Result<Routing, ApiError> {
    let in_range = |value: Option<i32>, range: &std::ops::RangeInclusive<i32>| {
        value.is_none_or(|v| range.contains(&v))
    };
    let mode = match routing.mode.trim() {
        "smart" => "smart",
        "channels" => "channels",
        _ => return Err(ApiError::ApiKeyInvalid),
    };
    if routing
        .max_image_price_micros
        .is_some_and(|price| !IMAGE_PRICE_RANGE.contains(&price))
    {
        return Err(ApiError::ApiKeyInvalid);
    }
    let smart = routing.smart;
    let preset = match smart.preset.trim() {
        p @ ("recommended" | "cheapest" | "cache" | "fastest" | "custom") => p.to_owned(),
        _ => return Err(ApiError::ApiKeyInvalid),
    };
    if !in_range(smart.min_multiplier_bps, &MULTIPLIER_RANGE)
        || !in_range(smart.max_multiplier_bps, &MULTIPLIER_RANGE)
        || !in_range(smart.min_cache_hit_bps, &PCT_BPS_RANGE)
        || !in_range(smart.min_success_rate_bps, &PCT_BPS_RANGE)
        || !in_range(smart.max_ttft_ms, &TTFT_MS_RANGE)
        || !in_range(smart.session_cache_margin_bps, &PCT_BPS_RANGE)
        || !in_range(smart.session_success_margin_bps, &PCT_BPS_RANGE)
    {
        return Err(ApiError::ApiKeyInvalid);
    }
    if let (Some(min), Some(max)) = (smart.min_multiplier_bps, smart.max_multiplier_bps)
        && min > max
    {
        return Err(ApiError::ApiKeyInvalid);
    }

    let channels = routing.channels;
    let dispatch = match channels.dispatch_strategy.trim() {
        d @ ("session_first" | "load_balance") => d.to_owned(),
        _ => return Err(ApiError::ApiKeyInvalid),
    };
    if !in_range(channels.max_acceptable_multiplier_bps, &MULTIPLIER_RANGE)
        || !in_range(channels.fallback_min_multiplier_bps, &MULTIPLIER_RANGE)
    {
        return Err(ApiError::ApiKeyInvalid);
    }
    if let (Some(min), Some(max)) = (
        channels.fallback_min_multiplier_bps,
        channels.max_acceptable_multiplier_bps,
    ) && min > max
    {
        return Err(ApiError::ApiKeyInvalid);
    }
    if channels.bindings.len() > MAX_BINDINGS {
        return Err(ApiError::ApiKeyInvalid);
    }
    let mut seen = HashSet::new();
    for binding in &channels.bindings {
        if !WEIGHT_RANGE.contains(&binding.weight) || !seen.insert(binding.channel_id) {
            return Err(ApiError::ApiKeyInvalid);
        }
    }
    if mode == "channels" && channels.bindings.is_empty() && !channels.auto_fallback {
        return Err(ApiError::ApiKeyInvalid);
    }

    Ok(Routing {
        mode: mode.to_owned(),
        smart: SmartRouting { preset, ..smart },
        channels: ChannelRouting {
            dispatch_strategy: dispatch,
            ..channels
        },
        max_image_price_micros: routing.max_image_price_micros,
    })
}

fn generate_key() -> String {
    let mut key = String::with_capacity(KEY_SCHEME.len() + KEY_RANDOM_LEN);
    key.push_str(KEY_SCHEME);
    let mut buf = [0u8; 64];
    while key.len() < KEY_SCHEME.len() + KEY_RANDOM_LEN {
        OsRng.fill_bytes(&mut buf);
        for byte in buf {
            if byte < 248 {
                key.push(BASE62[(byte % 62) as usize] as char);
                if key.len() == KEY_SCHEME.len() + KEY_RANDOM_LEN {
                    break;
                }
            }
        }
    }
    key
}

pub fn hash_key(key: &str) -> Vec<u8> {
    Sha256::digest(key.as_bytes()).to_vec()
}

pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

fn parse_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| ApiError::ApiKeyNotFound)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn routing(mode: &str) -> Routing {
        Routing {
            mode: mode.into(),
            smart: SmartRouting {
                preset: "recommended".into(),
                min_multiplier_bps: Some(5000),
                max_multiplier_bps: Some(10_000),
                min_cache_hit_bps: None,
                min_success_rate_bps: Some(9500),
                max_ttft_ms: Some(3000),
                session_cache_margin_bps: None,
                session_success_margin_bps: None,
            },
            channels: ChannelRouting {
                dispatch_strategy: "session_first".into(),
                max_acceptable_multiplier_bps: Some(10_000),
                auto_fallback: false,
                fallback_min_multiplier_bps: None,
                bindings: vec![Binding {
                    channel_id: Uuid::from_u128(1),
                    weight: 1,
                }],
            },
            max_image_price_micros: Some(50_000),
        }
    }

    fn input(name: &str, routing: Routing) -> ApiKeyInput {
        ApiKeyInput {
            name: name.into(),
            monthly_limit_micros: Some(10_000_000),
            allowed_models: Some(vec![" gpt-6 ".into()]),
            ip_whitelist: Some(vec![" 10.0.0.5/8 ".into(), "2001:0db8::1".into()]),
            ip_blacklist: Some(vec!["10.0.0.9".into()]),
            allow_balance_query: true,
            expires_at_ms: Some(2_000),
            routing,
        }
    }

    #[test]
    fn generated_key_shape() {
        let key = generate_key();
        assert!(key.starts_with(KEY_SCHEME));
        assert_eq!(key.len(), KEY_SCHEME.len() + KEY_RANDOM_LEN);
        assert!(
            key[KEY_SCHEME.len()..]
                .bytes()
                .all(|b| b.is_ascii_alphanumeric())
        );
        assert_ne!(generate_key(), key);
    }

    #[test]
    fn hash_is_sha256_bytes() {
        let digest = hash_key("sk-abc");
        assert_eq!(digest.len(), 32);
        assert_eq!(digest, hash_key("sk-abc"));
        assert_ne!(digest, hash_key("sk-abd"));
    }

    #[test]
    fn validate_accepts_and_trims() {
        let fields = validate(input("  生产 Key ", routing("channels")), 1_000).unwrap();
        assert_eq!(fields.name, "生产 Key");
        assert_eq!(fields.allowed_models, Some(vec!["gpt-6".to_owned()]));
        assert_eq!(
            fields.ip_whitelist,
            vec!["10.0.0.0/8".to_owned(), "2001:db8::1".to_owned()]
        );
        assert_eq!(fields.ip_blacklist, vec!["10.0.0.9".to_owned()]);
        assert_eq!(fields.routing.mode, "channels");
    }

    #[test]
    fn ip_rule_validation() {
        assert_eq!(normalize_ip_rule("192.168.1.1"), Some("192.168.1.1".into()));
        assert_eq!(
            normalize_ip_rule("192.168.1.55/24"),
            Some("192.168.1.0/24".into())
        );
        assert_eq!(normalize_ip_rule("0.0.0.0/0"), Some("0.0.0.0/0".into()));
        assert_eq!(
            normalize_ip_rule("2001:0DB8:0000::1/32"),
            Some("2001:db8::/32".into())
        );
        assert_eq!(normalize_ip_rule("192.168.1.1/33"), None);
        assert_eq!(normalize_ip_rule("2001:db8::1/129"), None);
        assert_eq!(normalize_ip_rule("192.168.1.1/+24"), None);
        assert_eq!(normalize_ip_rule("not-an-ip"), None);
        assert_eq!(normalize_ip_rule(""), None);

        let mut dup = input("k", routing("smart"));
        dup.ip_whitelist = Some(vec!["192.168.1.1/24".into(), "192.168.1.2/24".into()]);
        assert_eq!(validate(dup, 1_000), Err(ApiError::ApiKeyInvalid));

        let mut overlap = input("k", routing("smart"));
        overlap.ip_whitelist = Some(vec!["1.2.3.4".into()]);
        overlap.ip_blacklist = Some(vec!["1.2.3.4".into()]);
        assert_eq!(validate(overlap, 1_000), Err(ApiError::ApiKeyInvalid));

        let mut bad_ip = input("k", routing("smart"));
        bad_ip.ip_blacklist = Some(vec!["999.1.1.1".into()]);
        assert_eq!(validate(bad_ip, 1_000), Err(ApiError::ApiKeyInvalid));
    }

    #[test]
    fn validate_rejects_bad_fields() {
        let mut bad_expiry = input("k", routing("smart"));
        bad_expiry.expires_at_ms = Some(500);
        assert_eq!(validate(bad_expiry, 1_000), Err(ApiError::ApiKeyInvalid));

        assert_eq!(
            validate(input(" ", routing("smart")), 1_000),
            Err(ApiError::ApiKeyInvalid)
        );

        let mut dup_models = input("k", routing("smart"));
        dup_models.allowed_models = Some(vec!["a".into(), "a".into()]);
        assert_eq!(validate(dup_models, 1_000), Err(ApiError::ApiKeyInvalid));

        let mut zero_limit = input("k", routing("smart"));
        zero_limit.monthly_limit_micros = Some(0);
        assert_eq!(validate(zero_limit, 1_000), Err(ApiError::ApiKeyInvalid));
    }

    #[test]
    fn routing_validation() {
        assert_eq!(
            validate_routing(routing("other")),
            Err(ApiError::ApiKeyInvalid)
        );

        let mut inverted = routing("smart");
        inverted.smart.min_multiplier_bps = Some(20_000);
        assert_eq!(validate_routing(inverted), Err(ApiError::ApiKeyInvalid));

        let mut empty = routing("channels");
        empty.channels.bindings.clear();
        assert_eq!(
            validate_routing(empty.clone()),
            Err(ApiError::ApiKeyInvalid)
        );
        empty.channels.auto_fallback = true;
        assert!(validate_routing(empty).is_ok());

        let mut dup = routing("channels");
        dup.channels.bindings.push(dup.channels.bindings[0].clone());
        assert_eq!(validate_routing(dup), Err(ApiError::ApiKeyInvalid));

        let mut heavy = routing("channels");
        heavy.channels.bindings[0].weight = 0;
        assert_eq!(validate_routing(heavy), Err(ApiError::ApiKeyInvalid));

        let mut fallback = routing("channels");
        fallback.channels.fallback_min_multiplier_bps = Some(20_000);
        assert_eq!(validate_routing(fallback), Err(ApiError::ApiKeyInvalid));
    }
}
