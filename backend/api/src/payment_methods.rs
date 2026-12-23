use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    epay, gmpay,
    payment_gateways::{Variant, is_token_selector},
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_CODE_LEN: usize = 32;
const MAX_NAME_CHARS: usize = 40;
const MAX_DESCRIPTION_CHARS: usize = 200;
const MAX_SORT_ORDER: i32 = 99_999;
const MAX_FEE_BPS: i32 = 10_000;
const MAX_EXCHANGE_RATE_MICROS: i64 = 1_000_000_000_000;
const MAX_AMOUNT_MICROS: i64 = 1_000_000_000_000;
const CURRENCIES: [&str; 3] = ["CNY", "USD", "USDT"];

macro_rules! select_methods {
    ($tail:literal) => {
        concat!(
            "SELECT code, name, description, pay_currency, exchange_rate_micros, fee_bps,
                fee_fixed_micros, min_amount_micros, max_amount_micros, is_active, sort_order,
                gateway_id, gateway_channel,
                (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS updated_at_ms
             FROM payment_methods ",
            $tail
        )
    };
}

macro_rules! returning_method {
    () => {
        "RETURNING code, name, description, pay_currency, exchange_rate_micros, fee_bps,
            fee_fixed_micros, min_amount_micros, max_amount_micros, is_active, sort_order,
            gateway_id, gateway_channel,
            (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS updated_at_ms"
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct MethodView {
    code: String,
    name: String,
    description: Option<String>,
    pay_currency: String,
    exchange_rate_micros: i64,
    fee_bps: i32,
    fee_fixed_micros: i64,
    min_amount_micros: Option<i64>,
    max_amount_micros: Option<i64>,
    is_active: bool,
    sort_order: i32,
    gateway_id: Option<Uuid>,
    gateway_channel: Option<String>,
    updated_at_ms: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct MethodOption {
    code: String,
    name: String,
    description: Option<String>,
    pay_currency: String,
    exchange_rate_micros: i64,
    fee_bps: i32,
    fee_fixed_micros: i64,
    min_amount_micros: Option<i64>,
    max_amount_micros: Option<i64>,
    sort_order: i32,
}

#[derive(Serialize)]
pub struct MethodList<T> {
    items: Vec<T>,
}

#[derive(Deserialize)]
pub struct MethodFieldsInput {
    name: String,
    #[serde(default)]
    description: Option<String>,
    pay_currency: String,
    exchange_rate_micros: i64,
    fee_bps: i32,
    fee_fixed_micros: i64,
    #[serde(default)]
    min_amount_micros: Option<i64>,
    #[serde(default)]
    max_amount_micros: Option<i64>,
    is_active: bool,
    sort_order: i32,
    #[serde(default)]
    gateway_id: Option<Uuid>,
    #[serde(default)]
    gateway_channel: Option<String>,
}

#[derive(Deserialize)]
pub struct CreateMethodInput {
    code: String,
    #[serde(flatten)]
    fields: MethodFieldsInput,
}

#[derive(Serialize)]
pub struct DeletedMethod {
    code: String,
}

#[derive(Deserialize)]
pub struct ActiveInput {
    is_active: bool,
}

#[derive(Debug, PartialEq)]
struct MethodFields {
    name: String,
    description: Option<String>,
    pay_currency: String,
    exchange_rate_micros: i64,
    fee_bps: i32,
    fee_fixed_micros: i64,
    min_amount_micros: Option<i64>,
    max_amount_micros: Option<i64>,
    is_active: bool,
    sort_order: i32,
    gateway_id: Option<Uuid>,
    gateway_channel: Option<String>,
}

pub async fn list(
    State(state): State<AppState>,
) -> Result<ApiResponse<MethodList<MethodView>>, ApiError> {
    let items: Vec<MethodView> = sqlx::query_as(select_methods!("ORDER BY sort_order, code"))
        .fetch_all(&state.db)
        .await
        .map_err(internal("list payment methods"))?;
    Ok(ApiResponse::ok(MethodList { items }))
}

pub async fn list_options(
    State(state): State<AppState>,
) -> Result<ApiResponse<MethodList<MethodOption>>, ApiError> {
    let items: Vec<MethodOption> = sqlx::query_as(
        "SELECT m.code, m.name, m.description, m.pay_currency, m.exchange_rate_micros, m.fee_bps,
            m.fee_fixed_micros, m.min_amount_micros, m.max_amount_micros, m.sort_order
         FROM payment_methods m
         JOIN payment_gateways g ON g.id = m.gateway_id
         WHERE m.is_active AND g.is_active
         ORDER BY m.sort_order, m.code",
    )
    .fetch_all(&state.db)
    .await
    .map_err(internal("list payment method options"))?;
    Ok(ApiResponse::ok(MethodList { items }))
}

pub async fn create(
    State(state): State<AppState>,
    payload: Result<Json<CreateMethodInput>, JsonRejection>,
) -> Result<ApiResponse<MethodView>, ApiError> {
    let Json(input) = payload?;
    let code = normalize_code(&input.code)?;
    let fields = validate_fields(input.fields)?;
    check_gateway_compat(&state, &fields).await?;
    let created: Option<MethodView> = sqlx::query_as(concat!(
        "INSERT INTO payment_methods (code, name, description, pay_currency,
            exchange_rate_micros, fee_bps, fee_fixed_micros, min_amount_micros,
            max_amount_micros, is_active, sort_order, gateway_id, gateway_channel)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (code) DO NOTHING ",
        returning_method!()
    ))
    .bind(&code)
    .bind(&fields.name)
    .bind(&fields.description)
    .bind(&fields.pay_currency)
    .bind(fields.exchange_rate_micros)
    .bind(fields.fee_bps)
    .bind(fields.fee_fixed_micros)
    .bind(fields.min_amount_micros)
    .bind(fields.max_amount_micros)
    .bind(fields.is_active)
    .bind(fields.sort_order)
    .bind(fields.gateway_id)
    .bind(&fields.gateway_channel)
    .fetch_optional(&state.db)
    .await
    .map_err(map_write_error("create payment method"))?;
    created
        .map(ApiResponse::created)
        .ok_or(ApiError::PaymentMethodExists)
}

pub async fn update(
    State(state): State<AppState>,
    Path(code): Path<String>,
    payload: Result<Json<MethodFieldsInput>, JsonRejection>,
) -> Result<ApiResponse<MethodView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate_fields(input)?;
    check_gateway_compat(&state, &fields).await?;
    let updated: Option<MethodView> = sqlx::query_as(concat!(
        "UPDATE payment_methods SET name = $2, description = $3, pay_currency = $4,
            exchange_rate_micros = $5, fee_bps = $6, fee_fixed_micros = $7,
            min_amount_micros = $8, max_amount_micros = $9, is_active = $10, sort_order = $11,
            gateway_id = $12, gateway_channel = $13
         WHERE code = $1 ",
        returning_method!()
    ))
    .bind(&code)
    .bind(&fields.name)
    .bind(&fields.description)
    .bind(&fields.pay_currency)
    .bind(fields.exchange_rate_micros)
    .bind(fields.fee_bps)
    .bind(fields.fee_fixed_micros)
    .bind(fields.min_amount_micros)
    .bind(fields.max_amount_micros)
    .bind(fields.is_active)
    .bind(fields.sort_order)
    .bind(fields.gateway_id)
    .bind(&fields.gateway_channel)
    .fetch_optional(&state.db)
    .await
    .map_err(map_write_error("update payment method"))?;
    updated
        .map(ApiResponse::ok)
        .ok_or(ApiError::PaymentMethodNotFound)
}

pub async fn set_active(
    State(state): State<AppState>,
    Path(code): Path<String>,
    payload: Result<Json<ActiveInput>, JsonRejection>,
) -> Result<ApiResponse<MethodView>, ApiError> {
    let Json(input) = payload?;
    let updated: Option<MethodView> = sqlx::query_as(concat!(
        "UPDATE payment_methods SET is_active = $2 WHERE code = $1 ",
        returning_method!()
    ))
    .bind(&code)
    .bind(input.is_active)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("set payment method active"))?;
    updated
        .map(ApiResponse::ok)
        .ok_or(ApiError::PaymentMethodNotFound)
}

pub async fn delete(
    State(state): State<AppState>,
    Path(code): Path<String>,
) -> Result<ApiResponse<DeletedMethod>, ApiError> {
    let result = sqlx::query("DELETE FROM payment_methods WHERE code = $1")
        .bind(&code)
        .execute(&state.db)
        .await
        .map_err(|error| match &error {
            sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
                ApiError::PaymentMethodInUse
            }
            _ => internal("delete payment method")(error),
        })?;
    if result.rows_affected() == 0 {
        return Err(ApiError::PaymentMethodNotFound);
    }
    Ok(ApiResponse::ok(DeletedMethod { code }))
}

pub(crate) fn normalize_method_code(raw: &str) -> Option<String> {
    let code = raw.trim().to_ascii_lowercase();
    let bytes = code.as_bytes();
    let valid = (2..=MAX_CODE_LEN).contains(&bytes.len())
        && bytes[0].is_ascii_lowercase()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'_');
    valid.then_some(code)
}

pub(crate) fn normalize_method_text(
    name: &str,
    description: Option<&str>,
) -> Option<(String, Option<String>)> {
    let name = name.trim();
    let name_chars = name.chars().count();
    if name_chars == 0 || name_chars > MAX_NAME_CHARS {
        return None;
    }
    let description = description
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    if description
        .as_deref()
        .is_some_and(|s| s.chars().count() > MAX_DESCRIPTION_CHARS)
    {
        return None;
    }
    Some((name.to_owned(), description))
}

pub(crate) fn normalize_currency(raw: &str) -> Option<String> {
    let currency = raw.trim().to_ascii_uppercase();
    CURRENCIES.contains(&currency.as_str()).then_some(currency)
}

pub(crate) fn pricing_valid(
    exchange_rate_micros: i64,
    fee_bps: i32,
    fee_fixed_micros: i64,
    min_amount_micros: Option<i64>,
    max_amount_micros: Option<i64>,
    sort_order: i32,
) -> bool {
    let amount_ok = |v: Option<i64>| v.is_none_or(|n| (1..=MAX_AMOUNT_MICROS).contains(&n));
    let range_ok = match (min_amount_micros, max_amount_micros) {
        (Some(min), Some(max)) => max >= min,
        _ => true,
    };
    (1..=MAX_EXCHANGE_RATE_MICROS).contains(&exchange_rate_micros)
        && (0..=MAX_FEE_BPS).contains(&fee_bps)
        && (0..=MAX_AMOUNT_MICROS).contains(&fee_fixed_micros)
        && (0..=MAX_SORT_ORDER).contains(&sort_order)
        && amount_ok(min_amount_micros)
        && amount_ok(max_amount_micros)
        && range_ok
}

fn map_write_error(context: &'static str) -> impl FnOnce(sqlx::Error) -> ApiError {
    move |error| match &error {
        sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
            ApiError::PaymentGatewayNotFound
        }
        _ => internal(context)(error),
    }
}

fn normalize_gateway(
    gateway_id: Option<Uuid>,
    gateway_channel: Option<&str>,
) -> Result<(Option<Uuid>, Option<String>), ApiError> {
    let channel = gateway_channel
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_ascii_lowercase);
    match (gateway_id, channel) {
        (None, None) => Ok((None, None)),
        (Some(id), Some(channel))
            if epay::CHANNELS.contains(&channel.as_str())
                || channel == gmpay::AUTO_CHANNEL
                || is_token_selector(&channel) =>
        {
            Ok((Some(id), Some(channel)))
        }
        _ => Err(ApiError::PaymentMethodInvalid),
    }
}

async fn check_gateway_compat(state: &AppState, fields: &MethodFields) -> Result<(), ApiError> {
    let (Some(gateway_id), Some(channel)) = (fields.gateway_id, fields.gateway_channel.as_deref())
    else {
        return Ok(());
    };
    let variant: Option<String> =
        sqlx::query_scalar("SELECT variant FROM payment_gateways WHERE id = $1")
            .bind(gateway_id)
            .fetch_optional(&state.db)
            .await
            .map_err(internal("load gateway variant"))?;
    let variant = variant
        .as_deref()
        .and_then(Variant::parse)
        .ok_or(ApiError::PaymentGatewayNotFound)?;
    if variant.accepts_channel(channel) && variant.accepts_currency(&fields.pay_currency) {
        Ok(())
    } else {
        Err(ApiError::PaymentMethodInvalid)
    }
}

fn normalize_code(raw: &str) -> Result<String, ApiError> {
    normalize_method_code(raw).ok_or(ApiError::PaymentMethodInvalid)
}

fn validate_fields(input: MethodFieldsInput) -> Result<MethodFields, ApiError> {
    let (name, description) = normalize_method_text(&input.name, input.description.as_deref())
        .ok_or(ApiError::PaymentMethodInvalid)?;
    let pay_currency =
        normalize_currency(&input.pay_currency).ok_or(ApiError::PaymentMethodInvalid)?;
    if !pricing_valid(
        input.exchange_rate_micros,
        input.fee_bps,
        input.fee_fixed_micros,
        input.min_amount_micros,
        input.max_amount_micros,
        input.sort_order,
    ) {
        return Err(ApiError::PaymentMethodInvalid);
    }
    let (gateway_id, gateway_channel) =
        normalize_gateway(input.gateway_id, input.gateway_channel.as_deref())?;
    Ok(MethodFields {
        name,
        description,
        pay_currency,
        exchange_rate_micros: input.exchange_rate_micros,
        fee_bps: input.fee_bps,
        fee_fixed_micros: input.fee_fixed_micros,
        min_amount_micros: input.min_amount_micros,
        max_amount_micros: input.max_amount_micros,
        is_active: input.is_active,
        sort_order: input.sort_order,
        gateway_id,
        gateway_channel,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> MethodFieldsInput {
        MethodFieldsInput {
            name: " 支付宝 ".into(),
            description: Some("  ".into()),
            pay_currency: "cny".into(),
            exchange_rate_micros: 7_200_000,
            fee_bps: 0,
            fee_fixed_micros: 0,
            min_amount_micros: Some(5_000_000),
            max_amount_micros: Some(5_000_000_000),
            is_active: true,
            sort_order: 10,
            gateway_id: None,
            gateway_channel: None,
        }
    }

    #[test]
    fn normalize_code_accepts_valid_and_lowercases() {
        assert_eq!(normalize_code(" Alipay ").unwrap(), "alipay");
        assert_eq!(normalize_code("usdt_trc20").unwrap(), "usdt_trc20");
    }

    #[test]
    fn normalize_code_rejects_invalid() {
        for raw in [
            "",
            "a",
            "1pay",
            "_pay",
            "ali-pay",
            "支付宝",
            "a b",
            &"a".repeat(33),
        ] {
            assert_eq!(
                normalize_code(raw).unwrap_err(),
                ApiError::PaymentMethodInvalid,
                "{raw}"
            );
        }
    }

    #[test]
    fn validate_fields_normalizes() {
        let fields = validate_fields(sample()).unwrap();
        assert_eq!(fields.name, "支付宝");
        assert_eq!(fields.description, None);
        assert_eq!(fields.pay_currency, "CNY");
    }

    #[test]
    fn validate_fields_rejects_out_of_range() {
        let cases: [fn(&mut MethodFieldsInput); 9] = [
            |i| i.name = "  ".into(),
            |i| i.name = "名".repeat(41),
            |i| i.description = Some("说".repeat(201)),
            |i| i.pay_currency = "EUR".into(),
            |i| i.exchange_rate_micros = 0,
            |i| i.fee_bps = 10_001,
            |i| i.fee_fixed_micros = -1,
            |i| i.min_amount_micros = Some(0),
            |i| i.max_amount_micros = Some(1_000_000),
        ];
        for mutate in cases {
            let mut input = sample();
            mutate(&mut input);
            assert_eq!(
                validate_fields(input).unwrap_err(),
                ApiError::PaymentMethodInvalid
            );
        }
    }

    #[test]
    fn gateway_binding_requires_pair_and_known_channel_shape() {
        let id = Some(Uuid::nil());
        assert_eq!(
            normalize_gateway(id, Some(" WXPAY ")).unwrap(),
            (id, Some("wxpay".into()))
        );
        assert_eq!(
            normalize_gateway(id, Some("USDT.Tron")).unwrap(),
            (id, Some("usdt.tron".into()))
        );
        assert_eq!(normalize_gateway(None, Some(" ")).unwrap(), (None, None));
        for (gid, channel) in [
            (id, None),
            (None, Some("alipay")),
            (id, Some("paypal")),
            (id, Some("usdt")),
        ] {
            assert_eq!(
                normalize_gateway(gid, channel).unwrap_err(),
                ApiError::PaymentMethodInvalid
            );
        }
    }

    #[test]
    fn validate_fields_allows_unbounded_limits() {
        let mut input = sample();
        input.min_amount_micros = None;
        input.max_amount_micros = None;
        assert!(validate_fields(input).is_ok());
    }
}
