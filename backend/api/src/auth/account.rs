use std::collections::BTreeMap;

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
};
use common::PgPool;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{admin, middleware::CurrentUser, oauth};
use crate::{
    language::Language,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_DISPLAY_NAME_CHARS: usize = 50;

#[derive(sqlx::FromRow)]
struct AccountRow {
    id: Uuid,
    email: String,
    display_name: Option<String>,
    role: String,
    has_password: bool,
    created_at_ms: i64,
    last_login_at_ms: Option<i64>,
}

#[derive(sqlx::FromRow)]
struct LinkRow {
    provider: String,
    enabled: bool,
    id: Option<Uuid>,
    account_name: Option<String>,
    created_at_ms: Option<i64>,
}

#[derive(Serialize)]
pub struct LinkedAccount {
    id: Uuid,
    account_name: Option<String>,
    created_at_ms: i64,
}

#[derive(Serialize)]
pub struct LoginMethod {
    provider: String,
    name: &'static str,
    enabled: bool,
    accounts: Vec<LinkedAccount>,
}

#[derive(Serialize)]
pub struct AccountView {
    id: Uuid,
    email: String,
    display_name: Option<String>,
    role: String,
    is_super_admin: bool,
    has_password: bool,
    created_at_ms: i64,
    last_login_at_ms: Option<i64>,
    login_methods: Vec<LoginMethod>,
}

#[derive(Deserialize)]
pub struct AccountInput {
    #[serde(default)]
    display_name: Option<String>,
}

pub async fn get(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<AccountView>, ApiError> {
    Ok(ApiResponse::ok(load(&state.db, current.user_id).await?))
}

pub async fn update(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<AccountInput>, JsonRejection>,
) -> Result<ApiResponse<AccountView>, ApiError> {
    let Json(input) = payload?;
    let display_name = validate_display_name(input.display_name.as_deref())?;
    sqlx::query("UPDATE users SET display_name = $2 WHERE id = $1 AND status = 'active'")
        .bind(current.user_id)
        .bind(display_name)
        .execute(&state.db)
        .await
        .map_err(internal("update display name"))?;
    Ok(ApiResponse::ok(load(&state.db, current.user_id).await?))
}

#[derive(Deserialize)]
pub struct LanguageInput {
    language: String,
}

pub async fn set_language(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<LanguageInput>, JsonRejection>,
) -> Result<ApiResponse<()>, ApiError> {
    let Json(input) = payload?;
    let language = Language::parse(&input.language).ok_or(ApiError::BadRequest)?;
    sqlx::query("UPDATE users SET language = $2 WHERE id = $1 AND status = 'active'")
        .bind(current.user_id)
        .bind(language.as_str())
        .execute(&state.db)
        .await
        .map_err(internal("update user language"))?;
    Ok(ApiResponse::ok(()))
}

async fn load(db: &PgPool, user_id: Uuid) -> Result<AccountView, ApiError> {
    let row: AccountRow = sqlx::query_as(
        "SELECT id, email, display_name, role, password_hash IS NOT NULL AS has_password,
                (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM last_login_at) * 1000)::bigint AS last_login_at_ms
         FROM users WHERE id = $1 AND status = 'active'",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await
    .map_err(internal("load account"))?
    .ok_or(ApiError::Unauthorized)?;
    let links: Vec<LinkRow> = sqlx::query_as(
        "SELECT p.provider, p.enabled, a.id, a.account_name,
                (EXTRACT(EPOCH FROM a.created_at) * 1000)::bigint AS created_at_ms
         FROM oauth_providers p
         LEFT JOIN oauth_accounts a ON a.provider = p.provider AND a.user_id = $1
         ORDER BY p.provider, a.created_at",
    )
    .bind(user_id)
    .fetch_all(db)
    .await
    .map_err(internal("load linked accounts"))?;
    Ok(AccountView {
        id: row.id,
        email: row.email,
        display_name: row.display_name,
        role: row.role,
        is_super_admin: admin::load(db, row.id)
            .await?
            .is_some_and(|access| access.is_super),
        has_password: row.has_password,
        created_at_ms: row.created_at_ms,
        last_login_at_ms: row.last_login_at_ms,
        login_methods: login_methods(links),
    })
}

fn login_methods(links: Vec<LinkRow>) -> Vec<LoginMethod> {
    let mut methods: BTreeMap<String, LoginMethod> = BTreeMap::new();
    for link in links {
        let Some(name) = oauth::provider_name(&link.provider) else {
            continue;
        };
        let method = methods
            .entry(link.provider.clone())
            .or_insert_with(|| LoginMethod {
                provider: link.provider,
                name,
                enabled: link.enabled,
                accounts: Vec::new(),
            });
        if let (Some(id), Some(created_at_ms)) = (link.id, link.created_at_ms) {
            method.accounts.push(LinkedAccount {
                id,
                account_name: link.account_name,
                created_at_ms,
            });
        }
    }
    methods
        .into_values()
        .filter(|method| method.enabled || !method.accounts.is_empty())
        .collect()
}

fn validate_display_name(raw: Option<&str>) -> Result<Option<&str>, ApiError> {
    let Some(name) = raw.map(str::trim).filter(|name| !name.is_empty()) else {
        return Ok(None);
    };
    if name.chars().count() > MAX_DISPLAY_NAME_CHARS || name.chars().any(char::is_control) {
        return Err(ApiError::DisplayNameInvalid);
    }
    Ok(Some(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_name_is_trimmed_and_bounded() {
        assert_eq!(validate_display_name(None), Ok(None));
        assert_eq!(validate_display_name(Some("  ")), Ok(None));
        assert_eq!(validate_display_name(Some(" 小明 ")), Ok(Some("小明")));
        let longest = "名".repeat(MAX_DISPLAY_NAME_CHARS);
        assert_eq!(validate_display_name(Some(&longest)), Ok(Some(&*longest)));
        for bad in ["名".repeat(MAX_DISPLAY_NAME_CHARS + 1), "a\nb".to_owned()] {
            assert_eq!(
                validate_display_name(Some(&bad)),
                Err(ApiError::DisplayNameInvalid)
            );
        }
    }

    #[test]
    fn disabled_providers_are_listed_only_when_linked() {
        let link = |provider: &str, enabled, linked: bool| LinkRow {
            provider: provider.into(),
            enabled,
            id: linked.then(Uuid::nil),
            account_name: None,
            created_at_ms: linked.then_some(1),
        };
        let shown = |links| -> Vec<(String, usize)> {
            login_methods(links)
                .into_iter()
                .map(|m| (m.provider, m.accounts.len()))
                .collect()
        };
        assert_eq!(
            shown(vec![
                link("github", true, false),
                link("google", false, false)
            ]),
            [("github".to_owned(), 0)]
        );
        assert_eq!(
            shown(vec![
                link("google", false, true),
                link("google", false, true)
            ]),
            [("google".to_owned(), 2)]
        );
    }
}
