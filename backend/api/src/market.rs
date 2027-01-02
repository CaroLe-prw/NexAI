pub mod cache;
pub mod guest;

use std::collections::{BTreeMap, HashMap, HashSet};

use axum::extract::{Path, Query, State, rejection::QueryRejection};
use common::billing::ImagePrices;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const TIMELINE_SLOTS: usize = 24;
const RECENT_PELICANS: i64 = 24;
const MIN_INJECTION_USER_SAMPLES: i64 = 3;
const FINGERPRINT_ROUNDS: i64 = 3;
const UNIT_BPS: i32 = 10_000;
const FINGERPRINT_CONFIDENT: f64 = 0.75;
const DEGRADED_BELOW_PCT: f64 = 85.0;
const FLUCTUATING_BELOW_PCT: f64 = 90.0;
const TODAY_TIMEZONE: &str = "Asia/Shanghai";
const MAX_QUALITY_ITEMS: i64 = 200;
const HEALTH_RECENT_SECS: f64 = 900.0;
const LATEST_ROUND_LOOKBACK_SECS: f64 = 3600.0;
const ROUND_SPAN_SECS: f64 = 240.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MarketWindow {
    #[serde(rename = "2h")]
    H2,
    #[serde(rename = "6h")]
    H6,
    #[serde(rename = "12h")]
    H12,
    #[serde(rename = "24h")]
    H24,
    #[serde(rename = "7d")]
    D7,
}

impl MarketWindow {
    fn parse(raw: Option<&str>) -> Option<Self> {
        match raw.map(str::trim).unwrap_or("2h") {
            "2h" => Some(Self::H2),
            "6h" => Some(Self::H6),
            "12h" => Some(Self::H12),
            "24h" => Some(Self::H24),
            "7d" => Some(Self::D7),
            _ => None,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::H2 => "2h",
            Self::H6 => "6h",
            Self::H12 => "12h",
            Self::H24 => "24h",
            Self::D7 => "7d",
        }
    }

    fn seconds(self) -> i64 {
        match self {
            Self::H2 => 2 * 3600,
            Self::H6 => 6 * 3600,
            Self::H12 => 12 * 3600,
            Self::H24 => 24 * 3600,
            Self::D7 => 7 * 24 * 3600,
        }
    }

    fn slot_seconds(self) -> i64 {
        self.seconds() / TIMELINE_SLOTS as i64
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MerchantHealth {
    Healthy,
    Fluctuating,
    Degraded,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SlotState {
    Ok,
    Warn,
    Err,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimelineSlot {
    state: SlotState,
    passed: i64,
    total: i64,
    #[serde(default)]
    failed_models: Vec<String>,
}

impl TimelineSlot {
    fn new(cell: &SlotCell) -> Self {
        Self {
            state: slot_state(cell.total, cell.ok),
            passed: cell.ok,
            total: cell.total,
            failed_models: cell.failed_models.clone(),
        }
    }
}

#[derive(Deserialize)]
pub struct MarketParams {
    #[serde(default)]
    window: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct MarketView {
    window: MarketWindow,
    generated_at_ms: i64,
    #[serde(default)]
    refreshing: bool,
    window_start_ms: i64,
    slot_seconds: i64,
    summary: MarketSummary,
    tags: Vec<MarketTag>,
    #[serde(default)]
    vendor_orders: Vec<VendorOrder>,
    merchants: Vec<MarketMerchant>,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub struct VendorOrder {
    vendor: String,
    sort_order: i32,
}

impl MarketView {
    fn has_due_multiplier(&self, now_ms: i64) -> bool {
        self.merchants
            .iter()
            .filter_map(|merchant| merchant.multiplier_change)
            .any(|change| change.effective_at_ms <= now_ms)
    }
}

#[derive(Default, Serialize, Deserialize)]
pub struct MarketSummary {
    merchant_total: usize,
    healthy: usize,
    fluctuating: usize,
    degraded: usize,
    unknown: usize,
    abnormal_channels: i64,
    #[serde(default)]
    abnormal_groups: Vec<AbnormalGroup>,
    probe_channels_passed: i64,
    probe_channels_total: i64,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub struct AbnormalGroup {
    vendor: String,
    channels: i64,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
pub struct MarketTag {
    id: String,
    name: String,
    category: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct MultiplierChange {
    to_bps: i32,
    effective_at_ms: i64,
}

#[derive(Serialize, Deserialize)]
pub struct MarketMerchant {
    id: Uuid,
    merchant_id: Uuid,
    channel_label: String,
    protocol: String,
    slug: Option<String>,
    description: Option<String>,
    primary_vendor: String,
    tier_badges: Vec<String>,
    health: MerchantHealth,
    success_rate_pct: Option<f64>,
    cache_hit_pct: Option<f64>,
    avg_total_latency_ms: Option<i64>,
    avg_ttft_ms: Option<i64>,
    tps: Option<f64>,
    probe_passed: i64,
    probe_total: i64,
    recent_success_pct: Option<f64>,
    latest_round_passed: Option<bool>,
    latest_pelican: Option<LatestPelican>,
    #[serde(default)]
    multiplier_change: Option<MultiplierChange>,
    timeline: Vec<TimelineSlot>,
    recent_pelicans: Vec<RecentPelican>,
    quality: Vec<QualityStat>,
    quality_kinds: Vec<String>,
    request_based: bool,
    listings: Vec<MarketListing>,
}

#[derive(Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct QualityStat {
    kind: String,
    passed: i64,
    failed: i64,
    errors: i64,
    #[sqlx(skip)]
    last: Option<QualityLast>,
}

#[derive(Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct QualityLast {
    id: i64,
    verdict: String,
    reasons: Vec<String>,
    base_model_id: String,
    model_source: String,
    answer: Option<i32>,
    expected_answer: Option<i32>,
    has_svg: bool,
    created_at_ms: i64,
}

#[derive(Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct LatestPelican {
    id: i64,
    verdict: String,
    base_model_id: String,
    svg: String,
    created_at_ms: i64,
}

#[derive(Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct RecentPelican {
    verdict: String,
    reasons: Vec<String>,
    base_model_id: String,
    created_at_ms: i64,
}

#[derive(Deserialize)]
pub struct QualityParams {
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    limit: Option<i64>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct QualityProbeView {
    id: i64,
    kind: String,
    verdict: String,
    reasons: Vec<String>,
    base_model_id: String,
    model_source: String,
    reasoning_effort: Option<String>,
    scene: Option<String>,
    expected_answer: Option<i32>,
    answer: Option<i32>,
    prompt: String,
    output: Option<String>,
    svg: Option<String>,
    svg_elements: Option<i32>,
    truncated: bool,
    ttft_ms: Option<i32>,
    latency_ms: Option<i32>,
    completion_tokens: Option<i32>,
    created_at_ms: i64,
}

#[derive(Serialize)]
pub struct QualityProbeList {
    items: Vec<QualityProbeView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FingerprintVerdict {
    Match,
    Near,
    Doubtful,
    Mismatch,
    Failed,
    Unsupported,
    Disabled,
}

#[derive(Serialize, Deserialize)]
pub struct Fingerprint {
    verdict: FingerprintVerdict,
    rounds: usize,
    first_count: usize,
    latest_rank: Option<i32>,
    top_model: Option<String>,
    top_probability: Option<f64>,
    error: Option<String>,
    checked_at_ms: i64,
}

impl Fingerprint {
    fn disabled() -> Self {
        Self {
            verdict: FingerprintVerdict::Disabled,
            rounds: 0,
            first_count: 0,
            latest_rank: None,
            top_model: None,
            top_probability: None,
            error: None,
            checked_at_ms: 0,
        }
    }
}

#[derive(Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct MarketTimePrice {
    name: String,
    timezone: String,
    weekdays: Vec<i16>,
    start_times: Vec<String>,
    end_times: Vec<String>,
    input_multiplier_bps: i32,
    output_multiplier_bps: i32,
    in_effect: bool,
}

#[derive(Serialize, Deserialize)]
pub struct ImagePriceChange {
    to_prices_micros: ImagePrices,
    effective_at_ms: i64,
}

#[derive(Serialize, Deserialize)]
pub struct MarketListing {
    id: Uuid,
    base_model_id: String,
    base_model_name: String,
    vendor: String,
    context_length: Option<i32>,
    input_price_micros: i64,
    output_price_micros: i64,
    cache_read_price_micros: Option<i64>,
    image_prices_micros: Option<ImagePrices>,
    #[serde(default)]
    is_image: bool,
    #[serde(default)]
    image_price_change: Option<ImagePriceChange>,
    tag_ids: Vec<String>,
    tier_vendor: Option<String>,
    tier_name: Option<String>,
    protocol: String,
    multiplier_bps: i32,
    rpm_limit: Option<i32>,
    time_price_mode: String,
    time_input_bps: i32,
    time_output_bps: i32,
    #[serde(default)]
    time_prices: Vec<MarketTimePrice>,
    #[serde(default)]
    injected_probe: Option<i32>,
    #[serde(default)]
    injected_user: Option<i32>,
    #[serde(default)]
    injected_user_samples: i64,
    #[serde(default)]
    fingerprint: Option<Fingerprint>,
    #[serde(default)]
    long_context_threshold: Option<i32>,
    #[serde(default)]
    long_context_input_bps: Option<i32>,
    #[serde(default)]
    long_context_output_bps: Option<i32>,
    #[serde(default)]
    available: Option<bool>,
    avg_ttft_ms: Option<i64>,
    today_requests: i64,
}

#[derive(sqlx::FromRow)]
struct ListingRow {
    id: Uuid,
    merchant_id: Uuid,
    channel_id: Uuid,
    channel_label: String,
    merchant_slug: Option<String>,
    channel_description: Option<String>,
    base_model_id: String,
    base_model_name: String,
    vendor: String,
    context_length: Option<i32>,
    input_price_micros: i64,
    output_price_micros: i64,
    cache_read_price_micros: Option<i64>,
    image_prices_micros: Option<ImagePrices>,
    is_image: bool,
    pending_image_prices_micros: Option<ImagePrices>,
    image_prices_effective_at_ms: Option<i64>,
    tag_ids: Vec<String>,
    tier_vendor: Option<String>,
    tier_name: Option<String>,
    protocol: String,
    multiplier_bps: i32,
    pending_multiplier_bps: Option<i32>,
    multiplier_effective_at_ms: Option<i64>,
    time_price_mode: String,
    rpm_limit: Option<i32>,
    long_context_threshold: Option<i32>,
    long_context_input_bps: Option<i32>,
    long_context_output_bps: Option<i32>,
    available: Option<bool>,
}

#[derive(Default, Clone, Copy, sqlx::FromRow)]
struct ProbeAgg {
    total: i64,
    ok_count: i64,
    ttft_sum: i64,
    ttft_n: i64,
    latency_sum: i64,
    latency_n: i64,
    gen_tokens: i64,
    gen_ms: i64,
}

#[derive(Default, Clone, Copy, sqlx::FromRow)]
struct UsageAgg {
    ttft_sum: i64,
    ttft_n: i64,
    latency_sum: i64,
    latency_n: i64,
    cache_read: i64,
    cache_used: i64,
    input_total: i64,
    today_requests: i64,
    sample_total: i64,
    sample_ok: i64,
}

#[derive(Default, Clone, Copy)]
struct Totals {
    probe: ProbeAgg,
    usage: UsageAgg,
}

impl Totals {
    fn add(&mut self, probe: &ProbeAgg, usage: &UsageAgg) {
        self.probe.total += probe.total;
        self.probe.ok_count += probe.ok_count;
        self.probe.ttft_sum += probe.ttft_sum;
        self.probe.ttft_n += probe.ttft_n;
        self.probe.latency_sum += probe.latency_sum;
        self.probe.latency_n += probe.latency_n;
        self.probe.gen_tokens += probe.gen_tokens;
        self.probe.gen_ms += probe.gen_ms;
        self.usage.ttft_sum += usage.ttft_sum;
        self.usage.ttft_n += usage.ttft_n;
        self.usage.latency_sum += usage.latency_sum;
        self.usage.latency_n += usage.latency_n;
        self.usage.cache_read += usage.cache_read;
        self.usage.cache_used += usage.cache_used;
        self.usage.input_total += usage.input_total;
        self.usage.today_requests += usage.today_requests;
        self.usage.sample_total += usage.sample_total;
        self.usage.sample_ok += usage.sample_ok;
    }

    fn avg_ttft_ms(&self) -> Option<i64> {
        average(
            self.probe.ttft_sum + self.usage.ttft_sum,
            self.probe.ttft_n + self.usage.ttft_n,
        )
    }

    fn avg_latency_ms(&self) -> Option<i64> {
        average(
            self.probe.latency_sum + self.usage.latency_sum,
            self.probe.latency_n + self.usage.latency_n,
        )
    }

    fn tps(&self) -> Option<f64> {
        (self.probe.gen_ms > 0 && self.probe.gen_tokens > 0)
            .then(|| round1(self.probe.gen_tokens as f64 * 1000.0 / self.probe.gen_ms as f64))
    }

    fn cache_hit_pct(&self) -> Option<f64> {
        if self.usage.cache_used <= 0 {
            return None;
        }
        ratio_pct(self.usage.cache_read, self.usage.input_total)
    }
}

pub async fn merchants(
    State(state): State<AppState>,
    _current: CurrentUser,
    params: Result<Query<MarketParams>, QueryRejection>,
) -> Result<ApiResponse<MarketView>, ApiError> {
    let window = parse_window(params)?;
    Ok(ApiResponse::ok(cache::view(&state, window).await?))
}

fn parse_window(
    params: Result<Query<MarketParams>, QueryRejection>,
) -> Result<MarketWindow, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    MarketWindow::parse(params.window.as_deref()).ok_or(ApiError::BadRequest)
}

async fn build_view(state: &AppState, window: MarketWindow) -> Result<MarketView, ApiError> {
    let window_secs = window.seconds() as f64;
    let generated_at_ms: i64 =
        sqlx::query_scalar("SELECT (EXTRACT(EPOCH FROM now()) * 1000)::bigint")
            .fetch_one(&state.db)
            .await
            .map_err(internal("market clock"))?;
    let window_start_ms = generated_at_ms - window.seconds() * 1000;
    let (
        (listings, all_tags, vendor_orders, abnormal_channels, abnormal_groups, time_prices),
        probes,
        timelines,
        image_timelines,
        usage,
        injections,
        (quality, mut quality_kinds, recent, latest_pelicans, recent_pelicans, mut fingerprints),
    ) = tokio::try_join!(
        async {
            Ok::<_, ApiError>((
                load_listings(state).await?,
                load_tags(state).await?,
                load_vendor_orders(state).await?,
                count_abnormal_channels(state).await?,
                load_abnormal_groups(state).await?,
                load_time_prices(state).await?,
            ))
        },
        load_probes(state, window_secs),
        load_timelines(state, window, window_start_ms),
        load_image_timelines(state, window, window_start_ms),
        load_usage(state, window_secs),
        load_injections(state, window_secs),
        async {
            Ok::<_, ApiError>((
                load_quality(state, window_start_ms).await?,
                load_quality_kinds(state).await?,
                load_recent_health(state).await?,
                load_latest_pelicans(state).await?,
                load_recent_pelicans(state).await?,
                load_fingerprints(state).await?,
            ))
        },
    )?;
    let used_tags: HashSet<&str> = listings
        .iter()
        .flat_map(|l| l.tag_ids.iter().map(String::as_str))
        .collect();
    let tags: Vec<MarketTag> = all_tags
        .into_iter()
        .filter(|t| used_tags.contains(t.id.as_str()))
        .collect();
    let mut merchants = assemble(
        listings,
        &probes,
        &usage,
        (&timelines, &image_timelines),
        &quality,
        &recent,
        (&latest_pelicans, &recent_pelicans),
    );
    for merchant in &mut merchants {
        merchant.quality_kinds = quality_kinds.remove(&merchant.id).unwrap_or_default();
        if !merchant.quality_kinds.iter().any(|kind| kind == "pelican") {
            merchant.latest_pelican = None;
        }
    }
    for listing in merchants.iter_mut().flat_map(|m| m.listings.iter_mut()) {
        if !listing.is_image
            && let Some(rules) = time_prices.get(&listing.base_model_id)
        {
            listing.time_prices.clone_from(rules);
            (listing.time_input_bps, listing.time_output_bps) =
                effective_time_bps(&listing.time_price_mode, rules);
        }
        if let Some(injection) = injections.get(&listing.id) {
            listing.injected_probe = injection.probe_median;
            listing.injected_user = injection.user_median;
            listing.injected_user_samples = injection.user_samples;
        }
        listing.fingerprint = fingerprints.remove(&listing.id);
    }
    let mut summary = MarketSummary {
        merchant_total: merchants.len(),
        abnormal_channels,
        abnormal_groups,
        ..MarketSummary::default()
    };
    for merchant in &merchants {
        match merchant.health {
            MerchantHealth::Healthy => summary.healthy += 1,
            MerchantHealth::Fluctuating => summary.fluctuating += 1,
            MerchantHealth::Degraded => summary.degraded += 1,
            MerchantHealth::Unknown => summary.unknown += 1,
        }
        if let Some(passed) = merchant.latest_round_passed {
            summary.probe_channels_total += 1;
            if passed {
                summary.probe_channels_passed += 1;
            }
        }
    }

    Ok(MarketView {
        window,
        generated_at_ms,
        refreshing: false,
        window_start_ms,
        slot_seconds: window.slot_seconds(),
        summary,
        tags,
        vendor_orders,
        merchants,
    })
}

async fn load_listings(state: &AppState) -> Result<Vec<ListingRow>, ApiError> {
    sqlx::query_as(
        "SELECT l.id, l.merchant_id, l.channel_id,
                CASE
                    WHEN t.id IS NULL THEN c.name
                    WHEN EXISTS (
                        SELECT 1 FROM channels c2
                        WHERE c2.merchant_id = c.merchant_id
                          AND c2.tier_id = c.tier_id
                          AND c2.id <> c.id
                    ) THEN t.name || '-' || c.tier_seq
                    ELSE t.name
                END AS channel_label,
                m.slug AS merchant_slug,
                c.description AS channel_description,
                l.base_model_id, b.display_name AS base_model_name, b.vendor, b.context_length,
                b.input_price_micros, b.output_price_micros, b.cache_read_price_micros,
                CASE WHEN b.is_image THEN effective_image_prices(l.image_prices_micros,
                    l.pending_image_prices_micros, l.image_prices_effective_at)
                    END AS image_prices_micros,
                b.is_image,
                CASE WHEN b.is_image AND l.image_prices_effective_at > now()
                     THEN l.pending_image_prices_micros END AS pending_image_prices_micros,
                CASE WHEN b.is_image AND l.image_prices_effective_at > now()
                     THEN (EXTRACT(EPOCH FROM l.image_prices_effective_at) * 1000)::bigint
                     END AS image_prices_effective_at_ms,
                COALESCE((SELECT array_agg(bt.tag_id ORDER BY bt.tag_id)
                          FROM base_model_tags bt WHERE bt.base_model_id = b.id), '{}') AS tag_ids,
                t.vendor AS tier_vendor, t.name AS tier_name, c.protocol,
                effective_multiplier_bps(l.multiplier_bps, c.pending_multiplier_bps,
                    c.multiplier_effective_at) AS multiplier_bps,
                CASE WHEN c.multiplier_effective_at > now()
                     THEN c.pending_multiplier_bps END AS pending_multiplier_bps,
                CASE WHEN c.multiplier_effective_at > now()
                     THEN (EXTRACT(EPOCH FROM c.multiplier_effective_at) * 1000)::bigint
                     END AS multiplier_effective_at_ms,
                c.time_price_mode,
                COALESCE(l.rpm_limit, c.rpm_limit) AS rpm_limit,
                CASE WHEN b.long_context_enabled AND c.long_context_surcharge
                     THEN b.long_context_threshold END AS long_context_threshold,
                CASE WHEN b.long_context_enabled AND c.long_context_surcharge
                     THEN b.long_context_input_multiplier_bps END AS long_context_input_bps,
                CASE WHEN b.long_context_enabled AND c.long_context_surcharge
                     THEN b.long_context_output_multiplier_bps END AS long_context_output_bps,
                CASE WHEN b.is_image THEN COALESCE(
                    (SELECT u.status_code BETWEEN 200 AND 299 FROM usage_logs u
                     WHERE u.listing_id = l.id AND u.created_at > now() - interval '1 hour'
                       AND (u.status_code BETWEEN 200 AND 299 OR u.status_code = 429
                            OR u.status_code >= 500)
                     ORDER BY u.created_at DESC LIMIT 1), true)
                ELSE COALESCE(
                    (SELECT p.ok FROM listing_probes p
                     WHERE p.listing_id = l.id
                       AND p.created_at > GREATEST(COALESCE(l.tested_at, '-infinity'),
                                                   now() - interval '1 hour')
                       AND p.error_kind IS DISTINCT FROM 'rate_limited'
                     ORDER BY p.created_at DESC LIMIT 1),
                    CASE WHEN l.test_status = 'passed'
                              AND l.tested_at > now() - interval '1 hour' THEN true END
                ) END AS available
         FROM listings l
         JOIN merchants m ON m.id = l.merchant_id
         JOIN channels c ON c.id = l.channel_id
         JOIN base_models b ON b.id = l.base_model_id
         LEFT JOIN channel_tiers t ON t.id = c.tier_id
         WHERE l.status = 'active' AND c.status = 'active'
           AND m.status = 'approved' AND b.is_active
           AND (NOT b.is_image OR l.image_prices_micros IS NOT NULL)
         ORDER BY m.slug, m.id, t.sort_order NULLS LAST, t.name, c.tier_seq, c.id,
                  multiplier_bps, l.base_model_id",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("list market listings"))
}

async fn load_probes(
    state: &AppState,
    window_secs: f64,
) -> Result<HashMap<Uuid, ProbeAgg>, ApiError> {
    let probes: Vec<ProbeAggRow> = sqlx::query_as(
        "SELECT listing_id,
                count(*) AS total,
                count(*) FILTER (WHERE ok) AS ok_count,
                COALESCE(sum(ttft_ms) FILTER (WHERE ok AND ttft_ms IS NOT NULL), 0)::bigint AS ttft_sum,
                count(*) FILTER (WHERE ok AND ttft_ms IS NOT NULL) AS ttft_n,
                COALESCE(sum(latency_ms) FILTER (WHERE ok AND latency_ms IS NOT NULL), 0)::bigint AS latency_sum,
                count(*) FILTER (WHERE ok AND latency_ms IS NOT NULL) AS latency_n,
                COALESCE(sum(completion_tokens) FILTER (
                    WHERE ok AND completion_tokens > 0 AND latency_ms > ttft_ms), 0)::bigint AS gen_tokens,
                COALESCE(sum(latency_ms - ttft_ms) FILTER (
                    WHERE ok AND completion_tokens > 0 AND latency_ms > ttft_ms), 0)::bigint AS gen_ms
         FROM listing_probes
         WHERE created_at >= now() - make_interval(secs => $1)
         GROUP BY listing_id",
    )
    .bind(window_secs)
    .fetch_all(&state.db)
    .await
    .map_err(internal("aggregate market probes"))?;
    Ok(probes
        .into_iter()
        .map(|row| (row.listing_id, row.agg))
        .collect())
}

async fn load_usage(
    state: &AppState,
    window_secs: f64,
) -> Result<HashMap<Uuid, UsageAgg>, ApiError> {
    let usage: Vec<UsageAggRow> = sqlx::query_as(
        "WITH bounds AS (
             SELECT now() - make_interval(secs => $1) AS window_start,
                    date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2 AS today_start
         )
         SELECT u.listing_id,
                COALESCE(sum(u.ttft_ms) FILTER (WHERE u.created_at >= b.window_start
                    AND u.status_code BETWEEN 200 AND 299 AND u.ttft_ms IS NOT NULL), 0)::bigint AS ttft_sum,
                count(*) FILTER (WHERE u.created_at >= b.window_start
                    AND u.status_code BETWEEN 200 AND 299 AND u.ttft_ms IS NOT NULL) AS ttft_n,
                COALESCE(sum(u.latency_ms) FILTER (WHERE u.created_at >= b.window_start
                    AND u.status_code BETWEEN 200 AND 299 AND u.latency_ms IS NOT NULL), 0)::bigint AS latency_sum,
                count(*) FILTER (WHERE u.created_at >= b.window_start
                    AND u.status_code BETWEEN 200 AND 299 AND u.latency_ms IS NOT NULL) AS latency_n,
                COALESCE(sum(u.cache_read_tokens) FILTER (WHERE u.created_at >= b.window_start), 0)::bigint AS cache_read,
                COALESCE(sum(u.cache_read_tokens + u.cache_write_5m_tokens + u.cache_write_1h_tokens)
                    FILTER (WHERE u.created_at >= b.window_start), 0)::bigint AS cache_used,
                COALESCE(sum(u.prompt_tokens + u.cache_read_tokens + u.cache_write_5m_tokens + u.cache_write_1h_tokens)
                    FILTER (WHERE u.created_at >= b.window_start), 0)::bigint AS input_total,
                count(*) FILTER (WHERE u.created_at >= b.today_start) AS today_requests,
                count(*) FILTER (WHERE u.created_at >= b.window_start
                    AND (u.status_code BETWEEN 200 AND 299 OR u.status_code = 429
                         OR u.status_code >= 500)) AS sample_total,
                count(*) FILTER (WHERE u.created_at >= b.window_start
                    AND u.status_code BETWEEN 200 AND 299) AS sample_ok
         FROM usage_logs u CROSS JOIN bounds b
         WHERE u.listing_id IS NOT NULL
           AND u.created_at >= least(b.window_start, b.today_start)
         GROUP BY u.listing_id",
    )
    .bind(window_secs)
    .bind(TODAY_TIMEZONE)
    .fetch_all(&state.db)
    .await
    .map_err(internal("aggregate market usage"))?;
    Ok(usage
        .into_iter()
        .map(|row| (row.listing_id, row.agg))
        .collect())
}

async fn load_timelines(
    state: &AppState,
    window: MarketWindow,
    window_start_ms: i64,
) -> Result<SlotMap, ApiError> {
    let slots: Vec<SlotRow> = sqlx::query_as(
        "SELECT l.channel_id,
                least($3, greatest(0, floor(
                    (extract(epoch FROM p.created_at) * 1000 - $1) / $2
                )))::int AS slot,
                count(*) AS total,
                count(*) FILTER (WHERE p.ok) AS ok_count,
                COALESCE(array_agg(DISTINCT p.base_model_id) FILTER (WHERE NOT p.ok), '{}')
         FROM listing_probes p
         JOIN listings l ON l.id = p.listing_id
         WHERE p.created_at >= to_timestamp($1 / 1000.0)
         GROUP BY 1, 2",
    )
    .bind(window_start_ms as f64)
    .bind((window.slot_seconds() * 1000) as f64)
    .bind(TIMELINE_SLOTS as i32 - 1)
    .fetch_all(&state.db)
    .await
    .map_err(internal("aggregate market timeline"))?;
    Ok(bucket_slots(slots))
}

async fn load_image_timelines(
    state: &AppState,
    window: MarketWindow,
    window_start_ms: i64,
) -> Result<SlotMap, ApiError> {
    let slots: Vec<SlotRow> = sqlx::query_as(
        "SELECT l.channel_id,
                least($3, greatest(0, floor(
                    (extract(epoch FROM u.created_at) * 1000 - $1) / $2
                )))::int AS slot,
                count(*) AS total,
                count(*) FILTER (WHERE u.status_code BETWEEN 200 AND 299) AS ok_count,
                COALESCE(array_agg(DISTINCT u.base_model_id)
                    FILTER (WHERE u.status_code NOT BETWEEN 200 AND 299), '{}')
         FROM base_models b
         JOIN listings l ON l.base_model_id = b.id AND l.status = 'active'
         JOIN usage_logs u ON u.listing_id = l.id
         WHERE b.is_image
           AND u.created_at >= to_timestamp($1 / 1000.0)
           AND (u.status_code BETWEEN 200 AND 299 OR u.status_code = 429 OR u.status_code >= 500)
         GROUP BY 1, 2",
    )
    .bind(window_start_ms as f64)
    .bind((window.slot_seconds() * 1000) as f64)
    .bind(TIMELINE_SLOTS as i32 - 1)
    .fetch_all(&state.db)
    .await
    .map_err(internal("aggregate image timeline"))?;
    Ok(bucket_slots(slots))
}

async fn load_tags(state: &AppState) -> Result<Vec<MarketTag>, ApiError> {
    sqlx::query_as("SELECT id, name, category FROM tags ORDER BY sort_order, id")
        .fetch_all(&state.db)
        .await
        .map_err(internal("list market tags"))
}

async fn load_vendor_orders(state: &AppState) -> Result<Vec<VendorOrder>, ApiError> {
    sqlx::query_as(
        "SELECT lower(trim(vendor)) || CASE WHEN is_image THEN '-image' ELSE '' END AS vendor,
                min(sort_order) AS sort_order
         FROM channel_tiers GROUP BY 1 ORDER BY 2, 1",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("list market vendor orders"))
}

async fn count_abnormal_channels(state: &AppState) -> Result<i64, ApiError> {
    sqlx::query_scalar(
        "SELECT count(*) FROM channels c
         JOIN merchants m ON m.id = c.merchant_id
         WHERE c.status = 'disabled' AND c.breaker_tripped_at IS NOT NULL
           AND m.status = 'approved'
           AND EXISTS (SELECT 1 FROM listings l WHERE l.channel_id = c.id AND l.status = 'active')",
    )
    .fetch_one(&state.db)
    .await
    .map_err(internal("count abnormal channels"))
}

async fn load_abnormal_groups(state: &AppState) -> Result<Vec<AbnormalGroup>, ApiError> {
    sqlx::query_as(
        "SELECT lower(trim(b.vendor)) || CASE WHEN b.is_image THEN '-image' ELSE '' END AS vendor,
                count(DISTINCT c.id) AS channels
         FROM channels c
         JOIN merchants m ON m.id = c.merchant_id
         JOIN listings l ON l.channel_id = c.id AND l.status = 'active'
         JOIN base_models b ON b.id = l.base_model_id
         WHERE c.status = 'disabled' AND c.breaker_tripped_at IS NOT NULL
           AND m.status = 'approved'
         GROUP BY 1 ORDER BY 1",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("count abnormal channels by group"))
}

fn assemble(
    listings: Vec<ListingRow>,
    probes: &HashMap<Uuid, ProbeAgg>,
    usage: &HashMap<Uuid, UsageAgg>,
    (timelines, image_timelines): (&SlotMap, &SlotMap),
    quality: &HashMap<Uuid, Vec<QualityStat>>,
    recent: &HashMap<Uuid, RecentHealth>,
    (latest_pelicans, recent_pelicans): (
        &HashMap<Uuid, LatestPelican>,
        &HashMap<Uuid, Vec<RecentPelican>>,
    ),
) -> Vec<MarketMerchant> {
    let mut order: Vec<Uuid> = Vec::new();
    let mut grouped: HashMap<Uuid, Vec<ListingRow>> = HashMap::new();
    for row in listings {
        if !grouped.contains_key(&row.channel_id) {
            order.push(row.channel_id);
        }
        grouped.entry(row.channel_id).or_default().push(row);
    }

    order
        .into_iter()
        .filter_map(|channel_id| {
            let rows = grouped.remove(&channel_id)?;
            let first = rows.first()?;
            let merchant_id = first.merchant_id;
            let channel_label = first.channel_label.clone();
            let protocol = first.protocol.clone();
            let slug = first.merchant_slug.clone();
            let description = first.channel_description.clone();
            let request_based = rows.iter().all(|row| row.is_image);
            let multiplier_change = first
                .pending_multiplier_bps
                .filter(|_| !request_based)
                .zip(first.multiplier_effective_at_ms)
                .map(|(to_bps, effective_at_ms)| MultiplierChange {
                    to_bps,
                    effective_at_ms,
                });

            let mut totals = Totals::default();
            let mut vendor_counts: BTreeMap<String, usize> = BTreeMap::new();
            let mut tier_badges: Vec<String> = Vec::new();
            let mut views = Vec::with_capacity(rows.len());
            for row in rows {
                let probe = probes.get(&row.id).copied().unwrap_or_default();
                let used = usage.get(&row.id).copied().unwrap_or_default();
                if request_based || !row.is_image {
                    totals.add(&probe, &used);
                }
                let mut listing_totals = Totals::default();
                listing_totals.add(&probe, &used);

                *vendor_counts.entry(row.vendor.clone()).or_default() += 1;
                if let Some(tier) = &row.tier_name
                    && !tier_badges.contains(tier)
                {
                    tier_badges.push(tier.clone());
                }
                views.push(MarketListing {
                    id: row.id,
                    base_model_id: row.base_model_id,
                    base_model_name: row.base_model_name,
                    vendor: row.vendor,
                    context_length: row.context_length,
                    input_price_micros: row.input_price_micros,
                    output_price_micros: row.output_price_micros,
                    cache_read_price_micros: row.cache_read_price_micros,
                    image_prices_micros: row.image_prices_micros,
                    is_image: row.is_image,
                    image_price_change: row
                        .pending_image_prices_micros
                        .zip(row.image_prices_effective_at_ms)
                        .map(|(to_prices_micros, effective_at_ms)| ImagePriceChange {
                            to_prices_micros,
                            effective_at_ms,
                        }),
                    tag_ids: row.tag_ids,
                    tier_vendor: row.tier_vendor,
                    tier_name: row.tier_name,
                    protocol: row.protocol,
                    multiplier_bps: row.multiplier_bps,
                    rpm_limit: row.rpm_limit,
                    time_price_mode: row.time_price_mode,
                    time_input_bps: UNIT_BPS,
                    time_output_bps: UNIT_BPS,
                    time_prices: Vec::new(),
                    injected_probe: None,
                    injected_user: None,
                    injected_user_samples: 0,
                    fingerprint: None,
                    long_context_threshold: row.long_context_threshold,
                    long_context_input_bps: row.long_context_input_bps,
                    long_context_output_bps: row.long_context_output_bps,
                    available: row.available,
                    avg_ttft_ms: listing_totals.avg_ttft_ms(),
                    today_requests: used.today_requests,
                });
            }

            let primary_vendor = vendor_counts
                .iter()
                .max_by(|a, b| a.1.cmp(b.1).then_with(|| b.0.cmp(a.0)))
                .map(|(vendor, _)| vendor.clone())
                .unwrap_or_default();
            let (passed, total) = if request_based {
                (totals.usage.sample_ok, totals.usage.sample_total)
            } else {
                (totals.probe.ok_count, totals.probe.total)
            };
            let success_rate_pct = ratio_pct(passed, total);
            let channel_recent = recent.get(&channel_id).copied().unwrap_or_default();
            let recent_success_pct = ratio_pct(channel_recent.ok, channel_recent.total);
            let slots = if request_based {
                image_timelines
            } else {
                timelines
            };
            let timeline = to_timeline(slots.get(&channel_id));

            Some(MarketMerchant {
                id: channel_id,
                merchant_id,
                channel_label,
                protocol,
                slug,
                description,
                primary_vendor,
                tier_badges,
                multiplier_change,
                health: health_of(recent_success_pct.or(success_rate_pct)),
                recent_success_pct,
                latest_round_passed: channel_recent.latest_passed,
                latest_pelican: latest_pelicans.get(&channel_id).cloned(),
                success_rate_pct,
                cache_hit_pct: totals.cache_hit_pct(),
                avg_total_latency_ms: totals.avg_latency_ms(),
                avg_ttft_ms: totals.avg_ttft_ms(),
                tps: totals.tps(),
                probe_passed: passed,
                probe_total: total,
                timeline,
                recent_pelicans: recent_pelicans
                    .get(&channel_id)
                    .cloned()
                    .unwrap_or_default(),
                quality: quality.get(&channel_id).cloned().unwrap_or_default(),
                quality_kinds: Vec::new(),
                request_based,
                listings: views,
            })
        })
        .collect()
}

async fn load_quality(
    state: &AppState,
    window_start_ms: i64,
) -> Result<HashMap<Uuid, Vec<QualityStat>>, ApiError> {
    let stats: Vec<(Uuid, QualityStatRow)> = sqlx::query_as::<_, QualityStatRow>(
        "SELECT channel_id, kind,
                count(*) FILTER (WHERE verdict = 'passed') AS passed,
                count(*) FILTER (WHERE verdict = 'failed') AS failed,
                count(*) FILTER (WHERE verdict = 'error') AS errors
         FROM listing_quality_probes
         WHERE created_at >= to_timestamp($1 / 1000.0)
         GROUP BY channel_id, kind",
    )
    .bind(window_start_ms as f64)
    .fetch_all(&state.db)
    .await
    .map_err(internal("aggregate market quality"))?
    .into_iter()
    .map(|row| (row.channel_id, row))
    .collect();
    let lasts: Vec<QualityLastRow> = sqlx::query_as(
        "SELECT DISTINCT ON (channel_id, kind)
                channel_id, kind, id, verdict, reasons, base_model_id, model_source,
                answer, expected_answer, svg IS NOT NULL AS has_svg,
                (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at_ms
         FROM listing_quality_probes
         ORDER BY channel_id, kind, created_at DESC",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("latest market quality"))?;

    let mut result: HashMap<Uuid, Vec<QualityStat>> = HashMap::new();
    for (channel_id, row) in stats {
        result.entry(channel_id).or_default().push(row.stat);
    }
    for row in lasts {
        let entry = result.entry(row.channel_id).or_default();
        match entry.iter_mut().find(|s| s.kind == row.kind) {
            Some(stat) => stat.last = Some(row.last),
            None => entry.push(QualityStat {
                kind: row.kind.clone(),
                passed: 0,
                failed: 0,
                errors: 0,
                last: Some(row.last),
            }),
        }
    }
    for stats in result.values_mut() {
        stats.sort_by(|a, b| a.kind.cmp(&b.kind));
    }
    Ok(result)
}

async fn load_quality_kinds(state: &AppState) -> Result<HashMap<Uuid, Vec<String>>, ApiError> {
    let rows: Vec<(Uuid, Vec<String>)> = sqlx::query_as(
        "SELECT c.id, array_agg(k.kind ORDER BY k.kind)
         FROM channels c
         CROSS JOIN (VALUES ('candy'), ('pelican')) AS k(kind)
         JOIN LATERAL (
             SELECT r.model_ids, r.fallback_any
             FROM quality_probe_rules r
             WHERE r.enabled AND r.kind = k.kind
               AND (r.tier_id IS NULL OR r.tier_id = c.tier_id)
             ORDER BY r.tier_id IS NULL
             LIMIT 1
         ) rule ON true
         WHERE c.status = 'active'
           AND EXISTS (
               SELECT 1 FROM listings l
               JOIN base_models b ON b.id = l.base_model_id
               WHERE l.channel_id = c.id AND l.status = 'active' AND b.is_active
                 AND NOT b.is_image
                 AND (rule.fallback_any OR l.base_model_id = ANY(rule.model_ids))
           )
         GROUP BY c.id",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("load market quality kinds"))?;
    Ok(rows.into_iter().collect())
}

pub async fn quality_probes(
    State(state): State<AppState>,
    _current: CurrentUser,
    Path(channel_id): Path<String>,
    params: Result<Query<QualityParams>, QueryRejection>,
) -> Result<ApiResponse<QualityProbeList>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let channel_id = Uuid::parse_str(&channel_id).map_err(|_| ApiError::ChannelNotFound)?;
    let kind = match params.kind.as_deref().map(str::trim) {
        None | Some("") => None,
        Some(k @ ("candy" | "pelican")) => Some(k.to_owned()),
        Some(_) => return Err(ApiError::BadRequest),
    };
    let limit = params.limit.unwrap_or(12).clamp(1, MAX_QUALITY_ITEMS);
    let items: Vec<QualityProbeView> = sqlx::query_as(
        "SELECT q.id, q.kind, q.verdict, q.reasons, q.base_model_id, q.model_source,
                q.reasoning_effort, q.scene, q.expected_answer, q.answer, q.prompt, q.output,
                q.svg, q.svg_elements,
                q.truncated, q.ttft_ms, q.latency_ms, q.completion_tokens,
                (EXTRACT(EPOCH FROM q.created_at) * 1000)::bigint AS created_at_ms
         FROM listing_quality_probes q
         JOIN channels c ON c.id = q.channel_id
         JOIN merchants m ON m.id = c.merchant_id
         WHERE q.channel_id = $1 AND m.status = 'approved'
           AND ($2::text IS NULL OR q.kind = $2)
         ORDER BY q.created_at DESC
         LIMIT $3",
    )
    .bind(channel_id)
    .bind(kind)
    .bind(limit)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list market quality probes"))?;
    Ok(ApiResponse::ok(QualityProbeList { items }))
}

#[derive(Debug, Default, Clone, Copy)]
struct RecentHealth {
    total: i64,
    ok: i64,
    latest_passed: Option<bool>,
}

async fn load_latest_pelicans(state: &AppState) -> Result<HashMap<Uuid, LatestPelican>, ApiError> {
    let rows: Vec<LatestPelicanRow> = sqlx::query_as(
        "SELECT DISTINCT ON (channel_id)
                channel_id, id, verdict, base_model_id, svg,
                (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at_ms
         FROM listing_quality_probes
         WHERE kind = 'pelican' AND svg IS NOT NULL
         ORDER BY channel_id, created_at DESC",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("latest market pelicans"))?;
    Ok(rows
        .into_iter()
        .map(|row| (row.channel_id, row.pelican))
        .collect())
}

#[derive(sqlx::FromRow)]
struct LatestPelicanRow {
    channel_id: Uuid,
    #[sqlx(flatten)]
    pelican: LatestPelican,
}

#[derive(sqlx::FromRow)]
struct InjectionRow {
    listing_id: Uuid,
    probe_median: Option<i32>,
    user_median: Option<i32>,
    user_samples: i64,
}

async fn load_injections(
    state: &AppState,
    window_secs: f64,
) -> Result<HashMap<Uuid, InjectionRow>, ApiError> {
    let rows: Vec<InjectionRow> = sqlx::query_as(
        "SELECT l.id AS listing_id, p.median AS probe_median,
                CASE WHEN u.samples >= $2 THEN u.median END AS user_median,
                COALESCE(u.samples, 0) AS user_samples
         FROM listings l
         LEFT JOIN (
             SELECT listing_id, upstream_model,
                    percentile_disc(0.5) WITHIN GROUP (ORDER BY injected_tokens) AS median
             FROM listing_probes
             WHERE created_at >= now() - make_interval(secs => $1)
               AND ok AND injected_tokens IS NOT NULL
             GROUP BY listing_id, upstream_model
         ) p ON p.listing_id = l.id AND p.upstream_model = l.upstream_model
         LEFT JOIN (
             SELECT listing_id, count(*) AS samples,
                    percentile_disc(0.5) WITHIN GROUP (ORDER BY injected_tokens) AS median
             FROM usage_logs
             WHERE created_at >= now() - make_interval(secs => $1)
               AND injected_tokens IS NOT NULL
             GROUP BY listing_id
         ) u ON u.listing_id = l.id
         WHERE l.status = 'active' AND (p.listing_id IS NOT NULL OR u.listing_id IS NOT NULL)",
    )
    .bind(window_secs)
    .bind(MIN_INJECTION_USER_SAMPLES)
    .fetch_all(&state.db)
    .await
    .map_err(internal("aggregate market injections"))?;
    Ok(rows.into_iter().map(|row| (row.listing_id, row)).collect())
}

#[derive(Clone, sqlx::FromRow)]
struct FingerprintRow {
    listing_id: Uuid,
    status: String,
    model_rank: Option<i32>,
    top_model: Option<String>,
    top_probability: Option<f64>,
    error: Option<String>,
    created_at_ms: i64,
}

async fn load_fingerprints(state: &AppState) -> Result<HashMap<Uuid, Fingerprint>, ApiError> {
    let rows: Vec<FingerprintRow> = sqlx::query_as(
        "SELECT listing_id, status, model_rank, top_model, top_probability, error,
                (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at_ms
         FROM (SELECT f.*, row_number() OVER (PARTITION BY f.listing_id, f.status
                                              ORDER BY f.created_at DESC, f.id DESC) AS position
               FROM listing_fingerprints f
               JOIN listings l ON l.id = f.listing_id AND l.upstream_model = f.upstream_model
               WHERE l.status = 'active') recent
         WHERE position <= $1
         ORDER BY listing_id, created_at DESC, id DESC",
    )
    .bind(FINGERPRINT_ROUNDS)
    .fetch_all(&state.db)
    .await
    .map_err(internal("load market fingerprints"))?;
    let disabled: Vec<Uuid> = sqlx::query_scalar(
        "SELECT l.id FROM listings l
         JOIN base_models b ON b.id = l.base_model_id
         WHERE l.status = 'active' AND NOT b.fingerprint_enabled",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("load models without fingerprint checks"))?;
    Ok(rows
        .chunk_by(|a, b| a.listing_id == b.listing_id)
        .filter_map(|rows| Some((rows.first()?.listing_id, summarize_fingerprint(rows)?)))
        .chain(disabled.into_iter().map(|id| (id, Fingerprint::disabled())))
        .collect())
}

fn summarize_fingerprint(rows: &[FingerprintRow]) -> Option<Fingerprint> {
    let scored: Vec<(&FingerprintRow, i32)> = rows
        .iter()
        .filter(|row| row.status == "scored")
        .filter_map(|row| Some((row, row.model_rank?)))
        .collect();
    let Some(&(latest, latest_rank)) = scored.first() else {
        let latest = rows.first()?;
        return Some(Fingerprint {
            verdict: if latest.status == "unsupported" {
                FingerprintVerdict::Unsupported
            } else {
                FingerprintVerdict::Failed
            },
            rounds: 0,
            first_count: 0,
            latest_rank: None,
            top_model: None,
            top_probability: None,
            error: latest.error.clone(),
            checked_at_ms: latest.created_at_ms,
        });
    };
    let first_count = scored.iter().filter(|(_, rank)| *rank == 1).count();
    let swapped = scored.len() as i64 >= FINGERPRINT_ROUNDS
        && scored.iter().all(|(row, rank)| {
            *rank != 1
                && row.top_model == latest.top_model
                && row
                    .top_probability
                    .is_some_and(|p| p >= FINGERPRINT_CONFIDENT)
        });
    let verdict = if swapped {
        FingerprintVerdict::Mismatch
    } else if latest_rank == 1 && first_count * 2 > scored.len() {
        FingerprintVerdict::Match
    } else if matches!(latest_rank, 2 | 3) {
        FingerprintVerdict::Near
    } else {
        FingerprintVerdict::Doubtful
    };
    Some(Fingerprint {
        verdict,
        rounds: scored.len(),
        first_count,
        latest_rank: Some(latest_rank),
        top_model: latest.top_model.clone(),
        top_probability: latest.top_probability,
        error: None,
        checked_at_ms: latest.created_at_ms,
    })
}

fn effective_time_bps(mode: &str, rules: &[MarketTimePrice]) -> (i32, i32) {
    let unit = (UNIT_BPS, UNIT_BPS);
    let bps = |rule: &MarketTimePrice| (rule.input_multiplier_bps, rule.output_multiplier_bps);
    let total = |(input, output): &(i32, i32)| input + output;
    let candidates = std::iter::once(unit).chain(rules.iter().map(bps));
    match mode {
        "off_peak" => candidates.min_by_key(total),
        "peak" => candidates.max_by_key(total),
        _ => rules.iter().find(|rule| rule.in_effect).map(bps),
    }
    .unwrap_or(unit)
}

async fn load_time_prices(
    state: &AppState,
) -> Result<HashMap<String, Vec<MarketTimePrice>>, ApiError> {
    let rows: Vec<MarketTimePriceRow> = sqlx::query_as(
        "SELECT t.base_model_id, t.name, t.timezone, t.weekdays,
                ARRAY(SELECT to_char(s, 'HH24:MI') FROM unnest(t.start_times) WITH ORDINALITY u(s, n)
                      ORDER BY n) AS start_times,
                ARRAY(SELECT to_char(e, 'HH24:MI') FROM unnest(t.end_times) WITH ORDINALITY u(e, n)
                      ORDER BY n) AS end_times,
                t.input_multiplier_bps, t.output_multiplier_bps,
                local.weekday = ANY(t.weekdays) AND EXISTS (
                    SELECT 1 FROM unnest(t.start_times, t.end_times) AS w(start_at, end_at)
                    WHERE CASE WHEN w.start_at < w.end_at
                               THEN local.at >= w.start_at AND local.at < w.end_at
                               ELSE local.at >= w.start_at OR local.at < w.end_at END
                ) AS in_effect
         FROM base_model_time_prices t
         CROSS JOIN LATERAL (
             SELECT moment::time AS at, EXTRACT(ISODOW FROM moment)::smallint AS weekday
             FROM (SELECT now() AT TIME ZONE t.timezone AS moment) clock
         ) local
         WHERE t.is_active
         ORDER BY t.base_model_id, t.start_time, t.id",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("load market time prices"))?;
    let mut result: HashMap<String, Vec<MarketTimePrice>> = HashMap::new();
    for row in rows {
        result.entry(row.base_model_id).or_default().push(row.rule);
    }
    Ok(result)
}

#[derive(sqlx::FromRow)]
struct MarketTimePriceRow {
    base_model_id: String,
    #[sqlx(flatten)]
    rule: MarketTimePrice,
}

async fn load_recent_pelicans(
    state: &AppState,
) -> Result<HashMap<Uuid, Vec<RecentPelican>>, ApiError> {
    let rows: Vec<RecentPelicanRow> = sqlx::query_as(
        "SELECT channel_id, verdict, reasons, base_model_id,
                (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at_ms
         FROM (SELECT id, channel_id, verdict, reasons, base_model_id, created_at,
                      row_number() OVER (PARTITION BY channel_id
                                         ORDER BY created_at DESC, id DESC) AS position
               FROM listing_quality_probes
               WHERE kind = 'pelican') recent
         WHERE position <= $1
         ORDER BY channel_id, created_at, id",
    )
    .bind(RECENT_PELICANS)
    .fetch_all(&state.db)
    .await
    .map_err(internal("recent market pelicans"))?;
    let mut result: HashMap<Uuid, Vec<RecentPelican>> = HashMap::new();
    for row in rows {
        result.entry(row.channel_id).or_default().push(row.pelican);
    }
    Ok(result)
}

#[derive(sqlx::FromRow)]
struct RecentPelicanRow {
    channel_id: Uuid,
    #[sqlx(flatten)]
    pelican: RecentPelican,
}

async fn load_recent_health(state: &AppState) -> Result<HashMap<Uuid, RecentHealth>, ApiError> {
    let counts: Vec<(Uuid, i64, i64)> = sqlx::query_as(
        "SELECT l.channel_id, count(*), count(*) FILTER (WHERE p.ok)
         FROM listing_probes p
         JOIN listings l ON l.id = p.listing_id
         WHERE p.created_at >= now() - make_interval(secs => $1)
         GROUP BY 1",
    )
    .bind(HEALTH_RECENT_SECS)
    .fetch_all(&state.db)
    .await
    .map_err(internal("recent channel health"))?;
    let latest: Vec<(Uuid, bool)> = sqlx::query_as(
        "WITH latest AS (
             SELECT l.channel_id, max(p.created_at) AS at
             FROM listing_probes p
             JOIN listings l ON l.id = p.listing_id
             WHERE p.created_at >= now() - make_interval(secs => $1)
             GROUP BY 1
         )
         SELECT latest.channel_id, bool_and(p.ok)
         FROM latest
         JOIN listings l ON l.channel_id = latest.channel_id
         JOIN listing_probes p ON p.listing_id = l.id
              AND p.created_at > latest.at - make_interval(secs => $2)
              AND p.created_at <= latest.at
         GROUP BY 1",
    )
    .bind(LATEST_ROUND_LOOKBACK_SECS)
    .bind(ROUND_SPAN_SECS)
    .fetch_all(&state.db)
    .await
    .map_err(internal("latest channel round"))?;

    let mut result: HashMap<Uuid, RecentHealth> = HashMap::new();
    for (channel_id, total, ok) in counts {
        let entry = result.entry(channel_id).or_default();
        entry.total = total;
        entry.ok = ok;
    }
    for (channel_id, passed) in latest {
        result.entry(channel_id).or_default().latest_passed = Some(passed);
    }
    Ok(result)
}

#[derive(sqlx::FromRow)]
struct QualityStatRow {
    channel_id: Uuid,
    #[sqlx(flatten)]
    stat: QualityStat,
}

#[derive(sqlx::FromRow)]
struct QualityLastRow {
    channel_id: Uuid,
    kind: String,
    #[sqlx(flatten)]
    last: QualityLast,
}

#[derive(sqlx::FromRow)]
struct ProbeAggRow {
    listing_id: Uuid,
    #[sqlx(flatten)]
    agg: ProbeAgg,
}

#[derive(sqlx::FromRow)]
struct UsageAggRow {
    listing_id: Uuid,
    #[sqlx(flatten)]
    agg: UsageAgg,
}

type SlotRow = (Uuid, i32, i64, i64, Vec<String>);
type SlotMap = HashMap<Uuid, Vec<SlotCell>>;

#[derive(Default, Clone)]
struct SlotCell {
    total: i64,
    ok: i64,
    failed_models: Vec<String>,
}

fn bucket_slots(rows: Vec<SlotRow>) -> SlotMap {
    let mut map: SlotMap = HashMap::new();
    for (channel_id, slot, total, ok_count, failed_models) in rows {
        let entry = map
            .entry(channel_id)
            .or_insert_with(|| vec![SlotCell::default(); TIMELINE_SLOTS]);
        if let Some(cell) = usize::try_from(slot).ok().and_then(|i| entry.get_mut(i)) {
            cell.total += total;
            cell.ok += ok_count;
            cell.failed_models.extend(failed_models);
        }
    }
    map
}

fn to_timeline(cells: Option<&Vec<SlotCell>>) -> Vec<TimelineSlot> {
    cells
        .map(|cells| cells.iter().map(TimelineSlot::new).collect())
        .unwrap_or_else(|| vec![TimelineSlot::new(&SlotCell::default()); TIMELINE_SLOTS])
}

fn health_of(success_rate_pct: Option<f64>) -> MerchantHealth {
    match success_rate_pct {
        None => MerchantHealth::Unknown,
        Some(rate) if rate < DEGRADED_BELOW_PCT => MerchantHealth::Degraded,
        Some(rate) if rate < FLUCTUATING_BELOW_PCT => MerchantHealth::Fluctuating,
        Some(_) => MerchantHealth::Healthy,
    }
}

fn slot_state(total: i64, ok_count: i64) -> SlotState {
    if total <= 0 {
        SlotState::None
    } else if ok_count >= total {
        SlotState::Ok
    } else if ok_count == 0 {
        SlotState::Err
    } else {
        SlotState::Warn
    }
}

fn ratio_pct(part: i64, total: i64) -> Option<f64> {
    (total > 0).then(|| round1((part as f64 * 100.0 / total as f64).min(100.0)))
}

fn average(sum: i64, n: i64) -> Option<i64> {
    (n > 0).then(|| (sum as f64 / n as f64).round() as i64)
}

fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_parse_and_slots() {
        assert_eq!(MarketWindow::parse(None), Some(MarketWindow::H2));
        assert_eq!(MarketWindow::parse(Some("7d")), Some(MarketWindow::D7));
        assert_eq!(MarketWindow::parse(Some("1h")), None);
        assert_eq!(MarketWindow::H2.slot_seconds(), 300);
        assert_eq!(MarketWindow::D7.slot_seconds(), 25_200);
        assert_eq!(
            serde_json::to_string(&MarketWindow::H24).unwrap(),
            "\"24h\""
        );
    }

    #[test]
    fn health_thresholds() {
        assert_eq!(health_of(None), MerchantHealth::Unknown);
        assert_eq!(health_of(Some(84.9)), MerchantHealth::Degraded);
        assert_eq!(health_of(Some(85.0)), MerchantHealth::Fluctuating);
        assert_eq!(health_of(Some(89.9)), MerchantHealth::Fluctuating);
        assert_eq!(health_of(Some(90.0)), MerchantHealth::Healthy);
    }

    #[test]
    fn fingerprint_verdicts() {
        let row = |rank: i32, top: &str, probability: f64| FingerprintRow {
            listing_id: Uuid::nil(),
            status: "scored".into(),
            model_rank: Some(rank),
            top_model: Some(top.into()),
            top_probability: Some(probability),
            error: None,
            created_at_ms: 1,
        };
        let verdict = |rows: &[FingerprintRow]| summarize_fingerprint(rows).unwrap().verdict;
        let own = row(1, "own", 0.9);
        let other = row(2, "other", 0.8);
        let far = row(9, "other", 0.6);
        let all = |r: &FingerprintRow| [r.clone(), r.clone(), r.clone()];
        assert_eq!(verdict(&all(&own)), FingerprintVerdict::Match);
        assert_eq!(
            verdict(std::slice::from_ref(&own)),
            FingerprintVerdict::Match
        );
        assert_eq!(
            verdict(&[own.clone(), other.clone(), own.clone()]),
            FingerprintVerdict::Match
        );
        assert_eq!(
            verdict(&[other.clone(), own.clone(), own.clone()]),
            FingerprintVerdict::Near
        );
        assert_eq!(
            verdict(&[own.clone(), other.clone(), other.clone()]),
            FingerprintVerdict::Doubtful
        );
        assert_eq!(verdict(&all(&far)), FingerprintVerdict::Doubtful);
        assert_eq!(verdict(&all(&other)), FingerprintVerdict::Mismatch);
        assert_eq!(
            verdict(&[other.clone(), other.clone()]),
            FingerprintVerdict::Near
        );
        assert_eq!(
            verdict(&[other.clone(), row(2, "third", 0.9), other.clone()]),
            FingerprintVerdict::Near
        );
        let blank = |status: &str| FingerprintRow {
            status: status.into(),
            model_rank: None,
            ..own.clone()
        };
        assert_eq!(verdict(&[blank("failed")]), FingerprintVerdict::Failed);
        assert_eq!(
            verdict(&[blank("unsupported")]),
            FingerprintVerdict::Unsupported
        );
        assert_eq!(
            verdict(&[blank("failed"), own.clone()]),
            FingerprintVerdict::Match
        );
        assert!(summarize_fingerprint(&[]).is_none());
    }

    #[test]
    fn time_price_follows_merchant_choice() {
        let rule = |bps, in_effect| MarketTimePrice {
            name: String::new(),
            timezone: String::new(),
            weekdays: Vec::new(),
            start_times: Vec::new(),
            end_times: Vec::new(),
            input_multiplier_bps: bps,
            output_multiplier_bps: bps,
            in_effect,
        };
        let now = [rule(20_000, true)];
        let later = [rule(20_000, false)];
        assert_eq!(effective_time_bps("platform", &now), (20_000, 20_000));
        assert_eq!(effective_time_bps("platform", &later), (10_000, 10_000));
        assert_eq!(effective_time_bps("off_peak", &now), (10_000, 10_000));
        assert_eq!(effective_time_bps("peak", &later), (20_000, 20_000));
        let discount = [rule(5000, false), rule(15_000, false)];
        assert_eq!(effective_time_bps("off_peak", &discount), (5000, 5000));
        assert_eq!(effective_time_bps("peak", &discount), (15_000, 15_000));
    }

    #[test]
    fn slot_states() {
        assert_eq!(slot_state(0, 0), SlotState::None);
        assert_eq!(slot_state(3, 3), SlotState::Ok);
        assert_eq!(slot_state(3, 1), SlotState::Warn);
        assert_eq!(slot_state(3, 0), SlotState::Err);
    }

    #[test]
    fn totals_metrics() {
        let mut totals = Totals::default();
        totals.add(
            &ProbeAgg {
                total: 10,
                ok_count: 9,
                ttft_sum: 900,
                ttft_n: 9,
                latency_sum: 9000,
                latency_n: 9,
                gen_tokens: 400,
                gen_ms: 8000,
            },
            &UsageAgg {
                ttft_sum: 300,
                ttft_n: 1,
                ..UsageAgg::default()
            },
        );
        assert_eq!(
            ratio_pct(totals.probe.ok_count, totals.probe.total),
            Some(90.0)
        );
        assert_eq!(totals.avg_ttft_ms(), Some(120));
        assert_eq!(totals.avg_latency_ms(), Some(1000));
        assert_eq!(totals.tps(), Some(50.0));
        assert_eq!(totals.cache_hit_pct(), None);
        totals.usage.cache_used = 50;
        totals.usage.cache_read = 30;
        totals.usage.input_total = 120;
        assert_eq!(totals.cache_hit_pct(), Some(25.0));
    }
}
