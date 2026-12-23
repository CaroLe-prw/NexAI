use std::{collections::BTreeMap, time::Duration};

use hmac::{Hmac, KeyInit, Mac};
use reqwest::Url;
use serde_json::Value;
use sha2::Sha256;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const CREATE_PATH: [&str; 5] = ["payments", "gmpay", "v1", "order", "create-transaction"];
pub const AUTO_CHANNEL: &str = "auto";
pub const PAID_STATUS: i64 = 2;

pub struct Merchant<'a> {
    pub base_url: &'a str,
    pub pid: &'a str,
    pub secret: &'a str,
}

pub struct CreateRequest<'a> {
    pub order_id: &'a str,
    pub currency: &'a str,
    pub channel: &'a str,
    pub amount: &'a str,
    pub notify_url: &'a str,
    pub redirect_url: &'a str,
    pub name: &'a str,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Created {
    pub trade_id: String,
    pub payment_url: String,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Callback {
    pub params: BTreeMap<String, String>,
    pub signature: String,
}

pub fn canonical(params: &BTreeMap<String, String>) -> String {
    params
        .iter()
        .filter(|(k, v)| k.as_str() != "signature" && !v.is_empty())
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&")
}

pub fn sign(params: &BTreeMap<String, String>, secret: &str) -> String {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac accepts keys of any length");
    mac.update(canonical(params).as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

pub fn verify(params: &BTreeMap<String, String>, signature: &str, secret: &str) -> bool {
    let Ok(expected) = hex::decode(signature.trim()) else {
        return false;
    };
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac accepts keys of any length");
    mac.update(canonical(params).as_bytes());
    mac.verify_slice(&expected).is_ok()
}

pub fn currency_param(pay_currency: &str) -> &'static str {
    if pay_currency == "CNY" { "cny" } else { "usd" }
}

pub fn root_url(base_url: &str) -> Option<Url> {
    let mut url = Url::parse(base_url.trim()).ok()?;
    url.set_query(None);
    url.set_fragment(None);
    url.path_segments_mut().ok()?.clear();
    Some(url)
}

fn endpoint(base_url: &str, segments: &[&str]) -> Option<Url> {
    let mut url = root_url(base_url)?;
    url.path_segments_mut().ok()?.extend(segments);
    Some(url)
}

pub fn create_params(merchant: &Merchant<'_>, req: &CreateRequest<'_>) -> BTreeMap<String, String> {
    let mut params = BTreeMap::new();
    params.insert("pid".to_owned(), merchant.pid.to_owned());
    params.insert("order_id".to_owned(), req.order_id.to_owned());
    params.insert("currency".to_owned(), req.currency.to_owned());
    params.insert("amount".to_owned(), req.amount.to_owned());
    params.insert("notify_url".to_owned(), req.notify_url.to_owned());
    params.insert("redirect_url".to_owned(), req.redirect_url.to_owned());
    params.insert("name".to_owned(), req.name.to_owned());
    if let Some((token, network)) = req.channel.split_once('.') {
        params.insert("token".to_owned(), token.to_owned());
        params.insert("network".to_owned(), network.to_owned());
    }
    let signature = sign(&params, merchant.secret);
    params.insert("signature".to_owned(), signature);
    params
}

pub async fn create_transaction(
    http: &reqwest::Client,
    merchant: &Merchant<'_>,
    req: &CreateRequest<'_>,
) -> Result<Created, String> {
    let url = endpoint(merchant.base_url, &CREATE_PATH).ok_or("bad gateway url")?;
    let params = create_params(merchant, req);
    let body = Url::parse_with_params("http://form.invalid/", params.iter())
        .ok()
        .and_then(|u| u.query().map(str::to_owned))
        .unwrap_or_default();
    let response = http
        .post(url)
        .timeout(REQUEST_TIMEOUT)
        .header(
            reqwest::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        )
        .body(body)
        .send()
        .await
        .map_err(|e| format!("gateway unreachable: {e}"))?;
    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("gateway read failed: {e}"))?;
    let json: Value =
        serde_json::from_slice(&bytes).map_err(|_| "gateway returned non-json".to_owned())?;
    parse_created(&json)
}

pub fn parse_created(body: &Value) -> Result<Created, String> {
    if loose_i64(body.get("status_code")) != Some(200) {
        let code = loose_str(body.get("status_code")).unwrap_or_default();
        let message = loose_str(body.get("message")).unwrap_or_default();
        return Err(format!("gateway rejected: {code} {message}"));
    }
    let data = body.get("data");
    let trade_id = loose_str(data.and_then(|d| d.get("trade_id"))).filter(|s| !s.is_empty());
    let payment_url = loose_str(data.and_then(|d| d.get("payment_url"))).filter(|s| !s.is_empty());
    match (trade_id, payment_url) {
        (Some(trade_id), Some(payment_url)) => Ok(Created {
            trade_id,
            payment_url,
        }),
        _ => Err("gateway response missing trade_id or payment_url".to_owned()),
    }
}

pub fn checkout_url(base_url: &str, trade_id: &str) -> Option<String> {
    endpoint(base_url, &["pay", "checkout-counter", trade_id]).map(String::from)
}

pub fn parse_callback(body: &Value) -> Option<Callback> {
    let object = body.as_object()?;
    let mut params = BTreeMap::new();
    let mut signature = None;
    for (key, value) in object {
        let text = match value {
            Value::String(s) => s.clone(),
            Value::Number(n) => format_number(n),
            Value::Bool(b) => b.to_string(),
            _ => continue,
        };
        if key == "signature" {
            signature = Some(text);
        } else {
            params.insert(key.clone(), text);
        }
    }
    Some(Callback {
        params,
        signature: signature.filter(|s| !s.is_empty())?,
    })
}

pub async fn confirm_paid(
    http: &reqwest::Client,
    base_url: &str,
    trade_id: &str,
) -> Result<(), &'static str> {
    if query_paid(http, base_url, trade_id).await? {
        Ok(())
    } else {
        Err("gateway query not paid")
    }
}

pub async fn query_paid(
    http: &reqwest::Client,
    base_url: &str,
    trade_id: &str,
) -> Result<bool, &'static str> {
    let url = endpoint(base_url, &["pay", "check-status", trade_id]).ok_or("bad gateway url")?;
    let response = http
        .get(url)
        .timeout(REQUEST_TIMEOUT)
        .send()
        .await
        .map_err(|_| "gateway query unreachable")?;
    if !response.status().is_success() {
        return Err("gateway query http error");
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|_| "gateway query read failed")?;
    let body: Value = serde_json::from_slice(&bytes).map_err(|_| "gateway query bad json")?;
    Ok(status_paid(&body, trade_id))
}

pub fn status_paid(body: &Value, trade_id: &str) -> bool {
    let data = body.get("data");
    loose_i64(body.get("status_code")) == Some(200)
        && loose_i64(data.and_then(|d| d.get("status"))) == Some(PAID_STATUS)
        && loose_str(data.and_then(|d| d.get("trade_id"))).as_deref() == Some(trade_id)
}

pub fn parse_amount_micros(raw: &str) -> Option<i64> {
    let raw = raw.trim();
    let (int_part, frac_part) = raw.split_once('.').unwrap_or((raw, ""));
    if int_part.is_empty()
        || !int_part.bytes().all(|b| b.is_ascii_digit())
        || !frac_part.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let significant = frac_part.trim_end_matches('0');
    if significant.len() > 6 {
        return None;
    }
    let mut micros_str = significant.to_owned();
    while micros_str.len() < 6 {
        micros_str.push('0');
    }
    let units: i64 = int_part.parse().ok()?;
    let micros: i64 = micros_str.parse().ok()?;
    units.checked_mul(1_000_000)?.checked_add(micros)
}

fn format_number(n: &serde_json::Number) -> String {
    if let Some(i) = n.as_i64() {
        i.to_string()
    } else if let Some(u) = n.as_u64() {
        u.to_string()
    } else {
        n.as_f64().map(|f| f.to_string()).unwrap_or_default()
    }
}

fn loose_i64(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

fn loose_str(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(s) => Some(s.trim().to_owned()),
        Value::Number(n) => Some(format_number(n)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOC_SECRET: &str = "epusdt_secret_key";

    fn doc_merchant() -> Merchant<'static> {
        Merchant {
            base_url: "https://pay.example.com/anything?x=1",
            pid: "1000",
            secret: DOC_SECRET,
        }
    }

    #[test]
    fn create_signature_matches_official_example() {
        let params = create_params(
            &doc_merchant(),
            &CreateRequest {
                order_id: "ORD202605230001",
                currency: "cny",
                channel: "usdt.tron",
                amount: "100",
                notify_url: "https://merchant.example/notify",
                redirect_url: "https://merchant.example/return",
                name: "VIP",
            },
        );
        assert_eq!(
            params["signature"],
            "6f874b1919d95081835e2809b620e354a5866f5a6dbb2e432d1627f1eb10059d"
        );
        assert_eq!(params["token"], "usdt");
        assert_eq!(params["network"], "tron");
    }

    #[test]
    fn auto_channel_omits_token_and_network() {
        let params = create_params(
            &doc_merchant(),
            &CreateRequest {
                order_id: "o",
                currency: "usd",
                channel: AUTO_CHANNEL,
                amount: "1.00",
                notify_url: "n",
                redirect_url: "r",
                name: "x",
            },
        );
        assert!(!params.contains_key("token"));
        assert!(!params.contains_key("network"));
    }

    #[test]
    fn callback_signature_matches_official_example() {
        let body = serde_json::json!({
            "pid": "1000",
            "trade_id": "20260523171652123456001",
            "order_id": "ORD202605230001",
            "amount": 100,
            "actual_amount": 14.29,
            "receive_address": "TTestTronAddress001",
            "token": "USDT",
            "block_transaction_id": "0xabc123...",
            "signature": "498975a97bc34563bdb14df53fc18054645df9684d6c67d9b9dd90ec62be1018",
            "status": 2
        });
        let cb = parse_callback(&body).unwrap();
        assert!(verify(&cb.params, &cb.signature, DOC_SECRET));
        assert!(!verify(&cb.params, &cb.signature, "wrong_secret"));
        let mut tampered = cb.params.clone();
        tampered.insert("amount".into(), "1000".into());
        assert!(!verify(&tampered, &cb.signature, DOC_SECRET));
        assert!(parse_callback(&serde_json::json!({ "pid": "1" })).is_none());
    }

    #[test]
    fn endpoints_use_gateway_root() {
        assert_eq!(
            checkout_url("https://pay.example.com/sub/path?q=1", "T1").as_deref(),
            Some("https://pay.example.com/pay/checkout-counter/T1")
        );
        assert_eq!(
            endpoint("https://pay.example.com", &CREATE_PATH)
                .map(String::from)
                .as_deref(),
            Some("https://pay.example.com/payments/gmpay/v1/order/create-transaction")
        );
    }

    #[test]
    fn created_response_parses_and_rejects_errors() {
        let ok = serde_json::json!({
            "status_code": 200,
            "data": { "trade_id": "T1", "payment_url": "https://pay.example.com/pay/checkout-counter/T1" }
        });
        assert_eq!(parse_created(&ok).unwrap().trade_id, "T1");
        let err = serde_json::json!({ "status_code": 10003, "message": "无可用钱包地址" });
        assert!(parse_created(&err).unwrap_err().contains("10003"));
    }

    #[test]
    fn status_requires_paid_and_same_trade() {
        let paid =
            serde_json::json!({ "status_code": 200, "data": { "trade_id": "T1", "status": 2 } });
        assert!(status_paid(&paid, "T1"));
        assert!(!status_paid(&paid, "T2"));
        let confirming =
            serde_json::json!({ "status_code": 200, "data": { "trade_id": "T1", "status": 5 } });
        assert!(!status_paid(&confirming, "T1"));
    }

    #[test]
    fn amount_parses_to_micros() {
        assert_eq!(parse_amount_micros("100"), Some(100_000_000));
        assert_eq!(parse_amount_micros("14.29"), Some(14_290_000));
        assert_eq!(parse_amount_micros("100.0000"), Some(100_000_000));
        for bad in ["", "-1", "1e3", ".5", "1.0000001"] {
            assert_eq!(parse_amount_micros(bad), None, "{bad}");
        }
    }

    #[test]
    fn currency_maps_to_fiat() {
        assert_eq!(currency_param("CNY"), "cny");
        assert_eq!(currency_param("USD"), "usd");
        assert_eq!(currency_param("USDT"), "usd");
    }
}
