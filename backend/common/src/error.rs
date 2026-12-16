use thiserror::Error;

/// 基础设施（配置、数据库、Redis）相关错误
#[derive(Debug, Error)]
pub enum InfraError {
    #[error("配置错误: {0}")]
    Config(String),

    #[error("PostgreSQL 错误: {0}")]
    Database(#[from] sqlx::Error),

    #[error("数据库迁移失败: {0}")]
    Migrate(#[from] sqlx::migrate::MigrateError),

    #[error("创建 Redis 连接池失败: {0}")]
    RedisCreatePool(#[from] deadpool_redis::CreatePoolError),

    #[error("获取 Redis 连接失败: {0}")]
    RedisPool(#[from] deadpool_redis::PoolError),

    #[error("Redis 命令执行失败: {0}")]
    Redis(#[from] deadpool_redis::redis::RedisError),
}
