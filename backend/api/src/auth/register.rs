use axum::{Json, extract::State, extract::rejection::JsonRejection};
use serde::{Deserialize, Serialize};

use super::{email::verify_register_code, password};
use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

#[derive(Deserialize)]
pub struct Registration {
    email: String,
    password: String,
    code: String,
}

#[derive(Serialize)]
pub struct Registered {
    email: String,
}

pub async fn register(
    State(state): State<AppState>,
    payload: Result<Json<Registration>, JsonRejection>,
) -> Result<ApiResponse<Registered>, ApiError> {
    let Json(input) = payload?;
    let email = input.email.trim().to_ascii_lowercase();
    if email.len() > 254
        || !email_address::EmailAddress::is_valid(&email)
        || email.contains(['<', '>'])
    {
        return Err(ApiError::InvalidEmail);
    }
    if !(8..=128).contains(&input.password.chars().count()) {
        return Err(ApiError::InvalidPasswordLength);
    }
    if crate::mail::settings::load_active(&state).await?.is_none() {
        return Err(ApiError::EmailNotConfigured);
    }
    verify_register_code(&state, &email, &input.code).await?;
    let hash = password::hash(input.password).await?;
    let result = sqlx::query(
        "WITH new_user AS (
        INSERT INTO users (email, password_hash) VALUES ($1, $2)
        ON CONFLICT (lower(email)) DO NOTHING RETURNING id
    ) INSERT INTO wallets (user_id, kind) SELECT id, 'consumer' FROM new_user",
    )
    .bind(&email)
    .bind(hash)
    .execute(&state.db)
    .await
    .map_err(internal("create user"))?;
    if result.rows_affected() != 1 {
        return Err(ApiError::EmailTaken);
    }
    Ok(ApiResponse::created(Registered { email }))
}
