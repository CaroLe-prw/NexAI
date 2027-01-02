pub mod grants;

use axum::{
    extract::{FromRequestParts, MatchedPath, Request, State},
    http::{Method, request::Parts},
    middleware::Next,
    response::Response,
};
use common::PgPool;
use serde::Serialize;
use sqlx::PgConnection;
use uuid::Uuid;

use super::middleware::CurrentUser;
use crate::{
    response::{ApiError, internal},
    state::AppState,
};

const OVERVIEW: &str = "overview";
const MODELS: &str = "models";
const MERCHANTS: &str = "merchants";
const QUALITY: &str = "quality";
const USERS: &str = "users";
const FINANCE: &str = "finance";
const NOTICES: &str = "notices";
const SETTINGS: &str = "settings";
const LOGS: &str = "logs";
const MODULES: [&str; 9] = [
    OVERVIEW, MODELS, MERCHANTS, QUALITY, USERS, FINANCE, NOTICES, SETTINGS, LOGS,
];
const PREFIX: &str = "/api/admin/";
const GRANT_LOCK: i64 = 0x6e65_7861_6164_6d69;

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
pub struct AdminAccess {
    pub is_super: bool,
    pub modules: Vec<String>,
}

impl AdminAccess {
    fn allows(&self, method: &Method, path: &str) -> bool {
        self.is_super
            || allowed_modules(method, path)
                .iter()
                .any(|module| self.modules.iter().any(|own| own == module))
    }
}

pub async fn load(db: &PgPool, user_id: Uuid) -> Result<Option<AdminAccess>, ApiError> {
    sqlx::query_as(
        "SELECT g.is_super, g.modules FROM admin_grants g JOIN users u ON u.id = g.user_id
         WHERE g.user_id = $1 AND u.role = 'admin' AND u.status = 'active'",
    )
    .bind(user_id)
    .fetch_optional(db)
    .await
    .map_err(internal("load admin access"))
}

pub async fn require_admin(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let user_id = request
        .extensions()
        .get::<CurrentUser>()
        .ok_or(ApiError::Unauthorized)?
        .user_id;
    let access = load(&state.db, user_id).await?.ok_or(ApiError::Forbidden)?;
    let allowed = request
        .extensions()
        .get::<MatchedPath>()
        .is_some_and(|path| access.allows(request.method(), path.as_str()));
    if !allowed {
        return Err(ApiError::Forbidden);
    }
    request.extensions_mut().insert(access);
    Ok(next.run(request).await)
}

impl<S: Send + Sync> FromRequestParts<S> for AdminAccess {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        parts
            .extensions
            .get::<Self>()
            .cloned()
            .ok_or(ApiError::Forbidden)
    }
}

fn allowed_modules(method: &Method, path: &str) -> &'static [&'static str] {
    let Some(rest) = path.strip_prefix(PREFIX) else {
        return &[];
    };
    let (area, nested) = rest
        .split_once('/')
        .map_or((rest, false), |(area, _)| (area, true));
    let listing = !nested && matches!(*method, Method::GET | Method::HEAD);
    match area {
        "overview" => &[OVERVIEW],
        "base-models" if listing => &[MODELS, QUALITY, LOGS, OVERVIEW],
        "time-prices" if listing => &[MODELS, OVERVIEW],
        "model-catalog" | "base-models" | "tags" | "time-prices" => &[MODELS],
        "merchants" if listing => &[MERCHANTS, LOGS],
        "listings" if listing => &[MERCHANTS, MODELS, OVERVIEW],
        "channel-tiers" if listing => &[MERCHANTS, QUALITY],
        "merchants" | "listings" | "channels" | "channel-tiers" | "platform-settings" => {
            &[MERCHANTS]
        }
        "quality-probe-rules" => &[QUALITY],
        "users" | "ledger" | "wallet-adjustments" => &[USERS],
        "finance" | "withdrawals" | "recharge-orders" | "redeem-codes" => &[FINANCE],
        "notices" => &[NOTICES],
        "payment-methods" | "payment-gateways" | "withdrawal-methods" | "guest-market"
        | "probe-subsidy" | "referral" | "endpoints" | "custom-menus" | "search-prices" => {
            &[SETTINGS]
        }
        "usage" => &[LOGS],
        _ => &[],
    }
}

pub async fn lock_grants(conn: &mut PgConnection, operator_id: Uuid) -> Result<(), ApiError> {
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(GRANT_LOCK)
        .execute(&mut *conn)
        .await
        .map_err(internal("lock admin grants"))?;
    let still_super: bool = sqlx::query_scalar(
        "SELECT EXISTS (
             SELECT 1 FROM admin_grants g JOIN users u ON u.id = g.user_id
             WHERE g.user_id = $1 AND g.is_super AND u.role = 'admin' AND u.status = 'active')",
    )
    .bind(operator_id)
    .fetch_one(&mut *conn)
    .await
    .map_err(internal("recheck super admin"))?;
    still_super.then_some(()).ok_or(ApiError::Forbidden)
}

pub async fn protect_admin_target(
    conn: &mut PgConnection,
    access: &AdminAccess,
    operator_id: Uuid,
    target_id: Uuid,
) -> Result<(), ApiError> {
    let is_admin: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM users WHERE id = $1 AND role = 'admin')")
            .bind(target_id)
            .fetch_one(&mut *conn)
            .await
            .map_err(internal("check admin target"))?;
    if !is_admin {
        return Ok(());
    }
    if !access.is_super {
        return Err(ApiError::AdminProtected);
    }
    lock_grants(conn, operator_id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn can(modules: &[&str], method: Method, path: &str) -> bool {
        AdminAccess {
            is_super: false,
            modules: modules.iter().map(|m| (*m).to_owned()).collect(),
        }
        .allows(&method, path)
    }

    #[test]
    fn modules_only_open_their_own_area() {
        assert!(can(&[USERS], Method::POST, "/api/admin/wallet-adjustments"));
        assert!(can(&[USERS], Method::PUT, "/api/admin/users/{id}/status"));
        assert!(!can(&[USERS], Method::GET, "/api/admin/withdrawals"));
        assert!(can(
            &[FINANCE],
            Method::POST,
            "/api/admin/withdrawals/{id}/pay"
        ));
        assert!(!can(
            &[FINANCE],
            Method::POST,
            "/api/admin/wallet-adjustments"
        ));
    }

    #[test]
    fn shared_lists_are_readable_but_not_writable() {
        assert!(can(&[QUALITY], Method::GET, "/api/admin/base-models"));
        assert!(!can(&[QUALITY], Method::POST, "/api/admin/base-models"));
        assert!(!can(&[LOGS], Method::GET, "/api/admin/channels"));
        assert!(can(&[LOGS], Method::GET, "/api/admin/merchants"));
        assert!(!can(&[LOGS], Method::GET, "/api/admin/merchants/next-slug"));
        assert!(!can(
            &[LOGS],
            Method::PATCH,
            "/api/admin/merchants/{id}/fee"
        ));
    }

    #[test]
    fn sensitive_and_unknown_areas_need_a_super_admin() {
        for path in [
            "/api/admin/admins",
            "/api/admin/admins/logs",
            "/api/admin/share-link",
            "/api/admin/email-settings",
            "/api/admin/email-settings/test",
            "/api/admin/oauth-providers",
            "/api/admin/oauth-providers/{provider}",
            "/api/admin/legal/{kind}",
            "/api/admin/something-new",
            "/api/other",
        ] {
            assert!(!can(&MODULES, Method::GET, path), "{path}");
            assert!(
                AdminAccess {
                    is_super: true,
                    modules: Vec::new()
                }
                .allows(&Method::GET, path)
            );
        }
    }
}
