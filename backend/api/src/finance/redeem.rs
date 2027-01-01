use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
};
use rand_core::{OsRng, RngCore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

use super::{LedgerInsert, ListParams, Page, insert_ledger, non_blank, parse_list};
use crate::{
    api_keys::now_ms,
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    secure::limit,
    state::AppState,
};

const ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PREFIX: &str = "GOLLM";
const SECRET_LEN: usize = 16;
const GROUP_LEN: usize = 4;
const MAX_INPUT_LEN: usize = 64;
const MAX_CODES_PER_BATCH: usize = 500;
const CENT_MICROS: i64 = 10_000;
const MAX_AMOUNT_MICROS: i64 = 10_000_000_000;
const MAX_MEMO_CHARS: usize = 100;
const MAX_VALID_MS: i64 = 10 * 366 * 24 * 60 * 60 * 1000;
const STATUSES: [&str; 4] = ["unused", "used", "expired", "voided"];
const REF_TYPE: &str = "redeem_code";

macro_rules! status_sql {
    () => {
        "CASE WHEN r.used_at IS NOT NULL THEN 'used'
              WHEN r.voided_at IS NOT NULL THEN 'voided'
              WHEN r.expires_at <= now() THEN 'expired'
              ELSE 'unused' END"
    };
}

macro_rules! from_codes {
    ($tail:literal) => {
        concat!(
            "FROM redeem_codes r
             JOIN users cb ON cb.id = r.created_by
             LEFT JOIN users ub ON ub.id = r.used_by ",
            $tail
        )
    };
}

macro_rules! select_codes {
    ($tail:literal) => {
        concat!(
            "SELECT r.id, r.batch_id, r.code_hint, r.amount_micros, r.memo, ",
            status_sql!(),
            " AS status, cb.email AS created_by, ub.email AS used_by,
              (EXTRACT(EPOCH FROM r.expires_at) * 1000)::bigint AS expires_at_ms,
              (EXTRACT(EPOCH FROM r.used_at) * 1000)::bigint AS used_at_ms,
              (EXTRACT(EPOCH FROM r.voided_at) * 1000)::bigint AS voided_at_ms,
              (EXTRACT(EPOCH FROM r.created_at) * 1000)::bigint AS created_at_ms ",
            from_codes!($tail)
        )
    };
}

macro_rules! list_filters {
    () => {
        "WHERE ($1::text IS NULL OR r.code_hash = $3
                OR r.code_hint ILIKE $1 ESCAPE '\\'
                OR r.memo ILIKE $1 ESCAPE '\\'
                OR r.batch_id::text ILIKE $1 ESCAPE '\\'
                OR ub.email ILIKE $1 ESCAPE '\\')
           AND ($2::text IS NULL OR "
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct RedeemCodeView {
    id: Uuid,
    batch_id: Uuid,
    code_hint: String,
    amount_micros: i64,
    memo: Option<String>,
    status: String,
    created_by: String,
    used_by: Option<String>,
    expires_at_ms: Option<i64>,
    used_at_ms: Option<i64>,
    voided_at_ms: Option<i64>,
    created_at_ms: i64,
}

#[derive(Deserialize)]
pub struct CreateInput {
    amount_micros: i64,
    count: usize,
    #[serde(default)]
    expires_at_ms: Option<i64>,
    #[serde(default)]
    memo: Option<String>,
}

#[derive(Serialize)]
pub struct PlainCode {
    code: String,
    amount_micros: i64,
    status: String,
}

#[derive(Serialize)]
pub struct PlainCodes {
    items: Vec<PlainCode>,
}

#[derive(sqlx::FromRow)]
struct SealedCode {
    code_ciphertext: Vec<u8>,
    code_nonce: Vec<u8>,
    amount_micros: i64,
    status: String,
}

#[derive(Deserialize)]
pub struct RedeemInput {
    code: String,
}

#[derive(Serialize)]
pub struct Redeemed {
    amount_micros: i64,
    balance_micros: i64,
}

#[derive(Debug, PartialEq, Eq)]
struct Batch {
    amount_micros: i64,
    count: usize,
    expires_at_ms: Option<i64>,
    memo: Option<String>,
}

pub async fn redeem(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<RedeemInput>, JsonRejection>,
) -> Result<ApiResponse<Redeemed>, ApiError> {
    let Json(input) = payload?;
    limit::redeem_allowed(&state, current.user_id).await?;
    let result = match normalize(&input.code) {
        Some(secret) => credit(&state.db, current.user_id, &hash(&secret)).await,
        None => Err(ApiError::RedeemCodeNotFound),
    };
    if matches!(
        result,
        Err(ApiError::RedeemCodeNotFound
            | ApiError::RedeemCodeUsed
            | ApiError::RedeemCodeExpired
            | ApiError::RedeemCodeVoided)
    ) {
        limit::redeem_failed(&state, current.user_id).await;
    }
    result.map(ApiResponse::ok)
}

async fn credit(db: &PgPool, user_id: Uuid, code_hash: &[u8]) -> Result<Redeemed, ApiError> {
    let mut tx = db.begin().await.map_err(internal("begin redeem"))?;
    let claimed: Option<(Uuid, i64, String)> = sqlx::query_as(
        "UPDATE redeem_codes SET used_by = $2, used_at = now()
         WHERE code_hash = $1 AND used_at IS NULL AND voided_at IS NULL
           AND (expires_at IS NULL OR expires_at > now())
         RETURNING id, amount_micros, code_hint",
    )
    .bind(code_hash)
    .bind(user_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(internal("claim redeem code"))?;
    let Some((code_id, amount_micros, hint)) = claimed else {
        tx.rollback().await.map_err(internal("rollback redeem"))?;
        return Err(refusal(db, code_hash).await?);
    };
    sqlx::query(
        "INSERT INTO wallets (user_id, kind) VALUES ($1, 'consumer')
         ON CONFLICT (user_id, kind) DO NOTHING",
    )
    .bind(user_id)
    .execute(&mut *tx)
    .await
    .map_err(internal("ensure consumer wallet"))?;
    let (wallet_id, balance_micros): (Uuid, i64) = sqlx::query_as(
        "UPDATE wallets SET balance_micros = balance_micros + $2
         WHERE user_id = $1 AND kind = 'consumer'
         RETURNING id, balance_micros",
    )
    .bind(user_id)
    .bind(amount_micros)
    .fetch_one(&mut *tx)
    .await
    .map_err(internal("credit redeem code"))?;
    insert_ledger(
        &mut tx,
        LedgerInsert {
            wallet_id,
            kind: "redeem",
            amount_micros,
            balance_after_micros: balance_micros,
            ref_type: REF_TYPE,
            ref_id: code_id.to_string(),
            memo: &format!("兑换码充值（尾号 {hint}）"),
            operator_id: None,
        },
        ApiError::RedeemCodeUsed,
    )
    .await?;
    tx.commit().await.map_err(internal("commit redeem"))?;
    tracing::info!(%user_id, %code_id, amount_micros, "redeem code used");
    Ok(Redeemed {
        amount_micros,
        balance_micros,
    })
}

async fn refusal(db: &PgPool, code_hash: &[u8]) -> Result<ApiError, ApiError> {
    let status: Option<String> = sqlx::query_scalar(concat!(
        "SELECT ",
        status_sql!(),
        " FROM redeem_codes r WHERE r.code_hash = $1"
    ))
    .bind(code_hash)
    .fetch_optional(db)
    .await
    .map_err(internal("check redeem code"))?;
    Ok(match status.as_deref() {
        None => ApiError::RedeemCodeNotFound,
        Some("voided") => ApiError::RedeemCodeVoided,
        Some("expired") => ApiError::RedeemCodeExpired,
        Some(_) => ApiError::RedeemCodeUsed,
    })
}

pub async fn list(
    State(state): State<AppState>,
    params: Result<Query<ListParams>, QueryRejection>,
) -> Result<ApiResponse<Page<RedeemCodeView>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let code_hash = params
        .q
        .as_deref()
        .and_then(normalize)
        .map(|secret| hash(&secret));
    let parsed = parse_list(params, &STATUSES)?;
    let total: i64 = sqlx::query_scalar(concat!(
        "SELECT count(*) ",
        from_codes!(""),
        list_filters!(),
        status_sql!(),
        " = $2)"
    ))
    .bind(&parsed.pattern)
    .bind(parsed.status)
    .bind(&code_hash)
    .fetch_one(&state.db)
    .await
    .map_err(internal("count redeem codes"))?;
    let items: Vec<RedeemCodeView> = sqlx::query_as(concat!(
        select_codes!(""),
        list_filters!(),
        status_sql!(),
        " = $2) ORDER BY r.created_at DESC, r.id DESC LIMIT $4 OFFSET $5"
    ))
    .bind(&parsed.pattern)
    .bind(parsed.status)
    .bind(&code_hash)
    .bind(parsed.limit)
    .bind(parsed.offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list redeem codes"))?;
    Ok(ApiResponse::ok(Page {
        items,
        total,
        next_cursor: None,
    }))
}

pub async fn create(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<CreateInput>, JsonRejection>,
) -> Result<ApiResponse<PlainCodes>, ApiError> {
    let Json(input) = payload?;
    let batch = validate(input, now_ms())?;
    let batch_id = Uuid::new_v4();
    let secrets: Vec<String> = (0..batch.count).map(|_| generate()).collect();
    let mut hashes = Vec::with_capacity(batch.count);
    let mut ciphertexts = Vec::with_capacity(batch.count);
    let mut nonces = Vec::with_capacity(batch.count);
    for secret in &secrets {
        let sealed = state
            .cipher
            .encrypt(secret.as_bytes())
            .map_err(internal("encrypt redeem code"))?;
        hashes.push(hash(secret));
        ciphertexts.push(sealed.ciphertext);
        nonces.push(sealed.nonce);
    }
    let hints: Vec<&str> = secrets.iter().map(|secret| hint(secret)).collect();
    sqlx::query(
        "INSERT INTO redeem_codes (batch_id, code_hash, code_ciphertext, code_nonce, code_hint,
            amount_micros, memo, expires_at, created_by)
         SELECT $1, v.code_hash, v.ciphertext, v.nonce, v.hint, $6, $7,
                to_timestamp($8::bigint / 1000.0), $9
         FROM UNNEST($2::bytea[], $3::bytea[], $4::bytea[], $5::text[])
              AS v(code_hash, ciphertext, nonce, hint)",
    )
    .bind(batch_id)
    .bind(&hashes)
    .bind(&ciphertexts)
    .bind(&nonces)
    .bind(&hints)
    .bind(batch.amount_micros)
    .bind(&batch.memo)
    .bind(batch.expires_at_ms)
    .bind(current.user_id)
    .execute(&state.db)
    .await
    .map_err(internal("insert redeem codes"))?;
    tracing::info!(
        operator = %current.user_id,
        %batch_id,
        count = batch.count,
        amount_micros = batch.amount_micros,
        "redeem codes created"
    );
    Ok(ApiResponse::created(PlainCodes {
        items: secrets
            .iter()
            .map(|secret| PlainCode {
                code: display(secret),
                amount_micros: batch.amount_micros,
                status: "unused".into(),
            })
            .collect(),
    }))
}

pub async fn reveal(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<PlainCode>, ApiError> {
    let id = parse_id(&id)?;
    let code: Option<SealedCode> = sqlx::query_as(concat!(
        "SELECT r.code_ciphertext, r.code_nonce, r.amount_micros, ",
        status_sql!(),
        " AS status FROM redeem_codes r WHERE r.id = $1"
    ))
    .bind(id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("load redeem code"))?;
    let code = open(&state, code.ok_or(ApiError::RedeemCodeNotFound)?)?;
    tracing::info!(operator = %current.user_id, code_id = %id, "redeem code revealed");
    Ok(ApiResponse::ok(code))
}

pub async fn reveal_batch(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(batch_id): Path<String>,
) -> Result<ApiResponse<PlainCodes>, ApiError> {
    let batch_id = parse_id(&batch_id)?;
    let codes: Vec<SealedCode> = sqlx::query_as(concat!(
        "SELECT r.code_ciphertext, r.code_nonce, r.amount_micros, ",
        status_sql!(),
        " AS status FROM redeem_codes r WHERE r.batch_id = $1 ORDER BY r.id"
    ))
    .bind(batch_id)
    .fetch_all(&state.db)
    .await
    .map_err(internal("load redeem batch"))?;
    if codes.is_empty() {
        return Err(ApiError::RedeemCodeNotFound);
    }
    let items = codes
        .into_iter()
        .map(|code| open(&state, code))
        .collect::<Result<_, _>>()?;
    tracing::info!(operator = %current.user_id, %batch_id, "redeem batch revealed");
    Ok(ApiResponse::ok(PlainCodes { items }))
}

pub async fn void(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<String>,
) -> Result<ApiResponse<RedeemCodeView>, ApiError> {
    let id = parse_id(&id)?;
    let updated = sqlx::query(
        "UPDATE redeem_codes SET voided_by = $2, voided_at = now()
         WHERE id = $1 AND used_at IS NULL AND voided_at IS NULL",
    )
    .bind(id)
    .bind(current.user_id)
    .execute(&state.db)
    .await
    .map_err(internal("void redeem code"))?;
    let view: Option<RedeemCodeView> = sqlx::query_as(select_codes!("WHERE r.id = $1"))
        .bind(id)
        .fetch_optional(&state.db)
        .await
        .map_err(internal("fetch redeem code"))?;
    let view = view.ok_or(ApiError::RedeemCodeNotFound)?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::RedeemCodeNotVoidable);
    }
    tracing::info!(operator = %current.user_id, code_id = %id, "redeem code voided");
    Ok(ApiResponse::ok(view))
}

fn open(state: &AppState, code: SealedCode) -> Result<PlainCode, ApiError> {
    let plain = state
        .cipher
        .decrypt(&code.code_ciphertext, &code.code_nonce)
        .map_err(internal("decrypt redeem code"))?;
    let secret = String::from_utf8(plain).map_err(internal("decode redeem code"))?;
    Ok(PlainCode {
        code: display(&secret),
        amount_micros: code.amount_micros,
        status: code.status,
    })
}

fn parse_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| ApiError::RedeemCodeNotFound)
}

fn validate(input: CreateInput, now_ms: i64) -> Result<Batch, ApiError> {
    let memo = non_blank(input.memo);
    let valid = (CENT_MICROS..=MAX_AMOUNT_MICROS).contains(&input.amount_micros)
        && input.amount_micros % CENT_MICROS == 0
        && (1..=MAX_CODES_PER_BATCH).contains(&input.count)
        && input
            .expires_at_ms
            .is_none_or(|ms| ms > now_ms && ms <= now_ms.saturating_add(MAX_VALID_MS))
        && memo
            .as_ref()
            .is_none_or(|memo| memo.chars().count() <= MAX_MEMO_CHARS);
    valid
        .then_some(Batch {
            amount_micros: input.amount_micros,
            count: input.count,
            expires_at_ms: input.expires_at_ms,
            memo,
        })
        .ok_or(ApiError::RedeemBatchInvalid)
}

fn generate() -> String {
    let mut bytes = [0u8; SECRET_LEN];
    OsRng.fill_bytes(&mut bytes);
    bytes
        .iter()
        .map(|byte| char::from(ALPHABET[usize::from(byte % 32)]))
        .collect()
}

fn display(secret: &str) -> String {
    let mut code = PREFIX.to_owned();
    for (index, c) in secret.chars().enumerate() {
        if index % GROUP_LEN == 0 {
            code.push('-');
        }
        code.push(c);
    }
    code
}

fn hint(secret: &str) -> &str {
    &secret[secret.len() - GROUP_LEN..]
}

fn normalize(raw: &str) -> Option<String> {
    if raw.len() > MAX_INPUT_LEN {
        return None;
    }
    let compact: String = raw
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect();
    let secret = if compact.len() == PREFIX.len() + SECRET_LEN {
        compact.strip_prefix(PREFIX)?
    } else {
        compact.as_str()
    };
    (secret.len() == SECRET_LEN && secret.bytes().all(|b| ALPHABET.contains(&b)))
        .then(|| secret.to_owned())
}

fn hash(secret: &str) -> Vec<u8> {
    Sha256::digest(secret.as_bytes()).to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_survive_formatting_and_case() {
        let secret = generate();
        let code = display(&secret);
        assert_eq!(code.len(), "GOLLM-XXXX-XXXX-XXXX-XXXX".len());
        assert_ne!(generate(), secret);
        assert_eq!(hint(&secret), &code[code.len() - 4..]);
        for raw in [
            code.clone(),
            code.to_lowercase(),
            code.replace('-', " "),
            format!("  {code}\n"),
            secret.clone(),
        ] {
            assert_eq!(normalize(&raw).as_deref(), Some(secret.as_str()), "{raw}");
        }
    }

    #[test]
    fn malformed_codes_are_rejected() {
        let long = "A".repeat(65);
        for raw in [
            "",
            "GOLLM",
            "GOLLM-AAAA-AAAA-AAAA",
            "GOLLM-AAAA-AAAA-AAAA-AAA0",
            "GOLLM-AAAA-AAAA-AAAA-AAAI",
            "OTHER-AAAA-AAAA-AAAA-AAAA",
            "兑换码兑换码",
            &long,
        ] {
            assert_eq!(normalize(raw), None, "{raw}");
        }
    }

    #[test]
    fn batches_are_validated() {
        let input = |amount_micros, count, expires_at_ms, memo: &str| CreateInput {
            amount_micros,
            count,
            expires_at_ms,
            memo: Some(memo.into()),
        };
        let batch = validate(input(5_000_000, 500, Some(2_000), "  "), 1_000).unwrap();
        assert_eq!((batch.count, batch.memo), (500, None));
        assert!(validate(input(CENT_MICROS, 1, None, "活动"), 1_000).is_ok());
        for bad in [
            input(0, 1, None, ""),
            input(-CENT_MICROS, 1, None, ""),
            input(CENT_MICROS + 1, 1, None, ""),
            input(MAX_AMOUNT_MICROS + CENT_MICROS, 1, None, ""),
            input(CENT_MICROS, 0, None, ""),
            input(CENT_MICROS, 501, None, ""),
            input(CENT_MICROS, 1, Some(1_000), ""),
            input(CENT_MICROS, 1, Some(i64::MAX), ""),
            input(CENT_MICROS, 1, None, &"备".repeat(101)),
        ] {
            assert_eq!(validate(bad, 1_000), Err(ApiError::RedeemBatchInvalid));
        }
    }
}
