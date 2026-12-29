use std::{sync::LazyLock, time::Duration};

use argon2::{
    Argon2, PasswordHash, PasswordHasher, PasswordVerifier,
    password_hash::{self, SaltString},
};
use tokio::sync::{Semaphore, SemaphorePermit};

use crate::response::{ApiError, internal};

static HASH_SLOTS: Semaphore = Semaphore::const_new(4);
const SLOT_WAIT: Duration = Duration::from_secs(5);

static DUMMY_HASH: LazyLock<Option<String>> =
    LazyLock::new(|| hash_blocking(b"nexai-timing-equalizer").ok());

fn hash_blocking(password: &[u8]) -> Result<String, password_hash::Error> {
    let salt = SaltString::generate(&mut rand_core::OsRng);
    Argon2::default()
        .hash_password(password, &salt)
        .map(|hash| hash.to_string())
}

fn verify_blocking(password: &[u8], stored: &str) -> bool {
    PasswordHash::new(stored)
        .map(|parsed| Argon2::default().verify_password(password, &parsed).is_ok())
        .unwrap_or(false)
}

async fn acquire_slot() -> Result<SemaphorePermit<'static>, ApiError> {
    match tokio::time::timeout(SLOT_WAIT, HASH_SLOTS.acquire()).await {
        Ok(Ok(permit)) => Ok(permit),
        Ok(Err(error)) => Err(internal("password semaphore closed")(error)),
        Err(_) => Err(ApiError::TooManyRequests),
    }
}

pub fn validate(password: &str) -> Result<(), ApiError> {
    if (8..=128).contains(&password.chars().count()) {
        Ok(())
    } else {
        Err(ApiError::InvalidPasswordLength)
    }
}

pub async fn hash(password: String) -> Result<String, ApiError> {
    let permit = acquire_slot().await?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        hash_blocking(password.as_bytes())
    })
    .await
    .map_err(internal("password hashing task failed"))?
    .map_err(internal("password hashing failed"))
}

pub async fn verify(password: String, stored: Option<String>) -> Result<bool, ApiError> {
    let permit = acquire_slot().await?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        match stored {
            Some(stored) => verify_blocking(password.as_bytes(), &stored),
            None => {
                if let Some(dummy) = DUMMY_HASH.as_deref() {
                    verify_blocking(password.as_bytes(), dummy);
                }
                false
            }
        }
    })
    .await
    .map_err(internal("password verification task failed"))
}
