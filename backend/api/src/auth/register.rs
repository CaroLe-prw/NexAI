use axum::{Json, extract::State, extract::rejection::JsonRejection};
use serde::{Deserialize, Serialize};

use super::{email::verify_register_code, password};
use crate::{
    finance::referral,
    language::Language,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

#[derive(Deserialize)]
pub struct Registration {
    email: String,
    password: String,
    code: String,
    #[serde(default)]
    invite_code: Option<String>,
    #[serde(default)]
    language: Option<String>,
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
    password::validate(&input.password)?;
    if crate::mail::settings::load_active(&state).await?.is_none() {
        return Err(ApiError::EmailNotConfigured);
    }
    let inviter_id = referral::resolve_inviter(&state.db, input.invite_code.as_deref()).await?;
    verify_register_code(&state, &email, &input.code).await?;
    let hash = password::hash(input.password).await?;
    let language = input.language.as_deref().and_then(Language::parse);
    let result = sqlx::query(
        "WITH new_user AS (
        INSERT INTO users (email, password_hash, language) VALUES ($1, $2, $4)
        ON CONFLICT (lower(email)) DO NOTHING RETURNING id
    ), new_referral AS (
        INSERT INTO referrals (invitee_id, inviter_id)
        SELECT id, $3 FROM new_user WHERE $3::uuid IS NOT NULL
    ) INSERT INTO wallets (user_id, kind) SELECT id, 'consumer' FROM new_user",
    )
    .bind(&email)
    .bind(hash)
    .bind(inviter_id)
    .bind(language.map(Language::as_str))
    .execute(&state.db)
    .await
    .map_err(internal("create user"))?;
    if result.rows_affected() != 1 {
        return Err(ApiError::EmailTaken);
    }
    Ok(ApiResponse::created(Registered { email }))
}
