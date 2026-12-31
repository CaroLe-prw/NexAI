use std::sync::Arc;

use common::{PgPool, RedisPool, crypto::SecretCipher};

use crate::{catalog::CatalogConfig, market::cache::MarketCache};

/// 所有 handler 共享的应用状态。
/// PgPool 和 RedisPool 内部都是 Arc，clone 只是增加引用计数，成本很低。
#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub redis: RedisPool,
    pub http: reqwest::Client,
    pub catalog: Arc<CatalogConfig>,
    pub cipher: Arc<SecretCipher>,
    pub market: Arc<MarketCache>,
}
