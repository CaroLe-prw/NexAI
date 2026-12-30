use std::sync::Arc;

use common::{PgPool, RedisPool, crypto::SecretCipher};

use crate::{config::MonitorConfig, fingerprint::Fingerprinter};

pub struct MonitorState {
    pub db: PgPool,
    pub redis: RedisPool,
    pub cipher: SecretCipher,
    pub config: MonitorConfig,
    pub fingerprinter: Arc<Fingerprinter>,
}
