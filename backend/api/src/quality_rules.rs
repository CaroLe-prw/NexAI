use std::collections::HashSet;

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_MODELS: usize = 20;
const MAX_MODEL_ID_CHARS: usize = 128;
const REASONING_EFFORTS: [&str; 6] = ["none", "minimal", "low", "medium", "high", "xhigh"];
const MIN_INTERVAL_SECS: i32 = 60;
const MAX_INTERVAL_SECS: i32 = 86_400;
const DEFAULT_INTERVAL_SECS: i32 = 300;

macro_rules! select_rules {
    ($tail:literal) => {
        concat!(
            "SELECT r.id, r.kind, r.tier_id, t.vendor AS tier_vendor, t.name AS tier_name,
                r.model_ids, r.fallback_any, r.reasoning_effort, r.enabled, r.interval_secs,
                (EXTRACT(EPOCH FROM r.last_run_at) * 1000)::bigint AS last_run_at_ms,
                (EXTRACT(EPOCH FROM r.updated_at) * 1000)::bigint AS updated_at_ms
             FROM quality_probe_rules r
             LEFT JOIN channel_tiers t ON t.id = r.tier_id ",
            $tail
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct RuleView {
    id: Uuid,
    kind: String,
    tier_id: Option<String>,
    tier_vendor: Option<String>,
    tier_name: Option<String>,
    model_ids: Vec<String>,
    fallback_any: bool,
    reasoning_effort: Option<String>,
    enabled: bool,
    interval_secs: i32,
    last_run_at_ms: Option<i64>,
    updated_at_ms: i64,
}

#[derive(Serialize)]
pub struct RuleList {
    items: Vec<RuleView>,
}

#[derive(Serialize)]
pub struct DeletedRule {
    id: Uuid,
}

#[derive(Deserialize)]
pub struct RuleInput {
    kind: String,
    #[serde(default)]
    tier_id: Option<String>,
    model_ids: Vec<String>,
    #[serde(default)]
    fallback_any: bool,
    #[serde(default)]
    reasoning_effort: Option<String>,
    #[serde(default = "default_enabled")]
    enabled: bool,
    #[serde(default = "default_interval_secs")]
    interval_secs: i32,
}

fn default_enabled() -> bool {
    true
}

fn default_interval_secs() -> i32 {
    DEFAULT_INTERVAL_SECS
}

#[derive(Debug, PartialEq, Eq)]
struct RuleFields {
    kind: &'static str,
    tier_id: Option<String>,
    model_ids: Vec<String>,
    fallback_any: bool,
    reasoning_effort: Option<&'static str>,
    enabled: bool,
    interval_secs: i32,
}

pub async fn list(State(state): State<AppState>) -> Result<ApiResponse<RuleList>, ApiError> {
    let items: Vec<RuleView> = sqlx::query_as(select_rules!(
        "ORDER BY r.kind, r.tier_id IS NOT NULL, t.sort_order, t.vendor, t.name"
    ))
    .fetch_all(&state.db)
    .await
    .map_err(internal("list quality rules"))?;
    Ok(ApiResponse::ok(RuleList { items }))
}

pub async fn create(
    State(state): State<AppState>,
    payload: Result<Json<RuleInput>, JsonRejection>,
) -> Result<ApiResponse<RuleView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate(input)?;
    ensure_references(&state, &fields).await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO quality_probe_rules
            (kind, tier_id, model_ids, fallback_any, reasoning_effort, enabled, interval_secs)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id",
    )
    .bind(fields.kind)
    .bind(fields.tier_id.as_deref())
    .bind(&fields.model_ids)
    .bind(fields.fallback_any)
    .bind(fields.reasoning_effort)
    .bind(fields.enabled)
    .bind(fields.interval_secs)
    .fetch_one(&state.db)
    .await
    .map_err(write_error("create quality rule"))?;
    Ok(ApiResponse::created(fetch(&state, id).await?))
}

pub async fn update(
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<RuleInput>, JsonRejection>,
) -> Result<ApiResponse<RuleView>, ApiError> {
    let Json(input) = payload?;
    let id = parse_id(&id)?;
    let fields = validate(input)?;
    ensure_references(&state, &fields).await?;
    let updated: Option<Uuid> = sqlx::query_scalar(
        "UPDATE quality_probe_rules
         SET kind = $2, tier_id = $3, model_ids = $4, fallback_any = $5,
             reasoning_effort = $6, enabled = $7, interval_secs = $8
         WHERE id = $1
         RETURNING id",
    )
    .bind(id)
    .bind(fields.kind)
    .bind(fields.tier_id.as_deref())
    .bind(&fields.model_ids)
    .bind(fields.fallback_any)
    .bind(fields.reasoning_effort)
    .bind(fields.enabled)
    .bind(fields.interval_secs)
    .fetch_optional(&state.db)
    .await
    .map_err(write_error("update quality rule"))?;
    updated.ok_or(ApiError::QualityRuleNotFound)?;
    Ok(ApiResponse::ok(fetch(&state, id).await?))
}

pub async fn delete(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<ApiResponse<DeletedRule>, ApiError> {
    let id = parse_id(&id)?;
    let result = sqlx::query("DELETE FROM quality_probe_rules WHERE id = $1")
        .bind(id)
        .execute(&state.db)
        .await
        .map_err(internal("delete quality rule"))?;
    if result.rows_affected() == 0 {
        return Err(ApiError::QualityRuleNotFound);
    }
    Ok(ApiResponse::ok(DeletedRule { id }))
}

async fn fetch(state: &AppState, id: Uuid) -> Result<RuleView, ApiError> {
    sqlx::query_as(select_rules!("WHERE r.id = $1"))
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(internal("fetch quality rule"))?
        .ok_or(ApiError::QualityRuleNotFound)
}

async fn ensure_references(state: &AppState, fields: &RuleFields) -> Result<(), ApiError> {
    if let Some(tier_id) = &fields.tier_id {
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM channel_tiers WHERE id = $1)")
                .bind(tier_id)
                .fetch_one(&state.db)
                .await
                .map_err(internal("check quality rule tier"))?;
        if !exists {
            return Err(ApiError::ChannelTierUnavailable);
        }
    }
    let found: i64 =
        sqlx::query_scalar("SELECT count(*) FROM base_models WHERE id = ANY($1) AND NOT is_image")
            .bind(&fields.model_ids)
            .fetch_one(&state.db)
            .await
            .map_err(internal("check quality rule models"))?;
    if found != fields.model_ids.len() as i64 {
        return Err(ApiError::QualityRuleInvalid);
    }
    Ok(())
}

fn validate(input: RuleInput) -> Result<RuleFields, ApiError> {
    let kind = match input.kind.trim() {
        "candy" => "candy",
        "pelican" => "pelican",
        _ => return Err(ApiError::QualityRuleInvalid),
    };
    let tier_id = input
        .tier_id
        .map(|t| t.trim().to_owned())
        .filter(|t| !t.is_empty());
    let mut seen = HashSet::new();
    let mut model_ids = Vec::with_capacity(input.model_ids.len());
    for raw in input.model_ids {
        let id = raw.trim().to_owned();
        if id.is_empty() || id.chars().count() > MAX_MODEL_ID_CHARS || !seen.insert(id.clone()) {
            return Err(ApiError::QualityRuleInvalid);
        }
        model_ids.push(id);
    }
    if model_ids.is_empty() || model_ids.len() > MAX_MODELS {
        return Err(ApiError::QualityRuleInvalid);
    }
    let reasoning_effort = match input
        .reasoning_effort
        .as_deref()
        .map(str::trim)
        .filter(|e| !e.is_empty())
    {
        None => None,
        Some(raw) => Some(
            REASONING_EFFORTS
                .into_iter()
                .find(|e| *e == raw)
                .ok_or(ApiError::QualityRuleInvalid)?,
        ),
    };
    if !(MIN_INTERVAL_SECS..=MAX_INTERVAL_SECS).contains(&input.interval_secs) {
        return Err(ApiError::QualityRuleInvalid);
    }
    Ok(RuleFields {
        kind,
        tier_id,
        model_ids,
        fallback_any: input.fallback_any,
        reasoning_effort,
        enabled: input.enabled,
        interval_secs: input.interval_secs,
    })
}

fn parse_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| ApiError::QualityRuleNotFound)
}

fn write_error(context: &'static str) -> impl FnOnce(sqlx::Error) -> ApiError {
    move |error| match &error {
        sqlx::Error::Database(db) if db.is_unique_violation() => ApiError::QualityRuleExists,
        sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
            ApiError::ChannelTierUnavailable
        }
        _ => internal(context)(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(kind: &str, models: &[&str], effort: Option<&str>) -> RuleInput {
        RuleInput {
            kind: kind.into(),
            tier_id: Some("  ".into()),
            model_ids: models.iter().map(|m| (*m).to_owned()).collect(),
            fallback_any: true,
            reasoning_effort: effort.map(str::to_owned),
            enabled: true,
            interval_secs: DEFAULT_INTERVAL_SECS,
        }
    }

    #[test]
    fn validate_accepts_and_normalizes() {
        let fields = validate(input(
            "pelican",
            &[" gpt-6.3-astra ", "gpt-6.2-astra"],
            Some("high"),
        ))
        .unwrap();
        assert_eq!(fields.kind, "pelican");
        assert_eq!(fields.tier_id, None);
        assert_eq!(fields.model_ids, vec!["gpt-6.3-astra", "gpt-6.2-astra"]);
        assert_eq!(fields.reasoning_effort, Some("high"));
        assert_eq!(fields.interval_secs, DEFAULT_INTERVAL_SECS);
        let blank = validate(input("candy", &["m"], Some(""))).unwrap();
        assert_eq!(blank.reasoning_effort, None);
    }

    #[test]
    fn validate_rejects_bad_input() {
        for bad in [
            input("other", &["m"], None),
            input("candy", &[], None),
            input("candy", &["m", "m"], None),
            input("candy", &[" "], None),
            input("candy", &["m"], Some("max")),
        ] {
            assert_eq!(validate(bad), Err(ApiError::QualityRuleInvalid));
        }
        let many: Vec<String> = (0..=MAX_MODELS).map(|i| format!("m{i}")).collect();
        let refs: Vec<&str> = many.iter().map(String::as_str).collect();
        assert_eq!(
            validate(input("candy", &refs, None)),
            Err(ApiError::QualityRuleInvalid)
        );
        for secs in [0, MIN_INTERVAL_SECS - 1, MAX_INTERVAL_SECS + 1] {
            let mut bad = input("candy", &["m"], None);
            bad.interval_secs = secs;
            assert_eq!(validate(bad), Err(ApiError::QualityRuleInvalid));
        }
    }
}
