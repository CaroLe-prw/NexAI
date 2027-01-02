mod admin_overview;
mod admin_users;
mod api_keys;
mod auth;
mod base_models;
mod catalog;
mod channel_tiers;
mod create_admin;
mod custom_menus;
mod endpoints;
mod epay;
mod finance;
mod gmpay;
mod language;
mod legal;
mod mail;
mod market;
mod merchants;
mod notices;
mod paging;
mod payment_gateways;
mod payment_methods;
mod quality_rules;
mod response;
mod search_prices;
mod secure;
mod settings;
mod state;
mod tags;
mod time_prices;
mod usage;
mod wallet;
mod withdrawal_methods;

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
    crypto::SecretCipher,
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
    let mut args = env::args().skip(1);
    match args.next().as_deref() {
        None => {}
        Some("create-admin") => return create_admin::run(&db, args.next()).await,
        Some(other) => return Err(format!("未知命令: {other}").into()),
    }
    let redis = cache::connect(&RedisConfig::from_env()?).await?;

    let cipher = SecretCipher::from_env()?;
    let catalog_cfg = catalog::CatalogConfig::from_env()?;
    let http = catalog::sync::build_http_client(&catalog_cfg);

    let state = AppState {
        db: db.clone(),
        redis,
        http,
        catalog: Arc::new(catalog_cfg),
        cipher: Arc::new(cipher),
        market: Arc::default(),
    };

    let secure_policy = secure::SecurePolicy {
        required: env::var("API_REQUIRE_ENCRYPTION")
            .is_ok_and(|value| value.trim().eq_ignore_ascii_case("true")),
    };
    tracing::info!(required = secure_policy.required, "api encryption policy");

    let catalog_scheduler = catalog::sync::spawn_scheduler(state.clone());
    let market_refresher = market::cache::spawn_refresher(state.clone());

    let public = Router::new()
        .route("/api/auth/register", post(auth::register::register))
        .route("/api/auth/login", post(auth::login::login))
        .route("/api/auth/features", get(auth::email::features))
        .route(
            "/api/auth/register/code",
            post(auth::email::send_register_code),
        )
        .route("/api/auth/password/forgot", post(auth::email::forgot))
        .route("/api/auth/password/reset", post(auth::email::reset))
        .route(
            "/api/auth/oauth/providers",
            get(auth::oauth::public_providers),
        )
        .route("/api/auth/oauth/{provider}/start", get(auth::oauth::start))
        .route("/api/auth/oauth/exchange", post(auth::oauth::exchange))
        .route("/api/auth/oauth/pending", post(auth::oauth::pending))
        .route("/api/auth/oauth/complete", post(auth::oauth::complete))
        .route(
            "/api/auth/oauth/{provider}/callback",
            get(auth::oauth::callback),
        )
        .route("/api/public/market", get(market::guest::merchants))
        .route("/api/public/legal/{kind}", get(legal::get))
        .route("/api/public/endpoints", get(endpoints::list))
        .route("/api/health", get(health))
        .route("/api/secure/handshake", post(secure::handshake))
        .route("/api/ready", get(ready))
        .route(
            "/api/payments/epay/notify",
            get(wallet::epay_notify_get).post(wallet::epay_notify_post),
        )
        .route("/api/payments/epusdt/notify", post(wallet::epusdt_notify));

    let protected = Router::new()
        .route("/api/auth/logout", post(auth::login::logout))
        .route("/api/auth/me", get(auth::login::me))
        .route(
            "/api/account",
            get(auth::account::get).patch(auth::account::update),
        )
        .route("/api/account/language", put(auth::account::set_language))
        .route(
            "/api/account/oauth/{provider}/link",
            post(auth::oauth::link::start),
        )
        .route(
            "/api/account/oauth/confirm",
            post(auth::oauth::link::confirm),
        )
        .route(
            "/api/account/oauth/accounts/{id}",
            axum::routing::delete(auth::oauth::link::unlink),
        )
        .route(
            "/api/auth/password/change",
            post(auth::change_password::change),
        )
        .route(
            "/api/auth/password/set",
            post(auth::change_password::set_first),
        )
        .route("/api/platform-settings", get(settings::get))
        .route("/api/console/menus", get(custom_menus::visible))
        .route("/api/models", get(api_keys::models))
        .route("/api/keys", get(api_keys::list).post(api_keys::create))
        .route(
            "/api/keys/{id}",
            put(api_keys::update).delete(api_keys::delete),
        )
        .route("/api/keys/{id}/status", patch(api_keys::set_status))
        .route("/api/keys/{id}/revoke", post(api_keys::revoke))
        .route("/api/keys/{id}/reveal", post(api_keys::reveal))
        .route("/api/payment-methods", get(payment_methods::list_options))
        .route(
            "/api/withdrawal-methods",
            get(finance::merchant::list_method_options),
        )
        .route("/api/merchant/wallet", get(finance::merchant::get_wallet))
        .route(
            "/api/merchant/withdrawals",
            get(finance::merchant::list_withdrawals).post(finance::merchant::create_withdrawal),
        )
        .route(
            "/api/merchant/subsidies",
            get(finance::subsidy::merchant_list),
        )
        .route("/api/merchant/usage/logs", get(usage::merchant::list_logs))
        .route("/api/merchant/usage/summary", get(usage::merchant::summary))
        .route("/api/usage/logs", get(usage::list_logs))
        .route("/api/usage/summary", get(usage::summary))
        .route("/api/usage/protocols", get(usage::protocols))
        .route("/api/wallet", get(wallet::get_wallet))
        .route("/api/wallet/ledger", get(wallet::ledger))
        .route("/api/wallet/redeem", post(finance::redeem::redeem))
        .route(
            "/api/wallet/recharge-orders",
            get(wallet::list_orders).post(wallet::create_order),
        )
        .route("/api/wallet/recharge-orders/{id}", get(wallet::get_order))
        .route(
            "/api/wallet/recharge-orders/{id}/pay",
            post(wallet::order_pay_url),
        )
        .route(
            "/api/wallet/recharge-orders/{id}/close",
            post(wallet::close_order),
        )
        .route("/api/notices", get(notices::list))
        .route("/api/notices/read", post(notices::mark_read))
        .route("/api/referral", get(finance::referral::account::overview))
        .route(
            "/api/referral/entry",
            get(finance::referral::account::entry),
        )
        .route(
            "/api/referral/rewards",
            get(finance::referral::account::rewards),
        )
        .route(
            "/api/referral/transfer",
            post(finance::referral::account::transfer),
        )
        .route("/api/market/merchants", get(market::merchants))
        .route(
            "/api/market/channels/{id}/quality-probes",
            get(market::quality_probes),
        )
        .route(
            "/api/merchant/application",
            get(merchants::apply::mine).post(merchants::apply::submit),
        )
        .route(
            "/api/merchant/base-models",
            get(merchants::channels::base_models),
        )
        .route(
            "/api/merchant/channel-tiers",
            get(channel_tiers::list_options),
        )
        .route(
            "/api/merchant/channels",
            get(merchants::channels::list).post(merchants::channels::create),
        )
        .route(
            "/api/merchant/channels/discover",
            post(merchants::channels::discover),
        )
        .route(
            "/api/merchant/channels/{id}",
            put(merchants::channels::update).delete(merchants::channels::delete),
        )
        .route(
            "/api/merchant/channels/{id}/status",
            patch(merchants::channels::set_status),
        )
        .route(
            "/api/merchant/channels/{id}/multiplier-change",
            axum::routing::delete(merchants::channels::cancel_multiplier_change),
        )
        .route(
            "/api/merchant/channels/{id}/probe",
            post(merchants::channels::probe),
        )
        .route(
            "/api/merchant/listings/{id}",
            patch(merchants::listings::update).delete(merchants::listings::delete),
        )
        .route(
            "/api/merchant/listings/{id}/test",
            post(merchants::listings::test),
        )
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
            "/api/admin/base-models/batch",
            post(base_models::batch_create),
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
        .route("/api/admin/platform-settings", put(settings::update))
        .route("/api/admin/endpoints", put(endpoints::replace))
        .route(
            "/api/admin/custom-menus",
            get(custom_menus::admin_list).put(custom_menus::admin_replace),
        )
        .route(
            "/api/admin/payment-methods",
            get(payment_methods::list).post(payment_methods::create),
        )
        .route(
            "/api/admin/payment-methods/{code}",
            put(payment_methods::update).delete(payment_methods::delete),
        )
        .route(
            "/api/admin/payment-methods/{code}/active",
            patch(payment_methods::set_active),
        )
        .route(
            "/api/admin/payment-gateways",
            get(payment_gateways::list).post(payment_gateways::create),
        )
        .route(
            "/api/admin/payment-gateways/{id}",
            put(payment_gateways::update).delete(payment_gateways::delete),
        )
        .route(
            "/api/admin/payment-gateways/{id}/active",
            patch(payment_gateways::set_active),
        )
        .route(
            "/api/admin/withdrawal-methods",
            get(withdrawal_methods::list).post(withdrawal_methods::create),
        )
        .route(
            "/api/admin/withdrawal-methods/{code}",
            put(withdrawal_methods::update).delete(withdrawal_methods::delete),
        )
        .route(
            "/api/admin/withdrawal-methods/{code}/active",
            patch(withdrawal_methods::set_active),
        )
        .route(
            "/api/admin/quality-probe-rules",
            get(quality_rules::list).post(quality_rules::create),
        )
        .route(
            "/api/admin/quality-probe-rules/{id}",
            put(quality_rules::update).delete(quality_rules::delete),
        )
        .route("/api/admin/users", get(admin_users::list_users))
        .route("/api/admin/users/stats", get(admin_users::stats))
        .route("/api/admin/users/{id}", get(admin_users::get_user))
        .route(
            "/api/admin/users/{id}/status",
            put(admin_users::update_status),
        )
        .route(
            "/api/admin/users/{id}/sessions/revoke",
            post(admin_users::revoke_sessions),
        )
        .route("/api/admin/ledger", get(admin_users::list_ledger))
        .route("/api/admin/overview", get(admin_overview::overview))
        .route("/api/admin/oauth-providers", get(auth::oauth::admin_list))
        .route(
            "/api/admin/oauth-providers/{provider}",
            put(auth::oauth::admin_update),
        )
        .route(
            "/api/admin/oauth-providers/{provider}/enabled",
            patch(auth::oauth::admin_set_enabled),
        )
        .route(
            "/api/admin/email-settings",
            get(mail::settings::admin_get).put(mail::settings::admin_update),
        )
        .route(
            "/api/admin/email-settings/enabled",
            patch(mail::settings::admin_set_enabled),
        )
        .route(
            "/api/admin/email-settings/test",
            post(mail::settings::admin_test),
        )
        .route(
            "/api/admin/share-link",
            get(auth::share::status)
                .post(auth::share::create)
                .delete(auth::share::revoke),
        )
        .route("/api/admin/usage/logs", get(usage::admin::list_logs))
        .route("/api/admin/usage/summary", get(usage::admin::summary))
        .route(
            "/api/admin/probe-subsidy",
            get(finance::subsidy::admin_get).put(finance::subsidy::admin_update),
        )
        .route("/api/admin/finance/stats", get(finance::admin::stats))
        .route(
            "/api/admin/redeem-codes",
            get(finance::redeem::list).post(finance::redeem::create),
        )
        .route(
            "/api/admin/redeem-codes/{id}/reveal",
            post(finance::redeem::reveal),
        )
        .route(
            "/api/admin/redeem-codes/{id}/void",
            post(finance::redeem::void),
        )
        .route(
            "/api/admin/redeem-codes/batches/{batch_id}/reveal",
            post(finance::redeem::reveal_batch),
        )
        .route(
            "/api/admin/withdrawals",
            get(finance::admin::list_withdrawals),
        )
        .route(
            "/api/admin/withdrawals/{id}/approve",
            post(finance::admin::approve_withdrawal),
        )
        .route(
            "/api/admin/withdrawals/{id}/reject",
            post(finance::admin::reject_withdrawal),
        )
        .route(
            "/api/admin/withdrawals/{id}/pay",
            post(finance::admin::pay_withdrawal),
        )
        .route(
            "/api/admin/recharge-orders",
            get(finance::admin::list_recharges),
        )
        .route(
            "/api/admin/recharge-orders/{id}/refund",
            post(finance::admin::refund_recharge),
        )
        .route(
            "/api/admin/wallet-adjustments",
            post(admin_users::adjust_wallet),
        )
        .route("/api/admin/merchants", get(merchants::admin::list))
        .route(
            "/api/admin/merchants/next-slug",
            get(merchants::admin::next_slug),
        )
        .route(
            "/api/admin/merchants/{id}/approve",
            post(merchants::admin::approve),
        )
        .route(
            "/api/admin/merchants/{id}/reject",
            post(merchants::admin::reject),
        )
        .route(
            "/api/admin/merchants/{id}/fee",
            patch(merchants::admin::update_fee),
        )
        .route(
            "/api/admin/merchants/{id}/suspension",
            patch(merchants::admin::set_suspension),
        )
        .route("/api/admin/admins", get(auth::admin::grants::list))
        .route("/api/admin/admins/logs", get(auth::admin::grants::logs))
        .route("/api/admin/admins/{id}", put(auth::admin::grants::save))
        .route(
            "/api/admin/admins/{id}/revoke",
            post(auth::admin::grants::revoke),
        )
        .route(
            "/api/admin/notices",
            get(notices::admin::list).post(notices::admin::create),
        )
        .route(
            "/api/admin/notices/{id}",
            put(notices::admin::update).delete(notices::admin::delete),
        )
        .route(
            "/api/admin/notices/{id}/active",
            patch(notices::admin::set_active),
        )
        .route(
            "/api/admin/guest-market",
            get(market::guest::admin_get).put(market::guest::admin_update),
        )
        .route(
            "/api/admin/search-prices",
            get(search_prices::admin_get).put(search_prices::admin_update),
        )
        .route("/api/admin/legal/{kind}", put(legal::publish))
        .route(
            "/api/admin/referral",
            get(finance::referral::admin::get).put(finance::referral::admin::update),
        )
        .route(
            "/api/admin/referral/rewards",
            get(finance::referral::admin::rewards),
        )
        .route(
            "/api/admin/channel-tiers",
            get(channel_tiers::list).post(channel_tiers::create),
        )
        .route(
            "/api/admin/channel-tiers/{id}",
            put(channel_tiers::update).delete(channel_tiers::delete),
        )
        .route(
            "/api/admin/channel-tiers/{id}/active",
            patch(channel_tiers::set_active),
        )
        .route(
            "/api/admin/listings",
            get(merchants::supervision::list_listings),
        )
        .route(
            "/api/admin/listings/{id}/ban",
            patch(merchants::supervision::set_listing_ban),
        )
        .route(
            "/api/admin/channels",
            get(merchants::supervision::list_channels),
        )
        .route(
            "/api/admin/channels/{id}/probe",
            post(merchants::supervision::probe_channel),
        )
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::require_admin,
        ))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::require_auth,
        ));

    let app = public
        .merge(protected)
        .merge(admin)
        .fallback(response::not_found)
        .layer(middleware::from_fn_with_state(
            (state.clone(), secure_policy),
            secure::protect,
        ))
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

    market_refresher.abort();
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
