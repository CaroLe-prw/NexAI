use std::net::SocketAddr;

use axum::{
    Json,
    extract::{ConnectInfo, State},
    http::{HeaderMap, HeaderValue, header::CACHE_CONTROL},
    response::{IntoResponse, Response},
};
use common::upstream::Protocol;
use serde_json::{Value, json};

use crate::{
    auth::{self, AuthedKey, Funds},
    error::{GatewayError, set_request_id},
    ip,
    proxy::new_request_id,
    state::AppState,
};

const PLAN_NAME: &str = "GoLLM";
const MICROS_PER_USD: f64 = 1_000_000.0;

pub async fn usage(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    let request_id = new_request_id();
    match load(&state, peer, &headers).await {
        Ok(funds) => {
            let mut response = Json(body(&funds)).into_response();
            response
                .headers_mut()
                .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
            set_request_id(&mut response, &request_id);
            response
        }
        Err(error) => error.into_response(Protocol::OpenAi, &request_id),
    }
}

async fn load(
    state: &AppState,
    peer: SocketAddr,
    headers: &HeaderMap,
) -> Result<Funds, GatewayError> {
    let client_ip = ip::client_ip(peer, headers, &state.config.trusted_proxies);
    let key: AuthedKey = auth::authenticate(&state.db, headers, None, client_ip).await?;
    key.funds()
}

fn body(funds: &Funds) -> Value {
    let wallet = funds.balance_micros.max(0);
    let quota = funds
        .monthly_limit_micros
        .map(|limit| (limit, (limit - funds.monthly_spent_micros).max(0)));
    let remaining = quota.map_or(wallet, |(_, left)| wallet.min(left));
    let mut body = json!({
        "isValid": true,
        "is_active": true,
        "planName": PLAN_NAME,
        "unit": "USD",
        "remaining": usd(remaining),
        "balance": usd(remaining),
        "wallet_balance": usd(funds.balance_micros),
    });
    if let Some((limit, left)) = quota {
        body["quota"] = json!({
            "limit": usd(limit),
            "used": usd(funds.monthly_spent_micros),
            "remaining": usd(left),
            "unit": "USD",
        });
    }
    body
}

fn usd(micros: i64) -> f64 {
    micros as f64 / MICROS_PER_USD
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(balance: i64, limit: Option<i64>, spent: i64) -> Value {
        body(&Funds {
            balance_micros: balance,
            monthly_limit_micros: limit,
            monthly_spent_micros: spent,
        })
    }

    #[test]
    fn unlimited_keys_show_the_wallet_balance() {
        let body = of(42_590_360, None, 9_000_000);
        assert_eq!(body["remaining"], json!(42.59036));
        assert_eq!(body["balance"], body["remaining"]);
        assert!(body.get("quota").is_none());
    }

    #[test]
    fn limited_keys_show_whichever_runs_out_first() {
        let body = of(50_000_000, Some(20_000_000), 5_000_000);
        assert_eq!(body["remaining"], json!(15.0));
        assert_eq!(body["quota"]["used"], json!(5.0));
        assert_eq!(body["quota"]["limit"], json!(20.0));
        assert_eq!(
            of(3_000_000, Some(20_000_000), 5_000_000)["remaining"],
            json!(3.0)
        );
        assert_eq!(
            of(3_000_000, Some(2_000_000), 5_000_000)["remaining"],
            json!(0.0)
        );
    }

    #[test]
    fn overdrawn_wallets_have_nothing_left() {
        let body = of(-10_000, None, 0);
        assert_eq!(body["remaining"], json!(0.0));
        assert_eq!(body["wallet_balance"], json!(-0.01));
    }
}
