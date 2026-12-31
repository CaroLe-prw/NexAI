mod config;
mod fingerprint;
mod listing_test;
mod metrics;
mod probe;
mod quality;
mod queue;
mod round;
mod state;
mod subsidy;

use std::sync::Arc;

use common::{
    cache,
    config::{DatabaseConfig, RedisConfig},
    crypto::SecretCipher,
    db,
};
use tokio::time::MissedTickBehavior;
use tracing_subscriber::EnvFilter;

use crate::{
    config::MonitorConfig, fingerprint::Fingerprinter, queue::ChannelQueue, state::MonitorState,
};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("monitor=debug,common=debug")),
        )
        .init();

    let db_cfg = DatabaseConfig::from_env()?;
    let db = db::connect(&db_cfg).await?;
    if db_cfg.auto_migrate {
        db::migrate(&db).await?;
    }
    let redis = cache::connect(&RedisConfig::from_env()?).await?;
    let cipher = SecretCipher::from_env()?;
    let config = MonitorConfig::from_env()?;
    let fingerprinter = Arc::new(Fingerprinter::load().map_err(|error| error.to_string())?);
    tracing::info!(
        built_at = fingerprinter.built_at(),
        "model fingerprints loaded"
    );

    tracing::info!(
        interval_secs = config.interval.as_secs(),
        timeout_secs = config.probe_timeout.as_secs(),
        concurrency = config.concurrency,
        retention_days = config.retention_days,
        "monitor started"
    );

    let mut ticker = tokio::time::interval(config.interval);
    ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let state = Arc::new(MonitorState {
        db: db.clone(),
        redis,
        cipher,
        config,
        fingerprinter,
        channel_queue: ChannelQueue::default(),
    });

    let test_worker = tokio::spawn(listing_test::run(state.clone()));
    let quality_worker = tokio::spawn(quality::run(state.clone()));
    let fingerprint_worker = tokio::spawn(fingerprint::worker::run(state.clone()));
    let subsidy_worker = tokio::spawn(subsidy::run(state.clone()));

    let shutdown = shutdown_signal();
    tokio::pin!(shutdown);
    loop {
        tokio::select! {
            _ = &mut shutdown => break,
            _ = ticker.tick() => {}
        }
        tokio::select! {
            _ = &mut shutdown => break,
            () = round::run(state.clone()) => {}
        }
    }

    test_worker.abort();
    quality_worker.abort();
    fingerprint_worker.abort();
    subsidy_worker.abort();
    db.close().await;
    tracing::info!("monitor stopped");
    Ok(())
}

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
