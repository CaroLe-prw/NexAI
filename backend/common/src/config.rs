//! 从环境变量读取的基础设施配置。api 和 gateway 共用。

use std::{env, str::FromStr, time::Duration};

use crate::error::InfraError;

#[derive(Debug, Clone)]
pub struct DatabaseConfig {
    /// postgres://user:pass@host:5432/db
    pub url: String,
    /// 连接池最大连接数
    pub max_connections: u32,
    /// 连接池保持的最少空闲连接数
    pub min_connections: u32,
    /// 从池里拿连接的最长等待时间，超时直接报错，避免请求无限挂起
    pub acquire_timeout: Duration,
    /// 空闲连接多久后被回收
    pub idle_timeout: Duration,
    /// 单个连接的最长寿命，定期换新可以避免长连接被中间设备悄悄断掉
    pub max_lifetime: Duration,
    /// 启动时是否自动执行数据库迁移
    pub auto_migrate: bool,
}

#[derive(Debug, Clone)]
pub struct RedisConfig {
    /// redis://[:password@]host:6379/0
    pub url: String,
    /// 连接池最大连接数
    pub pool_size: usize,
    /// 从池里拿连接的最长等待时间
    pub wait_timeout: Duration,
    /// 新建连接的超时时间
    pub create_timeout: Duration,
}

impl DatabaseConfig {
    pub fn from_env() -> Result<Self, InfraError> {
        Ok(Self {
            url: required("DATABASE_URL")?,
            max_connections: optional("DATABASE_MAX_CONNECTIONS", 20)?,
            min_connections: optional("DATABASE_MIN_CONNECTIONS", 2)?,
            acquire_timeout: Duration::from_secs(optional("DATABASE_ACQUIRE_TIMEOUT_SECS", 5)?),
            idle_timeout: Duration::from_secs(optional("DATABASE_IDLE_TIMEOUT_SECS", 600)?),
            max_lifetime: Duration::from_secs(optional("DATABASE_MAX_LIFETIME_SECS", 1800)?),
            auto_migrate: optional("DATABASE_AUTO_MIGRATE", true)?,
        })
    }
}

impl RedisConfig {
    pub fn from_env() -> Result<Self, InfraError> {
        Ok(Self {
            url: required("REDIS_URL")?,
            pool_size: optional("REDIS_POOL_SIZE", 32)?,
            wait_timeout: Duration::from_secs(optional("REDIS_WAIT_TIMEOUT_SECS", 3)?),
            create_timeout: Duration::from_secs(optional("REDIS_CREATE_TIMEOUT_SECS", 3)?),
        })
    }
}

pub(crate) fn required(key: &str) -> Result<String, InfraError> {
    env::var(key).map_err(|_| InfraError::Config(format!("缺少环境变量 {key}")))
}

fn optional<T: FromStr>(key: &str, default: T) -> Result<T, InfraError> {
    match env::var(key) {
        Ok(v) => v
            .parse()
            .map_err(|_| InfraError::Config(format!("环境变量 {key} 的值无效: {v}"))),
        Err(_) => Ok(default),
    }
}
