use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, Postgres, Transaction};
use uuid::Uuid;

use super::{
    MerchantView, fetch_by_id, format_slug_number, parse_id, select_merchants, validate_fee,
    validate_reason, validate_slug, validate_status,
};
use crate::{
    auth::middleware::CurrentUser,
    catalog::handlers::escape_like,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_QUERY_LEN: usize = 128;
const SUSPENSION_BAN_PREFIX: &str = "商户被封禁：";

#[derive(Deserialize)]
pub struct ListParams {
    status: Option<String>,
    q: Option<String>,
}

#[derive(Serialize)]
pub struct MerchantList {
    items: Vec<MerchantView>,
}

#[derive(Serialize)]
pub struct NextSlug {
    slug: String,
}

#[derive(Deserialize)]
pub struct ApproveInput {
    slug: String,
    fee_bps: i32,
}

#[derive(Deserialize)]
pub struct RejectInput {
    reason: String,
}

#[derive(Deserialize)]
pub struct FeeInput {
    fee_bps: i32,
}

#[derive(Deserialize)]
pub struct SuspensionInput {
    suspended: bool,
    reason: Option<String>,
}

pub async fn list(
    State(state): State<AppState>,
    params: Result<Query<ListParams>, QueryRejection>,
) -> Result<ApiResponse<MerchantList>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let status = params
        .status
        .filter(|s| !s.trim().is_empty())
        .map(|s| validate_status(&s))
        .transpose()?;
    let q = params.q.unwrap_or_default().trim().to_owned();
    if q.chars().count() > MAX_QUERY_LEN {
        return Err(ApiError::BadRequest);
    }
    let pattern = (!q.is_empty()).then(|| format!("%{}%", escape_like(&q)));
    let items: Vec<MerchantView> = sqlx::query_as(select_merchants!(
        "WHERE ($1::text IS NULL OR m.status = $1)
           AND ($2::text IS NULL
                OR m.name ILIKE $2 ESCAPE '\\'
                OR m.slug ILIKE $2 ESCAPE '\\'
                OR m.contact_email ILIKE $2 ESCAPE '\\'
                OR u.email ILIKE $2 ESCAPE '\\')
         ORDER BY (m.status = 'pending') DESC, m.created_at DESC"
    ))
    .bind(status)
    .bind(pattern)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list merchants"))?;
    Ok(ApiResponse::ok(MerchantList { items }))
}

pub async fn next_slug(State(state): State<AppState>) -> Result<ApiResponse<NextSlug>, ApiError> {
    let max: i64 = sqlx::query_scalar(
        "SELECT COALESCE(max(substring(slug FROM 2)::bigint), 0)
         FROM merchants
         WHERE slug ~ '^[Ss][0-9]{1,18}$'",
    )
    .fetch_one(&state.db)
    .await
    .map_err(internal("next merchant slug"))?;
    Ok(ApiResponse::ok(NextSlug {
        slug: format_slug_number(max.saturating_add(1)),
    }))
}

pub async fn approve(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
    payload: Result<Json<ApproveInput>, JsonRejection>,
) -> Result<ApiResponse<MerchantView>, ApiError> {
    let id = parse_id(&id)?;
    let Json(input) = payload?;
    let slug = validate_slug(&input.slug)?;
    let fee_bps = validate_fee(input.fee_bps)?;
    let mut tx = begin(&state).await?;
    let owner: Option<Uuid> = sqlx::query_scalar(
        "UPDATE merchants
         SET status = 'approved', slug = $2, fee_bps = $3, reject_reason = NULL,
             reviewed_by = $4, reviewed_at = now()
         WHERE id = $1 AND status = 'pending'
         RETURNING owner_user_id",
    )
    .bind(id)
    .bind(&slug)
    .bind(fee_bps)
    .bind(current.user_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(db) if db.is_unique_violation() => ApiError::MerchantSlugTaken,
        _ => internal("approve merchant")(error),
    })?;
    let Some(owner) = owner else {
        return Err(transition_failure(&mut tx, id).await);
    };
    sqlx::query(
        "INSERT INTO wallets (user_id, kind) VALUES ($1, 'merchant')
         ON CONFLICT (user_id, kind) DO NOTHING",
    )
    .bind(owner)
    .execute(&mut *tx)
    .await
    .map_err(internal("create merchant wallet"))?;
    let view = fetch_by_id(&mut *tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit approve merchant"))?;
    Ok(ApiResponse::ok(view))
}

pub async fn reject(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
    payload: Result<Json<RejectInput>, JsonRejection>,
) -> Result<ApiResponse<MerchantView>, ApiError> {
    let id = parse_id(&id)?;
    let Json(input) = payload?;
    let reason = validate_reason(&input.reason)?;
    let mut tx = begin(&state).await?;
    let updated: Option<Uuid> = sqlx::query_scalar(
        "UPDATE merchants
         SET status = 'rejected', reject_reason = $2, reviewed_by = $3, reviewed_at = now()
         WHERE id = $1 AND status = 'pending'
         RETURNING id",
    )
    .bind(id)
    .bind(&reason)
    .bind(current.user_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("reject merchant"))?;
    if updated.is_none() {
        return Err(transition_failure(&mut tx, id).await);
    }
    let view = fetch_by_id(&mut *tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit reject merchant"))?;
    Ok(ApiResponse::ok(view))
}

pub async fn update_fee(
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<FeeInput>, JsonRejection>,
) -> Result<ApiResponse<MerchantView>, ApiError> {
    let id = parse_id(&id)?;
    let Json(input) = payload?;
    let fee_bps = validate_fee(input.fee_bps)?;
    let mut tx = begin(&state).await?;
    let updated: Option<Uuid> = sqlx::query_scalar(
        "UPDATE merchants SET fee_bps = $2
         WHERE id = $1 AND status IN ('approved', 'suspended')
         RETURNING id",
    )
    .bind(id)
    .bind(fee_bps)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("update merchant fee"))?;
    if updated.is_none() {
        return Err(transition_failure(&mut tx, id).await);
    }
    let view = fetch_by_id(&mut *tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit update merchant fee"))?;
    Ok(ApiResponse::ok(view))
}

pub async fn set_suspension(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
    payload: Result<Json<SuspensionInput>, JsonRejection>,
) -> Result<ApiResponse<MerchantView>, ApiError> {
    let id = parse_id(&id)?;
    let Json(input) = payload?;
    let mut tx = begin(&state).await?;
    if input.suspended {
        let reason = validate_reason(input.reason.as_deref().unwrap_or_default())?;
        let updated: Option<Uuid> = sqlx::query_scalar(
            "UPDATE merchants
             SET status = 'suspended', reject_reason = $2, reviewed_by = $3, reviewed_at = now()
             WHERE id = $1 AND status = 'approved'
             RETURNING id",
        )
        .bind(id)
        .bind(&reason)
        .bind(current.user_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(internal("suspend merchant"))?;
        if updated.is_none() {
            return Err(transition_failure(&mut tx, id).await);
        }
        sqlx::query(
            "UPDATE listings
             SET status = 'banned', ban_reason = $2, banned_by = $3, banned_at = now()
             WHERE merchant_id = $1 AND status = 'active'",
        )
        .bind(id)
        .bind(format!("{SUSPENSION_BAN_PREFIX}{reason}"))
        .bind(current.user_id)
        .execute(&mut *tx)
        .await
        .map_err(internal("ban merchant listings"))?;
    } else {
        let updated: Option<Uuid> = sqlx::query_scalar(
            "UPDATE merchants
             SET status = 'approved', reject_reason = NULL, reviewed_by = $2, reviewed_at = now()
             WHERE id = $1 AND status = 'suspended'
             RETURNING id",
        )
        .bind(id)
        .bind(current.user_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(internal("unsuspend merchant"))?;
        if updated.is_none() {
            return Err(transition_failure(&mut tx, id).await);
        }
        sqlx::query(
            "UPDATE listings
             SET status = 'paused', ban_reason = NULL, banned_by = NULL, banned_at = NULL
             WHERE merchant_id = $1 AND status = 'banned' AND starts_with(ban_reason, $2)",
        )
        .bind(id)
        .bind(SUSPENSION_BAN_PREFIX)
        .execute(&mut *tx)
        .await
        .map_err(internal("restore merchant listings"))?;
    }
    let view = fetch_by_id(&mut *tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit merchant suspension"))?;
    Ok(ApiResponse::ok(view))
}

async fn begin(state: &AppState) -> Result<Transaction<'static, Postgres>, ApiError> {
    state
        .db
        .begin()
        .await
        .map_err(internal("begin merchant tx"))
}

async fn transition_failure(conn: &mut PgConnection, id: Uuid) -> ApiError {
    let exists: Result<bool, _> =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM merchants WHERE id = $1)")
            .bind(id)
            .fetch_one(conn)
            .await;
    match exists {
        Ok(true) => ApiError::MerchantStatusConflict,
        Ok(false) => ApiError::MerchantNotFound,
        Err(error) => internal("check merchant exists")(error),
    }
}
