use common::{PgPool, RedisPool, crypto::SecretCipher};

use crate::config::MonitorConfig;

pub struct MonitorState {
    pub db: PgPool,
    pub redis: RedisPool,
    pub cipher: SecretCipher,
    pub config: MonitorConfig,
}
