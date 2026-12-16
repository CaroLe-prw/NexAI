//! Redis 连接池（deadpool-redis）

use deadpool_redis::{Config, PoolConfig, Runtime};

pub use deadpool_redis::{Connection as RedisConn, Pool as RedisPool};

use crate::{config::RedisConfig, error::InfraError};

/// 创建 Redis 连接池。
///
/// deadpool 是懒加载的，创建池时不会真正连接，
/// 所以这里额外 PING 一次，Redis 连不上时启动就失败。
pub async fn connect(cfg: &RedisConfig) -> Result<RedisPool, InfraError> {
    let mut pool_cfg = PoolConfig::new(cfg.pool_size);
    pool_cfg.timeouts.wait = Some(cfg.wait_timeout);
    pool_cfg.timeouts.create = Some(cfg.create_timeout);
    pool_cfg.timeouts.recycle = Some(cfg.create_timeout);

    let mut config = Config::from_url(cfg.url.clone());
    config.pool = Some(pool_cfg);

    let pool = config.create_pool(Some(Runtime::Tokio1))?;
    ping(&pool).await?;

    tracing::info!(size = cfg.pool_size, "redis pool ready");
    Ok(pool)
}

/// 健康检查：发送 `PING`
pub async fn ping(pool: &RedisPool) -> Result<(), InfraError> {
    let mut conn = pool.get().await?;
    let _: String = deadpool_redis::redis::cmd("PING")
        .query_async(&mut conn)
        .await?;
    Ok(())
}
