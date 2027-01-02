pub mod upstream;

use std::collections::{HashMap, HashSet};

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use common::billing::{ImagePrices, ImageSize};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use self::upstream::Protocol;
use super::OwnedMerchant;
use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_TIER_ID_LEN: usize = 64;
const MIN_API_KEY_LEN: usize = 8;
const MAX_API_KEY_LEN: usize = 512;
const MAX_RPM_LIMIT: i32 = 1_000_000;
const MAX_LISTINGS_PER_CHANNEL: usize = 500;
const MAX_LAST_ERROR_CHARS: usize = 300;
const MAX_DESCRIPTION_CHARS: usize = 200;
const MAX_BASE_MODEL_ID_CHARS: usize = 128;
const MAX_UPSTREAM_MODEL_CHARS: usize = 128;
const PRICE_NOTICE_MINUTES: i32 = 10;
const DEFAULT_MULTIPLIER_BPS: i32 = 10_000;
const MAX_IMAGE_PRICE_MICROS: i64 = 1_000_000_000;
pub(super) const MIN_MULTIPLIER_BPS: i32 = 10;
pub(super) const MAX_MULTIPLIER_BPS: i32 = 50_000;
const LISTING_UNIQUE: &str = "listings_channel_id_base_model_id_key";

macro_rules! channel_display_name_sql {
    () => {
        "CASE
            WHEN t.id IS NULL THEN c.name
            ELSE COALESCE(NULLIF(m.slug, '') || ' - ', '') ||
                CASE
                    WHEN EXISTS (
                        SELECT 1 FROM channels c2
                        WHERE c2.merchant_id = c.merchant_id
                          AND c2.tier_id = c.tier_id
                          AND c2.id <> c.id
                    ) THEN t.name || '-' || c.tier_seq
                    ELSE t.name
                END
         END"
    };
}

pub(super) use channel_display_name_sql;

macro_rules! select_channels {
    ($tail:literal) => {
        concat!(
            "SELECT c.id, ",
            channel_display_name_sql!(),
            " AS name,
                c.tier_id, t.vendor AS tier_vendor, t.name AS tier_name,
                c.protocol, c.base_url, c.api_key_hint, c.rpm_limit, c.description,
                c.long_context_surcharge, c.web_tools, c.time_price_mode, c.status,
                CASE WHEN c.multiplier_effective_at > now()
                     THEN c.pending_multiplier_bps END AS pending_multiplier_bps,
                CASE WHEN c.multiplier_effective_at > now()
                     THEN (EXTRACT(EPOCH FROM c.multiplier_effective_at) * 1000)::bigint
                     END AS multiplier_effective_at_ms,
                c.last_latency_ms, c.last_error, c.breaker_reason,
                (EXTRACT(EPOCH FROM c.breaker_tripped_at) * 1000)::bigint AS breaker_tripped_at_ms,
                (EXTRACT(EPOCH FROM c.last_checked_at) * 1000)::bigint AS last_checked_at_ms,
                (EXTRACT(EPOCH FROM c.created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM c.updated_at) * 1000)::bigint AS updated_at_ms
             FROM channels c
             JOIN merchants m ON m.id = c.merchant_id
             LEFT JOIN channel_tiers t ON t.id = c.tier_id ",
            $tail
        )
    };
}

macro_rules! select_listings {
    ($tail:literal) => {
        concat!(
            "SELECT l.id, l.channel_id, l.base_model_id, b.display_name AS base_model_name,
                b.vendor AS base_model_vendor, b.is_active AS base_model_active,
                l.upstream_model, effective_multiplier_bps(l.multiplier_bps, c.pending_multiplier_bps,
                    c.multiplier_effective_at) AS multiplier_bps, l.rpm_limit, l.status, l.ban_reason,
                (EXTRACT(EPOCH FROM l.banned_at) * 1000)::bigint AS banned_at_ms,
                l.test_status, l.test_error, l.fingerprint_enabled,
                (EXTRACT(EPOCH FROM l.tested_at) * 1000)::bigint AS tested_at_ms,
                b.input_price_micros, b.output_price_micros, b.is_image,
                CASE WHEN b.is_image THEN effective_image_prices(l.image_prices_micros,
                    l.pending_image_prices_micros, l.image_prices_effective_at)
                    END AS image_prices_micros,
                CASE WHEN b.is_image AND l.image_prices_effective_at > now()
                     THEN l.pending_image_prices_micros END AS pending_image_prices_micros,
                CASE WHEN b.is_image AND l.image_prices_effective_at > now()
                     THEN (EXTRACT(EPOCH FROM l.image_prices_effective_at) * 1000)::bigint
                     END AS image_prices_effective_at_ms
             FROM listings l
             JOIN channels c ON c.id = l.channel_id
             JOIN base_models b ON b.id = l.base_model_id ",
            $tail
        )
    };
}

pub(super) use select_listings;

#[derive(Serialize, sqlx::FromRow)]
struct ChannelRow {
    id: Uuid,
    name: String,
    tier_id: Option<String>,
    tier_vendor: Option<String>,
    tier_name: Option<String>,
    protocol: String,
    base_url: String,
    api_key_hint: String,
    rpm_limit: Option<i32>,
    description: Option<String>,
    long_context_surcharge: bool,
    web_tools: bool,
    time_price_mode: String,
    pending_multiplier_bps: Option<i32>,
    multiplier_effective_at_ms: Option<i64>,
    status: String,
    last_latency_ms: Option<i32>,
    last_error: Option<String>,
    breaker_reason: Option<String>,
    breaker_tripped_at_ms: Option<i64>,
    last_checked_at_ms: Option<i64>,
    created_at_ms: i64,
    updated_at_ms: i64,
}

#[derive(Serialize)]
pub struct ChannelView {
    #[serde(flatten)]
    channel: ChannelRow,
    models: Vec<ListingView>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct ListingView {
    id: Uuid,
    channel_id: Uuid,
    base_model_id: String,
    base_model_name: String,
    base_model_vendor: String,
    base_model_active: bool,
    upstream_model: String,
    multiplier_bps: i32,
    rpm_limit: Option<i32>,
    status: String,
    ban_reason: Option<String>,
    banned_at_ms: Option<i64>,
    test_status: Option<String>,
    test_error: Option<String>,
    tested_at_ms: Option<i64>,
    fingerprint_enabled: bool,
    input_price_micros: i64,
    output_price_micros: i64,
    is_image: bool,
    image_prices_micros: Option<ImagePrices>,
    pending_image_prices_micros: Option<ImagePrices>,
    image_prices_effective_at_ms: Option<i64>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct BaseModelOption {
    id: String,
    display_name: String,
    vendor: String,
    input_price_micros: i64,
    output_price_micros: i64,
    is_image: bool,
    has_time_price: bool,
    time_low_input_bps: i32,
    time_low_output_bps: i32,
    time_high_input_bps: i32,
    time_high_output_bps: i32,
}

#[derive(Serialize)]
pub struct DeletedChannel {
    id: Uuid,
}

#[derive(Serialize)]
pub struct DiscoveredModel {
    upstream_model: String,
    suggested_base_model_id: Option<String>,
}

#[derive(Serialize)]
pub struct DiscoverView {
    latency_ms: i32,
    models: Vec<DiscoveredModel>,
}

#[derive(Deserialize)]
pub struct ChannelInput {
    tier_id: String,
    protocol: String,
    base_url: String,
    #[serde(default)]
    api_key: Option<String>,
    #[serde(default)]
    rpm_limit: Option<i32>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    long_context_surcharge: Option<bool>,
    #[serde(default)]
    web_tools: Option<bool>,
    #[serde(default)]
    time_price_mode: Option<String>,
    #[serde(default)]
    multiplier_bps: Option<i32>,
    #[serde(default)]
    models: Vec<ListingInput>,
}

#[derive(Deserialize)]
pub struct ListingInput {
    base_model_id: String,
    upstream_model: String,
    #[serde(default = "default_multiplier")]
    multiplier_bps: i32,
    #[serde(default)]
    image_prices_micros: Option<ImagePrices>,
    #[serde(default)]
    rpm_limit: Option<i32>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    fingerprint_enabled: Option<bool>,
}

fn default_multiplier() -> i32 {
    DEFAULT_MULTIPLIER_BPS
}

#[derive(Deserialize)]
pub struct StatusInput {
    status: String,
}

#[derive(Deserialize)]
pub struct DiscoverInput {
    protocol: String,
    base_url: String,
    #[serde(default)]
    api_key: Option<String>,
    #[serde(default)]
    channel_id: Option<Uuid>,
}

struct ChannelFields {
    tier_id: String,
    protocol: Protocol,
    base_url: String,
    api_key: Option<String>,
    rpm_limit: Option<i32>,
    description: Option<String>,
    long_context_surcharge: Option<bool>,
    web_tools: Option<bool>,
    time_price_mode: Option<&'static str>,
    multiplier_bps: Option<i32>,
    models: Vec<ListingFields>,
}

struct ListingFields {
    base_model_id: String,
    upstream_model: String,
    multiplier_bps: i32,
    is_image: bool,
    image_prices: Option<ImagePrices>,
    rpm_limit: Option<i32>,
    status: &'static str,
    fingerprint_enabled: Option<bool>,
    test_mark: TestMark,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TestMark {
    Keep,
    Pending,
    Cancel,
}

impl TestMark {
    fn as_str(self) -> &'static str {
        match self {
            Self::Keep => "keep",
            Self::Pending => "pending",
            Self::Cancel => "cancel",
        }
    }
}

#[derive(sqlx::FromRow)]
struct PriorRow {
    base_model_id: String,
    #[sqlx(flatten)]
    listing: PriorListing,
}

#[derive(sqlx::FromRow)]
struct PriorListing {
    id: Uuid,
    upstream_model: String,
    multiplier_bps: i32,
    is_image: bool,
    image_prices: Option<ImagePrices>,
    pending_image_prices: Option<ImagePrices>,
    status: String,
    test_pending: bool,
    test_failed: bool,
    fingerprint_enabled: bool,
}

impl ListingFields {
    fn plan_test(&mut self, prior: Option<&PriorListing>, channel_changed: bool) {
        let was_on = prior.is_none_or(|prior| prior.fingerprint_enabled);
        let on = self.fingerprint_enabled.unwrap_or(was_on);
        let unblocked = was_on && !on && prior.is_some_and(|prior| prior.test_failed);
        let requested = if unblocked { "active" } else { self.status };
        let changed = channel_changed || (on && !was_on);
        let (status, mark) = plan_listing(requested, &self.upstream_model, prior, changed);
        self.status = status;
        self.test_mark = mark;
    }
}

fn plan_listing(
    requested: &'static str,
    upstream_model: &str,
    prior: Option<&PriorListing>,
    channel_changed: bool,
) -> (&'static str, TestMark) {
    let Some(prior) = prior else {
        return if requested == "active" {
            ("paused", TestMark::Pending)
        } else {
            ("paused", TestMark::Keep)
        };
    };
    if requested != "active" {
        let mark = if prior.test_pending {
            TestMark::Cancel
        } else {
            TestMark::Keep
        };
        return ("paused", mark);
    }
    let changed = channel_changed || prior.upstream_model != upstream_model;
    match (prior.status.as_str(), prior.test_pending, changed) {
        ("active", _, true) => ("active", TestMark::Pending),
        ("active", _, false) => ("active", TestMark::Keep),
        (_, true, false) => ("paused", TestMark::Keep),
        _ => ("paused", TestMark::Pending),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MultiplierChange {
    Keep,
    Lower(i32),
    Raise(i32),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct MultiplierPlan {
    added_bps: Option<i32>,
    change: MultiplierChange,
}

fn plan_multiplier(
    requested: Option<i32>,
    prior: &[PriorListing],
    waiting: bool,
) -> Result<MultiplierPlan, ApiError> {
    let prior: Vec<&PriorListing> = prior.iter().filter(|listing| !listing.is_image).collect();
    let current = prior
        .iter()
        .find(|listing| listing.status != "banned")
        .or(prior.first())
        .map(|listing| listing.multiplier_bps);
    let any = |test: fn(i32, i32) -> bool, bps: i32| {
        prior
            .iter()
            .any(|listing| test(bps, listing.multiplier_bps))
    };
    let change = match requested {
        Some(bps) if any(|new, old| new > old, bps) => MultiplierChange::Raise(bps),
        Some(bps) if any(|new, old| new < old, bps) => MultiplierChange::Lower(bps),
        _ => MultiplierChange::Keep,
    };
    let added_bps = match change {
        MultiplierChange::Raise(_) if waiting => return Err(ApiError::ChannelMultiplierPending),
        MultiplierChange::Lower(bps) => Some(bps),
        _ => current,
    };
    Ok(MultiplierPlan { added_bps, change })
}

fn same_multiplier(models: &[ListingFields]) -> bool {
    let mut multipliers = models
        .iter()
        .filter(|model| !model.is_image)
        .map(|model| model.multiplier_bps);
    let first = multipliers.next();
    multipliers.all(|bps| Some(bps) == first)
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum ImagePriceChange {
    Keep,
    Apply(ImagePrices),
    Raise {
        now: ImagePrices,
        later: ImagePrices,
    },
}

fn plan_image_prices(
    requested: Option<&ImagePrices>,
    prior: &PriorListing,
) -> Result<ImagePriceChange, ApiError> {
    let Some(current) = &prior.image_prices else {
        return requested
            .map(|prices| ImagePriceChange::Apply(prices.clone()))
            .ok_or(ApiError::ListingImagePriceInvalid);
    };
    let Some(requested) = requested
        .filter(|new| *new != current && prior.pending_image_prices.as_ref() != Some(*new))
    else {
        return Ok(ImagePriceChange::Keep);
    };
    let now = ImagePrices(
        ImageSize::ALL
            .into_iter()
            .map(|size| match (current.get(size), requested.get(size)) {
                (Some(old), Some(new)) => Some(old.min(new)),
                (_, new) => new,
            })
            .collect(),
    );
    if now == *requested {
        return Ok(ImagePriceChange::Apply(now));
    }
    if prior.pending_image_prices.is_some() {
        return Err(ApiError::ListingImagePricePending);
    }
    Ok(ImagePriceChange::Raise {
        now,
        later: requested.clone(),
    })
}

struct SealedKey {
    ciphertext: Vec<u8>,
    nonce: Vec<u8>,
    hint: String,
}

pub async fn base_models(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<Vec<BaseModelOption>>, ApiError> {
    OwnedMerchant::load(&state.db, current.user_id).await?;
    let models: Vec<BaseModelOption> = sqlx::query_as(
        "SELECT b.id, b.display_name, b.vendor, b.input_price_micros, b.output_price_micros,
            b.is_image,
            NOT b.is_image AND EXISTS (SELECT 1 FROM base_model_time_prices t
                    WHERE t.base_model_id = b.id AND t.is_active) AS has_time_price,
            COALESCE(low.input_multiplier_bps, 10000) AS time_low_input_bps,
            COALESCE(low.output_multiplier_bps, 10000) AS time_low_output_bps,
            COALESCE(high.input_multiplier_bps, 10000) AS time_high_input_bps,
            COALESCE(high.output_multiplier_bps, 10000) AS time_high_output_bps
         FROM base_models b
         LEFT JOIN LATERAL (
             SELECT t.input_multiplier_bps, t.output_multiplier_bps
             FROM base_model_time_prices t
             WHERE t.base_model_id = b.id AND t.is_active
               AND t.input_multiplier_bps + t.output_multiplier_bps < 20000
             ORDER BY t.input_multiplier_bps + t.output_multiplier_bps, t.id
             LIMIT 1
         ) low ON true
         LEFT JOIN LATERAL (
             SELECT t.input_multiplier_bps, t.output_multiplier_bps
             FROM base_model_time_prices t
             WHERE t.base_model_id = b.id AND t.is_active
               AND t.input_multiplier_bps + t.output_multiplier_bps > 20000
             ORDER BY t.input_multiplier_bps + t.output_multiplier_bps DESC, t.id
             LIMIT 1
         ) high ON true
         WHERE b.is_active
         ORDER BY b.vendor, b.id",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("list merchant base models"))?;
    Ok(ApiResponse::ok(models))
}

pub async fn list(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<Vec<ChannelView>>, ApiError> {
    let merchant = OwnedMerchant::load(&state.db, current.user_id).await?;
    let channels: Vec<ChannelRow> = sqlx::query_as(select_channels!(
        "WHERE c.merchant_id = $1 ORDER BY c.created_at, c.id"
    ))
    .bind(merchant.id)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list channels"))?;
    let listings: Vec<ListingView> = sqlx::query_as(select_listings!(
        "WHERE l.merchant_id = $1 ORDER BY l.created_at, l.base_model_id"
    ))
    .bind(merchant.id)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list listings"))?;
    Ok(ApiResponse::ok(assemble(channels, listings)))
}

pub async fn create(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<ChannelInput>, JsonRejection>,
) -> Result<ApiResponse<ChannelView>, ApiError> {
    let Json(input) = payload?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;
    let mut fields = validate_channel(input)?;
    if fields.models.is_empty() {
        return Err(ApiError::ListingInvalid);
    }
    let api_key = fields
        .api_key
        .as_deref()
        .ok_or(ApiError::ChannelKeyRequired)?;
    if fields.web_tools == Some(true) {
        check_web_tools(&fields.base_url, api_key).await?;
    }
    let sealed = seal_key(&state, api_key)?;
    for model in &mut fields.models {
        model.plan_test(None, true);
    }

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin create channel"))?;
    resolve_models(
        &mut tx,
        &fields.tier_id,
        &mut fields.models,
        &HashSet::new(),
        true,
    )
    .await?;
    if !same_multiplier(&fields.models) {
        return Err(ApiError::ListingInvalid);
    }
    let (name, tier_seq) = assign_tier(&mut tx, merchant.id, &fields.tier_id).await?;
    let channel_id: Uuid = sqlx::query_scalar(
        "INSERT INTO channels
            (merchant_id, name, tier_id, tier_seq, protocol, base_url,
             api_key_ciphertext, api_key_nonce, api_key_hint, rpm_limit, description,
             long_context_surcharge, time_price_mode, web_tools)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING id",
    )
    .bind(merchant.id)
    .bind(&name)
    .bind(&fields.tier_id)
    .bind(tier_seq)
    .bind(fields.protocol.as_str())
    .bind(&fields.base_url)
    .bind(&sealed.ciphertext)
    .bind(&sealed.nonce)
    .bind(&sealed.hint)
    .bind(fields.rpm_limit)
    .bind(fields.description.as_deref())
    .bind(fields.long_context_surcharge.unwrap_or(true))
    .bind(fields.time_price_mode.unwrap_or("platform"))
    .bind(fields.web_tools.unwrap_or(false))
    .fetch_one(&mut *tx)
    .await
    .map_err(write_error("create channel"))?;
    let new_models: Vec<&ListingFields> = fields.models.iter().collect();
    insert_listings(&mut tx, merchant.id, channel_id, &new_models).await?;
    skip_image_tests(&mut tx, channel_id).await?;
    tx.commit()
        .await
        .map_err(internal("commit create channel"))?;

    let view = fetch_view(&state.db, merchant.id, channel_id).await?;
    Ok(ApiResponse::created(view))
}

pub async fn update(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
    payload: Result<Json<ChannelInput>, JsonRejection>,
) -> Result<ApiResponse<ChannelView>, ApiError> {
    let Json(input) = payload?;
    let channel_id = parse_channel_id(&id)?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;
    let mut fields = validate_channel(input)?;
    recheck_web_tools(&state, merchant.id, channel_id, &fields).await?;
    let sealed = fields
        .api_key
        .as_deref()
        .map(|key| seal_key(&state, key))
        .transpose()?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin update channel"))?;
    let locked: Option<(Option<String>, String, String)> = sqlx::query_as(
        "SELECT tier_id, protocol, base_url FROM channels
         WHERE id = $1 AND merchant_id = $2 FOR UPDATE",
    )
    .bind(channel_id)
    .bind(merchant.id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("lock channel"))?;
    let Some((current_tier, prev_protocol, prev_base_url)) = locked else {
        return Err(ApiError::ChannelNotFound);
    };
    let channel_changed = fields.api_key.is_some()
        || prev_protocol != fields.protocol.as_str()
        || prev_base_url != fields.base_url;
    let retier = if current_tier.as_deref() == Some(fields.tier_id.as_str()) {
        None
    } else {
        Some(assign_tier(&mut tx, merchant.id, &fields.tier_id).await?)
    };

    sqlx::query(
        "UPDATE channels
         SET name = COALESCE($8, name), tier_id = $9, tier_seq = COALESCE($10, tier_seq),
             protocol = $2, base_url = $3, rpm_limit = $4,
             api_key_ciphertext = COALESCE($5, api_key_ciphertext),
             api_key_nonce = COALESCE($6, api_key_nonce),
             api_key_hint = COALESCE($7, api_key_hint),
             description = $11,
             long_context_surcharge = COALESCE($12, long_context_surcharge),
             time_price_mode = COALESCE($13, time_price_mode),
             web_tools = COALESCE($14, web_tools)
         WHERE id = $1",
    )
    .bind(channel_id)
    .bind(fields.protocol.as_str())
    .bind(&fields.base_url)
    .bind(fields.rpm_limit)
    .bind(sealed.as_ref().map(|s| s.ciphertext.as_slice()))
    .bind(sealed.as_ref().map(|s| s.nonce.as_slice()))
    .bind(sealed.as_ref().map(|s| s.hint.as_str()))
    .bind(retier.as_ref().map(|(name, _)| name.as_str()))
    .bind(&fields.tier_id)
    .bind(retier.as_ref().map(|(_, seq)| *seq))
    .bind(fields.description.as_deref())
    .bind(fields.long_context_surcharge)
    .bind(fields.time_price_mode)
    .bind(fields.web_tools)
    .execute(&mut *tx)
    .await
    .map_err(write_error("update channel"))?;

    let waiting = settle_multiplier(&mut tx, channel_id).await?;
    settle_image_prices(&mut tx, channel_id).await?;
    let existing: Vec<(String, PriorListing)> = sqlx::query_as::<_, PriorRow>(
        "SELECT l.id, l.base_model_id, l.upstream_model, l.multiplier_bps, l.status, b.is_image,
                l.image_prices_micros AS image_prices,
                l.pending_image_prices_micros AS pending_image_prices,
                l.test_status IS NOT DISTINCT FROM 'pending' AS test_pending,
                l.test_status IS NOT DISTINCT FROM 'failed' AS test_failed, l.fingerprint_enabled
         FROM listings l
         JOIN base_models b ON b.id = l.base_model_id
         WHERE l.channel_id = $1
         ORDER BY l.created_at, l.base_model_id",
    )
    .bind(channel_id)
    .fetch_all(&mut *tx)
    .await
    .map_err(internal("fetch channel listings"))?
    .into_iter()
    .map(|row| (row.base_model_id, row.listing))
    .collect();
    let (names, prior): (Vec<String>, Vec<PriorListing>) = existing.into_iter().unzip();
    let known: HashSet<String> = names.iter().cloned().collect();
    resolve_models(
        &mut tx,
        &fields.tier_id,
        &mut fields.models,
        &known,
        retier.is_some(),
    )
    .await?;
    let plan = plan_multiplier(fields.multiplier_bps, &prior, waiting)?;
    if prior.iter().all(|listing| listing.is_image) {
        if !same_multiplier(&fields.models) {
            return Err(ApiError::ListingInvalid);
        }
        clear_multiplier_change(&mut tx, channel_id).await?;
    }
    match plan.change {
        MultiplierChange::Keep => {}
        MultiplierChange::Lower(bps) => lower_multiplier(&mut tx, channel_id, bps).await?,
        MultiplierChange::Raise(bps) => schedule_multiplier(&mut tx, channel_id, bps).await?,
    }
    let existing: HashMap<String, PriorListing> = names.into_iter().zip(prior).collect();

    let wanted: HashSet<&str> = fields
        .models
        .iter()
        .map(|m| m.base_model_id.as_str())
        .collect();
    let removed: Vec<Uuid> = existing
        .iter()
        .filter(|(base_model_id, prior)| {
            prior.status != "banned" && !wanted.contains(base_model_id.as_str())
        })
        .map(|(_, prior)| prior.id)
        .collect();
    for model in &mut fields.models {
        let prior = existing.get(&model.base_model_id);
        model.plan_test(prior, channel_changed);
        if let Some(bps) = plan.added_bps.filter(|_| !model.is_image) {
            model.multiplier_bps = bps;
        }
    }
    let mut changed: Vec<(Uuid, &ListingFields)> = Vec::new();
    let mut added: Vec<&ListingFields> = Vec::new();
    for model in &fields.models {
        match existing.get(&model.base_model_id) {
            Some(prior) if prior.status == "banned" => {}
            Some(prior) => changed.push((prior.id, model)),
            None => added.push(model),
        }
    }

    if !removed.is_empty() {
        sqlx::query("DELETE FROM listings WHERE id = ANY($1)")
            .bind(&removed)
            .execute(&mut *tx)
            .await
            .map_err(internal("delete removed listings"))?;
    }
    update_listings(&mut tx, &changed).await?;
    for (listing_id, model) in changed.iter().filter(|(_, model)| model.is_image) {
        let Some(prior) = existing.get(&model.base_model_id) else {
            continue;
        };
        let change = plan_image_prices(model.image_prices.as_ref(), prior)?;
        change_image_prices(&mut tx, *listing_id, &change).await?;
    }
    insert_listings(&mut tx, merchant.id, channel_id, &added).await?;
    skip_image_tests(&mut tx, channel_id).await?;
    tx.commit()
        .await
        .map_err(internal("commit update channel"))?;

    let view = fetch_view(&state.db, merchant.id, channel_id).await?;
    Ok(ApiResponse::ok(view))
}

pub async fn delete(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<DeletedChannel>, ApiError> {
    let channel_id = parse_channel_id(&id)?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin delete channel"))?;
    sqlx::query("DELETE FROM listings WHERE channel_id = $1 AND merchant_id = $2")
        .bind(channel_id)
        .bind(merchant.id)
        .execute(&mut *tx)
        .await
        .map_err(internal("delete channel listings"))?;
    let result = sqlx::query("DELETE FROM channels WHERE id = $1 AND merchant_id = $2")
        .bind(channel_id)
        .bind(merchant.id)
        .execute(&mut *tx)
        .await
        .map_err(internal("delete channel"))?;
    if result.rows_affected() == 0 {
        return Err(ApiError::ChannelNotFound);
    }
    tx.commit()
        .await
        .map_err(internal("commit delete channel"))?;
    Ok(ApiResponse::ok(DeletedChannel { id: channel_id }))
}

pub async fn cancel_multiplier_change(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<ChannelView>, ApiError> {
    let channel_id = parse_channel_id(&id)?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin cancel price change"))?;
    let multiplier = sqlx::query(
        "UPDATE channels SET pending_multiplier_bps = NULL, multiplier_effective_at = NULL
         WHERE id = $1 AND merchant_id = $2 AND multiplier_effective_at > now()",
    )
    .bind(channel_id)
    .bind(merchant.id)
    .execute(&mut *tx)
    .await
    .map_err(internal("cancel multiplier change"))?;
    let images = sqlx::query(
        "UPDATE listings SET pending_image_prices_micros = NULL, image_prices_effective_at = NULL
         WHERE channel_id = $1 AND merchant_id = $2 AND image_prices_effective_at > now()",
    )
    .bind(channel_id)
    .bind(merchant.id)
    .execute(&mut *tx)
    .await
    .map_err(internal("cancel image price change"))?;
    tx.commit()
        .await
        .map_err(internal("commit cancel price change"))?;
    let view = fetch_view(&state.db, merchant.id, channel_id).await?;
    if multiplier.rows_affected() + images.rows_affected() == 0 {
        return Err(ApiError::ChannelMultiplierNotPending);
    }
    Ok(ApiResponse::ok(view))
}

pub async fn set_status(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
    payload: Result<Json<StatusInput>, JsonRejection>,
) -> Result<ApiResponse<ChannelView>, ApiError> {
    let Json(input) = payload?;
    let channel_id = parse_channel_id(&id)?;
    let status = match input.status.trim() {
        "active" => "active",
        "disabled" => "disabled",
        _ => return Err(ApiError::ChannelInvalid),
    };
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;
    let updated: Option<Uuid> = sqlx::query_scalar(
        "UPDATE channels
         SET status = $3, breaker_tripped_at = NULL, breaker_reason = NULL
         WHERE id = $1 AND merchant_id = $2
         RETURNING id",
    )
    .bind(channel_id)
    .bind(merchant.id)
    .bind(status)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("update channel status"))?;
    if updated.is_none() {
        return Err(ApiError::ChannelNotFound);
    }
    let view = fetch_view(&state.db, merchant.id, channel_id).await?;
    Ok(ApiResponse::ok(view))
}

pub async fn probe(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<ChannelView>, ApiError> {
    let channel_id = parse_channel_id(&id)?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;
    run_probe(&state, Some(merchant.id), channel_id).await?;

    let view = fetch_view(&state.db, merchant.id, channel_id).await?;
    Ok(ApiResponse::ok(view))
}

pub async fn discover(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<DiscoverInput>, JsonRejection>,
) -> Result<ApiResponse<DiscoverView>, ApiError> {
    let Json(input) = payload?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;
    let protocol = Protocol::parse(&input.protocol).ok_or(ApiError::ChannelInvalid)?;
    let base_url = upstream::channel_base_url(protocol, &input.base_url)?;
    let typed_key = input
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|key| !key.is_empty());
    let api_key = match (typed_key, input.channel_id) {
        (Some(key), _) => validate_api_key(key)?,
        (None, Some(channel_id)) => {
            load_channel_secret(&state, Some(merchant.id), channel_id)
                .await?
                .2
        }
        (None, None) => return Err(ApiError::ChannelKeyRequired),
    };

    let outcome = upstream::list_models(protocol, &base_url, &api_key)
        .await
        .map_err(|failure| {
            tracing::info!(detail = %failure.detail, "upstream model discovery failed");
            failure.kind
        })?;

    let base_ids: Vec<String> =
        sqlx::query_scalar("SELECT id FROM base_models WHERE is_active ORDER BY id")
            .fetch_all(&state.db)
            .await
            .map_err(internal("list base model ids"))?;
    let models = outcome
        .models
        .into_iter()
        .map(|upstream_model| DiscoveredModel {
            suggested_base_model_id: upstream::suggest_base_model(&upstream_model, &base_ids)
                .map(str::to_owned),
            upstream_model,
        })
        .collect();
    Ok(ApiResponse::ok(DiscoverView {
        latency_ms: outcome.latency_ms,
        models,
    }))
}

fn assemble(channels: Vec<ChannelRow>, listings: Vec<ListingView>) -> Vec<ChannelView> {
    let mut grouped: HashMap<Uuid, Vec<ListingView>> = HashMap::new();
    for listing in listings {
        grouped.entry(listing.channel_id).or_default().push(listing);
    }
    channels
        .into_iter()
        .map(|channel| ChannelView {
            models: grouped.remove(&channel.id).unwrap_or_default(),
            channel,
        })
        .collect()
}

async fn fetch_view(
    db: &PgPool,
    merchant_id: Uuid,
    channel_id: Uuid,
) -> Result<ChannelView, ApiError> {
    let channel: Option<ChannelRow> =
        sqlx::query_as(select_channels!("WHERE c.id = $1 AND c.merchant_id = $2"))
            .bind(channel_id)
            .bind(merchant_id)
            .fetch_optional(db)
            .await
            .map_err(internal("fetch channel"))?;
    let channel = channel.ok_or(ApiError::ChannelNotFound)?;
    let models: Vec<ListingView> = sqlx::query_as(select_listings!(
        "WHERE l.channel_id = $1 ORDER BY l.created_at, l.base_model_id"
    ))
    .bind(channel_id)
    .fetch_all(db)
    .await
    .map_err(internal("fetch channel listings"))?;
    Ok(ChannelView { channel, models })
}

pub(super) async fn run_probe(
    state: &AppState,
    merchant_id: Option<Uuid>,
    channel_id: Uuid,
) -> Result<(), ApiError> {
    let (protocol, base_url, api_key) = load_channel_secret(state, merchant_id, channel_id).await?;
    let outcome = upstream::list_models(protocol, &base_url, &api_key).await;
    let (latency_ms, last_error, healthy) = match outcome {
        Ok(result) => (Some(result.latency_ms), None, true),
        Err(failure) => {
            tracing::info!(%channel_id, detail = %failure.detail, "channel probe failed");
            let detail: String = failure.detail.chars().take(MAX_LAST_ERROR_CHARS).collect();
            (None, Some(detail), false)
        }
    };
    sqlx::query(
        "UPDATE channels
         SET last_latency_ms = $2, last_checked_at = now(), last_error = $3,
             breaker_tripped_at = CASE WHEN NOT $4 AND status <> 'disabled' THEN now()
                                       ELSE breaker_tripped_at END,
             breaker_reason = CASE WHEN NOT $4 AND status <> 'disabled' THEN $3
                                   ELSE breaker_reason END,
             status = CASE
                 WHEN status = 'disabled' THEN status
                 WHEN NOT $4 THEN 'disabled'
                 WHEN status = 'unhealthy' THEN 'active'
                 ELSE status END
         WHERE id = $1",
    )
    .bind(channel_id)
    .bind(latency_ms)
    .bind(last_error)
    .bind(healthy)
    .execute(&state.db)
    .await
    .map_err(internal("save channel probe"))?;
    Ok(())
}

async fn check_web_tools(base_url: &str, api_key: &str) -> Result<(), ApiError> {
    upstream::test_web_tools(base_url, api_key)
        .await
        .map_err(|failure| {
            tracing::info!(detail = %failure.detail, "web tools check failed");
            failure.kind
        })
}

async fn recheck_web_tools(
    state: &AppState,
    merchant_id: Uuid,
    channel_id: Uuid,
    fields: &ChannelFields,
) -> Result<(), ApiError> {
    if fields.web_tools == Some(false) {
        return Ok(());
    }
    let current: Option<(bool, String)> = sqlx::query_as(
        "SELECT web_tools AND protocol = 'openai', base_url FROM channels
         WHERE id = $1 AND merchant_id = $2",
    )
    .bind(channel_id)
    .bind(merchant_id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("load channel web tools"))?;
    let (enabled, base_url) = current.ok_or(ApiError::ChannelNotFound)?;
    let wanted = fields.web_tools.unwrap_or(enabled);
    let unchanged = enabled && base_url == fields.base_url && fields.api_key.is_none();
    if !wanted || unchanged {
        return Ok(());
    }
    let api_key = match &fields.api_key {
        Some(key) => key.clone(),
        None => {
            load_channel_secret(state, Some(merchant_id), channel_id)
                .await?
                .2
        }
    };
    check_web_tools(&fields.base_url, &api_key).await
}

async fn load_channel_secret(
    state: &AppState,
    merchant_id: Option<Uuid>,
    channel_id: Uuid,
) -> Result<(Protocol, String, String), ApiError> {
    let row: Option<(String, String, Vec<u8>, Vec<u8>)> = sqlx::query_as(
        "SELECT protocol, base_url, api_key_ciphertext, api_key_nonce
         FROM channels WHERE id = $1 AND ($2::uuid IS NULL OR merchant_id = $2)",
    )
    .bind(channel_id)
    .bind(merchant_id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("fetch channel secret"))?;
    let (protocol, base_url, ciphertext, nonce) = row.ok_or(ApiError::ChannelNotFound)?;
    let protocol = Protocol::parse(&protocol).ok_or(ApiError::Internal)?;
    let plain = state
        .cipher
        .decrypt(&ciphertext, &nonce)
        .map_err(internal("decrypt channel key"))?;
    let api_key = String::from_utf8(plain).map_err(internal("decode channel key"))?;
    Ok((protocol, base_url, api_key))
}

async fn resolve_models(
    conn: &mut PgConnection,
    tier_id: &str,
    models: &mut [ListingFields],
    known: &HashSet<String>,
    tier_changed: bool,
) -> Result<(), ApiError> {
    let ids: Vec<&str> = models.iter().map(|m| m.base_model_id.as_str()).collect();
    let found: HashMap<String, (bool, bool)> = sqlx::query_as::<_, (String, bool, bool)>(
        "SELECT id, is_active, is_image FROM base_models WHERE id = ANY($1)",
    )
    .bind(&ids)
    .fetch_all(&mut *conn)
    .await
    .map_err(internal("check base models"))?
    .into_iter()
    .map(|(id, is_active, is_image)| (id, (is_active, is_image)))
    .collect();
    let tier_is_image: bool =
        sqlx::query_scalar("SELECT is_image FROM channel_tiers WHERE id = $1")
            .bind(tier_id)
            .fetch_optional(conn)
            .await
            .map_err(internal("fetch channel tier kind"))?
            .ok_or(ApiError::ChannelTierUnavailable)?;
    for model in models {
        let is_known = known.contains(&model.base_model_id);
        let Some(&(is_active, is_image)) = found.get(&model.base_model_id) else {
            return Err(ApiError::ListingModelUnavailable);
        };
        if !is_active && !is_known {
            return Err(ApiError::ListingModelUnavailable);
        }
        if is_image != tier_is_image && (tier_changed || !is_known) {
            return Err(ApiError::ListingTierMismatch);
        }
        if is_image && !is_known && model.image_prices.is_none() {
            return Err(ApiError::ListingImagePriceInvalid);
        }
        model.is_image = is_image;
        if !is_image {
            model.image_prices = None;
        }
    }
    Ok(())
}

async fn insert_listings(
    conn: &mut PgConnection,
    merchant_id: Uuid,
    channel_id: Uuid,
    models: &[&ListingFields],
) -> Result<(), ApiError> {
    if models.is_empty() {
        return Ok(());
    }
    let base_model_ids: Vec<&str> = models.iter().map(|m| m.base_model_id.as_str()).collect();
    let upstream_models: Vec<&str> = models.iter().map(|m| m.upstream_model.as_str()).collect();
    let multipliers: Vec<i32> = models.iter().map(|m| m.multiplier_bps).collect();
    let rpm_limits: Vec<Option<i32>> = models.iter().map(|m| m.rpm_limit).collect();
    let statuses: Vec<&str> = models.iter().map(|m| m.status).collect();
    let pending: Vec<bool> = models
        .iter()
        .map(|m| m.test_mark == TestMark::Pending)
        .collect();
    let is_image: Vec<bool> = models.iter().map(|m| m.is_image).collect();
    let fingerprints: Vec<bool> = models
        .iter()
        .map(|m| m.fingerprint_enabled.unwrap_or(true))
        .collect();
    let prices = |size: ImageSize| -> Vec<Option<i64>> {
        models
            .iter()
            .map(|m| m.image_prices.as_ref()?.get(size))
            .collect()
    };
    sqlx::query(
        "INSERT INTO listings
            (merchant_id, channel_id, base_model_id, upstream_model, multiplier_bps, rpm_limit, status,
             test_status, image_prices_micros, fingerprint_enabled)
         SELECT $1, $2, v.base_model_id, v.upstream_model, v.multiplier_bps, v.rpm_limit, v.status,
                CASE WHEN v.pending THEN 'pending' END,
                CASE WHEN v.is_image THEN ARRAY[v.price_1k, v.price_2k, v.price_4k, v.price_8k] END,
                v.fingerprint_enabled
         FROM UNNEST($3::text[], $4::text[], $5::int[], $6::int[], $7::text[], $8::bool[],
                     $9::bool[], $10::bigint[], $11::bigint[], $12::bigint[], $13::bigint[], $14::bool[])
              AS v(base_model_id, upstream_model, multiplier_bps, rpm_limit, status, pending,
                   is_image, price_1k, price_2k, price_4k, price_8k, fingerprint_enabled)",
    )
    .bind(merchant_id)
    .bind(channel_id)
    .bind(&base_model_ids)
    .bind(&upstream_models)
    .bind(&multipliers)
    .bind(&rpm_limits)
    .bind(&statuses)
    .bind(&pending)
    .bind(&is_image)
    .bind(prices(ImageSize::K1))
    .bind(prices(ImageSize::K2))
    .bind(prices(ImageSize::K4))
    .bind(prices(ImageSize::K8))
    .bind(&fingerprints)
    .execute(conn)
    .await
    .map_err(write_error("insert listings"))?;
    Ok(())
}

pub(super) async fn skip_image_tests(
    conn: &mut PgConnection,
    channel_id: Uuid,
) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE listings l
         SET status = 'active', test_status = NULL, test_error = NULL, test_claimed_at = NULL
         FROM base_models b
         WHERE l.channel_id = $1 AND l.test_status = 'pending' AND l.status <> 'banned'
           AND b.id = l.base_model_id AND b.is_image
           AND l.image_prices_micros IS NOT NULL",
    )
    .bind(channel_id)
    .execute(conn)
    .await
    .map_err(internal("activate image listings"))?;
    Ok(())
}

async fn settle_multiplier(conn: &mut PgConnection, channel_id: Uuid) -> Result<bool, ApiError> {
    let waiting: Option<bool> =
        sqlx::query_scalar("SELECT multiplier_effective_at > now() FROM channels WHERE id = $1")
            .bind(channel_id)
            .fetch_one(&mut *conn)
            .await
            .map_err(internal("fetch multiplier change"))?;
    if waiting != Some(false) {
        return Ok(waiting.is_some());
    }
    sqlx::query(
        "UPDATE listings l SET multiplier_bps = c.pending_multiplier_bps
         FROM channels c WHERE c.id = $1 AND l.channel_id = c.id",
    )
    .bind(channel_id)
    .execute(&mut *conn)
    .await
    .map_err(internal("apply multiplier change"))?;
    clear_multiplier_change(conn, channel_id).await?;
    Ok(false)
}

async fn settle_image_prices(conn: &mut PgConnection, channel_id: Uuid) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE listings
         SET image_prices_micros = pending_image_prices_micros,
             pending_image_prices_micros = NULL, image_prices_effective_at = NULL
         WHERE channel_id = $1 AND image_prices_effective_at <= now()",
    )
    .bind(channel_id)
    .execute(conn)
    .await
    .map_err(internal("apply image price change"))?;
    Ok(())
}

async fn change_image_prices(
    conn: &mut PgConnection,
    listing_id: Uuid,
    change: &ImagePriceChange,
) -> Result<(), ApiError> {
    let (now, later) = match change {
        ImagePriceChange::Keep => return Ok(()),
        ImagePriceChange::Apply(now) => (now, None),
        ImagePriceChange::Raise { now, later } => (now, Some(later)),
    };
    sqlx::query(
        "UPDATE listings
         SET image_prices_micros = $2, pending_image_prices_micros = $3,
             image_prices_effective_at = CASE WHEN $3::bigint[] IS NOT NULL
                 THEN now() + make_interval(mins => $4) END
         WHERE id = $1",
    )
    .bind(listing_id)
    .bind(now)
    .bind(later)
    .bind(PRICE_NOTICE_MINUTES)
    .execute(conn)
    .await
    .map_err(internal("change image prices"))?;
    Ok(())
}

async fn clear_multiplier_change(
    conn: &mut PgConnection,
    channel_id: Uuid,
) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE channels SET pending_multiplier_bps = NULL, multiplier_effective_at = NULL
         WHERE id = $1 AND multiplier_effective_at IS NOT NULL",
    )
    .bind(channel_id)
    .execute(conn)
    .await
    .map_err(internal("clear multiplier change"))?;
    Ok(())
}

async fn lower_multiplier(
    conn: &mut PgConnection,
    channel_id: Uuid,
    bps: i32,
) -> Result<(), ApiError> {
    sqlx::query("UPDATE listings SET multiplier_bps = $2 WHERE channel_id = $1")
        .bind(channel_id)
        .bind(bps)
        .execute(&mut *conn)
        .await
        .map_err(internal("lower multiplier"))?;
    clear_multiplier_change(conn, channel_id).await
}

async fn schedule_multiplier(
    conn: &mut PgConnection,
    channel_id: Uuid,
    bps: i32,
) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE channels
         SET pending_multiplier_bps = $2,
             multiplier_effective_at = now() + make_interval(mins => $3)
         WHERE id = $1",
    )
    .bind(channel_id)
    .bind(bps)
    .bind(PRICE_NOTICE_MINUTES)
    .execute(conn)
    .await
    .map_err(internal("schedule multiplier change"))?;
    Ok(())
}

async fn update_listings(
    conn: &mut PgConnection,
    changes: &[(Uuid, &ListingFields)],
) -> Result<(), ApiError> {
    if changes.is_empty() {
        return Ok(());
    }
    let ids: Vec<Uuid> = changes.iter().map(|(id, _)| *id).collect();
    let upstream_models: Vec<&str> = changes
        .iter()
        .map(|(_, m)| m.upstream_model.as_str())
        .collect();
    let rpm_limits: Vec<Option<i32>> = changes.iter().map(|(_, m)| m.rpm_limit).collect();
    let statuses: Vec<&str> = changes.iter().map(|(_, m)| m.status).collect();
    let marks: Vec<&str> = changes.iter().map(|(_, m)| m.test_mark.as_str()).collect();
    let fingerprints: Vec<Option<bool>> =
        changes.iter().map(|(_, m)| m.fingerprint_enabled).collect();
    sqlx::query(
        "UPDATE listings l
         SET upstream_model = v.upstream_model, rpm_limit = v.rpm_limit, status = v.status,
             fingerprint_enabled = COALESCE(v.fingerprint_enabled, l.fingerprint_enabled),
             test_status = CASE v.mark WHEN 'pending' THEN 'pending'
                                       WHEN 'cancel' THEN NULL
                                       ELSE l.test_status END,
             test_error = CASE WHEN v.mark = 'pending' THEN NULL ELSE l.test_error END,
             test_claimed_at = CASE WHEN v.mark = 'keep' THEN l.test_claimed_at ELSE NULL END
         FROM UNNEST($1::uuid[], $2::text[], $3::int[], $4::text[], $5::text[], $6::bool[])
              AS v(id, upstream_model, rpm_limit, status, mark, fingerprint_enabled)
         WHERE l.id = v.id AND l.status <> 'banned'",
    )
    .bind(&ids)
    .bind(&upstream_models)
    .bind(&rpm_limits)
    .bind(&statuses)
    .bind(&marks)
    .bind(&fingerprints)
    .execute(conn)
    .await
    .map_err(internal("update listings"))?;
    Ok(())
}

fn seal_key(state: &AppState, api_key: &str) -> Result<SealedKey, ApiError> {
    let sealed = state
        .cipher
        .encrypt(api_key.as_bytes())
        .map_err(internal("encrypt channel key"))?;
    Ok(SealedKey {
        ciphertext: sealed.ciphertext,
        nonce: sealed.nonce,
        hint: mask_api_key(api_key),
    })
}

fn write_error(context: &'static str) -> impl FnOnce(sqlx::Error) -> ApiError {
    move |error| match &error {
        sqlx::Error::Database(db) if db.is_unique_violation() => match db.constraint() {
            Some(LISTING_UNIQUE) => ApiError::ListingModelTaken,
            _ => internal(context)(error),
        },
        _ => internal(context)(error),
    }
}

async fn assign_tier(
    conn: &mut PgConnection,
    merchant_id: Uuid,
    tier_id: &str,
) -> Result<(String, i32), ApiError> {
    let tier_name: Option<String> =
        sqlx::query_scalar("SELECT name FROM channel_tiers WHERE id = $1 AND is_active")
            .bind(tier_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(internal("fetch channel tier"))?;
    let tier_name = tier_name.ok_or(ApiError::ChannelTierUnavailable)?;
    let slug: Option<String> =
        sqlx::query_scalar("SELECT slug FROM merchants WHERE id = $1 FOR UPDATE")
            .bind(merchant_id)
            .fetch_one(&mut *conn)
            .await
            .map_err(internal("lock merchant for tier seq"))?;
    let seq: i32 = sqlx::query_scalar(
        "SELECT COALESCE(max(tier_seq), 0) + 1 FROM channels WHERE merchant_id = $1 AND tier_id = $2",
    )
    .bind(merchant_id)
    .bind(tier_id)
    .fetch_one(&mut *conn)
    .await
    .map_err(internal("next tier seq"))?;
    let base = if seq == 1 {
        tier_name
    } else {
        format!("{tier_name}-{seq}")
    };
    let name = match slug.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(prefix) => format!("{prefix} - {base}"),
        None => base,
    };
    Ok((name, seq))
}

fn parse_channel_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| ApiError::ChannelNotFound)
}

fn validate_channel(input: ChannelInput) -> Result<ChannelFields, ApiError> {
    let tier_id = input.tier_id.trim();
    if !(1..=MAX_TIER_ID_LEN).contains(&tier_id.len()) {
        return Err(ApiError::ChannelTierUnavailable);
    }
    let protocol = Protocol::parse(&input.protocol).ok_or(ApiError::ChannelInvalid)?;
    let base_url = upstream::channel_base_url(protocol, &input.base_url)?;
    let api_key = input
        .api_key
        .as_deref()
        .map(str::trim)
        .filter(|key| !key.is_empty())
        .map(validate_api_key)
        .transpose()?;
    let rpm_limit = validate_rpm(input.rpm_limit).ok_or(ApiError::ChannelInvalid)?;
    let description = input
        .description
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned);
    if description
        .as_deref()
        .is_some_and(|value| value.chars().count() > MAX_DESCRIPTION_CHARS)
    {
        return Err(ApiError::ChannelInvalid);
    }
    let long_context_surcharge = match protocol {
        Protocol::OpenAi => input.long_context_surcharge,
        _ => Some(true),
    };
    let web_tools = match protocol {
        Protocol::OpenAi => input.web_tools,
        _ => Some(false),
    };
    let time_price_mode = input
        .time_price_mode
        .as_deref()
        .map(validate_time_price_mode)
        .transpose()?;
    let multiplier_bps = input.multiplier_bps.map(validate_multiplier).transpose()?;
    if input.models.len() > MAX_LISTINGS_PER_CHANNEL {
        return Err(ApiError::ListingInvalid);
    }
    let mut seen = HashSet::new();
    let mut models = Vec::with_capacity(input.models.len());
    for raw in input.models {
        let listing = validate_listing(raw)?;
        if !seen.insert(listing.base_model_id.clone()) {
            return Err(ApiError::ListingInvalid);
        }
        models.push(listing);
    }
    Ok(ChannelFields {
        tier_id: tier_id.to_owned(),
        protocol,
        base_url,
        api_key,
        rpm_limit,
        description,
        long_context_surcharge,
        web_tools,
        time_price_mode,
        multiplier_bps,
        models,
    })
}

fn validate_time_price_mode(raw: &str) -> Result<&'static str, ApiError> {
    match raw {
        "platform" => Ok("platform"),
        "off_peak" => Ok("off_peak"),
        "peak" => Ok("peak"),
        _ => Err(ApiError::ChannelInvalid),
    }
}

fn validate_listing(input: ListingInput) -> Result<ListingFields, ApiError> {
    let base_model_id = input.base_model_id.trim();
    let upstream_model = input.upstream_model.trim();
    let valid_name = |value: &str, max: usize| {
        (1..=max).contains(&value.chars().count()) && !value.chars().any(char::is_whitespace)
    };
    if !valid_name(base_model_id, MAX_BASE_MODEL_ID_CHARS)
        || !valid_name(upstream_model, MAX_UPSTREAM_MODEL_CHARS)
    {
        return Err(ApiError::ListingInvalid);
    }
    Ok(ListingFields {
        base_model_id: base_model_id.to_owned(),
        upstream_model: upstream_model.to_owned(),
        multiplier_bps: validate_multiplier(input.multiplier_bps)?,
        is_image: false,
        image_prices: input
            .image_prices_micros
            .map(validate_image_prices)
            .transpose()?,
        rpm_limit: validate_rpm(input.rpm_limit).ok_or(ApiError::ListingInvalid)?,
        status: validate_listing_status(input.status.as_deref().unwrap_or("active"))?,
        fingerprint_enabled: input.fingerprint_enabled,
        test_mark: TestMark::Keep,
    })
}

fn validate_api_key(raw: &str) -> Result<String, ApiError> {
    let key = raw.trim();
    if (MIN_API_KEY_LEN..=MAX_API_KEY_LEN).contains(&key.len())
        && key.bytes().all(|b| b.is_ascii_graphic())
    {
        Ok(key.to_owned())
    } else {
        Err(ApiError::ChannelKeyRequired)
    }
}

fn validate_rpm(rpm_limit: Option<i32>) -> Option<Option<i32>> {
    match rpm_limit {
        None => Some(None),
        Some(value) if (1..=MAX_RPM_LIMIT).contains(&value) => Some(Some(value)),
        Some(_) => None,
    }
}

fn validate_image_prices(prices: ImagePrices) -> Result<ImagePrices, ApiError> {
    let valid = prices.0.len() == ImageSize::ALL.len()
        && prices.0.iter().any(Option::is_some)
        && prices
            .0
            .iter()
            .flatten()
            .all(|price| (1..=MAX_IMAGE_PRICE_MICROS).contains(price));
    if valid {
        Ok(prices)
    } else {
        Err(ApiError::ListingImagePriceInvalid)
    }
}

pub(super) fn validate_multiplier(bps: i32) -> Result<i32, ApiError> {
    if (MIN_MULTIPLIER_BPS..=MAX_MULTIPLIER_BPS).contains(&bps) {
        Ok(bps)
    } else {
        Err(ApiError::ListingInvalid)
    }
}

pub(super) fn validate_listing_status(raw: &str) -> Result<&'static str, ApiError> {
    match raw.trim() {
        "active" => Ok("active"),
        "paused" => Ok("paused"),
        _ => Err(ApiError::ListingInvalid),
    }
}

fn mask_api_key(key: &str) -> String {
    let len = key.len();
    if len < 12 {
        return format!("***{}", &key[len.saturating_sub(2)..]);
    }
    let prefix = if len >= 24 { 7 } else { 3 };
    format!("{}***{}", &key[..prefix], &key[len - 4..])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listing(base: &str, bps: i32) -> ListingInput {
        ListingInput {
            base_model_id: base.into(),
            upstream_model: format!("{base}-2025-01-01"),
            multiplier_bps: bps,
            image_prices_micros: None,
            rpm_limit: None,
            status: None,
            fingerprint_enabled: None,
        }
    }

    fn channel(models: Vec<ListingInput>) -> ChannelInput {
        ChannelInput {
            tier_id: " pro ".into(),
            protocol: "openai".into(),
            base_url: "https://api.openai.com/v1/".into(),
            api_key: Some(" sk-proj-abcdefghijklmnopqrstuvwxyz ".into()),
            rpm_limit: Some(5000),
            description: Some(" 官方直连通道，稳定低延迟 ".into()),
            long_context_surcharge: None,
            web_tools: None,
            time_price_mode: None,
            multiplier_bps: None,
            models,
        }
    }

    #[test]
    fn validate_channel_normalizes() {
        let fields = validate_channel(channel(vec![listing("gpt-4o", 8500)])).unwrap();
        assert_eq!(fields.tier_id, "pro");
        assert_eq!(fields.base_url, "https://api.openai.com/v1");
        assert_eq!(
            fields.api_key.as_deref(),
            Some("sk-proj-abcdefghijklmnopqrstuvwxyz")
        );
        assert_eq!(
            fields.description.as_deref(),
            Some("官方直连通道，稳定低延迟")
        );
        assert_eq!(fields.models[0].status, "active");
    }

    #[test]
    fn only_openai_channels_can_waive_long_context_surcharge() {
        for (protocol, requested, expected) in [
            ("openai", Some(false), Some(false)),
            ("openai", Some(true), Some(true)),
            ("openai", None, None),
            ("anthropic", Some(false), Some(true)),
            ("gemini", None, Some(true)),
        ] {
            let mut input = channel(vec![]);
            input.protocol = protocol.into();
            input.long_context_surcharge = requested;
            let fields = validate_channel(input).unwrap();
            assert_eq!(fields.long_context_surcharge, expected, "{protocol}");
        }
    }

    #[test]
    fn only_openai_channels_can_offer_web_tools() {
        for (protocol, requested, expected) in [
            ("openai", Some(true), Some(true)),
            ("openai", None, None),
            ("anthropic", Some(true), Some(false)),
            ("gemini", None, Some(false)),
        ] {
            let mut input = channel(vec![]);
            input.protocol = protocol.into();
            input.web_tools = requested;
            assert_eq!(validate_channel(input).unwrap().web_tools, expected);
        }
    }

    #[test]
    fn time_price_mode_is_validated() {
        for (requested, expected) in [
            (None, Ok(None)),
            (Some("platform"), Ok(Some("platform"))),
            (Some("off_peak"), Ok(Some("off_peak"))),
            (Some("peak"), Ok(Some("peak"))),
            (Some("3x"), Err(ApiError::ChannelInvalid)),
        ] {
            let mut input = channel(vec![]);
            input.time_price_mode = requested.map(str::to_owned);
            assert_eq!(
                validate_channel(input).map(|fields| fields.time_price_mode),
                expected
            );
        }
    }

    #[test]
    fn validate_channel_rejects_bad_input() {
        let mut input = channel(vec![]);
        input.tier_id = "  ".into();
        assert_eq!(
            validate_channel(input).err(),
            Some(ApiError::ChannelTierUnavailable)
        );

        let mut input = channel(vec![]);
        input.protocol = "azure".into();
        assert_eq!(
            validate_channel(input).err(),
            Some(ApiError::ChannelInvalid)
        );

        let mut input = channel(vec![]);
        input.rpm_limit = Some(0);
        assert_eq!(
            validate_channel(input).err(),
            Some(ApiError::ChannelInvalid)
        );

        let mut input = channel(vec![]);
        input.api_key = Some("short".into());
        assert_eq!(
            validate_channel(input).err(),
            Some(ApiError::ChannelKeyRequired)
        );

        let mut input = channel(vec![]);
        input.base_url = "https://127.0.0.1".into();
        assert_eq!(
            validate_channel(input).err(),
            Some(ApiError::ChannelUrlInvalid)
        );

        let dup = channel(vec![listing("gpt-4o", 9000), listing("gpt-4o", 9500)]);
        assert_eq!(validate_channel(dup).err(), Some(ApiError::ListingInvalid));
    }

    #[test]
    fn empty_api_key_means_keep() {
        let mut input = channel(vec![]);
        input.api_key = Some("   ".into());
        assert!(validate_channel(input).unwrap().api_key.is_none());
    }

    #[test]
    fn validate_listing_bounds() {
        assert!(validate_listing(listing("gpt-4o", 10)).is_ok());
        assert!(validate_listing(listing("gpt-4o", 1_300)).is_ok());
        assert!(validate_listing(listing("gpt-4o", 50_000)).is_ok());
        assert!(validate_listing(listing("gpt-4o", 9)).is_err());
        assert!(validate_listing(listing("gpt-4o", 0)).is_err());
        assert!(validate_listing(listing("gpt-4o", 50_001)).is_err());
        let mut bad = listing("gpt-4o", 10_000);
        bad.upstream_model = "gpt 4o".into();
        assert!(validate_listing(bad).is_err());
        let mut bad = listing("gpt-4o", 10_000);
        bad.status = Some("banned".into());
        assert!(validate_listing(bad).is_err());
    }

    #[test]
    fn mask_api_key_hides_middle() {
        assert_eq!(
            mask_api_key("sk-proj-abcdefghijklmnop4c81"),
            "sk-proj***4c81"
        );
        assert_eq!(mask_api_key("abcdefghijklmnop"), "abc***mnop");
        assert_eq!(mask_api_key("abcdefgh"), "***gh");
    }

    fn prior(status: &str, upstream: &str, test_pending: bool) -> PriorListing {
        PriorListing {
            id: Uuid::nil(),
            upstream_model: upstream.into(),
            multiplier_bps: 800,
            is_image: false,
            image_prices: None,
            pending_image_prices: None,
            status: status.into(),
            test_pending,
            test_failed: false,
            fingerprint_enabled: true,
        }
    }

    #[test]
    fn fingerprint_switch_decides_when_to_test_again() {
        let plan = |requested: Option<bool>, status: &str, prior: PriorListing| {
            let mut fields = validate_listing(listing("m", 800)).unwrap();
            fields.upstream_model = prior.upstream_model.clone();
            fields.status = validate_listing_status(status).unwrap();
            fields.fingerprint_enabled = requested;
            fields.plan_test(Some(&prior), false);
            (fields.status, fields.test_mark)
        };
        let failed = || PriorListing {
            test_failed: true,
            ..prior("paused", "m", false)
        };
        let off = |status| PriorListing {
            fingerprint_enabled: false,
            ..prior(status, "m", false)
        };
        let keep = ("paused", TestMark::Keep);
        let retest = ("paused", TestMark::Pending);
        assert_eq!(plan(Some(false), "paused", failed()), retest);
        assert_eq!(plan(Some(true), "paused", failed()), keep);
        assert_eq!(
            plan(Some(false), "paused", prior("paused", "m", false)),
            keep
        );
        assert_eq!(
            plan(Some(false), "active", prior("active", "m", false)),
            ("active", TestMark::Keep)
        );
        assert_eq!(
            plan(Some(true), "active", off("active")),
            ("active", TestMark::Pending)
        );
        assert_eq!(
            plan(None, "active", off("active")),
            ("active", TestMark::Keep)
        );
    }

    #[test]
    fn plan_new_listing() {
        assert_eq!(
            plan_listing("active", "m", None, false),
            ("paused", TestMark::Pending)
        );
        assert_eq!(
            plan_listing("paused", "m", None, false),
            ("paused", TestMark::Keep)
        );
    }

    #[test]
    fn plan_existing_active() {
        let p = prior("active", "m", false);
        assert_eq!(
            plan_listing("active", "m", Some(&p), false),
            ("active", TestMark::Keep)
        );
        assert_eq!(
            plan_listing("active", "m2", Some(&p), false),
            ("active", TestMark::Pending)
        );
        assert_eq!(
            plan_listing("active", "m", Some(&p), true),
            ("active", TestMark::Pending)
        );
        assert_eq!(
            plan_listing("paused", "m", Some(&p), false),
            ("paused", TestMark::Keep)
        );
    }

    #[test]
    fn plan_existing_paused() {
        let idle = prior("paused", "m", false);
        assert_eq!(
            plan_listing("active", "m", Some(&idle), false),
            ("paused", TestMark::Pending)
        );
        let waiting = prior("paused", "m", true);
        assert_eq!(
            plan_listing("active", "m", Some(&waiting), false),
            ("paused", TestMark::Keep)
        );
        assert_eq!(
            plan_listing("active", "m2", Some(&waiting), false),
            ("paused", TestMark::Pending)
        );
        assert_eq!(
            plan_listing("paused", "m", Some(&waiting), false),
            ("paused", TestMark::Cancel)
        );
    }

    #[test]
    fn raises_wait_and_cuts_apply_at_once() {
        let listings = [prior("banned", "a", false), prior("active", "b", false)];
        let plan = |requested, waiting| plan_multiplier(requested, &listings, waiting);
        let kept = MultiplierPlan {
            added_bps: Some(800),
            change: MultiplierChange::Keep,
        };
        assert_eq!(plan(None, false), Ok(kept));
        assert_eq!(plan(Some(800), true), Ok(kept));
        assert_eq!(plan(None, true), Ok(kept));
        assert_eq!(
            plan(Some(1200), false),
            Ok(MultiplierPlan {
                added_bps: Some(800),
                change: MultiplierChange::Raise(1200),
            })
        );
        for waiting in [false, true] {
            assert_eq!(
                plan(Some(500), waiting),
                Ok(MultiplierPlan {
                    added_bps: Some(500),
                    change: MultiplierChange::Lower(500),
                })
            );
        }
        let mut mixed = [prior("active", "a", false), prior("active", "b", false)];
        mixed[1].multiplier_bps = 1000;
        assert_eq!(
            plan_multiplier(Some(900), &mixed, false).map(|plan| plan.change),
            Ok(MultiplierChange::Raise(900))
        );
        assert_eq!(
            plan(Some(1200), true),
            Err(ApiError::ChannelMultiplierPending)
        );
    }

    #[test]
    fn image_listings_do_not_affect_the_channel_multiplier() {
        let mut image = prior("active", "a", false);
        image.multiplier_bps = 10_000;
        image.is_image = true;
        let listings = [image, prior("active", "b", false)];
        assert_eq!(
            plan_multiplier(Some(900), &listings, false),
            Ok(MultiplierPlan {
                added_bps: Some(800),
                change: MultiplierChange::Raise(900),
            })
        );
    }

    #[test]
    fn image_raises_wait_and_cuts_apply_at_once() {
        let prices = |list: [i64; 3]| {
            ImagePrices(
                list.into_iter()
                    .map(|price| (price > 0).then_some(price))
                    .chain([None])
                    .collect(),
            )
        };
        let mut listing = prior("active", "a", false);
        listing.is_image = true;
        assert_eq!(
            plan_image_prices(None, &listing),
            Err(ApiError::ListingImagePriceInvalid)
        );
        listing.image_prices = Some(prices([50, 100, 0]));
        assert_eq!(
            plan_image_prices(None, &listing),
            Ok(ImagePriceChange::Keep)
        );
        assert_eq!(
            plan_image_prices(Some(&prices([40, 100, 200])), &listing),
            Ok(ImagePriceChange::Apply(prices([40, 100, 200])))
        );
        assert_eq!(
            plan_image_prices(Some(&prices([40, 120, 0])), &listing),
            Ok(ImagePriceChange::Raise {
                now: prices([40, 100, 0]),
                later: prices([40, 120, 0]),
            })
        );
        listing.pending_image_prices = Some(prices([60, 100, 0]));
        assert_eq!(
            plan_image_prices(Some(&prices([60, 100, 0])), &listing),
            Ok(ImagePriceChange::Keep)
        );
        assert_eq!(
            plan_image_prices(Some(&prices([70, 100, 0])), &listing),
            Err(ApiError::ListingImagePricePending)
        );
        assert_eq!(
            plan_image_prices(Some(&prices([30, 100, 0])), &listing),
            Ok(ImagePriceChange::Apply(prices([30, 100, 0])))
        );
    }

    #[test]
    fn image_prices_are_validated() {
        for (raw, valid) in [
            (vec![Some(1), None, None, None], true),
            (vec![None; 4], false),
            (vec![Some(1); 3], false),
            (vec![Some(0), None, None, None], false),
            (
                vec![Some(MAX_IMAGE_PRICE_MICROS + 1), None, None, None],
                false,
            ),
        ] {
            assert_eq!(validate_image_prices(ImagePrices(raw)).is_ok(), valid);
        }
    }

    #[test]
    fn first_multiplier_of_empty_channel_is_immediate() {
        assert_eq!(
            plan_multiplier(Some(1200), &[], true),
            Ok(MultiplierPlan {
                added_bps: None,
                change: MultiplierChange::Keep,
            })
        );
    }
}
