use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};

use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_ID_LEN: usize = 64;
const MAX_NAME_CHARS: usize = 32;
const MAX_SORT_ORDER: i32 = 99_999;
const CATEGORIES: [&str; 3] = ["capability", "modality", "feature"];

#[derive(Serialize, sqlx::FromRow)]
pub struct TagView {
    id: String,
    name: String,
    category: String,
    sort_order: i32,
    usage_count: i64,
}

#[derive(Deserialize)]
pub struct CreateTagInput {
    id: String,
    name: String,
    category: String,
    sort_order: i32,
}

#[derive(Deserialize)]
pub struct UpdateTagInput {
    name: String,
    category: String,
    sort_order: i32,
}

#[derive(Serialize)]
pub struct TagList {
    items: Vec<TagView>,
}

#[derive(Serialize)]
pub struct DeletedTag {
    id: String,
}

struct TagFields {
    name: String,
    category: String,
    sort_order: i32,
}

pub async fn list(State(state): State<AppState>) -> Result<ApiResponse<TagList>, ApiError> {
    let items: Vec<TagView> = sqlx::query_as(
        "SELECT t.id, t.name, t.category, t.sort_order, count(bmt.base_model_id) AS usage_count
         FROM tags t
         LEFT JOIN base_model_tags bmt ON bmt.tag_id = t.id
         GROUP BY t.id
         ORDER BY t.sort_order, t.id",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("list tags"))?;
    Ok(ApiResponse::ok(TagList { items }))
}

pub async fn create(
    State(state): State<AppState>,
    payload: Result<Json<CreateTagInput>, JsonRejection>,
) -> Result<ApiResponse<TagView>, ApiError> {
    let Json(input) = payload?;
    let id = normalize_id(&input.id)?;
    let fields = validate_fields(&input.name, &input.category, input.sort_order)?;
    let created: Option<TagView> = sqlx::query_as(
        "INSERT INTO tags (id, name, category, sort_order) VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO NOTHING
         RETURNING id, name, category, sort_order, 0::bigint AS usage_count",
    )
    .bind(&id)
    .bind(&fields.name)
    .bind(&fields.category)
    .bind(fields.sort_order)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("create tag"))?;
    created.map(ApiResponse::created).ok_or(ApiError::TagExists)
}

pub async fn update(
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<UpdateTagInput>, JsonRejection>,
) -> Result<ApiResponse<TagView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate_fields(&input.name, &input.category, input.sort_order)?;
    let updated: Option<TagView> = sqlx::query_as(
        "UPDATE tags SET name = $2, category = $3, sort_order = $4
         WHERE id = $1
         RETURNING id, name, category, sort_order,
             (SELECT count(*) FROM base_model_tags WHERE tag_id = tags.id) AS usage_count",
    )
    .bind(&id)
    .bind(&fields.name)
    .bind(&fields.category)
    .bind(fields.sort_order)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("update tag"))?;
    updated.map(ApiResponse::ok).ok_or(ApiError::TagNotFound)
}

pub async fn delete(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<ApiResponse<DeletedTag>, ApiError> {
    let result = sqlx::query("DELETE FROM tags WHERE id = $1")
        .bind(&id)
        .execute(&state.db)
        .await
        .map_err(internal("delete tag"))?;
    if result.rows_affected() == 0 {
        return Err(ApiError::TagNotFound);
    }
    Ok(ApiResponse::ok(DeletedTag { id }))
}

fn normalize_id(raw: &str) -> Result<String, ApiError> {
    let id = raw.trim().to_ascii_lowercase();
    let valid = !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !id.starts_with('-');
    if valid {
        Ok(id)
    } else {
        Err(ApiError::TagInvalid)
    }
}

fn validate_fields(name: &str, category: &str, sort_order: i32) -> Result<TagFields, ApiError> {
    let name = name.trim();
    let name_chars = name.chars().count();
    if name_chars == 0 || name_chars > MAX_NAME_CHARS {
        return Err(ApiError::TagInvalid);
    }
    if !CATEGORIES.contains(&category) {
        return Err(ApiError::TagInvalid);
    }
    if !(0..=MAX_SORT_ORDER).contains(&sort_order) {
        return Err(ApiError::TagInvalid);
    }
    Ok(TagFields {
        name: name.to_owned(),
        category: category.to_owned(),
        sort_order,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_id_accepts_valid_and_lowercases() {
        assert_eq!(normalize_id(" Long-Context ").unwrap(), "long-context");
        assert_eq!(normalize_id("gpt4o").unwrap(), "gpt4o");
    }

    #[test]
    fn normalize_id_rejects_invalid() {
        for raw in [
            "",
            "  ",
            "-vision",
            "vi_sion",
            "视觉",
            "a b",
            &"a".repeat(65),
        ] {
            assert_eq!(
                normalize_id(raw).unwrap_err(),
                ApiError::TagInvalid,
                "{raw}"
            );
        }
    }

    #[test]
    fn validate_fields_checks_name_category_sort() {
        assert!(validate_fields(" 视觉理解 ", "modality", 40).is_ok());
        assert!(validate_fields("   ", "modality", 40).is_err());
        assert!(validate_fields(&"名".repeat(33), "modality", 40).is_err());
        assert!(validate_fields("视觉", "other", 40).is_err());
        assert!(validate_fields("视觉", "feature", -1).is_err());
        assert!(validate_fields("视觉", "feature", 100_000).is_err());
    }
}
