use std::{collections::BTreeMap, time::Duration};

use base64::{Engine, engine::general_purpose::STANDARD};
use md5::{Digest, Md5};
use reqwest::Url;
use rsa::{
    RsaPrivateKey, RsaPublicKey,
    pkcs1::{DecodeRsaPrivateKey, DecodeRsaPublicKey},
    pkcs1v15::{Signature, SigningKey, VerifyingKey},
    pkcs8::{DecodePrivateKey, DecodePublicKey},
    sha2::Sha256,
    signature::{SignatureEncoding, Signer, Verifier},
};
use serde_json::Value;

pub const CHANNELS: [&str; 3] = ["alipay", "wxpay", "qqpay"];
pub const TRADE_SUCCESS: &str = "TRADE_SUCCESS";
const QUERY_TIMEOUT: Duration = Duration::from_secs(10);

pub enum SignKey {
    Md5(String),
    Rsa {
        private: Box<RsaPrivateKey>,
        platform_public: Box<RsaPublicKey>,
    },
}

pub struct Gateway {
    pub base_url: String,
    pub pid: String,
    pub key: SignKey,
}

pub struct PayRequest<'a> {
    pub out_trade_no: &'a str,
    pub channel: &'a str,
    pub name: &'a str,
    pub money: &'a str,
    pub notify_url: &'a str,
    pub return_url: &'a str,
    pub timestamp: i64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum QueryStatus {
    Paid { trade_no: Option<String> },
    Unpaid,
}

#[derive(Debug, PartialEq, Eq)]
pub enum EpayError {
    InvalidKey,
    InvalidUrl,
    Sign,
}

pub fn sign_content(params: &BTreeMap<String, String>) -> String {
    params
        .iter()
        .filter(|(k, v)| k.as_str() != "sign" && k.as_str() != "sign_type" && !v.is_empty())
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&")
}

impl Gateway {
    pub fn sign(&self, params: &BTreeMap<String, String>) -> Result<String, EpayError> {
        let content = sign_content(params);
        match &self.key {
            SignKey::Md5(key) => Ok(md5_hex(&content, key)),
            SignKey::Rsa { private, .. } => {
                let signing = SigningKey::<Sha256>::new(private.as_ref().clone());
                let signature = signing
                    .try_sign(content.as_bytes())
                    .map_err(|_| EpayError::Sign)?;
                Ok(STANDARD.encode(signature.to_bytes()))
            }
        }
    }

    pub fn verify(&self, params: &BTreeMap<String, String>) -> bool {
        let Some(sign) = params.get("sign").filter(|s| !s.is_empty()) else {
            return false;
        };
        let content = sign_content(params);
        match &self.key {
            SignKey::Md5(key) => constant_time_eq(
                md5_hex(&content, key).as_bytes(),
                sign.to_ascii_lowercase().as_bytes(),
            ),
            SignKey::Rsa {
                platform_public, ..
            } => {
                let Ok(raw) = STANDARD.decode(sign.trim()) else {
                    return false;
                };
                let Ok(signature) = Signature::try_from(raw.as_slice()) else {
                    return false;
                };
                VerifyingKey::<Sha256>::new(platform_public.as_ref().clone())
                    .verify(content.as_bytes(), &signature)
                    .is_ok()
            }
        }
    }

    pub fn pay_url(&self, req: &PayRequest<'_>) -> Result<String, EpayError> {
        let mut params = BTreeMap::new();
        params.insert("pid".to_owned(), self.pid.clone());
        params.insert("type".to_owned(), req.channel.to_owned());
        params.insert("out_trade_no".to_owned(), req.out_trade_no.to_owned());
        params.insert("notify_url".to_owned(), req.notify_url.to_owned());
        params.insert("return_url".to_owned(), req.return_url.to_owned());
        params.insert("name".to_owned(), req.name.to_owned());
        params.insert("money".to_owned(), req.money.to_owned());
        let (path, sign_type) = match self.key {
            SignKey::Md5(_) => ("submit.php", "MD5"),
            SignKey::Rsa { .. } => {
                params.insert("timestamp".to_owned(), req.timestamp.to_string());
                ("api/pay/submit", "RSA")
            }
        };
        let sign = self.sign(&params)?;
        params.insert("sign".to_owned(), sign);
        params.insert("sign_type".to_owned(), sign_type.to_owned());
        let endpoint = format!("{}/{path}", self.base_url.trim_end_matches('/'));
        Url::parse_with_params(&endpoint, params.iter())
            .map(String::from)
            .map_err(|_| EpayError::InvalidUrl)
    }
}

impl Gateway {
    pub async fn confirm_paid(
        &self,
        http: &reqwest::Client,
        out_trade_no: &str,
        money_micros: i64,
        timestamp: i64,
    ) -> Result<(), &'static str> {
        match self
            .query_order(http, out_trade_no, money_micros, timestamp)
            .await?
        {
            QueryStatus::Paid { .. } => Ok(()),
            QueryStatus::Unpaid => Err("gateway query not paid"),
        }
    }

    pub async fn query_order(
        &self,
        http: &reqwest::Client,
        out_trade_no: &str,
        money_micros: i64,
        timestamp: i64,
    ) -> Result<QueryStatus, &'static str> {
        let base = self.base_url.trim_end_matches('/');
        let (body, ok_code): (Value, i64) = match &self.key {
            SignKey::Md5(key) => {
                let url = Url::parse_with_params(
                    &format!("{base}/api.php"),
                    [
                        ("act", "order"),
                        ("pid", self.pid.as_str()),
                        ("key", key.as_str()),
                        ("out_trade_no", out_trade_no),
                    ],
                )
                .map_err(|_| "bad gateway url")?;
                (fetch_json(http.get(url)).await?, 1)
            }
            SignKey::Rsa { .. } => {
                let mut params = BTreeMap::new();
                params.insert("pid".to_owned(), self.pid.clone());
                params.insert("out_trade_no".to_owned(), out_trade_no.to_owned());
                params.insert("timestamp".to_owned(), timestamp.to_string());
                let sign = self.sign(&params).map_err(|_| "sign query failed")?;
                params.insert("sign".to_owned(), sign);
                params.insert("sign_type".to_owned(), "RSA".to_owned());
                let body = form_encode(&params);
                let response = fetch_json(
                    http.post(format!("{base}/api/pay/query"))
                        .header(
                            reqwest::header::CONTENT_TYPE,
                            "application/x-www-form-urlencoded",
                        )
                        .body(body),
                )
                .await?;
                (response, 0)
            }
        };
        if epay_query_paid(&body, ok_code, out_trade_no, money_micros) {
            Ok(QueryStatus::Paid {
                trade_no: epay_query_trade_no(&body),
            })
        } else {
            Ok(QueryStatus::Unpaid)
        }
    }
}

async fn fetch_json(request: reqwest::RequestBuilder) -> Result<Value, &'static str> {
    let response = request
        .timeout(QUERY_TIMEOUT)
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
    serde_json::from_slice(&bytes).map_err(|_| "gateway query bad json")
}

fn form_encode(params: &BTreeMap<String, String>) -> String {
    Url::parse_with_params("http://form.invalid/", params.iter())
        .ok()
        .and_then(|url| url.query().map(str::to_owned))
        .unwrap_or_default()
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
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

pub fn epay_query_paid(body: &Value, ok_code: i64, out_trade_no: &str, money_micros: i64) -> bool {
    let code_ok = loose_i64(body.get("code")) == Some(ok_code);
    let status_ok = loose_i64(body.get("status")) == Some(1);
    let order_ok = loose_str(body.get("out_trade_no")).is_none_or(|v| v == out_trade_no);
    let money_ok = loose_str(body.get("money"))
        .and_then(|m| parse_money(&m))
        .is_some_and(|m| m == money_micros);
    code_ok && status_ok && order_ok && money_ok
}

pub fn epay_query_trade_no(body: &Value) -> Option<String> {
    loose_str(body.get("trade_no")).filter(|v| !v.is_empty())
}

pub fn parse_private_key(raw: &str) -> Result<RsaPrivateKey, EpayError> {
    let raw = raw.trim();
    if raw.contains("-----BEGIN") {
        return RsaPrivateKey::from_pkcs8_pem(raw)
            .or_else(|_| RsaPrivateKey::from_pkcs1_pem(raw))
            .map_err(|_| EpayError::InvalidKey);
    }
    let der = decode_bare_base64(raw)?;
    RsaPrivateKey::from_pkcs8_der(&der)
        .or_else(|_| RsaPrivateKey::from_pkcs1_der(&der))
        .map_err(|_| EpayError::InvalidKey)
}

pub fn parse_public_key(raw: &str) -> Result<RsaPublicKey, EpayError> {
    let raw = raw.trim();
    if raw.contains("-----BEGIN") {
        return RsaPublicKey::from_public_key_pem(raw)
            .or_else(|_| RsaPublicKey::from_pkcs1_pem(raw))
            .map_err(|_| EpayError::InvalidKey);
    }
    let der = decode_bare_base64(raw)?;
    RsaPublicKey::from_public_key_der(&der)
        .or_else(|_| RsaPublicKey::from_pkcs1_der(&der))
        .map_err(|_| EpayError::InvalidKey)
}

pub fn format_money(micros: i64) -> Option<String> {
    if micros <= 0 || micros % 10_000 != 0 {
        return None;
    }
    let cents = micros / 10_000;
    Some(format!("{}.{:02}", cents / 100, cents % 100))
}

pub fn parse_money(raw: &str) -> Option<i64> {
    let raw = raw.trim();
    let (int_part, frac_part) = raw.split_once('.').unwrap_or((raw, ""));
    if int_part.is_empty()
        || frac_part.len() > 2
        || !int_part.bytes().all(|b| b.is_ascii_digit())
        || !frac_part.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let units: i64 = int_part.parse().ok()?;
    let mut cents_str = frac_part.to_owned();
    while cents_str.len() < 2 {
        cents_str.push('0');
    }
    let cents: i64 = cents_str.parse().ok()?;
    units
        .checked_mul(1_000_000)?
        .checked_add(cents.checked_mul(10_000)?)
}

fn decode_bare_base64(raw: &str) -> Result<Vec<u8>, EpayError> {
    let compact: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    STANDARD.decode(compact).map_err(|_| EpayError::InvalidKey)
}

fn md5_hex(content: &str, key: &str) -> String {
    let mut hasher = Md5::new();
    hasher.update(content.as_bytes());
    hasher.update(key.as_bytes());
    hex::encode(hasher.finalize())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;
    use rsa::pkcs8::{EncodePrivateKey, EncodePublicKey, LineEnding};

    fn params(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect()
    }

    fn md5_gateway() -> Gateway {
        Gateway {
            base_url: "https://pay.example.com/".into(),
            pid: "1001".into(),
            key: SignKey::Md5("secretkey".into()),
        }
    }

    fn rsa_pair() -> (RsaPrivateKey, RsaPrivateKey) {
        let mut rng = rand_core::OsRng;
        let merchant = RsaPrivateKey::new(&mut rng, 1024).unwrap();
        let platform = RsaPrivateKey::new(&mut rng, 1024).unwrap();
        (merchant, platform)
    }

    #[test]
    fn sign_content_sorts_and_skips_sign_and_empty() {
        let p = params(&[
            ("type", "alipay"),
            ("sign", "x"),
            ("sign_type", "MD5"),
            ("money", "1.00"),
            ("return_url", ""),
            ("pid", "1001"),
        ]);
        assert_eq!(sign_content(&p), "money=1.00&pid=1001&type=alipay");
    }

    #[test]
    fn md5_sign_matches_reference_vector() {
        let p = params(&[
            ("pid", "1001"),
            ("type", "alipay"),
            ("out_trade_no", "abc"),
            ("name", "test"),
            ("money", "1.00"),
        ]);
        assert_eq!(
            md5_gateway().sign(&p).unwrap(),
            "fe04dc288301025f64b9ddad0df309e8"
        );
    }

    #[test]
    fn md5_verify_accepts_valid_and_rejects_tampered() {
        let gw = md5_gateway();
        let mut p = params(&[
            ("pid", "1001"),
            ("out_trade_no", "abc"),
            ("money", "1.00"),
            ("trade_status", TRADE_SUCCESS),
        ]);
        let sign = gw.sign(&p).unwrap();
        p.insert("sign".into(), sign.to_ascii_uppercase());
        p.insert("sign_type".into(), "MD5".into());
        assert!(gw.verify(&p));
        p.insert("money".into(), "100.00".into());
        assert!(!gw.verify(&p));
        p.remove("sign");
        assert!(!gw.verify(&p));
    }

    #[test]
    fn rsa_sign_verifies_with_matching_public_key() {
        let (merchant, platform) = rsa_pair();
        let merchant_gw = Gateway {
            base_url: "https://pay.example.com".into(),
            pid: "1001".into(),
            key: SignKey::Rsa {
                private: Box::new(merchant.clone()),
                platform_public: Box::new(RsaPublicKey::from(&platform)),
            },
        };
        let platform_view = Gateway {
            base_url: String::new(),
            pid: "1001".into(),
            key: SignKey::Rsa {
                private: Box::new(platform.clone()),
                platform_public: Box::new(RsaPublicKey::from(&merchant)),
            },
        };
        let mut p = params(&[("pid", "1001"), ("money", "9.90"), ("timestamp", "1")]);
        let sign = merchant_gw.sign(&p).unwrap();
        p.insert("sign".into(), sign);
        assert!(platform_view.verify(&p));
        assert!(!merchant_gw.verify(&p));
        p.insert("money".into(), "0.01".into());
        assert!(!platform_view.verify(&p));
    }

    #[test]
    fn keys_parse_from_pem_and_bare_base64() {
        let (merchant, _) = rsa_pair();
        let pem = merchant.to_pkcs8_pem(LineEnding::LF).unwrap();
        assert!(parse_private_key(&pem).is_ok());
        let bare: String = pem.lines().filter(|l| !l.starts_with("-----")).collect();
        assert!(parse_private_key(&bare).is_ok());
        let public_pem = RsaPublicKey::from(&merchant)
            .to_public_key_pem(LineEnding::LF)
            .unwrap();
        assert!(parse_public_key(&public_pem).is_ok());
        assert_eq!(
            parse_private_key("not a key").unwrap_err(),
            EpayError::InvalidKey
        );
    }

    #[test]
    fn pay_url_contains_signed_params() {
        let url = md5_gateway()
            .pay_url(&PayRequest {
                out_trade_no: "abc",
                channel: "alipay",
                name: "test",
                money: "1.00",
                notify_url: "",
                return_url: "",
                timestamp: 0,
            })
            .unwrap();
        assert!(url.starts_with("https://pay.example.com/submit.php?"));
        assert!(url.contains("sign=fe04dc288301025f64b9ddad0df309e8"));
        assert!(url.contains("sign_type=MD5"));
    }

    #[test]
    fn epay_query_requires_paid_status_and_exact_money() {
        let paid = serde_json::json!({
            "code": 1, "status": "1", "out_trade_no": "abc", "money": "12.30"
        });
        assert!(epay_query_paid(&paid, 1, "abc", 12_300_000));
        assert!(!epay_query_paid(&paid, 1, "abc", 12_310_000));
        assert!(!epay_query_paid(&paid, 1, "other", 12_300_000));
        assert!(!epay_query_paid(&paid, 0, "abc", 12_300_000));
        let unpaid = serde_json::json!({ "code": 1, "status": 0, "money": "12.30" });
        assert!(!epay_query_paid(&unpaid, 1, "abc", 12_300_000));
        let v2 = serde_json::json!({ "code": 0, "status": 1, "money": 12.3 });
        assert!(epay_query_paid(&v2, 0, "abc", 12_300_000));
    }

    #[test]
    fn epay_query_trade_no_reads_string_or_number() {
        let s = serde_json::json!({ "trade_no": " 2026122012345 " });
        assert_eq!(epay_query_trade_no(&s).as_deref(), Some("2026122012345"));
        let n = serde_json::json!({ "trade_no": 2026122012345_i64 });
        assert_eq!(epay_query_trade_no(&n).as_deref(), Some("2026122012345"));
        assert_eq!(
            epay_query_trade_no(&serde_json::json!({ "trade_no": "" })),
            None
        );
        assert_eq!(epay_query_trade_no(&serde_json::json!({})), None);
    }

    #[test]
    fn form_encode_escapes_values() {
        let p = params(&[("sign", "a+b/c="), ("pid", "1001")]);
        assert_eq!(form_encode(&p), "pid=1001&sign=a%2Bb%2Fc%3D");
    }

    #[test]
    fn money_round_trips_in_cents() {
        assert_eq!(format_money(12_340_000).as_deref(), Some("12.34"));
        assert_eq!(format_money(100_000_000).as_deref(), Some("100.00"));
        assert_eq!(format_money(12_345_000), None);
        assert_eq!(format_money(0), None);
        assert_eq!(parse_money("12.34"), Some(12_340_000));
        assert_eq!(parse_money("12.3"), Some(12_300_000));
        assert_eq!(parse_money("12"), Some(12_000_000));
        for bad in ["", "1.234", "-1", "1e3", ".5", "a.00"] {
            assert_eq!(parse_money(bad), None, "{bad}");
        }
    }
}
