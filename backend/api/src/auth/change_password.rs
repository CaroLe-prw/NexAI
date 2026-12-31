use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
};
use common::redis;
use serde::Deserialize;
use uuid::Uuid;

use super::{middleware::CurrentUser, password, session};
use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_ATTEMPTS: u32 = 5;
const LOCK_SECS: u64 = 15 * 60;
const CLAIM_SCRIPT: &str = "local count = redis.call('INCR', KEYS[1]) if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end return count";

#[derive(Deserialize)]
pub struct SetInput {
    new_password: String,
}

#[derive(Deserialize)]
pub struct ChangeInput {
    current_password: String,
    new_password: String,
}

pub async fn change(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<ChangeInput>, JsonRejection>,
) -> Result<ApiResponse<()>, ApiError> {
    let Json(input) = payload?;
    password::validate(&input.new_password)?;
    if input.current_password == input.new_password {
        return Err(ApiError::PasswordUnchanged);
    }
    let stored: Option<Option<String>> =
        sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1 AND status = 'active'")
            .bind(current.user_id)
            .fetch_optional(&state.db)
            .await
            .map_err(internal("load password for change"))?;
    let stored = stored
        .ok_or(ApiError::Unauthorized)?
        .ok_or(ApiError::PasswordNotSet)?;

    limit_attempts(&state, current.user_id).await?;
    if input.current_password.chars().count() > 128
        || !password::verify(input.current_password, Some(stored.clone())).await?
    {
        return Err(ApiError::CurrentPasswordInvalid);
    }
    let hash = password::hash(input.new_password).await?;
    let updated =
        sqlx::query("UPDATE users SET password_hash = $1 WHERE id = $2 AND password_hash = $3")
            .bind(hash)
            .bind(current.user_id)
            .bind(stored)
            .execute(&state.db)
            .await
            .map_err(internal("change password"))?;
    if updated.rows_affected() != 1 {
        return Err(ApiError::CurrentPasswordInvalid);
    }
    clear_attempts(&state, current.user_id).await;
    session::revoke_others(&state.redis, current.user_id, &current.token).await?;
    Ok(ApiResponse::ok(()))
}

pub async fn set_first(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<SetInput>, JsonRejection>,
) -> Result<ApiResponse<()>, ApiError> {
    let Json(input) = payload?;
    password::validate(&input.new_password)?;
    let hash = password::hash(input.new_password).await?;
    let updated = sqlx::query(
        "UPDATE users SET password_hash = $1
         WHERE id = $2 AND password_hash IS NULL AND status = 'active'",
    )
    .bind(hash)
    .bind(current.user_id)
    .execute(&state.db)
    .await
    .map_err(internal("set first password"))?;
    if updated.rows_affected() != 1 {
        return Err(ApiError::PasswordAlreadySet);
    }
    tracing::info!(user_id = %current.user_id, "first password set");
    Ok(ApiResponse::ok(()))
}

pub async fn confirm_password(
    state: &AppState,
    user_id: Uuid,
    raw: String,
) -> Result<(), ApiError> {
    let stored: Option<Option<String>> =
        sqlx::query_scalar("SELECT password_hash FROM users WHERE id = $1 AND status = 'active'")
            .bind(user_id)
            .fetch_optional(&state.db)
            .await
            .map_err(internal("load password for confirmation"))?;
    let stored = stored
        .ok_or(ApiError::Unauthorized)?
        .ok_or(ApiError::PasswordNotSet)?;
    limit_attempts(state, user_id).await?;
    if raw.chars().count() > 128 || !password::verify(raw, Some(stored)).await? {
        return Err(ApiError::CurrentPasswordInvalid);
    }
    clear_attempts(state, user_id).await;
    Ok(())
}

async fn limit_attempts(state: &AppState, user_id: Uuid) -> Result<(), ApiError> {
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    let count: u32 = redis::cmd("EVAL")
        .arg(CLAIM_SCRIPT)
        .arg(1)
        .arg(attempts_key(user_id))
        .arg(LOCK_SECS)
        .query_async(&mut conn)
        .await
        .map_err(internal("count password attempts"))?;
    if count > MAX_ATTEMPTS {
        return Err(ApiError::PasswordAttemptsExceeded);
    }
    Ok(())
}

async fn clear_attempts(state: &AppState, user_id: Uuid) {
    let Ok(mut conn) = state.redis.get().await else {
        return;
    };
    if let Err(error) = redis::cmd("DEL")
        .arg(attempts_key(user_id))
        .query_async::<()>(&mut conn)
        .await
    {
        tracing::warn!(%error, %user_id, "failed to clear password attempts");
    }
}

fn attempts_key(user_id: Uuid) -> String {
    format!("password:change:attempts:{user_id}")
}
