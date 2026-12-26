use std::{env, net::SocketAddr, str::FromStr, time::Duration};

use common::InfraError;

use crate::ip::{IpRule, parse_rule};

#[derive(Debug, Clone)]
pub struct GatewayConfig {
    pub addr: SocketAddr,
    pub trusted_proxies: Vec<IpRule>,
    pub first_byte_timeout: Duration,
    pub idle_timeout: Duration,
    pub request_timeout: Duration,
    pub max_attempts: usize,
    pub shutdown_timeout: Duration,
    pub default_output_tokens: i64,
}

impl GatewayConfig {
    pub fn from_env() -> Result<Self, InfraError> {
        let max_attempts: usize = optional("GATEWAY_MAX_ATTEMPTS", 3)?;
        if max_attempts == 0 {
            return Err(InfraError::Config("GATEWAY_MAX_ATTEMPTS 不能为 0".into()));
        }
        let default_output_tokens: i64 = optional("GATEWAY_DEFAULT_OUTPUT_TOKENS", 4096)?;
        if default_output_tokens <= 0 {
            return Err(InfraError::Config(
                "GATEWAY_DEFAULT_OUTPUT_TOKENS 必须大于 0".into(),
            ));
        }
        Ok(Self {
            addr: optional("GATEWAY_ADDR", SocketAddr::from(([0, 0, 0, 0], 18082)))?,
            trusted_proxies: parse_proxies(
                &env::var("GATEWAY_TRUSTED_PROXIES").unwrap_or_default(),
            )?,
            first_byte_timeout: seconds("GATEWAY_FIRST_BYTE_TIMEOUT_SECS", 120)?,
            idle_timeout: seconds("GATEWAY_IDLE_TIMEOUT_SECS", 300)?,
            request_timeout: seconds("GATEWAY_REQUEST_TIMEOUT_SECS", 1800)?,
            max_attempts,
            shutdown_timeout: seconds("GATEWAY_SHUTDOWN_TIMEOUT_SECS", 60)?,
            default_output_tokens,
        })
    }
}

fn parse_proxies(raw: &str) -> Result<Vec<IpRule>, InfraError> {
    raw.split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .map(|part| {
            parse_rule(part).ok_or_else(|| {
                InfraError::Config(format!(
                    "GATEWAY_TRUSTED_PROXIES 包含无效的 IP 或网段: {part}"
                ))
            })
        })
        .collect()
}

fn seconds(key: &str, default: u64) -> Result<Duration, InfraError> {
    match optional(key, default)? {
        0 => Err(InfraError::Config(format!("{key} 必须大于 0"))),
        value => Ok(Duration::from_secs(value)),
    }
}

fn optional<T: FromStr>(key: &str, default: T) -> Result<T, InfraError> {
    match env::var(key) {
        Ok(value) => value
            .trim()
            .parse()
            .map_err(|_| InfraError::Config(format!("环境变量 {key} 的值无效: {value}"))),
        Err(_) => Ok(default),
    }
}
