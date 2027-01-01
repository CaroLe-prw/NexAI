use std::collections::HashSet;

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
};
use common::PgPool;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_MENUS: usize = 20;
const MAX_NAME_CHARS: usize = 20;
const MAX_URL_LEN: usize = 500;
const MAX_ICON_BYTES: usize = 20 * 1024;
const MENUS_LOCK: i64 = 7_301_002;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum Audience {
    All,
    Merchant,
    Admin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum OpenMode {
    Embed,
    Window,
}

impl Audience {
    fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Merchant => "merchant",
            Self::Admin => "admin",
        }
    }
}

impl OpenMode {
    fn as_str(self) -> &'static str {
        match self {
            Self::Embed => "embed",
            Self::Window => "window",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, sqlx::FromRow)]
pub struct CustomMenu {
    id: Uuid,
    name: String,
    url: String,
    audience: Audience,
    open_mode: OpenMode,
    hide_open_button: bool,
    icon_svg: Option<String>,
}

#[derive(Serialize)]
pub struct MenuList {
    items: Vec<CustomMenu>,
    redeem_shop_url: Option<String>,
}

#[derive(Deserialize)]
pub struct MenuInput {
    #[serde(default)]
    id: Option<Uuid>,
    name: String,
    url: String,
    audience: Audience,
    open_mode: OpenMode,
    #[serde(default)]
    hide_open_button: bool,
    #[serde(default)]
    icon_svg: Option<String>,
}

#[derive(Deserialize)]
pub struct MenusInput {
    items: Vec<MenuInput>,
    #[serde(default)]
    redeem_shop_url: Option<String>,
}

pub async fn visible(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<MenuList>, ApiError> {
    let items: Vec<CustomMenu> = sqlx::query_as(
        "SELECT id, name, url, audience, open_mode, hide_open_button, icon_svg
         FROM custom_menus
         WHERE audience = 'all'
            OR (audience = 'merchant' AND EXISTS (
                SELECT 1 FROM merchants
                WHERE owner_user_id = $1 AND status IN ('approved', 'suspended')))
            OR (audience = 'admin' AND EXISTS (
                SELECT 1 FROM admin_grants g JOIN users u ON u.id = g.user_id
                WHERE g.user_id = $1 AND u.role = 'admin'))
         ORDER BY position",
    )
    .bind(current.user_id)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list visible menus"))?;
    Ok(ApiResponse::ok(MenuList {
        items,
        redeem_shop_url: load_shop_url(&state.db).await?,
    }))
}

pub async fn admin_list(State(state): State<AppState>) -> Result<ApiResponse<MenuList>, ApiError> {
    let items: Vec<CustomMenu> = sqlx::query_as(
        "SELECT id, name, url, audience, open_mode, hide_open_button, icon_svg
         FROM custom_menus ORDER BY position",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("list custom menus"))?;
    Ok(ApiResponse::ok(MenuList {
        items,
        redeem_shop_url: load_shop_url(&state.db).await?,
    }))
}

pub async fn admin_replace(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<MenusInput>, JsonRejection>,
) -> Result<ApiResponse<MenuList>, ApiError> {
    let Json(input) = payload?;
    let items = validate(input.items)?;
    let redeem_shop_url = match non_blank(input.redeem_shop_url) {
        Some(raw) => Some(normalize_url(&raw).ok_or(ApiError::CustomMenuInvalid)?),
        None => None,
    };
    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin replace custom menus"))?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(MENUS_LOCK)
        .execute(&mut *tx)
        .await
        .map_err(internal("lock custom menus"))?;
    sqlx::query("DELETE FROM custom_menus")
        .execute(&mut *tx)
        .await
        .map_err(internal("clear custom menus"))?;
    for (position, item) in (0i16..).zip(&items) {
        sqlx::query(
            "INSERT INTO custom_menus
                (id, position, name, url, audience, open_mode, hide_open_button, icon_svg)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        )
        .bind(item.id)
        .bind(position)
        .bind(&item.name)
        .bind(&item.url)
        .bind(item.audience.as_str())
        .bind(item.open_mode.as_str())
        .bind(item.hide_open_button)
        .bind(&item.icon_svg)
        .execute(&mut *tx)
        .await
        .map_err(internal("insert custom menu"))?;
    }
    sqlx::query("UPDATE platform_settings SET redeem_shop_url = $1, updated_by = $2")
        .bind(&redeem_shop_url)
        .bind(current.user_id)
        .execute(&mut *tx)
        .await
        .map_err(internal("update redeem shop url"))?;
    tx.commit()
        .await
        .map_err(internal("commit replace custom menus"))?;
    tracing::info!(operator = %current.user_id, count = items.len(), "custom menus updated");
    Ok(ApiResponse::ok(MenuList {
        items,
        redeem_shop_url,
    }))
}

async fn load_shop_url(db: &PgPool) -> Result<Option<String>, ApiError> {
    sqlx::query_scalar("SELECT redeem_shop_url FROM platform_settings")
        .fetch_one(db)
        .await
        .map_err(internal("load redeem shop url"))
}

fn validate(items: Vec<MenuInput>) -> Result<Vec<CustomMenu>, ApiError> {
    if items.len() > MAX_MENUS {
        return Err(ApiError::CustomMenuInvalid);
    }
    let mut ids = HashSet::new();
    items
        .into_iter()
        .map(|item| {
            let id = item.id.unwrap_or_else(Uuid::new_v4);
            let name = item.name.trim();
            let url = normalize_url(&item.url).ok_or(ApiError::CustomMenuInvalid)?;
            let icon_svg = non_blank(item.icon_svg);
            let valid = ids.insert(id)
                && (1..=MAX_NAME_CHARS).contains(&name.chars().count())
                && !name.chars().any(char::is_control)
                && icon_svg.as_deref().is_none_or(is_svg);
            valid
                .then(|| CustomMenu {
                    id,
                    name: name.to_owned(),
                    url,
                    audience: item.audience,
                    open_mode: item.open_mode,
                    hide_open_button: item.hide_open_button && item.open_mode == OpenMode::Embed,
                    icon_svg,
                })
                .ok_or(ApiError::CustomMenuInvalid)
        })
        .collect()
}

fn normalize_url(raw: &str) -> Option<String> {
    let url = Url::parse(raw.trim()).ok()?;
    let valid = url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.as_str().len() <= MAX_URL_LEN;
    valid.then(|| url.to_string())
}

fn is_svg(icon: &str) -> bool {
    icon.len() <= MAX_ICON_BYTES
        && !icon.contains('\0')
        && (icon.starts_with("<svg") || icon.starts_with("<?xml") || icon.starts_with("<!--"))
        && icon.contains("<svg")
        && icon.ends_with("</svg>")
}

fn non_blank(raw: Option<String>) -> Option<String> {
    raw.map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn menu(name: &str, url: &str) -> MenuInput {
        MenuInput {
            id: None,
            name: name.into(),
            url: url.into(),
            audience: Audience::All,
            open_mode: OpenMode::Embed,
            hide_open_button: true,
            icon_svg: None,
        }
    }

    #[test]
    fn menus_are_normalized() {
        let id = Uuid::from_u128(7);
        let mut window = menu("店铺", "https://catfk.com/shop/A?x=1#top");
        window.id = Some(id);
        window.open_mode = OpenMode::Window;
        window.icon_svg = Some(" <svg viewBox='0 0 1 1'></svg>\n".into());
        let items = validate(vec![menu(" 生图中心 ", " https://image.viapi.cc "), window]).unwrap();
        assert_eq!(items[0].name, "生图中心");
        assert_eq!(items[0].url, "https://image.viapi.cc/");
        assert!(items[0].hide_open_button);
        assert_eq!(items[1].id, id);
        assert_eq!(items[1].url, "https://catfk.com/shop/A?x=1#top");
        assert!(!items[1].hide_open_button);
        assert_eq!(
            items[1].icon_svg.as_deref(),
            Some("<svg viewBox='0 0 1 1'></svg>")
        );
    }

    #[test]
    fn invalid_menus_are_rejected() {
        let with_icon = |icon: String| MenuInput {
            icon_svg: Some(icon),
            ..menu("a", "https://a.com")
        };
        let with_id = || MenuInput {
            id: Some(Uuid::nil()),
            ..menu("a", "https://a.com")
        };
        for bad in [
            vec![menu(" ", "https://a.com")],
            vec![menu(&"名".repeat(21), "https://a.com")],
            vec![menu("a", "http://a.com")],
            vec![menu("a", "javascript:alert(1)")],
            vec![menu("a", "https://u:p@a.com")],
            vec![menu("a", &format!("https://a.com/{}", "a".repeat(500)))],
            vec![with_icon("<html></html>".into())],
            vec![with_icon(format!("<svg>{}</svg>", "a".repeat(20 * 1024)))],
            vec![with_id(), with_id()],
            (0..21).map(|_| menu("a", "https://a.com")).collect(),
        ] {
            assert_eq!(validate(bad), Err(ApiError::CustomMenuInvalid));
        }
    }
}
