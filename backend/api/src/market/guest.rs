use axum::{
    Json,
    extract::{
        Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::HeaderMap,
};
use common::PgPool;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{MarketMerchant, MarketParams, MarketView, cache, parse_window};
use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    secure::limit,
    state::AppState,
};

#[derive(Serialize)]
pub struct GuestMarketSettings {
    enabled: bool,
}

#[derive(Deserialize)]
pub struct GuestMarketInput {
    enabled: bool,
}

pub async fn merchants(
    State(state): State<AppState>,
    headers: HeaderMap,
    params: Result<Query<MarketParams>, QueryRejection>,
) -> Result<ApiResponse<MarketView>, ApiError> {
    limit::guest_market(&state, &headers).await?;
    let window = parse_window(params)?;
    if !is_enabled(&state.db).await? {
        return Err(ApiError::GuestMarketClosed);
    }
    let mut view = cache::view(&state, window).await?;
    view.merchants.iter_mut().for_each(hide_private);
    Ok(ApiResponse::ok(view))
}

pub async fn admin_get(
    State(state): State<AppState>,
) -> Result<ApiResponse<GuestMarketSettings>, ApiError> {
    Ok(ApiResponse::ok(GuestMarketSettings {
        enabled: is_enabled(&state.db).await?,
    }))
}

pub async fn admin_update(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<GuestMarketInput>, JsonRejection>,
) -> Result<ApiResponse<GuestMarketSettings>, ApiError> {
    let Json(input) = payload?;
    sqlx::query("UPDATE platform_settings SET guest_market_enabled = $1, updated_by = $2")
        .bind(input.enabled)
        .bind(current.user_id)
        .execute(&state.db)
        .await
        .map_err(internal("update guest market setting"))?;
    tracing::info!(operator = %current.user_id, enabled = input.enabled, "guest market setting updated");
    Ok(ApiResponse::ok(GuestMarketSettings {
        enabled: input.enabled,
    }))
}

async fn is_enabled(db: &PgPool) -> Result<bool, ApiError> {
    sqlx::query_scalar("SELECT guest_market_enabled FROM platform_settings")
        .fetch_one(db)
        .await
        .map_err(internal("load guest market setting"))
}

fn hide_private(merchant: &mut MarketMerchant) {
    let slug = merchant.slug.take().map(|slug| slug.to_lowercase());
    let mentions_slug = |text: &str| {
        slug.as_deref()
            .is_some_and(|slug| text.to_lowercase().contains(slug))
    };
    if merchant.tier_badges.is_empty() || mentions_slug(&merchant.channel_label) {
        merchant.channel_label = merchant
            .tier_badges
            .first()
            .unwrap_or(&merchant.primary_vendor)
            .clone();
    }
    if merchant.description.as_deref().is_some_and(mentions_slug) {
        merchant.description = None;
    }
    merchant.merchant_id = Uuid::nil();
    for slot in &mut merchant.timeline {
        slot.failed_models.clear();
        if merchant.request_based {
            slot.passed = 0;
            slot.total = 0;
        }
    }
    if merchant.request_based {
        merchant.probe_passed = 0;
        merchant.probe_total = 0;
    }
    for probe in &mut merchant.recent_pelicans {
        probe.reasons.clear();
    }
    for stat in &mut merchant.quality {
        stat.last = None;
    }
    for listing in &mut merchant.listings {
        listing.today_requests = 0;
        listing.injected_user_samples = 0;
        if let Some(fingerprint) = &mut listing.fingerprint {
            fingerprint.error = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn merchant(label: &str, tiers: &[&str], description: &str) -> MarketMerchant {
        let listing = json!({
            "id": Uuid::from_u128(3), "base_model_id": "gpt", "base_model_name": "GPT",
            "vendor": "OpenAI", "context_length": null, "input_price_micros": 5,
            "output_price_micros": 6, "cache_read_price_micros": null, "tag_ids": [],
            "tier_vendor": null, "tier_name": null, "protocol": "openai",
            "multiplier_bps": 800, "rpm_limit": null, "time_price_mode": "platform",
            "time_input_bps": 10000, "time_output_bps": 10000, "injected_user": 9,
            "injected_user_samples": 40, "avg_ttft_ms": null, "today_requests": 77,
            "fingerprint": {
                "verdict": "failed", "rounds": 1, "first_count": 0, "latest_rank": null,
                "top_model": null, "top_probability": null, "error": "upstream said no",
                "checked_at_ms": 1,
            },
        });
        serde_json::from_value(json!({
            "id": Uuid::from_u128(1), "merchant_id": Uuid::from_u128(2),
            "channel_label": label, "protocol": "openai", "slug": "S001",
            "description": description, "primary_vendor": "OpenAI", "tier_badges": tiers,
            "health": "healthy", "success_rate_pct": 99.0, "cache_hit_pct": null,
            "avg_total_latency_ms": null, "avg_ttft_ms": null, "tps": null,
            "probe_passed": 1, "probe_total": 2, "recent_success_pct": null,
            "latest_round_passed": null, "latest_pelican": null,
            "timeline": [{ "state": "warn", "passed": 1, "total": 2, "failed_models": ["gpt"] }],
            "recent_pelicans": [{
                "verdict": "failed", "reasons": ["缺少元素"], "base_model_id": "gpt",
                "created_at_ms": 1,
            }],
            "quality_kinds": ["candy"], "request_based": false,
            "quality": [{
                "kind": "candy", "passed": 3, "failed": 1, "errors": 0,
                "last": {
                    "id": 1, "verdict": "failed", "reasons": ["答案错误"], "base_model_id": "gpt",
                    "model_source": "primary", "answer": 1, "expected_answer": 2,
                    "has_svg": false, "created_at_ms": 1,
                },
            }],
            "listings": [listing],
        }))
        .unwrap()
    }

    #[test]
    fn guests_see_prices_but_no_private_details() {
        let mut view = merchant("Pro-2", &["Pro"], "稳定线路");
        hide_private(&mut view);
        assert_eq!(view.channel_label, "Pro-2");
        assert_eq!(view.description.as_deref(), Some("稳定线路"));
        assert_eq!(view.listings[0].multiplier_bps, 800);
        assert_eq!(view.quality[0].passed, 3);
        assert!(view.merchant_id.is_nil());
        let text = serde_json::to_string(&view).unwrap();
        for secret in ["S001", "缺少元素", "答案错误", "upstream said no", "77"] {
            assert!(!text.contains(secret), "{secret}");
        }
        assert!(view.timeline[0].failed_models.is_empty());
    }

    #[test]
    fn names_that_reveal_the_merchant_are_replaced() {
        let mut untiered = merchant("我的私有渠道", &[], "联系 s001 开票");
        hide_private(&mut untiered);
        assert_eq!(untiered.channel_label, "OpenAI");
        assert_eq!(untiered.description, None);
        let mut named = merchant("s001 - Pro", &["Pro"], "");
        hide_private(&mut named);
        assert_eq!(named.channel_label, "Pro");
    }
}
