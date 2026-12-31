use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use std::collections::HashSet;

use common::billing::ImageSize;
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, Postgres, Transaction};

use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_NAME_CHARS: usize = 64;
const MAX_DESCRIPTION_CHARS: usize = 500;
const MAX_SOURCE_KEY_LEN: usize = 255;
const MAX_TAGS: usize = 32;
const MAX_PRICE_MICROS: i64 = 1_000_000_000_000;
const MIN_MULTIPLIER_BPS: i32 = 10_000;
const MAX_MULTIPLIER_BPS: i32 = 100_000;
const MAX_BATCH_ITEMS: usize = 500;

macro_rules! select_models {
    ($where:literal) => {
        concat!(
            "SELECT m.id, m.display_name, m.vendor, COALESCE(m.description, '') AS description,
                COALESCE(m.context_length, 0) AS context_length,
                m.input_price_micros, m.output_price_micros, m.cache_read_price_micros,
                m.cache_write_5m_price_micros, m.cache_write_1h_price_micros,
                m.long_context_enabled, m.long_context_threshold,
                m.long_context_input_multiplier_bps, m.long_context_output_multiplier_bps,
                m.is_active, m.price_source_key, m.image_prices_micros,
                COALESCE(
                    array_agg(bmt.tag_id ORDER BY t.sort_order, bmt.tag_id)
                        FILTER (WHERE bmt.tag_id IS NOT NULL),
                    '{}'
                ) AS tag_ids,
                (EXTRACT(EPOCH FROM m.created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM m.updated_at) * 1000)::bigint AS updated_at_ms
             FROM base_models m
             LEFT JOIN base_model_tags bmt ON bmt.base_model_id = m.id
             LEFT JOIN tags t ON t.id = bmt.tag_id ",
            $where,
            " GROUP BY m.id"
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct BaseModelView {
    id: String,
    display_name: String,
    vendor: String,
    description: String,
    context_length: i32,
    input_price_micros: i64,
    output_price_micros: i64,
    cache_read_price_micros: Option<i64>,
    cache_write_5m_price_micros: Option<i64>,
    cache_write_1h_price_micros: Option<i64>,
    long_context_enabled: bool,
    long_context_threshold: Option<i32>,
    long_context_input_multiplier_bps: i32,
    long_context_output_multiplier_bps: i32,
    is_active: bool,
    price_source_key: Option<String>,
    image_prices_micros: Option<Vec<Option<i64>>>,
    tag_ids: Vec<String>,
    created_at_ms: i64,
    updated_at_ms: i64,
}

#[derive(Deserialize)]
pub struct ModelFieldsInput {
    display_name: String,
    vendor: String,
    #[serde(default)]
    description: Option<String>,
    context_length: i32,
    input_price_micros: i64,
    output_price_micros: i64,
    #[serde(default)]
    cache_read_price_micros: Option<i64>,
    #[serde(default)]
    cache_write_5m_price_micros: Option<i64>,
    #[serde(default)]
    cache_write_1h_price_micros: Option<i64>,
    long_context_enabled: bool,
    #[serde(default)]
    long_context_threshold: Option<i32>,
    long_context_input_multiplier_bps: i32,
    long_context_output_multiplier_bps: i32,
    #[serde(default)]
    tag_ids: Vec<String>,
    is_active: bool,
    #[serde(default)]
    price_source_key: Option<String>,
    #[serde(default)]
    image_prices_micros: Option<Vec<Option<i64>>>,
}

#[derive(Deserialize)]
pub struct CreateModelInput {
    id: String,
    #[serde(flatten)]
    fields: ModelFieldsInput,
}

#[derive(Deserialize)]
pub struct ActiveInput {
    is_active: bool,
}

#[derive(Serialize)]
pub struct ModelList {
    items: Vec<BaseModelView>,
}

#[derive(Serialize)]
pub struct DeletedModel {
    id: String,
}

#[derive(Deserialize)]
pub struct BatchCreateInput {
    items: Vec<CreateModelInput>,
}

#[derive(Serialize)]
pub struct BatchSkipped {
    id: String,
    reason: &'static str,
}

#[derive(Serialize)]
pub struct BatchCreateResult {
    created: Vec<BaseModelView>,
    skipped: Vec<BatchSkipped>,
}

#[derive(Debug, PartialEq)]
struct ModelFields {
    display_name: String,
    vendor: String,
    description: Option<String>,
    context_length: Option<i32>,
    input_price_micros: i64,
    output_price_micros: i64,
    cache_read_price_micros: Option<i64>,
    cache_write_5m_price_micros: Option<i64>,
    cache_write_1h_price_micros: Option<i64>,
    long_context_enabled: bool,
    long_context_threshold: Option<i32>,
    long_context_input_multiplier_bps: i32,
    long_context_output_multiplier_bps: i32,
    tag_ids: Vec<String>,
    is_active: bool,
    price_source_key: Option<String>,
    image_prices_micros: Option<Vec<Option<i64>>>,
}

pub async fn list(State(state): State<AppState>) -> Result<ApiResponse<ModelList>, ApiError> {
    let items: Vec<BaseModelView> = sqlx::query_as(concat!(
        select_models!(""),
        " ORDER BY m.updated_at DESC, m.id"
    ))
    .fetch_all(&state.db)
    .await
    .map_err(internal("list base models"))?;
    Ok(ApiResponse::ok(ModelList { items }))
}

pub async fn create(
    State(state): State<AppState>,
    payload: Result<Json<CreateModelInput>, JsonRejection>,
) -> Result<ApiResponse<BaseModelView>, ApiError> {
    let Json(input) = payload?;
    let id = normalize_id(&input.id)?;
    let fields = validate_fields(input.fields)?;
    let mut tx = begin(&state).await?;
    if !insert_model(&mut tx, &id, &fields).await? {
        return Err(ApiError::ModelExists);
    }
    replace_tags(&mut tx, &id, &fields.tag_ids).await?;
    let view = fetch_one(&mut tx, &id).await?.ok_or(ApiError::Internal)?;
    tx.commit()
        .await
        .map_err(internal("commit create base model"))?;
    Ok(ApiResponse::created(view))
}

pub async fn batch_create(
    State(state): State<AppState>,
    payload: Result<Json<BatchCreateInput>, JsonRejection>,
) -> Result<ApiResponse<BatchCreateResult>, ApiError> {
    let Json(input) = payload?;
    if input.items.is_empty() || input.items.len() > MAX_BATCH_ITEMS {
        return Err(ApiError::ModelInvalid);
    }

    let mut skipped = Vec::new();
    let mut seen = HashSet::new();
    let mut valid = Vec::with_capacity(input.items.len());
    for item in input.items {
        let raw_id = item.id.trim().to_owned();
        let Ok(id) = normalize_id(&raw_id) else {
            skipped.push(BatchSkipped {
                id: raw_id,
                reason: "模型 ID 不合法",
            });
            continue;
        };
        if !seen.insert(id.clone()) {
            skipped.push(BatchSkipped {
                id,
                reason: "本批次内 ID 重复",
            });
            continue;
        }
        match validate_fields(item.fields) {
            Ok(fields) => valid.push((id, fields)),
            Err(_) => skipped.push(BatchSkipped {
                id,
                reason: "价格或参数不合法",
            }),
        }
    }

    let mut tx = begin(&state).await?;
    let known_tags: HashSet<String> = sqlx::query_scalar::<_, String>("SELECT id FROM tags")
        .fetch_all(&mut *tx)
        .await
        .map_err(internal("list tags for batch"))?
        .into_iter()
        .collect();

    let mut created_ids = Vec::with_capacity(valid.len());
    for (id, mut fields) in valid {
        if !insert_model(&mut tx, &id, &fields).await? {
            skipped.push(BatchSkipped {
                id,
                reason: "模型 ID 已存在",
            });
            continue;
        }
        fields.tag_ids.retain(|tag| known_tags.contains(tag));
        replace_tags(&mut tx, &id, &fields.tag_ids).await?;
        created_ids.push(id);
    }

    let created: Vec<BaseModelView> = if created_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as(concat!(
            select_models!("WHERE m.id = ANY($1)"),
            " ORDER BY m.id"
        ))
        .bind(&created_ids)
        .fetch_all(&mut *tx)
        .await
        .map_err(internal("fetch batch created models"))?
    };
    tx.commit()
        .await
        .map_err(internal("commit batch create base models"))?;
    Ok(ApiResponse::created(BatchCreateResult { created, skipped }))
}

pub async fn update(
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<ModelFieldsInput>, JsonRejection>,
) -> Result<ApiResponse<BaseModelView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate_fields(input)?;
    let mut tx = begin(&state).await?;
    let updated = sqlx::query(
        "UPDATE base_models SET
            display_name = $2, vendor = $3, description = $4, context_length = $5,
            input_price_micros = $6, output_price_micros = $7, cache_read_price_micros = $8,
            cache_write_5m_price_micros = $9, cache_write_1h_price_micros = $10,
            long_context_enabled = $11, long_context_threshold = $12,
            long_context_input_multiplier_bps = $13, long_context_output_multiplier_bps = $14,
            is_active = $15, price_source_key = $16, image_prices_micros = $17
         WHERE id = $1",
    )
    .bind(&id)
    .bind(&fields.display_name)
    .bind(&fields.vendor)
    .bind(&fields.description)
    .bind(fields.context_length)
    .bind(fields.input_price_micros)
    .bind(fields.output_price_micros)
    .bind(fields.cache_read_price_micros)
    .bind(fields.cache_write_5m_price_micros)
    .bind(fields.cache_write_1h_price_micros)
    .bind(fields.long_context_enabled)
    .bind(fields.long_context_threshold)
    .bind(fields.long_context_input_multiplier_bps)
    .bind(fields.long_context_output_multiplier_bps)
    .bind(fields.is_active)
    .bind(&fields.price_source_key)
    .bind(&fields.image_prices_micros)
    .execute(&mut *tx)
    .await
    .map_err(internal("update base model"))?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::ModelNotFound);
    }
    replace_tags(&mut tx, &id, &fields.tag_ids).await?;
    let view = fetch_one(&mut tx, &id)
        .await?
        .ok_or(ApiError::ModelNotFound)?;
    tx.commit()
        .await
        .map_err(internal("commit update base model"))?;
    Ok(ApiResponse::ok(view))
}

pub async fn set_active(
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<ActiveInput>, JsonRejection>,
) -> Result<ApiResponse<BaseModelView>, ApiError> {
    let Json(input) = payload?;
    let mut tx = begin(&state).await?;
    let updated = sqlx::query("UPDATE base_models SET is_active = $2 WHERE id = $1")
        .bind(&id)
        .bind(input.is_active)
        .execute(&mut *tx)
        .await
        .map_err(internal("toggle base model"))?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::ModelNotFound);
    }
    let view = fetch_one(&mut tx, &id)
        .await?
        .ok_or(ApiError::ModelNotFound)?;
    tx.commit()
        .await
        .map_err(internal("commit toggle base model"))?;
    Ok(ApiResponse::ok(view))
}

pub async fn delete(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<ApiResponse<DeletedModel>, ApiError> {
    let result = sqlx::query("DELETE FROM base_models WHERE id = $1")
        .bind(&id)
        .execute(&state.db)
        .await
        .map_err(|error| {
            if is_foreign_key_violation(&error) {
                ApiError::ModelHasListings
            } else {
                internal("delete base model")(error)
            }
        })?;
    if result.rows_affected() == 0 {
        return Err(ApiError::ModelNotFound);
    }
    Ok(ApiResponse::ok(DeletedModel { id }))
}

async fn begin(state: &AppState) -> Result<Transaction<'static, Postgres>, ApiError> {
    state
        .db
        .begin()
        .await
        .map_err(internal("begin base model tx"))
}

async fn insert_model(
    conn: &mut PgConnection,
    id: &str,
    fields: &ModelFields,
) -> Result<bool, ApiError> {
    let inserted = sqlx::query(
        "INSERT INTO base_models (
            id, display_name, vendor, description, context_length,
            input_price_micros, output_price_micros, cache_read_price_micros,
            cache_write_5m_price_micros, cache_write_1h_price_micros,
            long_context_enabled, long_context_threshold,
            long_context_input_multiplier_bps, long_context_output_multiplier_bps,
            is_active, price_source_key, image_prices_micros
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
        ON CONFLICT (id) DO NOTHING",
    )
    .bind(id)
    .bind(&fields.display_name)
    .bind(&fields.vendor)
    .bind(&fields.description)
    .bind(fields.context_length)
    .bind(fields.input_price_micros)
    .bind(fields.output_price_micros)
    .bind(fields.cache_read_price_micros)
    .bind(fields.cache_write_5m_price_micros)
    .bind(fields.cache_write_1h_price_micros)
    .bind(fields.long_context_enabled)
    .bind(fields.long_context_threshold)
    .bind(fields.long_context_input_multiplier_bps)
    .bind(fields.long_context_output_multiplier_bps)
    .bind(fields.is_active)
    .bind(&fields.price_source_key)
    .bind(&fields.image_prices_micros)
    .execute(conn)
    .await
    .map_err(internal("insert base model"))?;
    Ok(inserted.rows_affected() == 1)
}

async fn fetch_one(conn: &mut PgConnection, id: &str) -> Result<Option<BaseModelView>, ApiError> {
    sqlx::query_as(select_models!("WHERE m.id = $1"))
        .bind(id)
        .fetch_optional(conn)
        .await
        .map_err(internal("fetch base model"))
}

async fn replace_tags(
    conn: &mut PgConnection,
    id: &str,
    tag_ids: &[String],
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM base_model_tags WHERE base_model_id = $1")
        .bind(id)
        .execute(&mut *conn)
        .await
        .map_err(internal("clear base model tags"))?;
    if tag_ids.is_empty() {
        return Ok(());
    }
    sqlx::query(
        "INSERT INTO base_model_tags (base_model_id, tag_id) SELECT $1, unnest($2::text[])",
    )
    .bind(id)
    .bind(tag_ids)
    .execute(&mut *conn)
    .await
    .map_err(|error| {
        if is_foreign_key_violation(&error) {
            ApiError::ModelTagNotFound
        } else {
            internal("insert base model tags")(error)
        }
    })?;
    Ok(())
}

fn is_foreign_key_violation(error: &sqlx::Error) -> bool {
    matches!(error, sqlx::Error::Database(db) if db.is_foreign_key_violation())
}

fn normalize_id(raw: &str) -> Result<String, ApiError> {
    let id = raw.trim().to_ascii_lowercase();
    let bytes = id.as_bytes();
    let valid = (2..=63).contains(&bytes.len())
        && bytes[0].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'.' || *b == b'-');
    if valid {
        Ok(id)
    } else {
        Err(ApiError::ModelInvalid)
    }
}

fn non_empty_text(raw: &str, max_chars: usize) -> Result<String, ApiError> {
    let text = raw.trim();
    let chars = text.chars().count();
    if chars == 0 || chars > max_chars {
        return Err(ApiError::ModelInvalid);
    }
    Ok(text.to_owned())
}

fn price(value: i64) -> Result<i64, ApiError> {
    if (0..=MAX_PRICE_MICROS).contains(&value) {
        Ok(value)
    } else {
        Err(ApiError::ModelInvalid)
    }
}

fn optional_price(value: Option<i64>) -> Result<Option<i64>, ApiError> {
    value.map(price).transpose()
}

fn multiplier(value: i32) -> Result<i32, ApiError> {
    if (MIN_MULTIPLIER_BPS..=MAX_MULTIPLIER_BPS).contains(&value) {
        Ok(value)
    } else {
        Err(ApiError::ModelInvalid)
    }
}

fn image_prices(input: Option<Vec<Option<i64>>>) -> Result<Option<Vec<Option<i64>>>, ApiError> {
    let Some(prices) = input else {
        return Ok(None);
    };
    if prices.len() != ImageSize::ALL.len() || prices.iter().all(Option::is_none) {
        return Err(ApiError::ModelInvalid);
    }
    prices
        .into_iter()
        .map(optional_price)
        .collect::<Result<_, _>>()
        .map(Some)
}

fn as_image_model(input: ModelFieldsInput) -> ModelFieldsInput {
    ModelFieldsInput {
        context_length: 0,
        input_price_micros: 0,
        output_price_micros: 0,
        cache_read_price_micros: None,
        cache_write_5m_price_micros: None,
        cache_write_1h_price_micros: None,
        long_context_enabled: false,
        long_context_threshold: None,
        price_source_key: None,
        ..input
    }
}

fn validate_fields(input: ModelFieldsInput) -> Result<ModelFields, ApiError> {
    let is_image = input.image_prices_micros.is_some();
    let input = if is_image {
        as_image_model(input)
    } else {
        input
    };
    let display_name = non_empty_text(&input.display_name, MAX_NAME_CHARS)?;
    let vendor = non_empty_text(&input.vendor, MAX_NAME_CHARS)?;
    let description = match input.description.as_deref().map(str::trim) {
        Some(text) if !text.is_empty() => {
            if text.chars().count() > MAX_DESCRIPTION_CHARS {
                return Err(ApiError::ModelInvalid);
            }
            Some(text.to_owned())
        }
        _ => None,
    };
    if !is_image && input.context_length <= 0 {
        return Err(ApiError::ModelInvalid);
    }
    let long_context_threshold = if input.long_context_enabled {
        match input.long_context_threshold {
            Some(threshold) if threshold > 0 => Some(threshold),
            _ => return Err(ApiError::ModelInvalid),
        }
    } else {
        None
    };
    let mut tag_ids: Vec<String> = input
        .tag_ids
        .iter()
        .map(|tag| tag.trim().to_owned())
        .collect();
    if tag_ids.iter().any(String::is_empty) {
        return Err(ApiError::ModelInvalid);
    }
    tag_ids.sort();
    tag_ids.dedup();
    if tag_ids.len() > MAX_TAGS {
        return Err(ApiError::ModelInvalid);
    }
    let price_source_key = match input.price_source_key.as_deref().map(str::trim) {
        Some(key) if !key.is_empty() => {
            if key.len() > MAX_SOURCE_KEY_LEN {
                return Err(ApiError::ModelInvalid);
            }
            Some(key.to_owned())
        }
        _ => None,
    };
    Ok(ModelFields {
        display_name,
        vendor,
        description,
        context_length: (!is_image).then_some(input.context_length),
        input_price_micros: price(input.input_price_micros)?,
        output_price_micros: price(input.output_price_micros)?,
        cache_read_price_micros: optional_price(input.cache_read_price_micros)?,
        cache_write_5m_price_micros: optional_price(input.cache_write_5m_price_micros)?,
        cache_write_1h_price_micros: optional_price(input.cache_write_1h_price_micros)?,
        long_context_enabled: input.long_context_enabled,
        long_context_threshold,
        long_context_input_multiplier_bps: multiplier(input.long_context_input_multiplier_bps)?,
        long_context_output_multiplier_bps: multiplier(input.long_context_output_multiplier_bps)?,
        tag_ids,
        is_active: input.is_active,
        price_source_key,
        image_prices_micros: image_prices(input.image_prices_micros)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> ModelFieldsInput {
        ModelFieldsInput {
            display_name: " Claude Sonnet ".into(),
            vendor: "Anthropic".into(),
            description: Some("   ".into()),
            context_length: 200_000,
            input_price_micros: 3_000_000,
            output_price_micros: 15_000_000,
            cache_read_price_micros: Some(300_000),
            cache_write_5m_price_micros: None,
            cache_write_1h_price_micros: None,
            long_context_enabled: false,
            long_context_threshold: Some(200_000),
            long_context_input_multiplier_bps: 20_000,
            long_context_output_multiplier_bps: 15_000,
            tag_ids: vec!["vision".into(), " tools ".into(), "vision".into()],
            is_active: true,
            price_source_key: Some(" ".into()),
            image_prices_micros: None,
        }
    }

    #[test]
    fn image_models_need_a_price_and_ignore_token_fields() {
        let with_prices = |prices| {
            let mut input = sample();
            input.context_length = 0;
            input.image_prices_micros = Some(prices);
            validate_fields(input)
        };
        let fields = with_prices(vec![Some(40_000), None, Some(120_000), None]).unwrap();
        assert_eq!(
            (fields.context_length, fields.input_price_micros),
            (None, 0)
        );
        assert_eq!(fields.cache_read_price_micros, None);
        for bad in [
            vec![None; 4],
            vec![Some(1); 3],
            vec![Some(-1), None, None, None],
        ] {
            assert_eq!(with_prices(bad).unwrap_err(), ApiError::ModelInvalid);
        }
    }

    #[test]
    fn normalize_id_rules() {
        assert_eq!(
            normalize_id(" Claude-3.7-Sonnet ").unwrap(),
            "claude-3.7-sonnet"
        );
        for raw in ["a", "-abc", ".abc", "abc_def", "模型", &"a".repeat(64)] {
            assert_eq!(
                normalize_id(raw).unwrap_err(),
                ApiError::ModelInvalid,
                "{raw}"
            );
        }
    }

    #[test]
    fn validate_fields_normalizes() {
        let fields = validate_fields(sample()).unwrap();
        assert_eq!(fields.display_name, "Claude Sonnet");
        assert_eq!(fields.description, None);
        assert_eq!(fields.long_context_threshold, None);
        assert_eq!(
            fields.tag_ids,
            vec!["tools".to_owned(), "vision".to_owned()]
        );
        assert_eq!(fields.price_source_key, None);
    }

    #[test]
    fn validate_fields_rejects_invalid() {
        let cases: Vec<fn(&mut ModelFieldsInput)> = vec![
            |m| m.display_name = "  ".into(),
            |m| m.vendor = String::new(),
            |m| m.context_length = 0,
            |m| m.input_price_micros = -1,
            |m| m.cache_write_1h_price_micros = Some(-5),
            |m| m.long_context_input_multiplier_bps = 9_999,
            |m| {
                m.long_context_enabled = true;
                m.long_context_threshold = None;
            },
            |m| m.tag_ids = vec![" ".into()],
        ];
        for mutate in cases {
            let mut input = sample();
            mutate(&mut input);
            assert_eq!(validate_fields(input).unwrap_err(), ApiError::ModelInvalid);
        }
    }
}
