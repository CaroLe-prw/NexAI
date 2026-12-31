use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
};
use serde::{Deserialize, Serialize};
use sqlx::PgConnection;
use uuid::Uuid;

use super::{MODULES, lock_grants};
use crate::{
    auth::{change_password::confirm_password, middleware::CurrentUser, session},
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const DEFAULT_PAGE_SIZE: i64 = 20;
const MAX_PAGE_SIZE: i64 = 100;

macro_rules! select_admins {
    ($tail:literal) => {
        concat!(
            "SELECT g.user_id, u.email, u.display_name, u.status, g.is_super, g.modules,
                    b.email AS granted_by_email, g.user_id = $1 AS is_self,
                    (EXTRACT(EPOCH FROM g.created_at) * 1000)::bigint AS created_at_ms,
                    (EXTRACT(EPOCH FROM g.updated_at) * 1000)::bigint AS updated_at_ms,
                    (EXTRACT(EPOCH FROM u.last_login_at) * 1000)::bigint AS last_login_at_ms
             FROM admin_grants g
             JOIN users u ON u.id = g.user_id
             LEFT JOIN users b ON b.id = g.granted_by ",
            $tail
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct AdminView {
    user_id: Uuid,
    email: String,
    display_name: Option<String>,
    status: String,
    is_super: bool,
    modules: Vec<String>,
    granted_by_email: Option<String>,
    is_self: bool,
    created_at_ms: i64,
    updated_at_ms: i64,
    last_login_at_ms: Option<i64>,
}

#[derive(Serialize)]
pub struct AdminList {
    items: Vec<AdminView>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct GrantLog {
    id: i64,
    operator_email: String,
    target_email: String,
    action: String,
    is_super: bool,
    modules: Vec<String>,
    created_at_ms: i64,
}

#[derive(Serialize)]
pub struct GrantLogPage {
    items: Vec<GrantLog>,
    total: i64,
}

#[derive(Serialize)]
pub struct RevokedAdmin {
    user_id: Uuid,
}

#[derive(Deserialize)]
pub struct GrantInput {
    is_super: bool,
    #[serde(default)]
    modules: Vec<String>,
    password: String,
}

#[derive(Deserialize)]
pub struct RevokeInput {
    password: String,
}

#[derive(Deserialize)]
pub struct LogParams {
    page: Option<i64>,
    limit: Option<i64>,
}

pub async fn list(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<AdminList>, ApiError> {
    let items: Vec<AdminView> = sqlx::query_as(select_admins!(
        "ORDER BY g.is_super DESC, g.created_at, g.user_id"
    ))
    .bind(current.user_id)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admins"))?;
    Ok(ApiResponse::ok(AdminList { items }))
}

pub async fn logs(
    State(state): State<AppState>,
    params: Result<Query<LogParams>, QueryRejection>,
) -> Result<ApiResponse<GrantLogPage>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let limit = params.limit.unwrap_or(DEFAULT_PAGE_SIZE);
    if !(1..=MAX_PAGE_SIZE).contains(&limit) {
        return Err(ApiError::BadRequest);
    }
    let offset = crate::paging::offset(params.page, limit)?;
    let total: i64 = sqlx::query_scalar("SELECT count(*) FROM admin_grant_logs")
        .fetch_one(&state.db)
        .await
        .map_err(internal("count admin grant logs"))?;
    let items: Vec<GrantLog> = sqlx::query_as(
        "SELECT id, operator_email, target_email, action, is_super, modules,
                (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at_ms
         FROM admin_grant_logs ORDER BY id DESC LIMIT $1 OFFSET $2",
    )
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admin grant logs"))?;
    Ok(ApiResponse::ok(GrantLogPage { items, total }))
}

pub async fn save(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(target_id): Path<Uuid>,
    payload: Result<Json<GrantInput>, JsonRejection>,
) -> Result<ApiResponse<AdminView>, ApiError> {
    let Json(input) = payload?;
    if target_id == current.user_id {
        return Err(ApiError::UserSelfModification);
    }
    let modules = validate_modules(input.is_super, &input.modules)?;
    confirm_password(&state, current.user_id, input.password).await?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin admin grant"))?;
    lock_grants(&mut tx, current.user_id).await?;
    let status: Option<String> =
        sqlx::query_scalar("SELECT status FROM users WHERE id = $1 FOR UPDATE")
            .bind(target_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(internal("lock admin target"))?;
    match status.as_deref() {
        None => return Err(ApiError::UserNotFound),
        Some("active") => {}
        Some(_) => return Err(ApiError::AccountDisabled),
    }
    let existed: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM admin_grants WHERE user_id = $1)")
            .bind(target_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(internal("check admin grant"))?;
    sqlx::query("UPDATE users SET role = 'admin' WHERE id = $1")
        .bind(target_id)
        .execute(&mut *tx)
        .await
        .map_err(internal("set admin role"))?;
    sqlx::query(
        "INSERT INTO admin_grants (user_id, is_super, modules, granted_by)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE
         SET is_super = EXCLUDED.is_super, modules = EXCLUDED.modules,
             granted_by = EXCLUDED.granted_by",
    )
    .bind(target_id)
    .bind(input.is_super)
    .bind(&modules)
    .bind(current.user_id)
    .execute(&mut *tx)
    .await
    .map_err(internal("save admin grant"))?;
    let action = if existed { "updated" } else { "granted" };
    log_change(&mut tx, current.user_id, target_id, action).await?;
    let view = fetch(&mut tx, current.user_id, target_id).await?;
    session::revoke_share(&state.redis, target_id).await?;
    tx.commit().await.map_err(internal("commit admin grant"))?;
    tracing::info!(operator = %current.user_id, %target_id, action, is_super = input.is_super, ?modules, "admin grant saved");
    Ok(ApiResponse::ok(view))
}

pub async fn revoke(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(target_id): Path<Uuid>,
    payload: Result<Json<RevokeInput>, JsonRejection>,
) -> Result<ApiResponse<RevokedAdmin>, ApiError> {
    let Json(input) = payload?;
    if target_id == current.user_id {
        return Err(ApiError::UserSelfModification);
    }
    confirm_password(&state, current.user_id, input.password).await?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin admin revoke"))?;
    lock_grants(&mut tx, current.user_id).await?;
    fetch(&mut tx, current.user_id, target_id).await?;
    log_change(&mut tx, current.user_id, target_id, "revoked").await?;
    sqlx::query("DELETE FROM admin_grants WHERE user_id = $1")
        .bind(target_id)
        .execute(&mut *tx)
        .await
        .map_err(internal("delete admin grant"))?;
    sqlx::query("UPDATE users SET role = 'user' WHERE id = $1")
        .bind(target_id)
        .execute(&mut *tx)
        .await
        .map_err(internal("clear admin role"))?;
    session::revoke_share(&state.redis, target_id).await?;
    tx.commit().await.map_err(internal("commit admin revoke"))?;
    tracing::info!(operator = %current.user_id, %target_id, "admin grant revoked");
    Ok(ApiResponse::ok(RevokedAdmin { user_id: target_id }))
}

async fn fetch(
    conn: &mut PgConnection,
    viewer_id: Uuid,
    target_id: Uuid,
) -> Result<AdminView, ApiError> {
    let view: Option<AdminView> = sqlx::query_as(select_admins!("WHERE g.user_id = $2"))
        .bind(viewer_id)
        .bind(target_id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(internal("fetch admin grant"))?;
    view.ok_or(ApiError::AdminNotFound)
}

async fn log_change(
    conn: &mut PgConnection,
    operator_id: Uuid,
    target_id: Uuid,
    action: &'static str,
) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO admin_grant_logs (operator_id, operator_email, target_id, target_email,
            action, is_super, modules)
         SELECT o.id, o.email, t.id, t.email, $3, g.is_super, g.modules
         FROM admin_grants g
         JOIN users t ON t.id = g.user_id
         JOIN users o ON o.id = $1
         WHERE g.user_id = $2",
    )
    .bind(operator_id)
    .bind(target_id)
    .bind(action)
    .execute(&mut *conn)
    .await
    .map_err(internal("log admin grant change"))?;
    Ok(())
}

fn validate_modules(is_super: bool, raw: &[String]) -> Result<Vec<&'static str>, ApiError> {
    if is_super {
        return Ok(Vec::new());
    }
    if raw.is_empty() || raw.iter().any(|m| !MODULES.contains(&m.as_str())) {
        return Err(ApiError::AdminGrantInvalid);
    }
    Ok(MODULES
        .into_iter()
        .filter(|module| raw.iter().any(|m| m == module))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modules_are_known_unique_and_required() {
        let raw = |items: &[&str]| items.iter().map(|m| (*m).to_owned()).collect::<Vec<_>>();
        assert_eq!(
            validate_modules(false, &raw(&["users", "models", "users"])),
            Ok(vec!["models", "users"])
        );
        assert_eq!(validate_modules(true, &raw(&["users"])), Ok(Vec::new()));
        assert_eq!(
            validate_modules(false, &[]),
            Err(ApiError::AdminGrantInvalid)
        );
        assert_eq!(
            validate_modules(false, &raw(&["users", "admins"])),
            Err(ApiError::AdminGrantInvalid)
        );
    }
}
