use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
};
use serde::{Deserialize, Serialize};

use crate::{
    auth::middleware::CurrentUser,
    catalog::handlers::escape_like,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const LEVELS: [&str; 3] = ["info", "important", "urgent"];
const DISPLAYS: [&str; 3] = ["bell", "popup", "banner"];
const AUDIENCES: [&str; 3] = ["all", "merchants", "admins"];
const STATUSES: [&str; 4] = ["live", "scheduled", "expired", "disabled"];
const MAX_TITLE_CHARS: usize = 100;
const MAX_CONTENT_CHARS: usize = 5_000;
const MAX_QUERY_CHARS: usize = 100;
const DEFAULT_PAGE_SIZE: i64 = 20;
const MAX_PAGE_SIZE: i64 = 100;
const MAX_TIME_MS: i64 = 253_402_300_799_000;

macro_rules! notice_status {
    () => {
        "CASE WHEN NOT n.is_active THEN 'disabled'
              WHEN n.ends_at <= now() THEN 'expired'
              WHEN n.starts_at > now() THEN 'scheduled'
              ELSE 'live' END"
    };
}

macro_rules! notice_filters {
    () => {
        concat!(
            "FROM notices n
             WHERE ($1::text IS NULL OR ",
            notice_status!(),
            " = $1)
               AND ($2::text IS NULL
                    OR n.title ILIKE $2 ESCAPE '\\'
                    OR n.content ILIKE $2 ESCAPE '\\') "
        )
    };
}

macro_rules! select_notices {
    ($($tail:expr),+) => {
        concat!(
            "SELECT n.id, n.title, n.content, n.level, n.display, n.audience, n.is_active, ",
            notice_status!(),
            " AS status,
                (SELECT count(*) FROM notice_reads r
                 WHERE r.notice_id = n.id AND r.revision >= n.revision) AS read_count,
                (EXTRACT(EPOCH FROM n.starts_at) * 1000)::bigint AS starts_at_ms,
                (EXTRACT(EPOCH FROM n.ends_at) * 1000)::bigint AS ends_at_ms,
                (EXTRACT(EPOCH FROM n.created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM n.updated_at) * 1000)::bigint AS updated_at_ms ",
            $($tail),+
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct AdminNotice {
    id: i64,
    title: String,
    content: String,
    level: String,
    display: String,
    audience: String,
    is_active: bool,
    status: String,
    read_count: i64,
    starts_at_ms: Option<i64>,
    ends_at_ms: Option<i64>,
    created_at_ms: i64,
    updated_at_ms: i64,
}

#[derive(Serialize)]
pub struct NoticePage {
    items: Vec<AdminNotice>,
    total: i64,
}

#[derive(Serialize)]
pub struct DeletedNotice {
    id: i64,
}

#[derive(Deserialize)]
pub struct ListParams {
    status: Option<String>,
    q: Option<String>,
    page: Option<i64>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
pub struct NoticeInput {
    title: String,
    content: String,
    level: String,
    display: String,
    audience: String,
    is_active: bool,
    #[serde(default)]
    starts_at_ms: Option<i64>,
    #[serde(default)]
    ends_at_ms: Option<i64>,
    #[serde(default)]
    remind: bool,
}

#[derive(Deserialize)]
pub struct ActiveInput {
    is_active: bool,
}

#[derive(Debug, PartialEq, Eq)]
struct NoticeFields {
    title: String,
    content: String,
}

pub async fn list(
    State(state): State<AppState>,
    params: Result<Query<ListParams>, QueryRejection>,
) -> Result<ApiResponse<NoticePage>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let status = params.status.filter(|raw| !raw.is_empty() && raw != "all");
    if status
        .as_deref()
        .is_some_and(|raw| !STATUSES.contains(&raw))
    {
        return Err(ApiError::BadRequest);
    }
    let search = params
        .q
        .map(|raw| raw.trim().to_owned())
        .filter(|raw| !raw.is_empty());
    if search
        .as_ref()
        .is_some_and(|raw| raw.chars().count() > MAX_QUERY_CHARS)
    {
        return Err(ApiError::BadRequest);
    }
    let pattern = search.map(|raw| format!("%{}%", escape_like(&raw)));
    let limit = params.limit.unwrap_or(DEFAULT_PAGE_SIZE);
    if !(1..=MAX_PAGE_SIZE).contains(&limit) {
        return Err(ApiError::BadRequest);
    }
    let offset = crate::paging::offset(params.page, limit)?;
    let total: i64 = sqlx::query_scalar(concat!("SELECT count(*) ", notice_filters!()))
        .bind(status.as_deref())
        .bind(pattern.as_deref())
        .fetch_one(&state.db)
        .await
        .map_err(internal("count admin notices"))?;
    let items: Vec<AdminNotice> = sqlx::query_as(select_notices!(
        notice_filters!(),
        "ORDER BY n.id DESC LIMIT $3 OFFSET $4"
    ))
    .bind(status.as_deref())
    .bind(pattern.as_deref())
    .bind(limit)
    .bind(offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list admin notices"))?;
    Ok(ApiResponse::ok(NoticePage { items, total }))
}

pub async fn create(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<NoticeInput>, JsonRejection>,
) -> Result<ApiResponse<AdminNotice>, ApiError> {
    let Json(input) = payload?;
    let fields = validate(&input)?;
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO notices (title, content, level, display, audience, is_active, starts_at,
            ends_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6,
            'epoch'::timestamptz + $7::bigint * interval '1 millisecond',
            'epoch'::timestamptz + $8::bigint * interval '1 millisecond', $9)
         RETURNING id",
    )
    .bind(&fields.title)
    .bind(&fields.content)
    .bind(&input.level)
    .bind(&input.display)
    .bind(&input.audience)
    .bind(input.is_active)
    .bind(input.starts_at_ms)
    .bind(input.ends_at_ms)
    .bind(current.user_id)
    .fetch_one(&state.db)
    .await
    .map_err(internal("create notice"))?;
    tracing::info!(notice_id = id, operator = %current.user_id, "notice created");
    Ok(ApiResponse::created(fetch(&state, id).await?))
}

pub async fn update(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<i64>,
    payload: Result<Json<NoticeInput>, JsonRejection>,
) -> Result<ApiResponse<AdminNotice>, ApiError> {
    let Json(input) = payload?;
    let fields = validate(&input)?;
    let updated = sqlx::query(
        "UPDATE notices
         SET title = $2, content = $3, level = $4, display = $5, audience = $6, is_active = $7,
             starts_at = 'epoch'::timestamptz + $8::bigint * interval '1 millisecond',
             ends_at = 'epoch'::timestamptz + $9::bigint * interval '1 millisecond',
             revision = revision + CASE WHEN $10 THEN 1 ELSE 0 END
         WHERE id = $1",
    )
    .bind(id)
    .bind(&fields.title)
    .bind(&fields.content)
    .bind(&input.level)
    .bind(&input.display)
    .bind(&input.audience)
    .bind(input.is_active)
    .bind(input.starts_at_ms)
    .bind(input.ends_at_ms)
    .bind(input.remind)
    .execute(&state.db)
    .await
    .map_err(internal("update notice"))?;
    if updated.rows_affected() != 1 {
        return Err(ApiError::NoticeNotFound);
    }
    tracing::info!(notice_id = id, remind = input.remind, operator = %current.user_id, "notice updated");
    Ok(ApiResponse::ok(fetch(&state, id).await?))
}

pub async fn set_active(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<i64>,
    payload: Result<Json<ActiveInput>, JsonRejection>,
) -> Result<ApiResponse<AdminNotice>, ApiError> {
    let Json(input) = payload?;
    let updated = sqlx::query("UPDATE notices SET is_active = $2 WHERE id = $1")
        .bind(id)
        .bind(input.is_active)
        .execute(&state.db)
        .await
        .map_err(internal("toggle notice"))?;
    if updated.rows_affected() != 1 {
        return Err(ApiError::NoticeNotFound);
    }
    tracing::info!(notice_id = id, is_active = input.is_active, operator = %current.user_id, "notice toggled");
    Ok(ApiResponse::ok(fetch(&state, id).await?))
}

pub async fn delete(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<i64>,
) -> Result<ApiResponse<DeletedNotice>, ApiError> {
    let deleted = sqlx::query("DELETE FROM notices WHERE id = $1")
        .bind(id)
        .execute(&state.db)
        .await
        .map_err(internal("delete notice"))?;
    if deleted.rows_affected() != 1 {
        return Err(ApiError::NoticeNotFound);
    }
    tracing::info!(notice_id = id, operator = %current.user_id, "notice deleted");
    Ok(ApiResponse::ok(DeletedNotice { id }))
}

async fn fetch(state: &AppState, id: i64) -> Result<AdminNotice, ApiError> {
    let notice: Option<AdminNotice> =
        sqlx::query_as(select_notices!("FROM notices n WHERE n.id = $1"))
            .bind(id)
            .fetch_optional(&state.db)
            .await
            .map_err(internal("fetch notice"))?;
    notice.ok_or(ApiError::NoticeNotFound)
}

fn validate(input: &NoticeInput) -> Result<NoticeFields, ApiError> {
    let title = input.title.trim().to_owned();
    let content = input.content.replace("\r\n", "\n").trim().to_owned();
    let known = LEVELS.contains(&input.level.as_str())
        && DISPLAYS.contains(&input.display.as_str())
        && AUDIENCES.contains(&input.audience.as_str());
    let title_ok = (1..=MAX_TITLE_CHARS).contains(&title.chars().count())
        && !title.chars().any(char::is_control);
    let content_ok = (1..=MAX_CONTENT_CHARS).contains(&content.chars().count())
        && !content
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t');
    let times_ok = [input.starts_at_ms, input.ends_at_ms]
        .into_iter()
        .flatten()
        .all(|ms| (0..=MAX_TIME_MS).contains(&ms))
        && match (input.starts_at_ms, input.ends_at_ms) {
            (Some(start), Some(end)) => end > start,
            _ => true,
        };
    if known && title_ok && content_ok && times_ok {
        Ok(NoticeFields { title, content })
    } else {
        Err(ApiError::NoticeInvalid)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input() -> NoticeInput {
        NoticeInput {
            title: " 维护公告 ".into(),
            content: "今晚维护\r\n预计 1 小时\n".into(),
            level: "info".into(),
            display: "bell".into(),
            audience: "all".into(),
            is_active: true,
            starts_at_ms: None,
            ends_at_ms: None,
            remind: false,
        }
    }

    fn rejected(change: impl FnOnce(&mut NoticeInput)) -> bool {
        let mut value = input();
        change(&mut value);
        validate(&value) == Err(ApiError::NoticeInvalid)
    }

    #[test]
    fn text_is_trimmed_and_line_breaks_kept() {
        let fields = validate(&input()).unwrap();
        assert_eq!(fields.title, "维护公告");
        assert_eq!(fields.content, "今晚维护\n预计 1 小时");
    }

    #[test]
    fn invalid_notices_are_rejected() {
        assert!(rejected(|n| n.title = "  ".into()));
        assert!(rejected(|n| n.title = "字".repeat(MAX_TITLE_CHARS + 1)));
        assert!(rejected(|n| n.title = "a\nb".into()));
        assert!(rejected(|n| n.content = "\n".into()));
        assert!(rejected(|n| n.content = "字".repeat(MAX_CONTENT_CHARS + 1)));
        assert!(rejected(|n| n.content = "a\0b".into()));
        assert!(rejected(|n| n.level = "x".into()));
        assert!(rejected(|n| n.display = "x".into()));
        assert!(rejected(|n| n.audience = "x".into()));
        assert!(rejected(|n| n.starts_at_ms = Some(-1)));
        assert!(rejected(|n| n.ends_at_ms = Some(MAX_TIME_MS + 1)));
        assert!(rejected(|n| {
            n.starts_at_ms = Some(5);
            n.ends_at_ms = Some(5);
        }));
    }
}
