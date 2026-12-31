use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use common::PgPool;
use serde::{Deserialize, Serialize};

use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const KINDS: [&str; 2] = ["terms", "privacy"];
const MAX_CONTENT_CHARS: usize = 50_000;
const PLACEHOLDER_MARK: &str = "【待";

#[derive(Serialize, sqlx::FromRow)]
pub struct LegalDocument {
    content: String,
    published_at_ms: i64,
}

#[derive(Serialize)]
pub struct LegalView {
    document: Option<LegalDocument>,
}

#[derive(Deserialize)]
pub struct LegalInput {
    content: String,
}

pub async fn get(
    State(state): State<AppState>,
    Path(kind): Path<String>,
) -> Result<ApiResponse<LegalView>, ApiError> {
    let kind = parse_kind(&kind)?;
    Ok(ApiResponse::ok(LegalView {
        document: load(&state.db, kind).await?,
    }))
}

pub async fn publish(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(kind): Path<String>,
    payload: Result<Json<LegalInput>, JsonRejection>,
) -> Result<ApiResponse<LegalView>, ApiError> {
    let kind = parse_kind(&kind)?;
    let Json(input) = payload?;
    let content = clean_content(&input.content)?;
    sqlx::query("INSERT INTO legal_documents (kind, content, published_by) VALUES ($1, $2, $3)")
        .bind(kind)
        .bind(content)
        .bind(current.user_id)
        .execute(&state.db)
        .await
        .map_err(internal("publish legal document"))?;
    tracing::info!(operator = %current.user_id, kind, "legal document published");
    Ok(ApiResponse::ok(LegalView {
        document: load(&state.db, kind).await?,
    }))
}

async fn load(db: &PgPool, kind: &str) -> Result<Option<LegalDocument>, ApiError> {
    sqlx::query_as(
        "SELECT content, (EXTRACT(EPOCH FROM published_at) * 1000)::bigint AS published_at_ms
         FROM legal_documents WHERE kind = $1 ORDER BY id DESC LIMIT 1",
    )
    .bind(kind)
    .fetch_optional(db)
    .await
    .map_err(internal("load legal document"))
}

fn parse_kind(raw: &str) -> Result<&'static str, ApiError> {
    KINDS
        .into_iter()
        .find(|kind| *kind == raw)
        .ok_or(ApiError::NotFound)
}

fn clean_content(raw: &str) -> Result<String, ApiError> {
    let content = raw.replace("\r\n", "\n").trim().to_owned();
    let valid = (1..=MAX_CONTENT_CHARS).contains(&content.chars().count())
        && !content.contains(PLACEHOLDER_MARK)
        && !content
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t');
    valid.then_some(content).ok_or(ApiError::LegalInvalid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unfinished_or_oversized_documents_are_rejected() {
        assert_eq!(clean_content(" # 条款\r\n正文 "), Ok("# 条款\n正文".into()));
        for bad in [
            "  ".to_owned(),
            "联系邮箱：【待填写】".to_owned(),
            "a\0b".to_owned(),
            "字".repeat(MAX_CONTENT_CHARS + 1),
        ] {
            assert_eq!(clean_content(&bad), Err(ApiError::LegalInvalid));
        }
        assert_eq!(parse_kind("terms"), Ok("terms"));
        assert_eq!(parse_kind("other"), Err(ApiError::NotFound));
    }
}
