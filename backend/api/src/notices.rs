pub mod admin;

use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};

use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_VISIBLE: i64 = 50;
const MAX_READ_ITEMS: usize = 50;

macro_rules! visible_notices {
    () => {
        "n.is_active
         AND (n.starts_at IS NULL OR n.starts_at <= now())
         AND (n.ends_at IS NULL OR n.ends_at > now())
         AND (n.audience = 'all'
              OR (n.audience = 'admins' AND EXISTS (
                      SELECT 1 FROM admin_grants g WHERE g.user_id = $1))
              OR (n.audience = 'merchants' AND EXISTS (
                      SELECT 1 FROM merchants m
                      WHERE m.owner_user_id = $1 AND m.status IN ('approved', 'suspended'))))"
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct NoticeView {
    id: i64,
    title: String,
    content: String,
    level: String,
    display: String,
    revision: i32,
    is_read: bool,
    published_at_ms: i64,
}

#[derive(Serialize)]
pub struct NoticeList {
    items: Vec<NoticeView>,
}

#[derive(Deserialize)]
pub struct ReadItem {
    id: i64,
    revision: i32,
}

#[derive(Deserialize)]
pub struct ReadInput {
    items: Vec<ReadItem>,
}

#[derive(Serialize)]
pub struct ReadResult {
    marked: u64,
}

pub async fn list(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<NoticeList>, ApiError> {
    let items: Vec<NoticeView> = sqlx::query_as(concat!(
        "SELECT n.id, n.title, n.content, n.level, n.display, n.revision,
                COALESCE(r.revision >= n.revision, false) AS is_read,
                (EXTRACT(EPOCH FROM GREATEST(n.created_at, n.starts_at)) * 1000)::bigint
                    AS published_at_ms
         FROM notices n
         LEFT JOIN notice_reads r ON r.notice_id = n.id AND r.user_id = $1
         WHERE ",
        visible_notices!(),
        " ORDER BY GREATEST(n.created_at, n.starts_at) DESC, n.id DESC
         LIMIT $2"
    ))
    .bind(current.user_id)
    .bind(MAX_VISIBLE)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list notices"))?;
    Ok(ApiResponse::ok(NoticeList { items }))
}

pub async fn mark_read(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<ReadInput>, JsonRejection>,
) -> Result<ApiResponse<ReadResult>, ApiError> {
    let Json(input) = payload?;
    if input.items.is_empty() || input.items.len() > MAX_READ_ITEMS {
        return Err(ApiError::BadRequest);
    }
    let (ids, revisions): (Vec<i64>, Vec<i32>) = input
        .items
        .iter()
        .map(|item| (item.id, item.revision))
        .unzip();
    let marked = sqlx::query(concat!(
        "INSERT INTO notice_reads (notice_id, user_id, revision)
         SELECT DISTINCT ON (n.id) n.id, $1, LEAST(i.revision, n.revision)
         FROM UNNEST($2::bigint[], $3::int[]) AS i(id, revision)
         JOIN notices n ON n.id = i.id
         WHERE ",
        visible_notices!(),
        " ORDER BY n.id, i.revision DESC
         ON CONFLICT (notice_id, user_id)
         DO UPDATE SET revision = EXCLUDED.revision, read_at = now()
         WHERE notice_reads.revision < EXCLUDED.revision"
    ))
    .bind(current.user_id)
    .bind(ids)
    .bind(revisions)
    .execute(&state.db)
    .await
    .map_err(internal("mark notices read"))?
    .rows_affected();
    Ok(ApiResponse::ok(ReadResult { marked }))
}
