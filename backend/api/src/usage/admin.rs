use axum::extract::{Query, State, rejection::QueryRejection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{
    UsageLogView, UsagePage, UsageParams, UsageSummary, non_blank, page_size, parse_cursor,
    parse_filter, trim_page,
};
use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_EMAIL_LEN: usize = 254;

macro_rules! admin_usage_from {
    () => {
        usage_from!(
            "JOIN users usr ON usr.id = u.user_id",
            "($1::text IS NULL OR lower(usr.email) = lower($1))
             AND ($8::uuid IS NULL OR u.merchant_id = $8)",
            "OR usr.email ILIKE $7 ESCAPE '\\' OR m.name ILIKE $7 ESCAPE '\\'
             OR k.name ILIKE $7 ESCAPE '\\'
             OR host(u.client_ip) ILIKE $7 ESCAPE '\\'"
        )
    };
}

#[derive(Deserialize)]
pub struct ScopeParams {
    user_email: Option<String>,
    merchant_id: Option<String>,
}

struct Scope {
    user_email: Option<String>,
    merchant_id: Option<Uuid>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct AdminUsageLogView {
    #[serde(flatten)]
    #[sqlx(flatten)]
    log: UsageLogView,
    user_id: Uuid,
    user_email: String,
    merchant_id: Option<Uuid>,
    listing_id: Option<Uuid>,
    merchant_earning_micros: i64,
    platform_fee_micros: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct AdminUsageSummary {
    #[serde(flatten)]
    #[sqlx(flatten)]
    usage: UsageSummary,
    merchant_earning_micros: i64,
    platform_fee_micros: i64,
    unbalanced_count: i64,
}

pub async fn list_logs(
    State(state): State<AppState>,
    scope: Result<Query<ScopeParams>, QueryRejection>,
    params: Result<Query<UsageParams>, QueryRejection>,
) -> Result<ApiResponse<UsagePage<AdminUsageLogView>>, ApiError> {
    let Query(scope) = scope.map_err(|_| ApiError::BadRequest)?;
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let scope = parse_scope(scope)?;
    let cursor = parse_cursor(params.cursor.clone())?;
    let limit = page_size(params.limit)?;
    let offset = crate::paging::offset(params.page, limit)?;
    let filter = parse_filter(params)?;

    let total: i64 = sqlx::query_scalar(concat!("SELECT count(*) ", admin_usage_from!()))
        .bind(scope.user_email.as_deref())
        .bind(filter.hours)
        .bind(filter.status)
        .bind(filter.api_key_id)
        .bind(filter.model.as_deref())
        .bind(filter.protocol)
        .bind(filter.pattern.as_deref())
        .bind(scope.merchant_id)
        .fetch_one(&state.db)
        .await
        .map_err(internal("count admin usage logs"))?;
    let mut items: Vec<AdminUsageLogView> = sqlx::query_as(concat!(
        "SELECT ",
        usage_columns!(),
        ", u.user_id, usr.email AS user_email, u.merchant_id, u.listing_id,
            u.merchant_earning_micros, u.platform_fee_micros ",
        admin_usage_from!(),
        "AND ($9::bigint IS NULL OR u.id < $9)
         ORDER BY u.id DESC
         LIMIT $10 OFFSET $11"
    ))
    .bind(scope.user_email.as_deref())
    .bind(filter.hours)
    .bind(filter.status)
    .bind(filter.api_key_id)
    .bind(filter.model.as_deref())
    .bind(filter.protocol)
    .bind(filter.pattern.as_deref())
    .bind(scope.merchant_id)
    .bind(cursor)
    .bind(limit + 1)
    .bind(offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admin usage logs"))?;
    let next_cursor = trim_page(&mut items, limit).map(|last| last.log.id.to_string());
    Ok(ApiResponse::ok(UsagePage {
        items,
        total,
        next_cursor,
    }))
}

pub async fn summary(
    State(state): State<AppState>,
    scope: Result<Query<ScopeParams>, QueryRejection>,
    params: Result<Query<UsageParams>, QueryRejection>,
) -> Result<ApiResponse<AdminUsageSummary>, ApiError> {
    let Query(scope) = scope.map_err(|_| ApiError::BadRequest)?;
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let scope = parse_scope(scope)?;
    let filter = parse_filter(params)?;
    let summary: AdminUsageSummary = sqlx::query_as(concat!(
        "SELECT ",
        summary_columns!(),
        ", COALESCE(sum(u.merchant_earning_micros), 0)::bigint AS merchant_earning_micros,
            COALESCE(sum(u.platform_fee_micros), 0)::bigint AS platform_fee_micros,
            count(*) FILTER (WHERE u.cost_micros
                <> u.merchant_earning_micros + u.platform_fee_micros) AS unbalanced_count ",
        admin_usage_from!()
    ))
    .bind(scope.user_email.as_deref())
    .bind(filter.hours)
    .bind(filter.status)
    .bind(filter.api_key_id)
    .bind(filter.model.as_deref())
    .bind(filter.protocol)
    .bind(filter.pattern.as_deref())
    .bind(scope.merchant_id)
    .fetch_one(&state.db)
    .await
    .map_err(internal("admin usage summary"))?;
    Ok(ApiResponse::ok(summary))
}

fn parse_scope(params: ScopeParams) -> Result<Scope, ApiError> {
    let user_email = non_blank(params.user_email);
    if user_email
        .as_ref()
        .is_some_and(|email| email.chars().count() > MAX_EMAIL_LEN)
    {
        return Err(ApiError::BadRequest);
    }
    let merchant_id = non_blank(params.merchant_id)
        .filter(|v| v != "all")
        .map(|raw| Uuid::parse_str(&raw).map_err(|_| ApiError::BadRequest))
        .transpose()?;
    Ok(Scope {
        user_email,
        merchant_id,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scope_trims_blank_and_all() {
        let scope = parse_scope(ScopeParams {
            user_email: Some("  ".into()),
            merchant_id: Some("all".into()),
        })
        .expect("valid scope");
        assert_eq!(scope.user_email, None);
        assert_eq!(scope.merchant_id, None);
    }

    #[test]
    fn scope_rejects_bad_values() {
        assert!(
            parse_scope(ScopeParams {
                user_email: None,
                merchant_id: Some("m-001".into()),
            })
            .is_err()
        );
        assert!(
            parse_scope(ScopeParams {
                user_email: Some("x".repeat(MAX_EMAIL_LEN + 1)),
                merchant_id: None,
            })
            .is_err()
        );
    }
}
