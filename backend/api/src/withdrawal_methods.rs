use std::collections::HashSet;

use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};

use crate::{
    payment_methods::{
        normalize_currency, normalize_method_code, normalize_method_text, pricing_valid,
    },
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_ACCOUNT_FIELDS: usize = 20;
const MAX_FIELD_LABEL_CHARS: usize = 32;
const MAX_FIELD_PLACEHOLDER_CHARS: usize = 100;

macro_rules! method_columns {
    () => {
        "code, name, description, account_fields::text AS account_fields, payout_currency,
            exchange_rate_micros, fee_bps, fee_fixed_micros, min_amount_micros,
            max_amount_micros, is_active, sort_order,
            (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS updated_at_ms"
    };
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AccountField {
    pub(crate) key: String,
    pub(crate) label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) placeholder: Option<String>,
    pub(crate) required: bool,
}

#[derive(sqlx::FromRow)]
struct MethodRow {
    code: String,
    name: String,
    description: Option<String>,
    account_fields: String,
    payout_currency: String,
    exchange_rate_micros: i64,
    fee_bps: i32,
    fee_fixed_micros: i64,
    min_amount_micros: Option<i64>,
    max_amount_micros: Option<i64>,
    is_active: bool,
    sort_order: i32,
    updated_at_ms: i64,
}

#[derive(Serialize)]
pub struct MethodView {
    code: String,
    name: String,
    description: Option<String>,
    account_fields: Vec<AccountField>,
    payout_currency: String,
    exchange_rate_micros: i64,
    fee_bps: i32,
    fee_fixed_micros: i64,
    min_amount_micros: Option<i64>,
    max_amount_micros: Option<i64>,
    is_active: bool,
    sort_order: i32,
    updated_at_ms: i64,
}

#[derive(Serialize)]
pub struct MethodList {
    items: Vec<MethodView>,
}

#[derive(Serialize)]
pub struct DeletedMethod {
    code: String,
}

#[derive(Deserialize)]
pub struct MethodFieldsInput {
    name: String,
    #[serde(default)]
    description: Option<String>,
    account_fields: Vec<AccountField>,
    payout_currency: String,
    exchange_rate_micros: i64,
    fee_bps: i32,
    fee_fixed_micros: i64,
    #[serde(default)]
    min_amount_micros: Option<i64>,
    #[serde(default)]
    max_amount_micros: Option<i64>,
    is_active: bool,
    sort_order: i32,
}

#[derive(Deserialize)]
pub struct CreateMethodInput {
    code: String,
    #[serde(flatten)]
    fields: MethodFieldsInput,
}

#[derive(Deserialize)]
pub struct ActiveInput {
    is_active: bool,
}

#[derive(Debug)]
struct MethodFields {
    name: String,
    description: Option<String>,
    account_fields_json: String,
    payout_currency: String,
    exchange_rate_micros: i64,
    fee_bps: i32,
    fee_fixed_micros: i64,
    min_amount_micros: Option<i64>,
    max_amount_micros: Option<i64>,
    is_active: bool,
    sort_order: i32,
}

impl MethodRow {
    fn into_view(self) -> Result<MethodView, ApiError> {
        let account_fields: Vec<AccountField> = serde_json::from_str(&self.account_fields)
            .map_err(internal("decode withdrawal account_fields"))?;
        Ok(MethodView {
            code: self.code,
            name: self.name,
            description: self.description,
            account_fields,
            payout_currency: self.payout_currency,
            exchange_rate_micros: self.exchange_rate_micros,
            fee_bps: self.fee_bps,
            fee_fixed_micros: self.fee_fixed_micros,
            min_amount_micros: self.min_amount_micros,
            max_amount_micros: self.max_amount_micros,
            is_active: self.is_active,
            sort_order: self.sort_order,
            updated_at_ms: self.updated_at_ms,
        })
    }
}

pub async fn list(State(state): State<AppState>) -> Result<ApiResponse<MethodList>, ApiError> {
    let rows: Vec<MethodRow> = sqlx::query_as(concat!(
        "SELECT ",
        method_columns!(),
        " FROM withdrawal_methods ORDER BY sort_order, code"
    ))
    .fetch_all(&state.db)
    .await
    .map_err(internal("list withdrawal methods"))?;
    let items = rows
        .into_iter()
        .map(MethodRow::into_view)
        .collect::<Result<Vec<_>, _>>()?;
    Ok(ApiResponse::ok(MethodList { items }))
}

pub async fn create(
    State(state): State<AppState>,
    payload: Result<Json<CreateMethodInput>, JsonRejection>,
) -> Result<ApiResponse<MethodView>, ApiError> {
    let Json(input) = payload?;
    let code = normalize_method_code(&input.code).ok_or(ApiError::WithdrawalMethodInvalid)?;
    let fields = validate_fields(input.fields)?;
    let created: Option<MethodRow> = sqlx::query_as(concat!(
        "INSERT INTO withdrawal_methods (code, name, description, account_fields,
            payout_currency, exchange_rate_micros, fee_bps, fee_fixed_micros,
            min_amount_micros, max_amount_micros, is_active, sort_order)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (code) DO NOTHING
         RETURNING ",
        method_columns!()
    ))
    .bind(&code)
    .bind(&fields.name)
    .bind(&fields.description)
    .bind(&fields.account_fields_json)
    .bind(&fields.payout_currency)
    .bind(fields.exchange_rate_micros)
    .bind(fields.fee_bps)
    .bind(fields.fee_fixed_micros)
    .bind(fields.min_amount_micros)
    .bind(fields.max_amount_micros)
    .bind(fields.is_active)
    .bind(fields.sort_order)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("create withdrawal method"))?;
    let row = created.ok_or(ApiError::WithdrawalMethodExists)?;
    Ok(ApiResponse::created(row.into_view()?))
}

pub async fn update(
    State(state): State<AppState>,
    Path(code): Path<String>,
    payload: Result<Json<MethodFieldsInput>, JsonRejection>,
) -> Result<ApiResponse<MethodView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate_fields(input)?;
    let updated: Option<MethodRow> = sqlx::query_as(concat!(
        "UPDATE withdrawal_methods SET name = $2, description = $3, account_fields = $4::jsonb,
            payout_currency = $5, exchange_rate_micros = $6, fee_bps = $7,
            fee_fixed_micros = $8, min_amount_micros = $9, max_amount_micros = $10,
            is_active = $11, sort_order = $12
         WHERE code = $1
         RETURNING ",
        method_columns!()
    ))
    .bind(&code)
    .bind(&fields.name)
    .bind(&fields.description)
    .bind(&fields.account_fields_json)
    .bind(&fields.payout_currency)
    .bind(fields.exchange_rate_micros)
    .bind(fields.fee_bps)
    .bind(fields.fee_fixed_micros)
    .bind(fields.min_amount_micros)
    .bind(fields.max_amount_micros)
    .bind(fields.is_active)
    .bind(fields.sort_order)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("update withdrawal method"))?;
    let row = updated.ok_or(ApiError::WithdrawalMethodNotFound)?;
    Ok(ApiResponse::ok(row.into_view()?))
}

pub async fn set_active(
    State(state): State<AppState>,
    Path(code): Path<String>,
    payload: Result<Json<ActiveInput>, JsonRejection>,
) -> Result<ApiResponse<MethodView>, ApiError> {
    let Json(input) = payload?;
    let updated: Option<MethodRow> = sqlx::query_as(concat!(
        "UPDATE withdrawal_methods SET is_active = $2 WHERE code = $1 RETURNING ",
        method_columns!()
    ))
    .bind(&code)
    .bind(input.is_active)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("set withdrawal method active"))?;
    let row = updated.ok_or(ApiError::WithdrawalMethodNotFound)?;
    Ok(ApiResponse::ok(row.into_view()?))
}

pub async fn delete(
    State(state): State<AppState>,
    Path(code): Path<String>,
) -> Result<ApiResponse<DeletedMethod>, ApiError> {
    let result = sqlx::query("DELETE FROM withdrawal_methods WHERE code = $1")
        .bind(&code)
        .execute(&state.db)
        .await
        .map_err(|error| match &error {
            sqlx::Error::Database(db) if db.is_foreign_key_violation() => {
                ApiError::WithdrawalMethodInUse
            }
            _ => internal("delete withdrawal method")(error),
        })?;
    if result.rows_affected() == 0 {
        return Err(ApiError::WithdrawalMethodNotFound);
    }
    Ok(ApiResponse::ok(DeletedMethod { code }))
}

fn normalize_account_fields(fields: Vec<AccountField>) -> Option<Vec<AccountField>> {
    if fields.is_empty() || fields.len() > MAX_ACCOUNT_FIELDS {
        return None;
    }
    let mut seen = HashSet::with_capacity(fields.len());
    let mut cleaned = Vec::with_capacity(fields.len());
    for field in fields {
        let key = normalize_method_code(&field.key)?;
        if !seen.insert(key.clone()) {
            return None;
        }
        let label = field.label.trim();
        let label_chars = label.chars().count();
        if label_chars == 0 || label_chars > MAX_FIELD_LABEL_CHARS {
            return None;
        }
        let placeholder = field
            .placeholder
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        if placeholder
            .as_deref()
            .is_some_and(|s| s.chars().count() > MAX_FIELD_PLACEHOLDER_CHARS)
        {
            return None;
        }
        cleaned.push(AccountField {
            key,
            label: label.to_owned(),
            placeholder,
            required: field.required,
        });
    }
    Some(cleaned)
}

fn validate_fields(input: MethodFieldsInput) -> Result<MethodFields, ApiError> {
    let invalid = || ApiError::WithdrawalMethodInvalid;
    let (name, description) =
        normalize_method_text(&input.name, input.description.as_deref()).ok_or_else(invalid)?;
    let payout_currency = normalize_currency(&input.payout_currency).ok_or_else(invalid)?;
    if !pricing_valid(
        input.exchange_rate_micros,
        input.fee_bps,
        input.fee_fixed_micros,
        input.min_amount_micros,
        input.max_amount_micros,
        input.sort_order,
    ) {
        return Err(invalid());
    }
    let account_fields = normalize_account_fields(input.account_fields).ok_or_else(invalid)?;
    let account_fields_json =
        serde_json::to_string(&account_fields).map_err(internal("encode account_fields"))?;
    Ok(MethodFields {
        name,
        description,
        account_fields_json,
        payout_currency,
        exchange_rate_micros: input.exchange_rate_micros,
        fee_bps: input.fee_bps,
        fee_fixed_micros: input.fee_fixed_micros,
        min_amount_micros: input.min_amount_micros,
        max_amount_micros: input.max_amount_micros,
        is_active: input.is_active,
        sort_order: input.sort_order,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field(key: &str, label: &str) -> AccountField {
        AccountField {
            key: key.into(),
            label: label.into(),
            placeholder: Some("  ".into()),
            required: true,
        }
    }

    fn sample() -> MethodFieldsInput {
        MethodFieldsInput {
            name: "USDT (TRC20)".into(),
            description: None,
            account_fields: vec![field(" Address ", " 钱包地址 ")],
            payout_currency: "usdt".into(),
            exchange_rate_micros: 998_000,
            fee_bps: 50,
            fee_fixed_micros: 1_000_000,
            min_amount_micros: Some(50_000_000),
            max_amount_micros: None,
            is_active: true,
            sort_order: 10,
        }
    }

    #[test]
    fn account_fields_are_normalized() {
        let fields = normalize_account_fields(vec![field(" Address ", " 钱包地址 ")]).unwrap();
        assert_eq!(
            fields,
            vec![AccountField {
                key: "address".into(),
                label: "钱包地址".into(),
                placeholder: None,
                required: true,
            }]
        );
    }

    #[test]
    fn account_fields_reject_invalid() {
        let too_many: Vec<AccountField> = (0..21).map(|i| field(&format!("f{i}"), "x")).collect();
        let cases = vec![
            vec![],
            too_many,
            vec![field("a", "单字键")],
            vec![field("bank-no", "横线")],
            vec![field("addr", "  ")],
            vec![field("addr", &"名".repeat(33))],
            vec![field("addr", "地址"), field("ADDR", "重复")],
            vec![AccountField {
                placeholder: Some("提".repeat(101)),
                ..field("addr", "地址")
            }],
        ];
        for fields in cases {
            assert!(normalize_account_fields(fields).is_none());
        }
    }

    #[test]
    fn validate_fields_serializes_account_fields() {
        let fields = validate_fields(sample()).unwrap();
        assert_eq!(fields.payout_currency, "USDT");
        assert_eq!(
            fields.account_fields_json,
            r#"[{"key":"address","label":"钱包地址","required":true}]"#
        );
    }

    #[test]
    fn validate_fields_rejects_bad_pricing() {
        let mut input = sample();
        input.max_amount_micros = Some(1_000_000);
        assert_eq!(
            validate_fields(input).unwrap_err(),
            ApiError::WithdrawalMethodInvalid
        );
    }
}
