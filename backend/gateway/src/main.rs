mod auth;
mod balance;
mod catalog;
mod codex;
mod config;
mod error;
mod hold;
mod image;
mod injection;
mod ip;
mod proxy;
mod routing;
mod search;
mod session;
mod settle;
mod state;
mod traffic;
mod upstream;
mod usage;

use std::{net::SocketAddr, sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::{Request, State},
    http::{HeaderName, Method, StatusCode},
    routing::{get, post},
};
use common::{
    cache,
    config::{DatabaseConfig, RedisConfig},
    crypto::SecretCipher,
    db,
};
use serde_json::{Value, json};
use tokio_util::task::TaskTracker;
use tower_http::{
    cors::{AllowHeaders, Any, CorsLayer},
    trace::TraceLayer,
};
use tracing_subscriber::EnvFilter;

use crate::{config::GatewayConfig, state::AppState, upstream::ClientPool};

const PREFLIGHT_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("gateway=info,common=info")),
        )
        .init();

    let config = GatewayConfig::from_env()?;
    let db_config = DatabaseConfig::from_env()?;
    let db = db::connect(&db_config).await?;
    if db_config.auto_migrate {
        db::migrate(&db).await?;
    }
    let redis = cache::connect(&RedisConfig::from_env()?).await?;
    let state = AppState {
        db: db.clone(),
        redis,
        cipher: Arc::new(SecretCipher::from_env()?),
        config: Arc::new(config),
        clients: Arc::new(ClientPool::default()),
        tasks: TaskTracker::new(),
    };
    let recovery = tokio::spawn(settle::recover_loop(state.clone()));

    let app = Router::new()
        .route("/health", get(health))
        .route("/ready", get(ready))
        .route("/v1/models", get(proxy::models))
        .route("/v1/usage", get(balance::usage))
        .route("/user/balance", get(balance::usage))
        .route("/v1/user/balance", get(balance::usage))
        .route("/v1/chat/completions", post(proxy::openai_chat))
        .route("/v1/responses", post(proxy::openai_responses))
        .route("/v1/alpha/search", post(proxy::codex_search))
        .route("/v1/tools/search", post(proxy::deepseek_search))
        .route("/v1/tools/fetch", post(proxy::deepseek_fetch))
        .route("/v1/images/generations", post(proxy::openai_image_generate))
        .route("/v1/images/edits", post(proxy::openai_image_edit))
        .route("/v1/messages", post(proxy::anthropic_messages))
        .route("/v1beta/models", get(proxy::gemini_models))
        .route("/v1beta/models/{*action}", post(proxy::gemini_generate))
        .fallback(proxy::not_found)
        .layer(cors())
        .layer(
            TraceLayer::new_for_http().make_span_with(|request: &Request| {
                tracing::debug_span!(
                    "request",
                    method = %request.method(),
                    path = request.uri().path()
                )
            }),
        )
        .with_state(state.clone());

    let listener = tokio::net::TcpListener::bind(state.config.addr).await?;
    tracing::info!(addr = %state.config.addr, "gateway listening");
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;

    recovery.abort();
    state.tasks.close();
    if tokio::time::timeout(state.config.shutdown_timeout, state.tasks.wait())
        .await
        .is_err()
    {
        tracing::warn!(
            remaining = state.tasks.len(),
            "requests still running at shutdown"
        );
    }
    db.close().await;
    tracing::info!("gateway stopped");
    Ok(())
}

fn cors() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers(AllowHeaders::mirror_request())
        .expose_headers([HeaderName::from_static("x-request-id")])
        .max_age(PREFLIGHT_MAX_AGE)
}

async fn health() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

async fn ready(State(state): State<AppState>) -> (StatusCode, Json<Value>) {
    let (postgres, redis) = tokio::join!(db::ping(&state.db), cache::ping(&state.redis));
    let ok = postgres.is_ok() && redis.is_ok();
    let status = if ok {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (
        status,
        Json(json!({ "status": if ok { "ok" } else { "degraded" } })),
    )
}

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c().await.ok();
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            signal.recv().await;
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
