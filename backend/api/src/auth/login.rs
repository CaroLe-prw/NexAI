use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::HeaderMap,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{
    admin::{self, AdminAccess},
    middleware::CurrentUser,
    password,
    session::{self, SESSION_TTL_SECS},
};
use crate::{
    response::{ApiError, ApiResponse, internal},
    secure::limit,
    state::AppState,
};

#[derive(Deserialize)]
pub struct Credentials {
    email: String,
    password: String,
}

#[derive(Serialize)]
pub struct UserView {
    id: Uuid,
    email: String,
    display_name: Option<String>,
    role: String,
    language: Option<String>,
    read_only: bool,
    admin: Option<AdminAccess>,
}

#[derive(Serialize)]
pub struct LoginResult {
    token: String,
    expires_in: u64,
    user: UserView,
}

#[derive(sqlx::FromRow)]
struct UserRow {
    id: Uuid,
    email: String,
    password_hash: Option<String>,
    display_name: Option<String>,
    role: String,
    status: String,
    language: Option<String>,
}

impl UserView {
    async fn build(state: &AppState, row: UserRow, read_only: bool) -> Result<Self, ApiError> {
        Ok(Self {
            admin: admin::load(&state.db, row.id).await?,
            id: row.id,
            email: row.email,
            display_name: row.display_name,
            role: row.role,
            language: row.language,
            read_only,
        })
    }
}

pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    payload: Result<Json<Credentials>, JsonRejection>,
) -> Result<ApiResponse<LoginResult>, ApiError> {
    let Json(input) = payload?;
    let email = input.email.trim().to_ascii_lowercase();
    if email.is_empty()
        || email.len() > 254
        || input.password.is_empty()
        || input.password.chars().count() > 128
    {
        return Err(ApiError::InvalidCredentials);
    }
    let ip = limit::client_ip(&headers);
    limit::login_allowed(&state, &email, ip).await?;

    let row: Option<UserRow> = sqlx::query_as(
        "SELECT id, email, password_hash, display_name, role, status, language FROM users WHERE lower(email) = $1",
    )
    .bind(&email)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("load user for login"))?;

    let stored_hash = row.as_ref().and_then(|row| row.password_hash.clone());
    let matched = password::verify(input.password, stored_hash).await?;
    let Some(user) = row.filter(|_| matched) else {
        limit::login_failed(&state, &email, ip).await;
        return Err(ApiError::InvalidCredentials);
    };
    limit::login_succeeded(&state, &email, ip).await;
    if user.status != "active" {
        return Err(ApiError::AccountDisabled);
    }

    let token = session::create(&state.redis, user.id, &user.role).await?;
    if let Err(error) = sqlx::query("UPDATE users SET last_login_at = now() WHERE id = $1")
        .bind(user.id)
        .execute(&state.db)
        .await
    {
        tracing::warn!(%error, user_id = %user.id, "failed to update last_login_at");
    }

    Ok(ApiResponse::ok(LoginResult {
        token,
        expires_in: SESSION_TTL_SECS,
        user: UserView::build(&state, user, false).await?,
    }))
}

pub(crate) async fn establish_session(
    state: &AppState,
    user_id: Uuid,
) -> Result<LoginResult, ApiError> {
    let row: Option<UserRow> = sqlx::query_as(
        "SELECT id, email, password_hash, display_name, role, status, language FROM users WHERE id = $1",
    )
    .bind(user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("load user for session"))?;
    let user = row.ok_or(ApiError::Unauthorized)?;
    if user.status != "active" {
        return Err(ApiError::AccountDisabled);
    }
    let token = session::create(&state.redis, user.id, &user.role).await?;
    if let Err(error) = sqlx::query("UPDATE users SET last_login_at = now() WHERE id = $1")
        .bind(user.id)
        .execute(&state.db)
        .await
    {
        tracing::warn!(%error, user_id = %user.id, "failed to update last_login_at");
    }
    Ok(LoginResult {
        token,
        expires_in: SESSION_TTL_SECS,
        user: UserView::build(state, user, false).await?,
    })
}

pub async fn logout(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<()>, ApiError> {
    session::revoke(&state.redis, &current.token, current.user_id).await?;
    Ok(ApiResponse::ok(()))
}

pub async fn me(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<UserView>, ApiError> {
    let row: Option<UserRow> = sqlx::query_as(
        "SELECT id, email, password_hash, display_name, role, status, language FROM users WHERE id = $1",
    )
    .bind(current.user_id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("load current user"))?;
    match row {
        Some(user) if user.status == "active" => Ok(ApiResponse::ok(
            UserView::build(&state, user, current.read_only).await?,
        )),
        _ => {
            session::revoke(&state.redis, &current.token, current.user_id).await?;
            Err(ApiError::Unauthorized)
        }
    }
}
