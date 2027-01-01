use std::{
    collections::BTreeMap,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    Form, Json,
    body::Bytes,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
};
use common::redis;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::task::JoinSet;
use uuid::Uuid;

use crate::{
    auth::middleware::CurrentUser,
    catalog::handlers::escape_like,
    epay::{self, PayRequest, QueryStatus},
    finance::referral,
    gmpay,
    payment_gateways::{GatewayKind, LoadedGateway, load_gateway},
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_PAY_MICROS: i64 = 1_000_000_000_000;
const CENT_MICROS: i64 = 10_000;
const MAX_PENDING_ORDERS: i64 = 10;
const SYNC_COOLDOWN_SECS: u64 = 10;
const MAX_EXPIRY_SYNC: i64 = 10;
const EXPIRY_SYNC_TIMEOUT: Duration = Duration::from_secs(5);
const DEFAULT_PAGE_SIZE: i64 = 50;
const MAX_PAGE_SIZE: i64 = 100;
const MAX_QUERY_LEN: usize = 100;
const LEDGER_KINDS: [&str; 12] = [
    "recharge",
    "usage",
    "earning",
    "withdraw_freeze",
    "withdraw_release",
    "withdraw_paid",
    "refund",
    "adjustment",
    "probe_subsidy",
    "referral_transfer",
    "referral_reversal",
    "redeem",
];
const ORDER_STATUSES: [&str; 5] = ["pending", "paid", "failed", "closed", "refunded"];
const ORDER_SUBJECT: &str = "账户余额充值";

macro_rules! ledger_filters {
    () => {
        "FROM ledger_entries e
         JOIN wallets w ON w.id = e.wallet_id
         WHERE w.user_id = $1 AND w.kind = 'consumer'
           AND ($2::text IS NULL OR e.kind = $2)
           AND ($3::int IS NULL OR e.created_at >= now() - make_interval(days => $3))
           AND ($4::text IS NULL
                OR e.ref_id ILIKE $4 ESCAPE '\\'
                OR e.memo ILIKE $4 ESCAPE '\\'
                OR e.id = $5) "
    };
}

macro_rules! order_filters {
    () => {
        "WHERE o.user_id = $1
           AND ($2::text IS NULL OR o.status = $2)
           AND ($3::text IS NULL
                OR o.id::text ILIKE $3 ESCAPE '\\'
                OR o.pay_method ILIKE $3 ESCAPE '\\'
                OR m.name ILIKE $3 ESCAPE '\\'
                OR o.provider_trade_no ILIKE $3 ESCAPE '\\') "
    };
}

macro_rules! select_orders {
    ($($tail:tt)+) => {
        concat!(
            "SELECT o.id, o.amount_micros, o.pay_method, COALESCE(m.name, o.pay_method) AS pay_method_name,
                o.pay_currency, o.exchange_rate_micros, o.fee_micros, o.pay_amount_micros, o.status,
                o.provider_trade_no,
                (EXTRACT(EPOCH FROM o.paid_at) * 1000)::bigint AS paid_at_ms,
                (EXTRACT(EPOCH FROM o.expires_at) * 1000)::bigint AS expires_at_ms,
                (EXTRACT(EPOCH FROM o.created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM o.created_at) * 1000000)::bigint AS created_at_us
             FROM recharge_orders o
             LEFT JOIN payment_methods m ON m.code = o.pay_method ",
            $($tail)+
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct WalletView {
    id: Uuid,
    balance_micros: i64,
    frozen_micros: i64,
    updated_at_ms: i64,
    spend_30d_micros: i64,
    paid_total_micros: i64,
    pending_orders: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct LedgerView {
    id: i64,
    kind: String,
    amount_micros: i64,
    balance_after_micros: i64,
    ref_type: Option<String>,
    ref_id: Option<String>,
    memo: Option<String>,
    created_at_ms: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct OrderView {
    id: Uuid,
    amount_micros: i64,
    pay_method: String,
    pay_method_name: String,
    pay_currency: String,
    exchange_rate_micros: i64,
    fee_micros: i64,
    pay_amount_micros: i64,
    status: String,
    provider_trade_no: Option<String>,
    paid_at_ms: Option<i64>,
    expires_at_ms: Option<i64>,
    created_at_ms: i64,
    #[serde(skip)]
    created_at_us: i64,
}

#[derive(Serialize)]
pub struct Page<T> {
    items: Vec<T>,
    total: i64,
    next_cursor: Option<String>,
}

#[derive(Deserialize)]
pub struct LedgerParams {
    kind: Option<String>,
    days: Option<i32>,
    q: Option<String>,
    cursor: Option<String>,
    page: Option<i64>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
pub struct OrderParams {
    status: Option<String>,
    q: Option<String>,
    cursor: Option<String>,
    page: Option<i64>,
    limit: Option<i64>,
}

#[derive(Serialize)]
pub struct CheckoutView {
    order: OrderView,
    pay_url: String,
}

#[derive(Deserialize)]
pub struct CreateOrderInput {
    pay_method: String,
    pay_amount_micros: i64,
}

#[derive(sqlx::FromRow)]
struct MethodForOrder {
    pay_currency: String,
    exchange_rate_micros: i64,
    fee_bps: i32,
    fee_fixed_micros: i64,
    min_amount_micros: Option<i64>,
    max_amount_micros: Option<i64>,
    gateway_id: Uuid,
    gateway_channel: String,
}

#[derive(sqlx::FromRow)]
struct OrderForPayment {
    user_id: Uuid,
    amount_micros: i64,
    pay_amount_micros: i64,
    pay_currency: String,
    status: String,
    gateway_id: Option<Uuid>,
    gateway_channel: Option<String>,
    provider_trade_no: Option<String>,
    expired: bool,
}

#[derive(Debug, PartialEq, Eq)]
struct Credit {
    amount_micros: i64,
    fee_micros: i64,
}

pub async fn get_wallet(
    State(state): State<AppState>,
    current: CurrentUser,
) -> Result<ApiResponse<WalletView>, ApiError> {
    ensure_wallet(&state.db, current.user_id).await?;
    close_expired(&state, current.user_id).await?;
    let wallet: WalletView = sqlx::query_as(
        "SELECT w.id, w.balance_micros, w.frozen_micros,
            (EXTRACT(EPOCH FROM w.updated_at) * 1000)::bigint AS updated_at_ms,
            COALESCE((SELECT -sum(e.amount_micros) FROM ledger_entries e
                      WHERE e.wallet_id = w.id AND e.kind = 'usage'
                        AND e.created_at >= now() - interval '30 days'), 0)::bigint
                AS spend_30d_micros,
            COALESCE((SELECT sum(o.amount_micros) FROM recharge_orders o
                      WHERE o.user_id = w.user_id AND o.status = 'paid'), 0)::bigint
                + COALESCE((SELECT sum(e.amount_micros) FROM ledger_entries e
                            WHERE e.wallet_id = w.id AND e.kind = 'redeem'), 0)::bigint
                AS paid_total_micros,
            (SELECT count(*) FROM recharge_orders o
             WHERE o.user_id = w.user_id AND o.status = 'pending') AS pending_orders
         FROM wallets w WHERE w.user_id = $1 AND w.kind = 'consumer'",
    )
    .bind(current.user_id)
    .fetch_one(&state.db)
    .await
    .map_err(internal("load consumer wallet"))?;
    Ok(ApiResponse::ok(wallet))
}

pub async fn ledger(
    State(state): State<AppState>,
    current: CurrentUser,
    params: Result<Query<LedgerParams>, QueryRejection>,
) -> Result<ApiResponse<Page<LedgerView>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let kind = match non_blank(params.kind) {
        None => None,
        Some(raw) => Some(
            LEDGER_KINDS
                .into_iter()
                .find(|k| *k == raw)
                .ok_or(ApiError::BadRequest)?,
        ),
    };
    let days = match params.days {
        None => None,
        Some(d @ 1..=366) => Some(d),
        Some(_) => return Err(ApiError::BadRequest),
    };
    let search = parse_search(params.q)?;
    let id_match = search.as_deref().and_then(parse_ledger_id);
    let pattern = search.map(|q| format!("%{}%", escape_like(&q)));
    let cursor = match non_blank(params.cursor) {
        None => None,
        Some(raw) => Some(raw.parse::<i64>().map_err(|_| ApiError::BadRequest)?),
    };
    let limit = page_size(params.limit)?;
    let offset = crate::paging::offset(params.page, limit)?;

    let total: i64 = sqlx::query_scalar(concat!("SELECT count(*) ", ledger_filters!()))
        .bind(current.user_id)
        .bind(kind)
        .bind(days)
        .bind(pattern.as_deref())
        .bind(id_match)
        .fetch_one(&state.db)
        .await
        .map_err(internal("count wallet ledger"))?;
    let mut items: Vec<LedgerView> = sqlx::query_as(concat!(
        "SELECT e.id, e.kind, e.amount_micros, e.balance_after_micros, e.ref_type, e.ref_id, e.memo,
            (EXTRACT(EPOCH FROM e.created_at) * 1000)::bigint AS created_at_ms ",
        ledger_filters!(),
        "AND ($6::bigint IS NULL OR e.id < $6)
         ORDER BY e.id DESC
         LIMIT $7 OFFSET $8"
    ))
    .bind(current.user_id)
    .bind(kind)
    .bind(days)
    .bind(pattern.as_deref())
    .bind(id_match)
    .bind(cursor)
    .bind(limit + 1)
    .bind(offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list wallet ledger"))?;
    let next_cursor = trim_page(&mut items, limit).map(|last| last.id.to_string());
    Ok(ApiResponse::ok(Page {
        items,
        total,
        next_cursor,
    }))
}

pub async fn list_orders(
    State(state): State<AppState>,
    current: CurrentUser,
    params: Result<Query<OrderParams>, QueryRejection>,
) -> Result<ApiResponse<Page<OrderView>>, ApiError> {
    let Query(params) = params.map_err(|_| ApiError::BadRequest)?;
    let status = match non_blank(params.status) {
        None => None,
        Some(raw) => Some(
            ORDER_STATUSES
                .into_iter()
                .find(|s| *s == raw)
                .ok_or(ApiError::BadRequest)?,
        ),
    };
    let pattern = parse_search(params.q)?.map(|q| format!("%{}%", escape_like(&q)));
    let cursor = non_blank(params.cursor)
        .map(|raw| parse_order_cursor(&raw).ok_or(ApiError::BadRequest))
        .transpose()?;
    let limit = page_size(params.limit)?;
    let offset = crate::paging::offset(params.page, limit)?;
    close_expired(&state, current.user_id).await?;

    let total: i64 = sqlx::query_scalar(concat!(
        "SELECT count(*) FROM recharge_orders o
         LEFT JOIN payment_methods m ON m.code = o.pay_method ",
        order_filters!()
    ))
    .bind(current.user_id)
    .bind(status)
    .bind(pattern.as_deref())
    .fetch_one(&state.db)
    .await
    .map_err(internal("count recharge orders"))?;
    let mut items: Vec<OrderView> = sqlx::query_as(select_orders!(concat!(
        order_filters!(),
        "AND ($4::bigint IS NULL
              OR (o.created_at, o.id) < ('epoch'::timestamptz + $4 * interval '1 microsecond', $5))
         ORDER BY o.created_at DESC, o.id DESC
         LIMIT $6 OFFSET $7"
    )))
    .bind(current.user_id)
    .bind(status)
    .bind(pattern.as_deref())
    .bind(cursor.map(|(us, _)| us))
    .bind(cursor.map(|(_, id)| id))
    .bind(limit + 1)
    .bind(offset)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list recharge orders"))?;
    let next_cursor =
        trim_page(&mut items, limit).map(|last| format!("{}_{}", last.created_at_us, last.id));
    Ok(ApiResponse::ok(Page {
        items,
        total,
        next_cursor,
    }))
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

fn parse_ledger_id(q: &str) -> Option<i64> {
    q.strip_prefix('#').unwrap_or(q).parse::<i64>().ok()
}

fn parse_order_cursor(raw: &str) -> Option<(i64, Uuid)> {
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

pub async fn get_order(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse<OrderView>, ApiError> {
    let order = load_order_for_payment(&state, id)
        .await?
        .filter(|o| o.user_id == current.user_id)
        .ok_or(ApiError::RechargeOrderNotFound)?;
    if order.status == "pending" && !order.expired {
        sync_order(&state, id, false).await;
    }
    close_expired(&state, current.user_id).await?;
    Ok(ApiResponse::ok(
        fetch_order(&state, current.user_id, id).await?,
    ))
}

pub async fn create_order(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<CreateOrderInput>, JsonRejection>,
) -> Result<ApiResponse<CheckoutView>, ApiError> {
    let Json(input) = payload?;
    let method: Option<MethodForOrder> = sqlx::query_as(
        "SELECT m.pay_currency, m.exchange_rate_micros, m.fee_bps, m.fee_fixed_micros,
            m.min_amount_micros, m.max_amount_micros, m.gateway_id, m.gateway_channel
         FROM payment_methods m
         JOIN payment_gateways g ON g.id = m.gateway_id
         WHERE m.code = $1 AND m.is_active AND g.is_active",
    )
    .bind(input.pay_method.trim())
    .fetch_optional(&state.db)
    .await
    .map_err(internal("load payment method for order"))?;
    let method = method.ok_or(ApiError::RechargeMethodUnavailable)?;
    let pay = input.pay_amount_micros;
    if pay <= 0 || pay > MAX_PAY_MICROS || pay % CENT_MICROS != 0 {
        return Err(ApiError::RechargeAmountInvalid);
    }
    let credit = credit_from_pay(
        pay,
        method.exchange_rate_micros,
        method.fee_bps,
        method.fee_fixed_micros,
    )
    .ok_or(ApiError::RechargeAmountInvalid)?;
    let within_min = method
        .min_amount_micros
        .is_none_or(|min| credit.amount_micros >= min);
    let within_max = method
        .max_amount_micros
        .is_none_or(|max| credit.amount_micros <= max);
    if !within_min || !within_max {
        return Err(ApiError::RechargeAmountInvalid);
    }

    close_expired(&state, current.user_id).await?;
    let pending: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM recharge_orders WHERE user_id = $1 AND status = 'pending'",
    )
    .bind(current.user_id)
    .fetch_one(&state.db)
    .await
    .map_err(internal("count pending recharge orders"))?;
    if pending >= MAX_PENDING_ORDERS {
        return Err(ApiError::TooManyRequests);
    }

    let loaded = load_gateway(&state, method.gateway_id).await?;
    let variant = loaded.variant();
    if !variant.accepts_channel(&method.gateway_channel)
        || !variant.accepts_currency(&method.pay_currency)
    {
        return Err(ApiError::RechargeMethodUnavailable);
    }
    gateway_urls(&loaded)?;
    let order_id: Uuid = sqlx::query_scalar(
        "INSERT INTO recharge_orders (user_id, amount_micros, pay_method, pay_currency,
            exchange_rate_micros, fee_micros, pay_amount_micros, gateway_id, gateway_channel,
            expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + interval '30 minutes')
         RETURNING id",
    )
    .bind(current.user_id)
    .bind(credit.amount_micros)
    .bind(input.pay_method.trim())
    .bind(&method.pay_currency)
    .bind(method.exchange_rate_micros)
    .bind(credit.fee_micros)
    .bind(pay)
    .bind(method.gateway_id)
    .bind(&method.gateway_channel)
    .fetch_one(&state.db)
    .await
    .map_err(internal("create recharge order"))?;

    let checkout = OrderCheckout {
        order_id,
        channel: &method.gateway_channel,
        pay_micros: pay,
        pay_currency: &method.pay_currency,
    };
    let pay_url = match start_checkout(&state, &loaded, &checkout).await {
        Ok(url) => url,
        Err(error) => {
            mark_failed(&state.db, order_id).await;
            return Err(error);
        }
    };
    let order = fetch_order(&state, current.user_id, order_id).await?;
    Ok(ApiResponse::created(CheckoutView { order, pay_url }))
}

pub async fn order_pay_url(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse<CheckoutView>, ApiError> {
    close_expired(&state, current.user_id).await?;
    let order = load_order_for_payment(&state, id)
        .await?
        .filter(|o| o.user_id == current.user_id)
        .ok_or(ApiError::RechargeOrderNotFound)?;
    if order.status != "pending" || order.expired {
        return Err(ApiError::RechargeOrderNotPending);
    }
    let (Some(gateway_id), Some(channel)) = (order.gateway_id, order.gateway_channel.as_deref())
    else {
        return Err(ApiError::RechargeOrderNotPending);
    };
    if sync_order(&state, id, true).await == SyncOutcome::Paid {
        return Err(ApiError::RechargeOrderAlreadyPaid);
    }
    let loaded = load_gateway(&state, gateway_id).await?;
    if !loaded.is_active {
        return Err(ApiError::RechargeMethodUnavailable);
    }
    let pay_url = match &loaded.kind {
        GatewayKind::Epusdt { base_url, .. } => order
            .provider_trade_no
            .as_deref()
            .and_then(|trade_id| gmpay::checkout_url(base_url, trade_id))
            .ok_or(ApiError::RechargeOrderNotPending)?,
        GatewayKind::Epay(_) => {
            let checkout = OrderCheckout {
                order_id: id,
                channel,
                pay_micros: order.pay_amount_micros,
                pay_currency: &order.pay_currency,
            };
            start_checkout(&state, &loaded, &checkout).await?
        }
    };
    let order = fetch_order(&state, current.user_id, id).await?;
    Ok(ApiResponse::ok(CheckoutView { order, pay_url }))
}

pub async fn close_order(
    State(state): State<AppState>,
    current: CurrentUser,
    Path(id): Path<Uuid>,
) -> Result<ApiResponse<OrderView>, ApiError> {
    let order = load_order_for_payment(&state, id)
        .await?
        .filter(|o| o.user_id == current.user_id)
        .ok_or(ApiError::RechargeOrderNotFound)?;
    if order.status == "pending" && sync_order(&state, id, true).await == SyncOutcome::Paid {
        return Err(ApiError::RechargeOrderAlreadyPaid);
    }
    let result = sqlx::query(
        "UPDATE recharge_orders SET status = 'closed'
         WHERE id = $1 AND user_id = $2 AND status = 'pending'",
    )
    .bind(id)
    .bind(current.user_id)
    .execute(&state.db)
    .await
    .map_err(internal("close recharge order"))?;
    if result.rows_affected() == 0 {
        fetch_order(&state, current.user_id, id).await?;
        return Err(ApiError::RechargeOrderNotPending);
    }
    Ok(ApiResponse::ok(
        fetch_order(&state, current.user_id, id).await?,
    ))
}

pub async fn epay_notify_get(
    State(state): State<AppState>,
    Query(params): Query<BTreeMap<String, String>>,
) -> &'static str {
    handle_notify(&state, params).await
}

pub async fn epay_notify_post(
    State(state): State<AppState>,
    Form(params): Form<BTreeMap<String, String>>,
) -> &'static str {
    handle_notify(&state, params).await
}

async fn handle_notify(state: &AppState, params: BTreeMap<String, String>) -> &'static str {
    match process_epay_notify(state, &params).await {
        Ok(()) => "success",
        Err(reason) => {
            tracing::warn!(
                reason,
                out_trade_no = params.get("out_trade_no").map(String::as_str).unwrap_or(""),
                "epay notify rejected"
            );
            "fail"
        }
    }
}

pub async fn epusdt_notify(State(state): State<AppState>, body: Bytes) -> &'static str {
    let parsed = serde_json::from_slice::<Value>(&body)
        .ok()
        .as_ref()
        .and_then(gmpay::parse_callback);
    let Some(callback) = parsed else {
        tracing::warn!("epusdt notify rejected: unparsable body");
        return "fail";
    };
    match process_epusdt_notify(&state, &callback).await {
        Ok(()) => "ok",
        Err(reason) => {
            tracing::warn!(
                reason,
                order_id = callback
                    .params
                    .get("order_id")
                    .map(String::as_str)
                    .unwrap_or(""),
                trade_id = callback
                    .params
                    .get("trade_id")
                    .map(String::as_str)
                    .unwrap_or(""),
                "epusdt notify rejected"
            );
            "fail"
        }
    }
}

async fn order_gateway(
    state: &AppState,
    order_id: Uuid,
) -> Result<(Uuid, LoadedGateway), &'static str> {
    let gateway_id: Option<Uuid> =
        sqlx::query_scalar("SELECT gateway_id FROM recharge_orders WHERE id = $1")
            .bind(order_id)
            .fetch_optional(&state.db)
            .await
            .map_err(|_| "db load order gateway")?
            .flatten();
    let gateway_id = gateway_id.ok_or("order or gateway not found")?;
    let loaded = load_gateway(state, gateway_id)
        .await
        .map_err(|_| "gateway unavailable")?;
    Ok((gateway_id, loaded))
}

async fn process_epay_notify(
    state: &AppState,
    params: &BTreeMap<String, String>,
) -> Result<(), &'static str> {
    let field = |key: &str| params.get(key).map(|v| v.trim()).unwrap_or("");
    let order_id = Uuid::parse_str(field("out_trade_no")).map_err(|_| "bad out_trade_no")?;
    let (gateway_id, loaded) = order_gateway(state, order_id).await?;
    let GatewayKind::Epay(gateway) = &loaded.kind else {
        return Err("order gateway is not epay");
    };
    if !gateway.verify(params) {
        return Err("bad signature");
    }
    if field("pid") != gateway.pid {
        return Err("pid mismatch");
    }
    if field("trade_status") != epay::TRADE_SUCCESS {
        return Ok(());
    }
    let trade_no = field("trade_no");
    if trade_no.is_empty() {
        return Err("missing trade_no");
    }
    let money = epay::parse_money(field("money")).ok_or("bad money")?;
    gateway
        .confirm_paid(&state.http, &order_id.to_string(), money, unix_now())
        .await?;
    credit_order(state, order_id, gateway_id, trade_no, money).await
}

async fn process_epusdt_notify(
    state: &AppState,
    callback: &gmpay::Callback,
) -> Result<(), &'static str> {
    let field = |key: &str| callback.params.get(key).map(|v| v.trim()).unwrap_or("");
    let order_id = Uuid::parse_str(field("order_id")).map_err(|_| "bad order_id")?;
    let (gateway_id, loaded) = order_gateway(state, order_id).await?;
    let GatewayKind::Epusdt {
        base_url,
        pid,
        secret,
    } = &loaded.kind
    else {
        return Err("order gateway is not epusdt");
    };
    if !gmpay::verify(&callback.params, &callback.signature, secret) {
        return Err("bad signature");
    }
    if field("pid") != pid {
        return Err("pid mismatch");
    }
    if field("status") != gmpay::PAID_STATUS.to_string() {
        return Ok(());
    }
    let trade_id = field("trade_id");
    if trade_id.is_empty() {
        return Err("missing trade_id");
    }
    let amount = gmpay::parse_amount_micros(field("amount")).ok_or("bad amount")?;
    gmpay::confirm_paid(&state.http, base_url, trade_id).await?;
    credit_order(state, order_id, gateway_id, trade_id, amount).await
}

async fn credit_order(
    state: &AppState,
    order_id: Uuid,
    gateway_id: Uuid,
    trade_no: &str,
    paid_micros: i64,
) -> Result<(), &'static str> {
    let mut tx = state.db.begin().await.map_err(|_| "db begin")?;
    let order: Option<OrderForPayment> = sqlx::query_as(
        "SELECT user_id, amount_micros, pay_amount_micros, pay_currency, status, gateway_id,
            gateway_channel, provider_trade_no, false AS expired
         FROM recharge_orders WHERE id = $1 FOR UPDATE",
    )
    .bind(order_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| "db load order")?;
    let order = order.ok_or("order not found")?;
    if order.gateway_id != Some(gateway_id) {
        return Err("gateway mismatch");
    }
    if paid_micros != order.pay_amount_micros {
        return Err("amount mismatch");
    }
    if order
        .provider_trade_no
        .as_deref()
        .is_some_and(|existing| existing != trade_no)
    {
        return Err("trade number mismatch");
    }
    match order.status.as_str() {
        "paid" | "refunded" => return Ok(()),
        "pending" | "closed" | "failed" => {}
        _ => return Err("unexpected status"),
    }

    sqlx::query(
        "UPDATE recharge_orders SET status = 'paid', provider_trade_no = $2, paid_at = now()
         WHERE id = $1",
    )
    .bind(order_id)
    .bind(trade_no)
    .execute(&mut *tx)
    .await
    .map_err(|_| "db mark paid")?;
    sqlx::query(
        "INSERT INTO wallets (user_id, kind) VALUES ($1, 'consumer')
         ON CONFLICT (user_id, kind) DO NOTHING",
    )
    .bind(order.user_id)
    .execute(&mut *tx)
    .await
    .map_err(|_| "db ensure wallet")?;
    let (wallet_id, balance_after): (Uuid, i64) = sqlx::query_as(
        "UPDATE wallets SET balance_micros = balance_micros + $2
         WHERE user_id = $1 AND kind = 'consumer'
         RETURNING id, balance_micros",
    )
    .bind(order.user_id)
    .bind(order.amount_micros)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| "db credit wallet")?;
    let memo = format!(
        "在线充值到账（{}，交易号 {trade_no}）",
        order.gateway_channel.as_deref().unwrap_or("gateway")
    );
    let inserted = sqlx::query(
        "INSERT INTO ledger_entries (wallet_id, kind, amount_micros, balance_after_micros,
            ref_type, ref_id, memo)
         VALUES ($1, 'recharge', $2, $3, 'recharge_order', $4, $5)
         ON CONFLICT DO NOTHING",
    )
    .bind(wallet_id)
    .bind(order.amount_micros)
    .bind(balance_after)
    .bind(order_id.to_string())
    .bind(memo)
    .execute(&mut *tx)
    .await
    .map_err(|_| "db insert ledger")?;
    if inserted.rows_affected() == 0 {
        return Err("ledger entry already exists");
    }
    referral::reward(
        &mut tx,
        order.user_id,
        referral::Source::RechargeOrder(order_id),
        order.amount_micros,
    )
    .await
    .map_err(|error| {
        tracing::error!(%error, %order_id, "grant referral reward");
        "db referral reward"
    })?;
    tx.commit().await.map_err(|_| "db commit")?;
    tracing::info!(%order_id, %gateway_id, trade_no, "recharge order paid");
    Ok(())
}

async fn ensure_wallet(db: &sqlx::PgPool, user_id: Uuid) -> Result<(), ApiError> {
    sqlx::query(
        "INSERT INTO wallets (user_id, kind) VALUES ($1, 'consumer')
         ON CONFLICT (user_id, kind) DO NOTHING",
    )
    .bind(user_id)
    .execute(db)
    .await
    .map_err(internal("ensure consumer wallet"))?;
    Ok(())
}

async fn close_expired(state: &AppState, user_id: Uuid) -> Result<(), ApiError> {
    let expired: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM recharge_orders
         WHERE user_id = $1 AND status = 'pending' AND expires_at < now()
         ORDER BY expires_at
         LIMIT $2",
    )
    .bind(user_id)
    .bind(MAX_EXPIRY_SYNC)
    .fetch_all(&state.db)
    .await
    .map_err(internal("list expired recharge orders"))?;
    let mut confirmed_unpaid: Vec<Uuid> = Vec::with_capacity(expired.len());
    if !expired.is_empty() {
        let mut tasks = JoinSet::new();
        for id in expired {
            let state = state.clone();
            tasks.spawn(async move {
                let outcome =
                    tokio::time::timeout(EXPIRY_SYNC_TIMEOUT, sync_order(&state, id, false))
                        .await
                        .unwrap_or(SyncOutcome::Unknown);
                (id, outcome)
            });
        }
        while let Some(joined) = tasks.join_next().await {
            match joined {
                Ok((id, SyncOutcome::Unpaid)) => confirmed_unpaid.push(id),
                Ok(_) => {}
                Err(error) => tracing::error!(%error, "recharge order sync task panicked"),
            }
        }
    }
    sqlx::query(
        "UPDATE recharge_orders SET status = 'closed'
         WHERE user_id = $1 AND status = 'pending'
           AND (id = ANY($2) OR expires_at < now() - interval '1 day')",
    )
    .bind(user_id)
    .bind(&confirmed_unpaid)
    .execute(&state.db)
    .await
    .map_err(internal("close expired recharge orders"))?;
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SyncOutcome {
    Paid,
    Unpaid,
    Unknown,
}

async fn claim_sync_slot(state: &AppState, order_id: Uuid) -> bool {
    let key = format!("recharge_sync:{order_id}");
    let mut conn = match state.redis.get().await {
        Ok(conn) => conn,
        Err(error) => {
            tracing::warn!(%error, "redis unavailable for recharge sync cooldown");
            return true;
        }
    };
    let claimed: Result<Option<String>, _> = redis::cmd("SET")
        .arg(&key)
        .arg(1)
        .arg("NX")
        .arg("EX")
        .arg(SYNC_COOLDOWN_SECS)
        .query_async(&mut conn)
        .await;
    match claimed {
        Ok(reply) => reply.is_some(),
        Err(error) => {
            tracing::warn!(%error, "failed to set recharge sync cooldown");
            true
        }
    }
}

async fn sync_order(state: &AppState, order_id: Uuid, force: bool) -> SyncOutcome {
    if !claim_sync_slot(state, order_id).await && !force {
        return SyncOutcome::Unknown;
    }
    let order = match load_order_for_payment(state, order_id).await {
        Ok(Some(order)) => order,
        Ok(None) => return SyncOutcome::Unknown,
        Err(_) => return SyncOutcome::Unknown,
    };
    match order.status.as_str() {
        "paid" | "refunded" => return SyncOutcome::Paid,
        "pending" => {}
        _ => return SyncOutcome::Unpaid,
    }
    let Some(gateway_id) = order.gateway_id else {
        return SyncOutcome::Unpaid;
    };
    let loaded = match load_gateway(state, gateway_id).await {
        Ok(loaded) => loaded,
        Err(error) => {
            tracing::warn!(%order_id, ?error, "recharge sync: gateway unavailable");
            return SyncOutcome::Unknown;
        }
    };
    let trade_no = match &loaded.kind {
        GatewayKind::Epay(gateway) => {
            match gateway
                .query_order(
                    &state.http,
                    &order_id.to_string(),
                    order.pay_amount_micros,
                    unix_now(),
                )
                .await
            {
                Ok(QueryStatus::Paid {
                    trade_no: Some(trade_no),
                }) => trade_no,
                Ok(QueryStatus::Paid { trade_no: None }) => {
                    tracing::warn!(%order_id, "recharge sync: epay paid but no trade_no, wait for notify");
                    return SyncOutcome::Unknown;
                }
                Ok(QueryStatus::Unpaid) => return SyncOutcome::Unpaid,
                Err(reason) => {
                    tracing::warn!(%order_id, reason, "recharge sync: epay query failed");
                    return SyncOutcome::Unknown;
                }
            }
        }
        GatewayKind::Epusdt { base_url, .. } => {
            let Some(trade_id) = order.provider_trade_no.clone() else {
                return SyncOutcome::Unpaid;
            };
            match gmpay::query_paid(&state.http, base_url, &trade_id).await {
                Ok(true) => trade_id,
                Ok(false) => return SyncOutcome::Unpaid,
                Err(reason) => {
                    tracing::warn!(%order_id, reason, "recharge sync: epusdt query failed");
                    return SyncOutcome::Unknown;
                }
            }
        }
    };
    match credit_order(
        state,
        order_id,
        gateway_id,
        &trade_no,
        order.pay_amount_micros,
    )
    .await
    {
        Ok(()) => {
            tracing::info!(%order_id, trade_no, "recharge order settled by active query");
            SyncOutcome::Paid
        }
        Err(reason) => {
            tracing::warn!(%order_id, reason, "recharge sync: credit failed");
            SyncOutcome::Unknown
        }
    }
}

async fn fetch_order(state: &AppState, user_id: Uuid, id: Uuid) -> Result<OrderView, ApiError> {
    let order: Option<OrderView> =
        sqlx::query_as(select_orders!("WHERE o.id = $1 AND o.user_id = $2"))
            .bind(id)
            .bind(user_id)
            .fetch_optional(&state.db)
            .await
            .map_err(internal("fetch recharge order"))?;
    order.ok_or(ApiError::RechargeOrderNotFound)
}

async fn load_order_for_payment(
    state: &AppState,
    id: Uuid,
) -> Result<Option<OrderForPayment>, ApiError> {
    sqlx::query_as(
        "SELECT user_id, amount_micros, pay_amount_micros, pay_currency, status, gateway_id,
            gateway_channel, provider_trade_no,
            COALESCE(expires_at < now(), false) AS expired
         FROM recharge_orders WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(&state.db)
    .await
    .map_err(internal("load recharge order"))
}

fn gateway_urls(loaded: &LoadedGateway) -> Result<(&str, &str), ApiError> {
    match (loaded.notify_url.as_deref(), loaded.return_url.as_deref()) {
        (Some(notify), Some(return_to)) => Ok((notify, return_to)),
        _ => Err(ApiError::PaymentNotConfigured),
    }
}

fn return_url_for(return_to: &str, order_id: Uuid) -> Result<String, ApiError> {
    let mut url = reqwest::Url::parse(return_to).map_err(|_| ApiError::PaymentNotConfigured)?;
    url.query_pairs_mut()
        .append_pair("tab", "orders")
        .append_pair("order", &order_id.to_string());
    Ok(url.into())
}

fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or_default()
}

struct OrderCheckout<'a> {
    order_id: Uuid,
    channel: &'a str,
    pay_micros: i64,
    pay_currency: &'a str,
}

async fn mark_failed(db: &sqlx::PgPool, order_id: Uuid) {
    let result = sqlx::query(
        "UPDATE recharge_orders SET status = 'failed' WHERE id = $1 AND status = 'pending'",
    )
    .bind(order_id)
    .execute(db)
    .await;
    if let Err(error) = result {
        tracing::error!(%error, %order_id, "mark recharge order failed");
    }
}

async fn start_checkout(
    state: &AppState,
    loaded: &LoadedGateway,
    order: &OrderCheckout<'_>,
) -> Result<String, ApiError> {
    let (notify, return_to) = gateway_urls(loaded)?;
    let return_url = return_url_for(return_to, order.order_id)?;
    let money = epay::format_money(order.pay_micros).ok_or(ApiError::RechargeAmountInvalid)?;
    match &loaded.kind {
        GatewayKind::Epay(gateway) => gateway
            .pay_url(&PayRequest {
                out_trade_no: &order.order_id.to_string(),
                channel: order.channel,
                name: ORDER_SUBJECT,
                money: &money,
                notify_url: notify,
                return_url: &return_url,
                timestamp: unix_now(),
            })
            .map_err(|_| ApiError::PaymentGatewayKeyInvalid),
        GatewayKind::Epusdt {
            base_url,
            pid,
            secret,
        } => {
            let order_no = order.order_id.simple().to_string();
            let created = gmpay::create_transaction(
                &state.http,
                &gmpay::Merchant {
                    base_url,
                    pid,
                    secret,
                },
                &gmpay::CreateRequest {
                    order_id: &order_no,
                    currency: gmpay::currency_param(order.pay_currency),
                    channel: order.channel,
                    amount: &money,
                    notify_url: notify,
                    redirect_url: &return_url,
                    name: ORDER_SUBJECT,
                },
            )
            .await
            .map_err(|reason| {
                tracing::warn!(order_id = %order.order_id, reason, "epusdt create transaction failed");
                ApiError::PaymentGatewayRequestFailed
            })?;
            sqlx::query("UPDATE recharge_orders SET provider_trade_no = $2 WHERE id = $1")
                .bind(order.order_id)
                .bind(&created.trade_id)
                .execute(&state.db)
                .await
                .map_err(internal("save epusdt trade id"))?;
            Ok(created.payment_url)
        }
    }
}

fn div_round(numerator: i128, denominator: i128) -> i128 {
    (numerator + denominator / 2) / denominator
}

fn forward_pay(amount: i128, rate: i128, fee_bps: i128, fee_fixed: i128) -> i128 {
    let fee = div_round(amount * fee_bps, 10_000) + fee_fixed;
    div_round((amount + fee) * rate, 1_000_000)
}

fn credit_from_pay(pay: i64, rate: i64, fee_bps: i32, fee_fixed: i64) -> Option<Credit> {
    if pay <= 0 || rate <= 0 || !(0..=10_000).contains(&fee_bps) || fee_fixed < 0 {
        return None;
    }
    let (pay, rate, bps, fixed) = (
        i128::from(pay),
        i128::from(rate),
        i128::from(fee_bps),
        i128::from(fee_fixed),
    );
    let total_usd = pay * 1_000_000 / rate;
    let mut credited = (total_usd - fixed) * 10_000 / (10_000 + bps);
    while credited > 0 && forward_pay(credited, rate, bps, fixed) > pay {
        credited -= 1;
    }
    if credited <= 0 {
        return None;
    }
    Some(Credit {
        amount_micros: i64::try_from(credited).ok()?,
        fee_micros: i64::try_from(total_usd - credited).ok()?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn page_helpers_parse_and_trim() {
        assert_eq!(parse_ledger_id("#42"), Some(42));
        assert_eq!(parse_ledger_id("42"), Some(42));
        assert_eq!(parse_ledger_id("req_1"), None);
        let id = Uuid::nil();
        assert_eq!(
            parse_order_cursor(&format!("1766200000123456_{id}")),
            Some((1_766_200_000_123_456, id))
        );
        assert_eq!(parse_order_cursor("abc"), None);
        assert_eq!(page_size(None), Ok(DEFAULT_PAGE_SIZE));
        assert_eq!(page_size(Some(0)), Err(ApiError::BadRequest));
        assert_eq!(
            page_size(Some(MAX_PAGE_SIZE + 1)),
            Err(ApiError::BadRequest)
        );
        let mut items = vec![1, 2, 3];
        assert_eq!(trim_page(&mut items, 2), Some(&2));
        assert_eq!(items, vec![1, 2]);
        assert_eq!(trim_page(&mut items, 2), None);
        assert!(parse_search(Some("x".repeat(MAX_QUERY_LEN + 1))).is_err());
        assert_eq!(parse_search(Some("  ".into())), Ok(None));
    }

    #[test]
    fn credit_without_fee_converts_by_rate() {
        assert_eq!(
            credit_from_pay(100_000_000, 7_200_000, 0, 0),
            Some(Credit {
                amount_micros: 13_888_888,
                fee_micros: 0,
            })
        );
    }

    #[test]
    fn credit_deducts_proportional_and_fixed_fee() {
        let credit = credit_from_pay(100_000_000, 1_000_000, 290, 300_000).unwrap();
        assert_eq!(credit.amount_micros, 96_890_184);
        assert_eq!(credit.amount_micros + credit.fee_micros, 100_000_000);
        assert!(
            forward_pay(i128::from(credit.amount_micros), 1_000_000, 290, 300_000) <= 100_000_000
        );
    }

    #[test]
    fn credit_never_charges_more_than_paid() {
        for pay in [10_000, 990_000, 1_230_000, 50_000_000, 999_990_000] {
            for (rate, bps, fixed) in [
                (7_220_000, 60, 0),
                (7_200_000, 0, 0),
                (1_000_000, 290, 300_000),
            ] {
                if let Some(c) = credit_from_pay(pay, rate, bps, fixed) {
                    assert!(
                        forward_pay(
                            i128::from(c.amount_micros),
                            i128::from(rate),
                            i128::from(bps),
                            i128::from(fixed)
                        ) <= i128::from(pay)
                    );
                    assert!(c.fee_micros >= 0);
                }
            }
        }
    }

    #[test]
    fn return_url_appends_order_params() {
        let id = Uuid::nil();
        assert_eq!(
            return_url_for("https://example.com/console/wallet", id).unwrap(),
            format!("https://example.com/console/wallet?tab=orders&order={id}")
        );
        assert_eq!(
            return_url_for("https://example.com/pay/done?from=epay", id).unwrap(),
            format!("https://example.com/pay/done?from=epay&tab=orders&order={id}")
        );
    }

    #[test]
    fn credit_rejects_amount_below_fixed_fee() {
        assert_eq!(credit_from_pay(500_000, 1_000_000, 0, 1_000_000), None);
        assert_eq!(credit_from_pay(0, 1_000_000, 0, 0), None);
    }
}
