//! PostgreSQL 连接池（SQLx）

use sqlx::{PgPool, postgres::PgPoolOptions};

use crate::{config::DatabaseConfig, error::InfraError};

/// 创建 PostgreSQL 连接池。
///
/// `connect` 会立即建立第一条连接，数据库连不上时启动就会失败，
/// 不会等到第一个请求进来才发现问题。
pub async fn connect(cfg: &DatabaseConfig) -> Result<PgPool, InfraError> {
    let pool = PgPoolOptions::new()
        .max_connections(cfg.max_connections)
        .min_connections(cfg.min_connections)
        .acquire_timeout(cfg.acquire_timeout)
        .idle_timeout(cfg.idle_timeout)
        .max_lifetime(cfg.max_lifetime)
        .connect(&cfg.url)
        .await?;

    tracing::info!(
        max = cfg.max_connections,
        min = cfg.min_connections,
        "postgres pool ready"
    );
    Ok(pool)
}

/// 执行 `backend/migrations/` 下还没跑过的迁移。
///
/// - 迁移文件在编译时就被嵌进二进制，部署时不需要带 SQL 文件。
/// - 已执行的记录在 `_sqlx_migrations` 表里，每个文件只会执行一次。
/// - 执行时会加 PostgreSQL advisory lock，多个实例同时启动也不会重复执行。
/// - 已经执行过的迁移文件不要再改，改了会校验失败；要改表结构就新建一个迁移文件。
pub async fn migrate(pool: &PgPool) -> Result<(), InfraError> {
    sqlx::migrate!("../migrations").run(pool).await?;
    tracing::info!("database migrations up to date");
    Ok(())
}

/// 健康检查：执行一条 `SELECT 1`
pub async fn ping(pool: &PgPool) -> Result<(), InfraError> {
    sqlx::query("SELECT 1").execute(pool).await?;
    Ok(())
}
