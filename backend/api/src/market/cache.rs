use std::{
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};

use common::redis;
use tokio::{sync::OwnedMutexGuard, task::JoinHandle, time::MissedTickBehavior};

use super::{MarketView, MarketWindow, build_view};
use crate::{
    api_keys::now_ms,
    response::{ApiError, internal},
    state::AppState,
};

const DEFAULT_WINDOW: MarketWindow = MarketWindow::H2;
const REFRESH_INTERVAL: Duration = Duration::from_secs(30);
const FRESH_MS: i64 = 45_000;
const KEEP_SECS: u64 = 5 * 60;
const WINDOW_COUNT: usize = 5;

#[derive(Default)]
struct Slot {
    building: Arc<tokio::sync::Mutex<()>>,
    latest: Mutex<Option<Arc<str>>>,
}

#[derive(Default)]
pub struct MarketCache {
    slots: [Slot; WINDOW_COUNT],
}

impl MarketCache {
    fn slot(&self, window: MarketWindow) -> &Slot {
        &self.slots[window as usize]
    }
}

pub fn spawn_refresher(state: AppState) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(REFRESH_INTERVAL);
        ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            ticker.tick().await;
            refresh(&state, DEFAULT_WINDOW).await;
        }
    })
}

pub async fn view(state: &AppState, window: MarketWindow) -> Result<MarketView, ApiError> {
    if let Some(mut view) = read(state, window).await {
        if !is_fresh(&view) {
            view.refreshing = true;
            let state = state.clone();
            tokio::spawn(async move { refresh(&state, window).await });
        }
        return Ok(view);
    }
    let state = state.clone();
    tokio::spawn(async move { load_once(&state, window).await })
        .await
        .map_err(internal("join market build"))?
}

async fn load_once(state: &AppState, window: MarketWindow) -> Result<MarketView, ApiError> {
    let guard = state
        .market
        .slot(window)
        .building
        .clone()
        .lock_owned()
        .await;
    if let Some(view) = read(state, window).await {
        return Ok(view);
    }
    build(state, window, guard).await
}

async fn refresh(state: &AppState, window: MarketWindow) {
    let Ok(guard) = state.market.slot(window).building.clone().try_lock_owned() else {
        return;
    };
    if let Err(error) = build(state, window, guard).await {
        tracing::warn!(?error, window = window.as_str(), "market refresh failed");
    }
}

async fn build(
    state: &AppState,
    window: MarketWindow,
    _guard: OwnedMutexGuard<()>,
) -> Result<MarketView, ApiError> {
    let view = build_view(state, window).await?;
    let raw: Arc<str> = serde_json::to_string(&view)
        .map_err(internal("encode market view"))?
        .into();
    *state
        .market
        .slot(window)
        .latest
        .lock()
        .unwrap_or_else(PoisonError::into_inner) = Some(raw.clone());
    if let Err(error) = write_shared(state, window, &raw).await {
        tracing::warn!(%error, "failed to cache market view");
    }
    Ok(view)
}

async fn read(state: &AppState, window: MarketWindow) -> Option<MarketView> {
    match read_shared(state, window).await {
        Ok(raw) => decode(&raw?),
        Err(error) => {
            tracing::warn!(%error, "market cache unavailable, using local copy");
            let raw = state
                .market
                .slot(window)
                .latest
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone();
            decode(&raw?)
        }
    }
}

fn decode(raw: &str) -> Option<MarketView> {
    let view: MarketView = serde_json::from_str(raw).ok()?;
    is_usable(&view, now_ms()).then_some(view)
}

fn is_usable(view: &MarketView, now_ms: i64) -> bool {
    now_ms - view.generated_at_ms < KEEP_SECS as i64 * 1000 && !view.has_due_multiplier(now_ms)
}

fn is_fresh(view: &MarketView) -> bool {
    now_ms() - view.generated_at_ms < FRESH_MS
}

fn cache_key(window: MarketWindow) -> String {
    format!("market:view:v3:{}", window.as_str())
}

async fn read_shared(state: &AppState, window: MarketWindow) -> Result<Option<String>, String> {
    let mut conn = state.redis.get().await.map_err(|e| e.to_string())?;
    redis::cmd("GET")
        .arg(cache_key(window))
        .query_async(&mut conn)
        .await
        .map_err(|e| e.to_string())
}

async fn write_shared(state: &AppState, window: MarketWindow, raw: &str) -> Result<(), String> {
    let mut conn = state.redis.get().await.map_err(|e| e.to_string())?;
    redis::cmd("SET")
        .arg(cache_key(window))
        .arg(raw)
        .arg("EX")
        .arg(KEEP_SECS)
        .query_async(&mut conn)
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn view(generated_at_ms: i64) -> MarketView {
        serde_json::from_value(json!({
            "window": "2h", "generated_at_ms": generated_at_ms, "window_start_ms": 0,
            "slot_seconds": 300, "tags": [], "merchants": [],
            "summary": {
                "merchant_total": 0, "healthy": 0, "fluctuating": 0, "degraded": 0, "unknown": 0,
                "abnormal_channels": 0, "probe_channels_passed": 0, "probe_channels_total": 0
            }
        }))
        .unwrap()
    }

    #[test]
    fn old_views_are_shown_only_for_a_while() {
        let now = 10_000_000;
        assert!(is_usable(&view(now), now));
        assert!(is_usable(&view(now - 299_000), now));
        assert!(!is_usable(&view(now - 300_000), now));
    }

    #[test]
    fn every_window_has_its_own_slot() {
        let cache = MarketCache::default();
        let windows = [
            MarketWindow::H2,
            MarketWindow::H6,
            MarketWindow::H12,
            MarketWindow::H24,
            MarketWindow::D7,
        ];
        for (index, window) in windows.into_iter().enumerate() {
            assert!(std::ptr::eq(cache.slot(window), &cache.slots[index]));
        }
    }
}
