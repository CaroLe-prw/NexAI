use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};

use crate::{
    auth::middleware::CurrentUser,
    merchants::OwnedMerchant,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_ID_LEN: usize = 64;
const MAX_VENDOR_CHARS: usize = 32;
const MAX_NAME_CHARS: usize = 32;
const MAX_DESCRIPTION_CHARS: usize = 200;
const MAX_SORT_ORDER: i32 = 99_999;
const VENDOR_NAME_UNIQUE: &str = "channel_tiers_vendor_name_key";

macro_rules! select_tiers {
    ($tail:literal) => {
        concat!(
            "SELECT t.id, t.vendor, t.name, t.description, t.sort_order, t.is_active, t.is_image,
                (SELECT count(*) FROM channels c WHERE c.tier_id = t.id) AS channel_count,
                (EXTRACT(EPOCH FROM t.updated_at) * 1000)::bigint AS updated_at_ms
             FROM channel_tiers t ",
            $tail
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct TierView {
    id: String,
    vendor: String,
    name: String,
    description: Option<String>,
    sort_order: i32,
    is_active: bool,
    is_image: bool,
    channel_count: i64,
    updated_at_ms: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct TierOption {
    id: String,
    vendor: String,
    name: String,
    description: Option<String>,
    is_image: bool,
}

#[derive(Serialize)]
pub struct TierList<T> {
    items: Vec<T>,
}

#[derive(Serialize)]
pub struct DeletedTier {
    id: String,
}

#[derive(Deserialize)]
pub struct TierFieldsInput {
    vendor: String,
    name: String,
    #[serde(default)]
    description: Option<String>,
    sort_order: i32,
    is_active: bool,
    #[serde(default)]
    is_image: bool,
}

#[derive(Deserialize)]
pub struct CreateTierInput {
    #[serde(default)]
    id: Option<String>,
    #[serde(flatten)]
    fields: TierFieldsInput,
}

#[derive(Deserialize)]
pub struct ActiveInput {
    is_active: bool,
}

#[derive(Debug, PartialEq)]
struct TierFields {
    vendor: String,
    name: String,
    description: Option<String>,
    sort_order: i32,
    is_active: bool,
    is_image: bool,
}

pub async fn list(
    State(state): State<AppState>,
) -> Result<ApiResponse<TierList<TierView>>, ApiError> {
    let items: Vec<TierView> =
        sqlx::query_as(select_tiers!("ORDER BY t.sort_order, t.vendor, t.id"))
            .fetch_all(&state.db)
            .await
            .map_err(internal("list channel tiers"))?;
    Ok(ApiResponse::ok(TierList { items }))
}

pub async fn list_options(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<TierList<TierOption>>, ApiError> {
    OwnedMerchant::load(&state.db, current.user_id).await?;
    let items: Vec<TierOption> = sqlx::query_as(
        "SELECT id, vendor, name, description, is_image FROM channel_tiers
         WHERE is_active ORDER BY sort_order, vendor, id",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("list channel tier options"))?;
    Ok(ApiResponse::ok(TierList { items }))
}

pub async fn create(
    State(state): State<AppState>,
    payload: Result<Json<CreateTierInput>, JsonRejection>,
) -> Result<ApiResponse<TierView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate_fields(input.fields)?;
    let (base_id, explicit_id) = match input.id.as_deref().map(str::trim).filter(|s| !s.is_empty())
    {
        Some(raw) => (normalize_id(raw)?, true),
        None => (auto_tier_id(&fields.vendor, &fields.name), false),
    };

    let max_attempts = if explicit_id { 1 } else { 20 };
    for attempt in 1..=max_attempts {
        let candidate = if attempt == 1 {
            base_id.clone()
        } else {
            format!("{base_id}-{attempt}")
        };
        match try_insert_tier(&state, &candidate, &fields).await {
            Ok(()) => return Ok(ApiResponse::created(fetch_one(&state, &candidate).await?)),
            Err(InsertOutcome::DuplicateVendorName) => return Err(ApiError::ChannelTierExists),
            Err(InsertOutcome::DuplicateId) if !explicit_id && attempt < max_attempts => continue,
            Err(InsertOutcome::DuplicateId) => return Err(ApiError::ChannelTierExists),
            Err(InsertOutcome::Error(err)) => return Err(err),
        }
    }
    Err(ApiError::ChannelTierExists)
}

enum InsertOutcome {
    DuplicateId,
    DuplicateVendorName,
    Error(ApiError),
}

async fn try_insert_tier(
    state: &AppState,
    id: &str,
    fields: &TierFields,
) -> Result<(), InsertOutcome> {
    sqlx::query(
        "INSERT INTO channel_tiers (id, vendor, name, description, sort_order, is_active, is_image)
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(id)
    .bind(&fields.vendor)
    .bind(&fields.name)
    .bind(&fields.description)
    .bind(fields.sort_order)
    .bind(fields.is_active)
    .bind(fields.is_image)
    .execute(&state.db)
    .await
    .map(|_| ())
    .map_err(|error| match &error {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            if db.constraint() == Some(VENDOR_NAME_UNIQUE) {
                InsertOutcome::DuplicateVendorName
            } else {
                InsertOutcome::DuplicateId
            }
        }
        _ => InsertOutcome::Error(internal("create channel tier")(error)),
    })
}

pub async fn update(
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<TierFieldsInput>, JsonRejection>,
) -> Result<ApiResponse<TierView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate_fields(input)?;
    let updated = sqlx::query(
        "UPDATE channel_tiers
         SET vendor = $2, name = $3, description = $4, sort_order = $5, is_active = $6,
             is_image = $7
         WHERE id = $1",
    )
    .bind(&id)
    .bind(&fields.vendor)
    .bind(&fields.name)
    .bind(&fields.description)
    .bind(fields.sort_order)
    .bind(fields.is_active)
    .bind(fields.is_image)
    .execute(&state.db)
    .await
    .map_err(|error| match &error {
        sqlx::Error::Database(db) if db.is_unique_violation() => ApiError::ChannelTierExists,
        _ => internal("update channel tier")(error),
    })?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::ChannelTierNotFound);
    }
    Ok(ApiResponse::ok(fetch_one(&state, &id).await?))
}

pub async fn set_active(
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<ActiveInput>, JsonRejection>,
) -> Result<ApiResponse<TierView>, ApiError> {
    let Json(input) = payload?;
    let updated = sqlx::query("UPDATE channel_tiers SET is_active = $2 WHERE id = $1")
        .bind(&id)
        .bind(input.is_active)
        .execute(&state.db)
        .await
        .map_err(internal("set channel tier active"))?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::ChannelTierNotFound);
    }
    Ok(ApiResponse::ok(fetch_one(&state, &id).await?))
}

pub async fn delete(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<ApiResponse<DeletedTier>, ApiError> {
    let result = sqlx::query("DELETE FROM channel_tiers WHERE id = $1")
        .bind(&id)
        .execute(&state.db)
        .await
        .map_err(|error| match &error {
            sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
                ApiError::ChannelTierInUse
            }
            _ => internal("delete channel tier")(error),
        })?;
    if result.rows_affected() == 0 {
        return Err(ApiError::ChannelTierNotFound);
    }
    Ok(ApiResponse::ok(DeletedTier { id }))
}

async fn fetch_one(state: &AppState, id: &str) -> Result<TierView, ApiError> {
    let view: Option<TierView> = sqlx::query_as(select_tiers!("WHERE t.id = $1"))
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(internal("fetch channel tier"))?;
    view.ok_or(ApiError::ChannelTierNotFound)
}

fn normalize_id(raw: &str) -> Result<String, ApiError> {
    let id = raw.trim().to_ascii_lowercase();
    let bytes = id.as_bytes();
    let valid = (1..=MAX_ID_LEN).contains(&bytes.len())
        && bytes[0].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-');
    if valid {
        Ok(id)
    } else {
        Err(ApiError::ChannelTierInvalid)
    }
}

fn slugify(raw: &str) -> String {
    let mut out = String::new();
    let mut last_dash = true;
    for byte in raw.bytes() {
        if byte.is_ascii_alphanumeric() {
            out.push(byte.to_ascii_lowercase() as char);
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    out.trim_end_matches('-').to_owned()
}

fn short_hash(vendor: &str, name: &str) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    for byte in vendor.bytes().chain([0]).chain(name.bytes()) {
        hash ^= u32::from(byte);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    format!("{hash:08x}")
}

fn auto_tier_id(vendor: &str, name: &str) -> String {
    let vendor_slug = slugify(vendor);
    let name_slug = slugify(name);
    let raw = match (vendor_slug.is_empty(), name_slug.is_empty()) {
        (false, false) => format!("{vendor_slug}-{name_slug}"),
        (false, true) => format!("{vendor_slug}-{}", short_hash(vendor, name)),
        (true, false) => format!("{name_slug}-{}", short_hash(vendor, name)),
        (true, true) => format!("tier-{}", short_hash(vendor, name)),
    };
    let max_base = MAX_ID_LEN - 4;
    raw.chars()
        .take(max_base)
        .collect::<String>()
        .trim_end_matches('-')
        .to_owned()
}

fn validate_fields(input: TierFieldsInput) -> Result<TierFields, ApiError> {
    let vendor = input.vendor.trim();
    if !(1..=MAX_VENDOR_CHARS).contains(&vendor.chars().count()) {
        return Err(ApiError::ChannelTierInvalid);
    }
    let name = input.name.trim();
    if !(1..=MAX_NAME_CHARS).contains(&name.chars().count()) {
        return Err(ApiError::ChannelTierInvalid);
    }
    let description = input
        .description
        .as_deref()
        .map(str::trim)
        .filter(|d| !d.is_empty());
    if description.is_some_and(|d| d.chars().count() > MAX_DESCRIPTION_CHARS) {
        return Err(ApiError::ChannelTierInvalid);
    }
    if !(0..=MAX_SORT_ORDER).contains(&input.sort_order) {
        return Err(ApiError::ChannelTierInvalid);
    }
    Ok(TierFields {
        vendor: vendor.to_owned(),
        name: name.to_owned(),
        description: description.map(str::to_owned),
        sort_order: input.sort_order,
        is_active: input.is_active,
        is_image: input.is_image,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fields(
        vendor: &str,
        name: &str,
        description: Option<&str>,
        sort_order: i32,
    ) -> TierFieldsInput {
        TierFieldsInput {
            vendor: vendor.into(),
            name: name.into(),
            description: description.map(Into::into),
            sort_order,
            is_active: true,
            is_image: false,
        }
    }

    #[test]
    fn normalize_id_accepts_and_lowercases() {
        assert_eq!(normalize_id(" Pro ").unwrap(), "pro");
        assert_eq!(normalize_id("team-plus").unwrap(), "team-plus");
        assert_eq!(normalize_id("k").unwrap(), "k");
    }

    #[test]
    fn normalize_id_rejects_invalid() {
        for raw in ["", "-pro", "pro_max", "专业", "a b", &"a".repeat(65)] {
            assert_eq!(
                normalize_id(raw).unwrap_err(),
                ApiError::ChannelTierInvalid,
                "{raw}"
            );
        }
    }

    #[test]
    fn auto_tier_id_builds_valid_slugs() {
        assert_eq!(auto_tier_id("OpenAI", "Pro"), "openai-pro");
        assert_eq!(auto_tier_id("Anthropic", "Max 5x"), "anthropic-max-5x");
        let zh = auto_tier_id("OpenAI", "企业版");
        assert!(zh.starts_with("openai-"));
        assert!(normalize_id(&zh).is_ok());
        assert!(auto_tier_id(&"a".repeat(40), &"b".repeat(40)).len() <= MAX_ID_LEN - 4);
    }

    #[test]
    fn validate_fields_trims_and_checks() {
        let ok = validate_fields(fields(" OpenAI ", " Pro ", Some("  "), 10)).unwrap();
        assert_eq!(ok.vendor, "OpenAI");
        assert_eq!(ok.name, "Pro");
        assert_eq!(ok.description, None);
        assert!(validate_fields(fields("  ", "Pro", None, 0)).is_err());
        assert!(validate_fields(fields("OpenAI", "  ", None, 0)).is_err());
        assert!(validate_fields(fields(&"厂".repeat(33), "Pro", None, 0)).is_err());
        assert!(validate_fields(fields("OpenAI", &"名".repeat(33), None, 0)).is_err());
        assert!(validate_fields(fields("OpenAI", "Pro", Some(&"说".repeat(201)), 0)).is_err());
        assert!(validate_fields(fields("OpenAI", "Pro", None, -1)).is_err());
        assert!(validate_fields(fields("OpenAI", "Pro", None, 100_000)).is_err());
    }
}
