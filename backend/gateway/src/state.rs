use std::sync::Arc;

use common::{PgPool, RedisPool, crypto::SecretCipher};
use tokio_util::task::TaskTracker;

use crate::{config::GatewayConfig, upstream::ClientPool};

#[derive(Clone)]
pub struct AppState {
    pub db: PgPool,
    pub redis: RedisPool,
    pub cipher: Arc<SecretCipher>,
    pub config: Arc<GatewayConfig>,
    pub clients: Arc<ClientPool>,
    pub tasks: TaskTracker,
}
