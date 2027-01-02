use std::{env, str::FromStr, time::Duration};

use common::InfraError;

const MIN_INTERVAL_SECS: u64 = 60;

#[derive(Debug, Clone)]
pub struct MonitorConfig {
    pub interval: Duration,
    pub probe_timeout: Duration,
    pub concurrency: usize,
    pub retention_days: i32,
    pub max_output_tokens: u32,
    pub test_poll: Duration,
    pub test_timeout: Duration,
    pub test_concurrency: usize,
    pub fingerprint_timeout: Duration,
    pub fingerprint_interval: Duration,
    pub quality_interval: Duration,
    pub quality_timeout: Duration,
    pub quality_concurrency: usize,
    pub quality_retention_days: i32,
    pub breaker_trip_below_pct: f64,
}

impl MonitorConfig {
    pub fn from_env() -> Result<Self, InfraError> {
        let interval_secs: u64 = optional("MONITOR_PROBE_INTERVAL_SECS", 300)?;
        let timeout_secs: u64 = optional("MONITOR_PROBE_TIMEOUT_SECS", 60)?;
        let concurrency: usize = optional("MONITOR_CONCURRENCY", 16)?;
        let retention_days: i32 = optional("MONITOR_RETENTION_DAYS", 7)?;
        let max_output_tokens: u32 = optional("MONITOR_MAX_OUTPUT_TOKENS", 128)?;
        let test_poll_secs: u64 = optional("MONITOR_TEST_POLL_SECS", 3)?;
        let test_timeout_secs: u64 = optional("MONITOR_TEST_TIMEOUT_SECS", 30)?;
        let test_concurrency: usize = optional("MONITOR_TEST_CONCURRENCY", 8)?;
        let fingerprint_timeout_secs: u64 = optional("MONITOR_FINGERPRINT_TIMEOUT_SECS", 180)?;
        let fingerprint_interval_secs: u64 = optional("MONITOR_FINGERPRINT_INTERVAL_SECS", 21_600)?;
        let quality_interval_secs: u64 = optional("MONITOR_QUALITY_INTERVAL_SECS", 60)?;
        let quality_timeout_secs: u64 = optional("MONITOR_QUALITY_TIMEOUT_SECS", 600)?;
        let quality_concurrency: usize = optional("MONITOR_QUALITY_CONCURRENCY", 4)?;
        let quality_retention_days: i32 = optional("MONITOR_QUALITY_RETENTION_DAYS", 7)?;
        let breaker_trip_below_pct: f64 = optional("MONITOR_BREAKER_TRIP_BELOW_PCT", 50.0)?;
        if !(0.0..=100.0).contains(&breaker_trip_below_pct) {
            return Err(InfraError::Config(
                "MONITOR_BREAKER_TRIP_BELOW_PCT 必须在 0 ~ 100 之间".into(),
            ));
        }
        if quality_interval_secs < MIN_INTERVAL_SECS {
            return Err(InfraError::Config(format!(
                "MONITOR_QUALITY_INTERVAL_SECS 不能小于 {MIN_INTERVAL_SECS}"
            )));
        }
        if !(10..=900).contains(&quality_timeout_secs) {
            return Err(InfraError::Config(
                "MONITOR_QUALITY_TIMEOUT_SECS 必须在 10 ~ 900 之间".into(),
            ));
        }
        if quality_concurrency == 0 {
            return Err(InfraError::Config(
                "MONITOR_QUALITY_CONCURRENCY 必须大于 0".into(),
            ));
        }
        if quality_retention_days < 1 {
            return Err(InfraError::Config(
                "MONITOR_QUALITY_RETENTION_DAYS 不能小于 1".into(),
            ));
        }
        if !(1..=60).contains(&test_poll_secs) {
            return Err(InfraError::Config(
                "MONITOR_TEST_POLL_SECS 必须在 1 ~ 60 之间".into(),
            ));
        }
        if !(1..=120).contains(&test_timeout_secs) {
            return Err(InfraError::Config(
                "MONITOR_TEST_TIMEOUT_SECS 必须在 1 ~ 120 之间".into(),
            ));
        }
        if !(3600..=86_400).contains(&fingerprint_interval_secs) {
            return Err(InfraError::Config(
                "MONITOR_FINGERPRINT_INTERVAL_SECS 必须在 3600 ~ 86400 之间".into(),
            ));
        }
        if !(30..=600).contains(&fingerprint_timeout_secs) {
            return Err(InfraError::Config(
                "MONITOR_FINGERPRINT_TIMEOUT_SECS 必须在 30 ~ 600 之间".into(),
            ));
        }
        if test_concurrency == 0 {
            return Err(InfraError::Config(
                "MONITOR_TEST_CONCURRENCY 必须大于 0".into(),
            ));
        }
        if interval_secs < MIN_INTERVAL_SECS {
            return Err(InfraError::Config(format!(
                "MONITOR_PROBE_INTERVAL_SECS 不能小于 {MIN_INTERVAL_SECS}"
            )));
        }
        if timeout_secs == 0 || timeout_secs >= interval_secs {
            return Err(InfraError::Config(
                "MONITOR_PROBE_TIMEOUT_SECS 必须大于 0 且小于探测间隔".into(),
            ));
        }
        if concurrency == 0 {
            return Err(InfraError::Config("MONITOR_CONCURRENCY 必须大于 0".into()));
        }
        if retention_days < 1 {
            return Err(InfraError::Config(
                "MONITOR_RETENTION_DAYS 不能小于 1".into(),
            ));
        }
        if !(1..=4096).contains(&max_output_tokens) {
            return Err(InfraError::Config(
                "MONITOR_MAX_OUTPUT_TOKENS 必须在 1 ~ 4096 之间".into(),
            ));
        }
        Ok(Self {
            interval: Duration::from_secs(interval_secs),
            probe_timeout: Duration::from_secs(timeout_secs),
            concurrency,
            retention_days,
            max_output_tokens,
            test_poll: Duration::from_secs(test_poll_secs),
            test_timeout: Duration::from_secs(test_timeout_secs),
            test_concurrency,
            fingerprint_timeout: Duration::from_secs(fingerprint_timeout_secs),
            fingerprint_interval: Duration::from_secs(fingerprint_interval_secs),
            quality_interval: Duration::from_secs(quality_interval_secs),
            quality_timeout: Duration::from_secs(quality_timeout_secs),
            quality_concurrency,
            quality_retention_days,
            breaker_trip_below_pct,
        })
    }
}

fn optional<T: FromStr>(key: &str, default: T) -> Result<T, InfraError> {
    match env::var(key) {
        Ok(v) => v
            .trim()
            .parse()
            .map_err(|_| InfraError::Config(format!("环境变量 {key} 的值无效: {v}"))),
        Err(_) => Ok(default),
    }
}
