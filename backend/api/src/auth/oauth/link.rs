use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use common::{PgPool, redis};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{ExchangeInput, Identity, Intent, Provider, authorize_url, is_well_formed};
use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

#[derive(Serialize, Deserialize)]
pub(super) struct PendingLink {
    user_id: Uuid,
    provider: String,
    provider_user_id: String,
    account_name: Option<String>,
}

impl PendingLink {
    pub(super) fn new(user_id: Uuid, provider: Provider, identity: Identity) -> Self {
        Self {
            user_id,
            provider: provider.key().to_owned(),
            provider_user_id: identity.id,
            account_name: identity.account_name,
        }
    }
}

#[derive(Serialize)]
pub struct LinkStart {
    url: String,
}

#[derive(Serialize)]
pub struct LinkedView {
    provider_name: &'static str,
}

pub async fn start(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(provider): Path<String>,
) -> Result<ApiResponse<LinkStart>, ApiError> {
    let provider = Provider::parse(&provider).ok_or(ApiError::OAuthProviderNotFound)?;
    let url = authorize_url(&state, provider, Intent::Link(current.user_id)).await?;
    Ok(ApiResponse::ok(LinkStart { url: url.into() }))
}

pub async fn confirm(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<ExchangeInput>, JsonRejection>,
) -> Result<ApiResponse<LinkedView>, ApiError> {
    let Json(input) = payload?;
    let ticket = input.ticket.trim();
    if !is_well_formed(ticket) {
        return Err(ApiError::OAuthLinkExpired);
    }
    let mut conn = state.redis.get().await.map_err(internal("redis pool"))?;
    let raw: Option<String> = redis::cmd("GETDEL")
        .arg(link_key(ticket))
        .query_async(&mut conn)
        .await
        .map_err(internal("consume oauth link"))?;
    drop(conn);
    let link: PendingLink = raw
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .ok_or(ApiError::OAuthLinkExpired)?;
    let provider = Provider::parse(&link.provider).ok_or(ApiError::OAuthLinkExpired)?;
    if link.user_id != current.user_id {
        tracing::warn!(user_id = %current.user_id, "oauth link rejected: started by another user");
        return Err(ApiError::OAuthLinkExpired);
    }
    insert(&state.db, &link).await?;
    tracing::info!(provider = provider.key(), user_id = %current.user_id, "oauth account linked");
    Ok(ApiResponse::ok(LinkedView {
        provider_name: provider.name(),
    }))
}

async fn insert(db: &PgPool, link: &PendingLink) -> Result<(), ApiError> {
    let mut tx = db.begin().await.map_err(internal("begin oauth link"))?;
    lock_user(&mut tx, link.user_id).await?;
    let owner: Option<Uuid> = sqlx::query_scalar(
        "SELECT user_id FROM oauth_accounts WHERE provider = $1 AND provider_user_id = $2",
    )
    .bind(&link.provider)
    .bind(&link.provider_user_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("load oauth owner"))?;
    match owner {
        Some(owner) if owner == link.user_id => return Ok(()),
        Some(_) => return Err(ApiError::OAuthLinkTaken),
        None => {}
    }
    let has_provider: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM oauth_accounts WHERE user_id = $1 AND provider = $2)",
    )
    .bind(link.user_id)
    .bind(&link.provider)
    .fetch_one(&mut *tx)
    .await
    .map_err(internal("check linked provider"))?;
    if has_provider {
        return Err(ApiError::OAuthLinkExists);
    }
    let inserted = sqlx::query(
        "INSERT INTO oauth_accounts (user_id, provider, provider_user_id, account_name)
         VALUES ($1, $2, $3, $4) ON CONFLICT (provider, provider_user_id) DO NOTHING",
    )
    .bind(link.user_id)
    .bind(&link.provider)
    .bind(&link.provider_user_id)
    .bind(link.account_name.as_deref())
    .execute(&mut *tx)
    .await
    .map_err(internal("insert oauth link"))?;
    if inserted.rows_affected() != 1 {
        return Err(ApiError::OAuthLinkTaken);
    }
    tx.commit().await.map_err(internal("commit oauth link"))
}

pub async fn unlink(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<()>, ApiError> {
    let id = Uuid::parse_str(&id).map_err(|_| ApiError::OAuthLinkNotFound)?;
    remove(&state.db, current.user_id, id).await?;
    tracing::info!(user_id = %current.user_id, "oauth account unlinked");
    Ok(ApiResponse::ok(()))
}

async fn remove(db: &PgPool, user_id: Uuid, id: Uuid) -> Result<(), ApiError> {
    let mut tx = db.begin().await.map_err(internal("begin oauth unlink"))?;
    let has_password = lock_user(&mut tx, user_id).await?;
    let deleted = sqlx::query("DELETE FROM oauth_accounts WHERE id = $1 AND user_id = $2")
        .bind(id)
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(internal("delete oauth link"))?;
    if deleted.rows_affected() != 1 {
        return Err(ApiError::OAuthLinkNotFound);
    }
    let has_other: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM oauth_accounts WHERE user_id = $1)")
            .bind(user_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(internal("count oauth links"))?;
    if !has_password && !has_other {
        return Err(ApiError::OAuthLastLogin);
    }
    tx.commit().await.map_err(internal("commit oauth unlink"))
}

async fn lock_user(conn: &mut sqlx::PgConnection, user_id: Uuid) -> Result<bool, ApiError> {
    sqlx::query_scalar(
        "SELECT password_hash IS NOT NULL FROM users
         WHERE id = $1 AND status = 'active' FOR UPDATE",
    )
    .bind(user_id)
    .fetch_optional(conn)
    .await
    .map_err(internal("lock user for oauth"))?
    .ok_or(ApiError::Unauthorized)
}

pub(super) fn link_key(token: &str) -> String {
    format!("oauth:link:{token}")
}
