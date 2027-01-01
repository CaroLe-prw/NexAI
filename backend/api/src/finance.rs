pub mod admin;
pub mod merchant;
pub mod redeem;
pub mod referral;
pub mod subsidy;

use serde::{Deserialize, Serialize};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::response::{ApiError, internal};

const DEFAULT_PAGE_SIZE: i64 = 50;
const MAX_PAGE_SIZE: i64 = 100;
const MAX_QUERY_LEN: usize = 100;
const WITHDRAWAL_STATUSES: [&str; 4] = ["pending", "approved", "rejected", "paid"];
const WITHDRAWAL_REF_TYPE: &str = "withdrawal";

macro_rules! withdrawal_from {
    () => {
        "FROM withdrawals w
         JOIN merchants m ON m.id = w.merchant_id
         JOIN users u ON u.id = m.owner_user_id
         LEFT JOIN withdrawal_methods wm ON wm.code = w.method
         LEFT JOIN users rv ON rv.id = w.reviewed_by
         LEFT JOIN users pb ON pb.id = w.paid_by "
    };
}

macro_rules! select_withdrawals {
    ($($tail:tt)+) => {
        concat!(
            "SELECT w.id, w.merchant_id, m.name AS merchant_name, m.slug AS merchant_slug,
                u.email AS owner_email, w.amount_micros, w.method,
                COALESCE(wm.name, w.method) AS method_name, w.account_info::text AS account_info,
                w.fee_micros, w.payout_currency, w.exchange_rate_micros, w.payout_amount_micros,
                w.status, rv.email AS reviewed_by, w.reject_reason, pb.email AS paid_by,
                w.payout_ref,
                (EXTRACT(EPOCH FROM w.reviewed_at) * 1000)::bigint AS reviewed_at_ms,
                (EXTRACT(EPOCH FROM w.paid_at) * 1000)::bigint AS paid_at_ms,
                (EXTRACT(EPOCH FROM w.created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM w.created_at) * 1000000)::bigint AS created_at_us ",
            withdrawal_from!(),
            $($tail)+
        )
    };
}

pub(crate) use {select_withdrawals, withdrawal_from};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct AccountEntry {
    pub(crate) key: String,
    pub(crate) label: String,
    pub(crate) value: String,
}

#[derive(sqlx::FromRow)]
pub(crate) struct WithdrawalRow {
    id: Uuid,
    merchant_id: Uuid,
    merchant_name: String,
    merchant_slug: Option<String>,
    owner_email: String,
    amount_micros: i64,
    method: String,
    method_name: String,
    account_info: String,
    fee_micros: i64,
    payout_currency: String,
    exchange_rate_micros: i64,
    payout_amount_micros: i64,
    status: String,
    reviewed_by: Option<String>,
    reject_reason: Option<String>,
    paid_by: Option<String>,
    payout_ref: Option<String>,
    reviewed_at_ms: Option<i64>,
    paid_at_ms: Option<i64>,
    created_at_ms: i64,
    created_at_us: i64,
}

#[derive(Serialize)]
pub struct WithdrawalView {
    id: Uuid,
    merchant_id: Uuid,
    merchant_name: String,
    merchant_slug: Option<String>,
    owner_email: String,
    amount_micros: i64,
    method: String,
    method_name: String,
    account_info: Vec<AccountEntry>,
    fee_micros: i64,
    payout_currency: String,
    exchange_rate_micros: i64,
    payout_amount_micros: i64,
    status: String,
    reviewed_by: Option<String>,
    reject_reason: Option<String>,
    paid_by: Option<String>,
    payout_ref: Option<String>,
    reviewed_at_ms: Option<i64>,
    paid_at_ms: Option<i64>,
    created_at_ms: i64,
}

impl WithdrawalRow {
    pub(crate) fn into_view(self) -> WithdrawalView {
        let account_info = decode_account_info(&self.account_info);
        WithdrawalView {
            id: self.id,
            merchant_id: self.merchant_id,
            merchant_name: self.merchant_name,
            merchant_slug: self.merchant_slug,
            owner_email: self.owner_email,
            amount_micros: self.amount_micros,
            method: self.method,
            method_name: self.method_name,
            account_info,
            fee_micros: self.fee_micros,
            payout_currency: self.payout_currency,
            exchange_rate_micros: self.exchange_rate_micros,
            payout_amount_micros: self.payout_amount_micros,
            status: self.status,
            reviewed_by: self.reviewed_by,
            reject_reason: self.reject_reason,
            paid_by: self.paid_by,
            payout_ref: self.payout_ref,
            reviewed_at_ms: self.reviewed_at_ms,
            paid_at_ms: self.paid_at_ms,
            created_at_ms: self.created_at_ms,
        }
    }
}

fn decode_account_info(raw: &str) -> Vec<AccountEntry> {
    if let Ok(entries) = serde_json::from_str::<Vec<AccountEntry>>(raw) {
        return entries;
    }
    serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(raw)
        .map(|map| {
            map.into_iter()
                .map(|(key, value)| AccountEntry {
                    label: key.clone(),
                    value: match value {
                        serde_json::Value::String(s) => s,
                        other => other.to_string(),
                    },
                    key,
                })
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Serialize)]
pub struct Page<T> {
    items: Vec<T>,
    total: i64,
    next_cursor: Option<String>,
}

#[derive(Deserialize)]
pub struct ListParams {
    status: Option<String>,
    q: Option<String>,
    cursor: Option<String>,
    page: Option<i64>,
    limit: Option<i64>,
}

pub(crate) struct ParsedList {
    status: Option<&'static str>,
    pattern: Option<String>,
    cursor: Option<(i64, Uuid)>,
    limit: i64,
    offset: i64,
}

fn parse_list(params: ListParams, statuses: &[&'static str]) -> Result<ParsedList, ApiError> {
    let status = one_of(params.status, statuses)?;
    let pattern =
        parse_search(params.q)?.map(|q| format!("%{}%", crate::catalog::handlers::escape_like(&q)));
    let cursor = non_blank(params.cursor)
        .map(|raw| parse_time_cursor(&raw).ok_or(ApiError::BadRequest))
        .transpose()?;
    let limit = page_size(params.limit)?;
    let offset = crate::paging::offset(params.page, limit)?;
    Ok(ParsedList {
        status,
        pattern,
        cursor,
        limit,
        offset,
    })
}

fn one_of(raw: Option<String>, allowed: &[&'static str]) -> Result<Option<&'static str>, ApiError> {
    match non_blank(raw) {
        None => Ok(None),
        Some(value) if value == "all" => Ok(None),
        Some(value) => allowed
            .iter()
            .find(|a| **a == value)
            .copied()
            .map(Some)
            .ok_or(ApiError::BadRequest),
    }
}

fn non_blank(raw: Option<String>) -> Option<String> {
    raw.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty())
}

fn parse_search(raw: Option<String>) -> Result<Option<String>, ApiError> {
    let q = non_blank(raw);
    if q.as_ref()
        .is_some_and(|q| q.chars().count() > MAX_QUERY_LEN)
    {
        return Err(ApiError::BadRequest);
    }
    Ok(q)
}

fn parse_time_cursor(raw: &str) -> Option<(i64, Uuid)> {
    let (us, id) = raw.split_once('_')?;
    Some((us.parse().ok()?, Uuid::parse_str(id).ok()?))
}

fn page_size(raw: Option<i64>) -> Result<i64, ApiError> {
    match raw {
        None => Ok(DEFAULT_PAGE_SIZE),
        Some(n @ 1..=MAX_PAGE_SIZE) => Ok(n),
        Some(_) => Err(ApiError::BadRequest),
    }
}

fn trim_page<T>(items: &mut Vec<T>, limit: i64) -> Option<&T> {
    let limit = usize::try_from(limit).unwrap_or(usize::MAX);
    if items.len() > limit {
        items.truncate(limit);
        items.last()
    } else {
        None
    }
}

fn withdrawal_page(mut rows: Vec<WithdrawalRow>, total: i64, limit: i64) -> Page<WithdrawalView> {
    let next_cursor =
        trim_page(&mut rows, limit).map(|last| format!("{}_{}", last.created_at_us, last.id));
    Page {
        items: rows.into_iter().map(WithdrawalRow::into_view).collect(),
        total,
        next_cursor,
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Quote {
    fee_micros: i64,
    payout_amount_micros: i64,
}

fn div_round(numerator: i128, denominator: i128) -> i128 {
    (numerator + denominator / 2) / denominator
}

pub(crate) fn quote(amount: i64, rate: i64, fee_bps: i32, fee_fixed: i64) -> Option<Quote> {
    if amount <= 0 || rate <= 0 || !(0..=10_000).contains(&fee_bps) || fee_fixed < 0 {
        return None;
    }
    let amount_wide = i128::from(amount);
    let fee = div_round(amount_wide * i128::from(fee_bps), 10_000) + i128::from(fee_fixed);
    if fee >= amount_wide {
        return None;
    }
    let payout = div_round((amount_wide - fee) * i128::from(rate), 1_000_000);
    if payout <= 0 {
        return None;
    }
    Some(Quote {
        fee_micros: i64::try_from(fee).ok()?,
        payout_amount_micros: i64::try_from(payout).ok()?,
    })
}

pub(crate) fn format_usd(micros: i64) -> String {
    let sign = if micros < 0 { "-" } else { "" };
    let abs = micros.unsigned_abs();
    let cents = (abs + 5_000) / 10_000;
    format!("{sign}${}.{:02}", cents / 100, cents % 100)
}

pub(crate) struct LedgerInsert<'a> {
    pub wallet_id: Uuid,
    pub kind: &'static str,
    pub amount_micros: i64,
    pub balance_after_micros: i64,
    pub ref_type: &'static str,
    pub ref_id: String,
    pub memo: &'a str,
    pub operator_id: Option<Uuid>,
}

pub(crate) async fn insert_ledger(
    conn: &mut PgConnection,
    entry: LedgerInsert<'_>,
    duplicate: ApiError,
) -> Result<(), ApiError> {
    let inserted: Option<i64> = sqlx::query_scalar(
        "INSERT INTO ledger_entries (wallet_id, kind, amount_micros, balance_after_micros,
            ref_type, ref_id, memo, operator_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT DO NOTHING
         RETURNING id",
    )
    .bind(entry.wallet_id)
    .bind(entry.kind)
    .bind(entry.amount_micros)
    .bind(entry.balance_after_micros)
    .bind(entry.ref_type)
    .bind(&entry.ref_id)
    .bind(entry.memo)
    .bind(entry.operator_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(internal("insert finance ledger"))?;
    inserted.map(|_| ()).ok_or(duplicate)
}

#[derive(sqlx::FromRow)]
pub(crate) struct LockedWallet {
    id: Uuid,
    balance_micros: i64,
    frozen_micros: i64,
}

pub(crate) async fn ensure_merchant_wallet(
    conn: &mut PgConnection,
    merchant_id: Uuid,
) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO wallets (user_id, kind)
         SELECT owner_user_id, 'merchant' FROM merchants WHERE id = $1
         ON CONFLICT (user_id, kind) DO NOTHING",
    )
    .bind(merchant_id)
    .execute(&mut *conn)
    .await
    .map_err(internal("ensure merchant wallet"))?;
    Ok(())
}

pub(crate) async fn lock_merchant_wallet(
    conn: &mut PgConnection,
    merchant_id: Uuid,
) -> Result<LockedWallet, ApiError> {
    let wallet: Option<LockedWallet> = sqlx::query_as(
        "SELECT w.id, w.balance_micros, w.frozen_micros
         FROM wallets w
         JOIN merchants m ON m.owner_user_id = w.user_id
         WHERE m.id = $1 AND w.kind = 'merchant'
         FOR UPDATE OF w",
    )
    .bind(merchant_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(internal("lock merchant wallet"))?;
    wallet.ok_or(ApiError::WalletNotFound)
}

pub(crate) async fn fetch_withdrawal(
    conn: &mut PgConnection,
    id: Uuid,
) -> Result<WithdrawalView, ApiError> {
    let row: Option<WithdrawalRow> = sqlx::query_as(select_withdrawals!("WHERE w.id = $1"))
        .bind(id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(internal("fetch withdrawal"))?;
    row.map(WithdrawalRow::into_view)
        .ok_or(ApiError::WithdrawalNotFound)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quote_deducts_fee_and_converts() {
        assert_eq!(
            quote(800_000_000, 998_000, 0, 5_000_000),
            Some(Quote {
                fee_micros: 5_000_000,
                payout_amount_micros: 793_410_000,
            })
        );
        assert_eq!(
            quote(1_200_000_000, 7_180_000, 100, 0),
            Some(Quote {
                fee_micros: 12_000_000,
                payout_amount_micros: 8_529_840_000,
            })
        );
    }

    #[test]
    fn quote_rejects_fee_not_below_amount() {
        assert_eq!(quote(5_000_000, 1_000_000, 0, 5_000_000), None);
        assert_eq!(quote(1_000_000, 1_000_000, 10_000, 0), None);
        assert_eq!(quote(0, 1_000_000, 0, 0), None);
    }

    #[test]
    fn format_usd_rounds_to_cents() {
        assert_eq!(format_usd(1_234_567), "$1.23");
        assert_eq!(format_usd(-5_000), "-$0.01");
        assert_eq!(format_usd(0), "$0.00");
    }

    #[test]
    fn account_info_decodes_entries_and_legacy_map() {
        let entries = decode_account_info(r#"[{"key":"addr","label":"地址","value":"T1"}]"#);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].label, "地址");
        let legacy = decode_account_info(r#"{"addr":"T1"}"#);
        assert_eq!(legacy[0].key, "addr");
        assert_eq!(legacy[0].value, "T1");
        assert!(decode_account_info("null").is_empty());
    }

    #[test]
    fn list_params_parse_status_and_cursor() {
        let parsed = parse_list(
            ListParams {
                status: Some("all".into()),
                q: Some(" ab_c ".into()),
                cursor: Some(format!("123_{}", Uuid::nil())),
                page: Some(2),
                limit: None,
            },
            &WITHDRAWAL_STATUSES,
        )
        .expect("valid params");
        assert_eq!(parsed.status, None);
        assert_eq!(parsed.pattern.as_deref(), Some("%ab\\_c%"));
        assert_eq!(parsed.cursor, Some((123, Uuid::nil())));
        assert_eq!(parsed.limit, DEFAULT_PAGE_SIZE);
        assert_eq!(parsed.offset, DEFAULT_PAGE_SIZE);
        assert!(
            parse_list(
                ListParams {
                    status: Some("bogus".into()),
                    q: None,
                    cursor: None,
                    page: None,
                    limit: None,
                },
                &WITHDRAWAL_STATUSES,
            )
            .is_err()
        );
    }
}
