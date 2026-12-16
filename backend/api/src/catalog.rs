pub mod handlers;
pub mod parse;
pub mod sync;

use std::{env, str::FromStr, time::Duration};

pub const DEFAULT_SOURCE_URL: &str =
    "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";

#[derive(Debug, Clone)]
pub struct CatalogConfig {
    pub enabled: bool,
    pub source_url: String,
    pub interval: Duration,
    pub retry_after: Duration,
    pub fetch_timeout: Duration,
}

impl CatalogConfig {
    pub fn from_env() -> Result<Self, String> {
        let interval_secs: u64 = optional("MODEL_PRICE_SYNC_INTERVAL_SECS", 24 * 60 * 60)?;
        let retry_secs: u64 = optional("MODEL_PRICE_SYNC_RETRY_SECS", 30 * 60)?;
        let timeout_secs: u64 = optional("MODEL_PRICE_FETCH_TIMEOUT_SECS", 60)?;
        if interval_secs < 60 {
            return Err("环境变量 MODEL_PRICE_SYNC_INTERVAL_SECS 不能小于 60".into());
        }
        let source_url = env::var("MODEL_PRICE_SOURCE_URL")
            .ok()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| DEFAULT_SOURCE_URL.to_owned());
        Ok(Self {
            enabled: optional("MODEL_PRICE_SYNC_ENABLED", true)?,
            source_url,
            interval: Duration::from_secs(interval_secs),
            retry_after: Duration::from_secs(retry_secs.max(60)),
            fetch_timeout: Duration::from_secs(timeout_secs.max(5)),
        })
    }
}

fn optional<T: FromStr>(key: &str, default: T) -> Result<T, String> {
    match env::var(key) {
        Ok(v) => v
            .trim()
            .parse()
            .map_err(|_| format!("环境变量 {key} 的值无效: {v}")),
        Err(_) => Ok(default),
    }
}
