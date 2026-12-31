use std::collections::BTreeMap;

use axum::{
    Json,
    extract::{
        Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{
    AccountEntry, LedgerInsert, ListParams, Page, WITHDRAWAL_REF_TYPE, WITHDRAWAL_STATUSES,
    WithdrawalRow, WithdrawalView, ensure_merchant_wallet, fetch_withdrawal, format_usd,
    insert_ledger, lock_merchant_wallet, parse_list, quote, select_withdrawals, withdrawal_from,
    withdrawal_page,
};
use crate::{
    auth::middleware::CurrentUser,
    merchants::OwnedMerchant,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
    withdrawal_methods::AccountField,
};

const CENT_MICROS: i64 = 10_000;
const MAX_WITHDRAW_MICROS: i64 = 1_000_000_000_000;
const MAX_ACCOUNT_VALUE_CHARS: usize = 200;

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
}

#[derive(Serialize)]
pub struct MethodOption {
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
}

#[derive(Serialize)]
pub struct MethodOptionList {
    items: Vec<MethodOption>,
}

impl MethodRow {
    fn fields(&self) -> Result<Vec<AccountField>, ApiError> {
        serde_json::from_str(&self.account_fields).map_err(internal("decode account_fields"))
    }
}

#[derive(sqlx::FromRow)]
struct WalletSummary {
    balance_micros: i64,
    frozen_micros: i64,
    earning_total_micros: i64,
    subsidy_total_micros: i64,
    withdrawn_total_micros: i64,
    in_progress_count: i64,
}

#[derive(Serialize)]
pub struct MerchantWalletView {
    balance_micros: i64,
    frozen_micros: i64,
    earning_total_micros: i64,
    subsidy_total_micros: i64,
    withdrawn_total_micros: i64,
    in_progress_count: i64,
    writable: bool,
}

#[derive(Deserialize)]
pub struct CreateWithdrawalInput {
    method: String,
    amount_micros: i64,
    #[serde(default)]
    account_info: BTreeMap<String, String>,
}

macro_rules! method_select {
    ($tail:literal) => {
        concat!(
            "SELECT code, name, description, account_fields::text AS account_fields,
                payout_currency, exchange_rate_micros, fee_bps, fee_fixed_micros,
                min_amount_micros, max_amount_micros
             FROM withdrawal_methods ",
            $tail
        )
    };
}

pub async fn list_method_options(
    State(state): State<AppState>,
) -> Result<ApiResponse<MethodOptionList>, ApiError> {
    let rows: Vec<MethodRow> =
        sqlx::query_as(method_select!("WHERE is_active ORDER BY sort_order, code"))
            .fetch_all(&state.db)
            .await
            .map_err(internal("list withdrawal method options"))?;
    let mut items = Vec::with_capacity(rows.len());
    for row in rows {
        let account_fields = row.fields()?;
        items.push(MethodOption {
            code: row.code,
            name: row.name,
            description: row.description,
            account_fields,
            payout_currency: row.payout_currency,
            exchange_rate_micros: row.exchange_rate_micros,
            fee_bps: row.fee_bps,
            fee_fixed_micros: row.fee_fixed_micros,
            min_amount_micros: row.min_amount_micros,
            max_amount_micros: row.max_amount_micros,
        });
    }
    Ok(ApiResponse::ok(MethodOptionList { items }))
}

pub async fn get_wallet(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<MerchantWalletView>, ApiError> {
    let merchant = OwnedMerchant::load(&state.db, current.user_id).await?;
    let mut conn = state
        .db
        .acquire()
        .await
        .map_err(internal("acquire merchant wallet conn"))?;
    ensure_merchant_wallet(&mut conn, merchant.id).await?;
    let summary: WalletSummary = sqlx::query_as(
        "SELECT w.balance_micros, w.frozen_micros,
            COALESCE((SELECT sum(e.amount_micros) FROM ledger_entries e
                      WHERE e.wallet_id = w.id AND e.kind = 'earning'), 0)::bigint
                AS earning_total_micros,
            COALESCE((SELECT sum(e.amount_micros) FROM ledger_entries e
                      WHERE e.wallet_id = w.id AND e.kind = 'probe_subsidy'), 0)::bigint
                AS subsidy_total_micros,
            COALESCE((SELECT sum(x.amount_micros) FROM withdrawals x
                      WHERE x.merchant_id = m.id AND x.status = 'paid'), 0)::bigint
                AS withdrawn_total_micros,
            (SELECT count(*) FROM withdrawals x
             WHERE x.merchant_id = m.id AND x.status IN ('pending', 'approved'))
                AS in_progress_count
         FROM merchants m
         JOIN wallets w ON w.user_id = m.owner_user_id AND w.kind = 'merchant'
         WHERE m.id = $1",
    )
    .bind(merchant.id)
    .fetch_one(&mut *conn)
    .await
    .map_err(internal("load merchant wallet"))?;
    Ok(ApiResponse::ok(MerchantWalletView {
        balance_micros: summary.balance_micros,
        frozen_micros: summary.frozen_micros,
        earning_total_micros: summary.earning_total_micros,
        subsidy_total_micros: summary.subsidy_total_micros,
        withdrawn_total_micros: summary.withdrawn_total_micros,
        in_progress_count: summary.in_progress_count,
        writable: merchant.is_writable(),
    }))
}

pub async fn list_withdrawals(
    State(state): State<AppState>,
    current: CurrentUser,
    params: Result<Query<ListParams>, QueryRejection>,
) -> Result<ApiResponse<Page<WithdrawalView>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id).await?;
    let parsed = parse_list(params, &WITHDRAWAL_STATUSES)?;
    let total: i64 = sqlx::query_scalar(concat!(
        "SELECT count(*) ",
        withdrawal_from!(),
        "WHERE w.merchant_id = $1
           AND ($2::text IS NULL OR w.status = $2)
           AND ($3::text IS NULL OR w.id::text ILIKE $3 ESCAPE '\\'
                OR wm.name ILIKE $3 ESCAPE '\\' OR w.payout_ref ILIKE $3 ESCAPE '\\')"
    ))
    .bind(merchant.id)
    .bind(parsed.status)
    .bind(parsed.pattern.as_deref())
    .fetch_one(&state.db)
    .await
    .map_err(internal("count merchant withdrawals"))?;
    let rows: Vec<WithdrawalRow> = sqlx::query_as(select_withdrawals!(
        "WHERE w.merchant_id = $1
           AND ($2::text IS NULL OR w.status = $2)
           AND ($3::text IS NULL OR w.id::text ILIKE $3 ESCAPE '\\'
                OR wm.name ILIKE $3 ESCAPE '\\' OR w.payout_ref ILIKE $3 ESCAPE '\\')
           AND ($4::bigint IS NULL
                OR (w.created_at, w.id) < ('epoch'::timestamptz + $4 * interval '1 microsecond', $5))
         ORDER BY w.created_at DESC, w.id DESC
         LIMIT $6 OFFSET $7"
    ))
    .bind(merchant.id)
    .bind(parsed.status)
    .bind(parsed.pattern.as_deref())
    .bind(parsed.cursor.map(|(us, _)| us))
    .bind(parsed.cursor.map(|(_, id)| id))
    .bind(parsed.limit + 1)
    .bind(parsed.offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list merchant withdrawals"))?;
    Ok(ApiResponse::ok(withdrawal_page(rows, total, parsed.limit)))
}

pub async fn create_withdrawal(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<CreateWithdrawalInput>, JsonRejection>,
) -> Result<ApiResponse<WithdrawalView>, ApiError> {
    let Json(input) = payload?;
    let merchant = OwnedMerchant::load(&state.db, current.user_id)
        .await?
        .writable()?;
    let method: Option<MethodRow> = sqlx::query_as(method_select!("WHERE code = $1 AND is_active"))
        .bind(input.method.trim())
        .fetch_optional(&state.db)
        .await
        .map_err(internal("load withdrawal method"))?;
    let method = method.ok_or(ApiError::WithdrawalMethodUnavailable)?;
    let amount = input.amount_micros;
    if amount <= 0 || amount > MAX_WITHDRAW_MICROS || amount % CENT_MICROS != 0 {
        return Err(ApiError::WithdrawalInvalid);
    }
    let within_min = method.min_amount_micros.is_none_or(|min| amount >= min);
    let within_max = method.max_amount_micros.is_none_or(|max| amount <= max);
    if !within_min || !within_max {
        return Err(ApiError::WithdrawalInvalid);
    }
    let quoted = quote(
        amount,
        method.exchange_rate_micros,
        method.fee_bps,
        method.fee_fixed_micros,
    )
    .ok_or(ApiError::WithdrawalInvalid)?;
    let entries = account_entries(&method.fields()?, &input.account_info)?;
    let account_json =
        serde_json::to_string(&entries).map_err(internal("encode withdrawal account_info"))?;

    let mut tx = state
        .db
        .begin()
        .await
        .map_err(internal("begin withdrawal"))?;
    let merchant_status: Option<String> =
        sqlx::query_scalar("SELECT status FROM merchants WHERE id = $1 FOR SHARE")
            .bind(merchant.id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(internal("lock merchant for withdrawal"))?;
    if merchant_status.as_deref() != Some("approved") {
        return Err(ApiError::MerchantReadOnly);
    }
    ensure_merchant_wallet(&mut tx, merchant.id).await?;
    let wallet = lock_merchant_wallet(&mut tx, merchant.id).await?;
    if wallet.balance_micros < amount {
        return Err(ApiError::WithdrawalInsufficientBalance);
    }
    let balance_after = wallet.balance_micros - amount;
    let frozen_after = wallet
        .frozen_micros
        .checked_add(amount)
        .ok_or(ApiError::WithdrawalInvalid)?;
    sqlx::query("UPDATE wallets SET balance_micros = $2, frozen_micros = $3 WHERE id = $1")
        .bind(wallet.id)
        .bind(balance_after)
        .bind(frozen_after)
        .execute(&mut *tx)
        .await
        .map_err(internal("freeze merchant wallet"))?;
    let withdrawal_id: Uuid = sqlx::query_scalar(
        "INSERT INTO withdrawals (merchant_id, amount_micros, method, account_info, fee_micros,
            payout_currency, exchange_rate_micros, payout_amount_micros)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
         RETURNING id",
    )
    .bind(merchant.id)
    .bind(amount)
    .bind(&method.code)
    .bind(&account_json)
    .bind(quoted.fee_micros)
    .bind(&method.payout_currency)
    .bind(method.exchange_rate_micros)
    .bind(quoted.payout_amount_micros)
    .fetch_one(&mut *tx)
    .await
    .map_err(internal("insert withdrawal"))?;
    let memo = format!("提现申请冻结 {}（{}）", format_usd(amount), method.name);
    insert_ledger(
        &mut tx,
        LedgerInsert {
            wallet_id: wallet.id,
            kind: "withdraw_freeze",
            amount_micros: -amount,
            balance_after_micros: balance_after,
            ref_type: WITHDRAWAL_REF_TYPE,
            ref_id: withdrawal_id.to_string(),
            memo: &memo,
            operator_id: None,
        },
        ApiError::WithdrawalStatusConflict,
    )
    .await?;
    let view = fetch_withdrawal(&mut tx, withdrawal_id).await?;
    tx.commit().await.map_err(internal("commit withdrawal"))?;
    tracing::info!(
        %withdrawal_id,
        merchant_id = %merchant.id,
        amount_micros = amount,
        "merchant withdrawal requested"
    );
    Ok(ApiResponse::created(view))
}

fn account_entries(
    fields: &[AccountField],
    input: &BTreeMap<String, String>,
) -> Result<Vec<AccountEntry>, ApiError> {
    let mut entries = Vec::with_capacity(fields.len());
    for field in fields {
        let value = input.get(&field.key).map(|v| v.trim()).unwrap_or_default();
        if value.chars().count() > MAX_ACCOUNT_VALUE_CHARS {
            return Err(ApiError::WithdrawalInvalid);
        }
        if value.is_empty() {
            if field.required {
                return Err(ApiError::WithdrawalInvalid);
            }
            continue;
        }
        entries.push(AccountEntry {
            key: field.key.clone(),
            label: field.label.clone(),
            value: value.to_owned(),
        });
    }
    if entries.is_empty() {
        return Err(ApiError::WithdrawalInvalid);
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn field(key: &str, required: bool) -> AccountField {
        AccountField {
            key: key.into(),
            label: key.to_uppercase(),
            placeholder: None,
            required,
        }
    }

    #[test]
    fn account_entries_follow_field_definitions() {
        let fields = [field("address", true), field("memo", false)];
        let mut input = BTreeMap::new();
        input.insert("address".to_owned(), "  T123  ".to_owned());
        input.insert("unknown".to_owned(), "x".to_owned());
        let entries = account_entries(&fields, &input).expect("valid entries");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].value, "T123");
        assert_eq!(entries[0].label, "ADDRESS");
    }

    #[test]
    fn account_entries_reject_missing_required_or_long_values() {
        let fields = [field("address", true)];
        assert!(account_entries(&fields, &BTreeMap::new()).is_err());
        let mut input = BTreeMap::new();
        input.insert(
            "address".to_owned(),
            "a".repeat(MAX_ACCOUNT_VALUE_CHARS + 1),
        );
        assert!(account_entries(&fields, &input).is_err());
    }
}
