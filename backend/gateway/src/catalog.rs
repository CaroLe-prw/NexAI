use axum::{
    Json,
    http::HeaderMap,
    response::{IntoResponse, Response},
};
use common::{PgPool, upstream::Protocol};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{
    auth::AuthedKey,
    billing::ModelPricing,
    codex::{self, CodexModel},
    error::{GatewayError, internal},
    routing::Candidate,
};

#[derive(sqlx::FromRow)]
struct ListedModel {
    id: String,
    display_name: String,
    vendor: String,
    context_length: Option<i32>,
    created_at_secs: i64,
    created_at_iso: String,
}

pub async fn load_model(db: &PgPool, id: &str) -> Result<Option<ModelPricing>, GatewayError> {
    sqlx::query_as(
        "SELECT b.id, b.context_length, b.input_price_micros, b.output_price_micros, b.cache_read_price_micros,
            b.cache_write_5m_price_micros, b.cache_write_1h_price_micros, b.long_context_enabled,
            b.long_context_threshold, b.long_context_input_multiplier_bps,
            b.long_context_output_multiplier_bps, tp.id AS time_price_id,
            tp.input_multiplier_bps AS time_input_bps, tp.output_multiplier_bps AS time_output_bps,
            low.id AS low_time_price_id, low.input_multiplier_bps AS low_time_input_bps,
            low.output_multiplier_bps AS low_time_output_bps,
            high.id AS high_time_price_id, high.input_multiplier_bps AS high_time_input_bps,
            high.output_multiplier_bps AS high_time_output_bps
         FROM base_models b
         LEFT JOIN LATERAL (
             SELECT t.id, t.input_multiplier_bps, t.output_multiplier_bps
             FROM base_model_time_prices t
             CROSS JOIN LATERAL (
                 SELECT moment::time AS at, EXTRACT(ISODOW FROM moment)::smallint AS weekday
                 FROM (SELECT now() AT TIME ZONE t.timezone AS moment) clock
             ) local
             WHERE t.base_model_id = b.id AND t.is_active AND local.weekday = ANY(t.weekdays)
               AND EXISTS (
                   SELECT 1 FROM unnest(t.start_times, t.end_times) AS w(start_at, end_at)
                   WHERE CASE WHEN w.start_at < w.end_at
                              THEN local.at >= w.start_at AND local.at < w.end_at
                              ELSE local.at >= w.start_at OR local.at < w.end_at END)
             ORDER BY t.id
             LIMIT 1
         ) tp ON true
         LEFT JOIN LATERAL (
             SELECT t.id, t.input_multiplier_bps, t.output_multiplier_bps
             FROM base_model_time_prices t
             WHERE t.base_model_id = b.id AND t.is_active
               AND t.input_multiplier_bps + t.output_multiplier_bps < 20000
             ORDER BY t.input_multiplier_bps + t.output_multiplier_bps, t.id
             LIMIT 1
         ) low ON true
         LEFT JOIN LATERAL (
             SELECT t.id, t.input_multiplier_bps, t.output_multiplier_bps
             FROM base_model_time_prices t
             WHERE t.base_model_id = b.id AND t.is_active
               AND t.input_multiplier_bps + t.output_multiplier_bps > 20000
             ORDER BY t.input_multiplier_bps + t.output_multiplier_bps DESC, t.id
             LIMIT 1
         ) high ON true
         WHERE b.id = $1 AND b.is_active",
    )
    .bind(id)
    .fetch_optional(db)
    .await
    .map_err(internal("load model pricing"))
}

pub async fn load_candidates(
    db: &PgPool,
    key_id: Uuid,
    model: &str,
    merchant: Option<&str>,
) -> Result<Vec<Candidate>, GatewayError> {
    sqlx::query_as(
        "SELECT l.id AS listing_id, c.id AS channel_id, m.id AS merchant_id,
            m.owner_user_id AS merchant_user_id, c.protocol, l.upstream_model, c.base_url,
            c.api_key_ciphertext, c.api_key_nonce,
            effective_multiplier_bps(l.multiplier_bps, c.pending_multiplier_bps,
                c.multiplier_effective_at) AS multiplier_bps, m.fee_bps,
            c.long_context_surcharge, c.time_price_mode,
            l.rpm_limit AS listing_rpm, c.rpm_limit AS channel_rpm,
            CASE WHEN lm.probe_total > 0
                 THEN (lm.probe_ok::bigint * 10000 / lm.probe_total)::int END AS success_bps,
            lm.avg_ttft_ms, lm.cache_hit_bps, kb.position, kb.weight
         FROM listings l
         JOIN channels c ON c.id = l.channel_id
         JOIN merchants m ON m.id = l.merchant_id
         LEFT JOIN listing_metrics lm ON lm.listing_id = l.id
         LEFT JOIN api_key_bindings kb ON kb.channel_id = c.id AND kb.api_key_id = $2
         WHERE l.base_model_id = $1 AND l.status = 'active' AND c.status = 'active'
           AND m.status = 'approved' AND ($3::text IS NULL OR lower(m.slug) = lower($3))",
    )
    .bind(model)
    .bind(key_id)
    .bind(merchant)
    .fetch_all(db)
    .await
    .map_err(internal("load route candidates"))
}

pub async fn list_models(
    db: &PgPool,
    key: &AuthedKey,
    protocol: Protocol,
    codex_version: Option<&str>,
    headers: &HeaderMap,
) -> Result<Response, GatewayError> {
    let gemini_only = protocol == Protocol::Gemini;
    let channel_protocol = (gemini_only || codex_version.is_some()).then(|| protocol.as_str());
    let models: Vec<ListedModel> = sqlx::query_as(
        "SELECT b.id, b.display_name, b.vendor, b.context_length,
            EXTRACT(EPOCH FROM b.created_at)::bigint AS created_at_secs,
            to_char(b.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')
                AS created_at_iso
         FROM base_models b
         WHERE b.is_active AND EXISTS (
             SELECT 1 FROM listings l
             JOIN channels c ON c.id = l.channel_id
             JOIN merchants m ON m.id = l.merchant_id
             WHERE l.base_model_id = b.id AND l.status = 'active' AND c.status = 'active'
               AND m.status = 'approved' AND ($1::text IS NULL OR c.protocol = $1))
         ORDER BY b.vendor, b.id",
    )
    .bind(channel_protocol)
    .fetch_all(db)
    .await
    .map_err(internal("list gateway models"))?;
    let models: Vec<ListedModel> = models
        .into_iter()
        .filter(|model| key.allows_model(&model.id))
        .collect();
    let body = if gemini_only {
        gemini_list(&models)
    } else if let Some(version) = codex_version {
        let models = models.iter().map(|m| CodexModel {
            id: &m.id,
            display_name: &m.display_name,
            context_length: m.context_length,
        });
        codex::model_list(version, models)
    } else if headers.contains_key("anthropic-version") {
        anthropic_list(&models)
    } else {
        openai_list(&models)
    };
    Ok(Json(body).into_response())
}

fn openai_list(models: &[ListedModel]) -> Value {
    let data: Vec<Value> = models
        .iter()
        .map(|m| {
            json!({
                "id": m.id,
                "object": "model",
                "type": "model",
                "display_name": m.display_name,
                "created": m.created_at_secs,
                "owned_by": m.vendor,
            })
        })
        .collect();
    json!({ "object": "list", "data": data })
}

fn anthropic_list(models: &[ListedModel]) -> Value {
    let data: Vec<Value> = models
        .iter()
        .map(|m| {
            json!({ "type": "model", "id": m.id, "display_name": m.display_name, "created_at": m.created_at_iso })
        })
        .collect();
    json!({
        "data": data,
        "has_more": false,
        "first_id": models.first().map(|m| &m.id),
        "last_id": models.last().map(|m| &m.id),
    })
}

fn gemini_list(models: &[ListedModel]) -> Value {
    let models: Vec<Value> = models
        .iter()
        .map(|m| {
            json!({
                "name": format!("models/{}", m.id),
                "displayName": m.display_name,
                "supportedGenerationMethods": ["generateContent", "streamGenerateContent"],
            })
        })
        .collect();
    json!({ "models": models })
}
