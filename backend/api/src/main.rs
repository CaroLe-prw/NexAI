mod auth;
mod base_models;
mod catalog;
mod response;
mod state;
mod tags;
mod time_prices;

use std::{env, net::SocketAddr, sync::Arc};

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    middleware,
    routing::{get, patch, post, put},
};
use common::{
    cache,
    config::{DatabaseConfig, RedisConfig},
    db,
};
use serde_json::{Value, json};
use tower_http::trace::TraceLayer;
use tracing_subscriber::EnvFilter;

use crate::state::AppState;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("api=debug,common=debug,tower_http=debug")),
        )
        .init();

    // 连接池：任何一个连不上，启动直接失败并打印原因
    let db_cfg = DatabaseConfig::from_env()?;
    let db = db::connect(&db_cfg).await?;
    if db_cfg.auto_migrate {
        db::migrate(&db).await?;
    }
    let redis = cache::connect(&RedisConfig::from_env()?).await?;

    let catalog_cfg = catalog::CatalogConfig::from_env()?;
    let http = catalog::sync::build_http_client(&catalog_cfg);

    let state = AppState {
        db: db.clone(),
        redis,
        http,
        catalog: Arc::new(catalog_cfg),
    };

    let catalog_scheduler = catalog::sync::spawn_scheduler(state.clone());

    let public = Router::new()
        .route("/api/auth/register", post(auth::register::register))
        .route("/api/auth/login", post(auth::login::login))
        .route("/api/health", get(health))
        .route("/api/ready", get(ready));

    let protected = Router::new()
        .route("/api/auth/logout", post(auth::login::logout))
        .route("/api/auth/me", get(auth::login::me))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::require_auth,
        ));

    let admin = Router::new()
        .route("/api/admin/model-catalog", get(catalog::handlers::search))
        .route(
            "/api/admin/model-catalog/lookup",
            post(catalog::handlers::lookup),
        )
        .route(
            "/api/admin/model-catalog/providers",
            get(catalog::handlers::providers),
        )
        .route(
            "/api/admin/model-catalog/status",
            get(catalog::handlers::status),
        )
        .route(
            "/api/admin/model-catalog/sync",
            post(catalog::handlers::trigger_sync),
        )
        .route(
            "/api/admin/base-models",
            get(base_models::list).post(base_models::create),
        )
        .route(
            "/api/admin/base-models/{id}",
            put(base_models::update).delete(base_models::delete),
        )
        .route(
            "/api/admin/base-models/{id}/active",
            patch(base_models::set_active),
        )
        .route("/api/admin/tags", get(tags::list).post(tags::create))
        .route(
            "/api/admin/tags/{id}",
            put(tags::update).delete(tags::delete),
        )
        .route(
            "/api/admin/time-prices",
            get(time_prices::list).post(time_prices::create),
        )
        .route(
            "/api/admin/time-prices/{id}",
            put(time_prices::update).delete(time_prices::delete),
        )
        .route(
            "/api/admin/time-prices/{id}/active",
            patch(time_prices::set_active),
        )
        .route_layer(middleware::from_fn(auth::require_admin))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::require_auth,
        ));

    let app = public
        .merge(protected)
        .merge(admin)
        .fallback(response::not_found)
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    let addr: SocketAddr = env::var("API_ADDR")
        .unwrap_or_else(|_| "0.0.0.0:18081".into())
        .parse()?;
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!("api listening on {}", listener.local_addr()?);

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    if let Some(handle) = catalog_scheduler {
        handle.abort();
    }

    // 优雅退出：等正在处理的请求结束后，关闭数据库连接
    db.close().await;
    tracing::info!("api stopped");
    Ok(())
}

/// 存活检查：进程活着就返回 ok，不检查依赖
async fn health() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

/// 就绪检查：PostgreSQL 和 Redis 都能用才返回 200，否则 503
async fn ready(State(state): State<AppState>) -> (StatusCode, Json<Value>) {
    let (pg, redis) = tokio::join!(db::ping(&state.db), cache::ping(&state.redis));

    let status_of = |r: &Result<(), common::InfraError>| match r {
        Ok(()) => "ok".to_string(),
        Err(e) => {
            tracing::warn!(error = %e, "readiness check failed");
            "error".to_string()
        }
    };

    let all_ok = pg.is_ok() && redis.is_ok();
    let code = if all_ok {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };

    (
        code,
        Json(json!({
            "status": if all_ok { "ok" } else { "degraded" },
            "postgres": status_of(&pg),
            "redis": status_of(&redis),
        })),
    )
}

/// 监听 Ctrl+C 和 SIGTERM（docker stop / k8s 发的就是 SIGTERM）
async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c().await.ok();
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("shutdown signal received");
}
