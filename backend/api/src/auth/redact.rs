use std::net::IpAddr;

use serde_json::{Map, Value};

const HIDDEN: &str = "****";
const HIDDEN_ERROR: &str = "错误信息已隐藏";
const SAMPLE_AMOUNT_MICROS: i64 = 88_880_000;
const SAMPLE_EARNING_MICROS: i64 = 79_992_000;
const SAMPLE_FEE_MICROS: i64 = SAMPLE_AMOUNT_MICROS - SAMPLE_EARNING_MICROS;
const SAMPLE_TOKENS: i64 = 1_000;

const PUBLIC_AMOUNTS: [&str; 4] = [
    "exchange_rate_micros",
    "min_amount_micros",
    "max_amount_micros",
    "fee_fixed_micros",
];
const MANUAL_KINDS: [&str; 2] = ["adjustment", "refund"];
const PUBLIC_TOKENS: [&str; 2] = ["max_input_tokens", "max_output_tokens"];
const SECRET_TEXT: [&str; 31] = [
    "account_name",
    "api_base_url",
    "api_key_hint",
    "api_key_prefix",
    "base_url",
    "client_id",
    "from_address",
    "from_name",
    "host",
    "invite_code",
    "ip_blacklist",
    "ip_whitelist",
    "key_prefix",
    "notify_url",
    "password_hint",
    "pay_url",
    "payout_ref",
    "pid",
    "plaintext",
    "platform_public_key",
    "provider_trade_no",
    "provider_user_id",
    "redirect_url",
    "refund_reason",
    "return_url",
    "secret_hint",
    "site_url",
    "token",
    "url",
    "username",
    "value",
];
const ERROR_TEXT: [&str; 6] = [
    "breaker_reason",
    "error",
    "error_message",
    "last_error",
    "reject_reason",
    "test_error",
];
const URL_PUNCTUATION: [char; 3] = ['=', ',', ';'];
const MODEL_OUTPUT: [&str; 3] = ["svg", "prompt", "output"];

pub fn redact(value: &mut Value) {
    match value {
        Value::Object(object) => redact_object(object),
        Value::Array(items) => items.iter_mut().for_each(redact),
        Value::String(text) => *text = mask_text(text),
        _ => {}
    }
}

fn redact_object(object: &mut Map<String, Value>) {
    let has = |key: &str| object.contains_key(key);
    let personal = has("email") || has("contact_email");
    let manual_entry = object
        .get("kind")
        .and_then(Value::as_str)
        .is_some_and(|kind| MANUAL_KINDS.contains(&kind));
    for (key, value) in object.iter_mut() {
        let key = key.as_str();
        if value.is_null() || MODEL_OUTPUT.contains(&key) {
            continue;
        }
        if key.ends_with("_micros") && !is_public_amount(key) {
            replace_numbers(value, sample_amount(key));
        } else if is_usage(key) {
            replace_numbers(value, SAMPLE_TOKENS);
        } else if SECRET_TEXT.contains(&key)
            || (personal && matches!(key, "display_name" | "description"))
            || (manual_entry && key == "memo")
        {
            replace_text(value, HIDDEN);
        } else if ERROR_TEXT.contains(&key) {
            replace_text(value, HIDDEN_ERROR);
        } else {
            redact(value);
        }
    }
}

fn is_usage(key: &str) -> bool {
    key == "tokens" || (key.ends_with("_tokens") && !PUBLIC_TOKENS.contains(&key))
}

fn sample_amount(key: &str) -> i64 {
    if key.contains("fee") {
        SAMPLE_FEE_MICROS
    } else if key.contains("earning") {
        SAMPLE_EARNING_MICROS
    } else {
        SAMPLE_AMOUNT_MICROS
    }
}

fn is_public_amount(key: &str) -> bool {
    key.ends_with("_price_micros") || PUBLIC_AMOUNTS.contains(&key)
}

fn replace_numbers(value: &mut Value, sample: i64) {
    match value {
        Value::Number(number) => {
            let negative = number.as_f64().is_some_and(|n| n < 0.0);
            *value = Value::from(if negative { -sample } else { sample });
        }
        Value::Array(items) => items
            .iter_mut()
            .for_each(|item| replace_numbers(item, sample)),
        other => redact(other),
    }
}

fn replace_text(value: &mut Value, replacement: &str) {
    match value {
        Value::String(text) if !text.is_empty() => replacement.clone_into(text),
        Value::Array(items) => items
            .iter_mut()
            .for_each(|item| replace_text(item, replacement)),
        other => redact(other),
    }
}

fn mask_text(text: &str) -> String {
    if !text.contains(['@', '.', ':']) {
        return text.to_owned();
    }
    let mut masked = String::with_capacity(text.len());
    let mut word = String::new();
    for ch in text.chars() {
        if is_separator(ch) && !(word.contains("://") && URL_PUNCTUATION.contains(&ch)) {
            masked.push_str(&mask_word(&word));
            masked.push(ch);
            word.clear();
        } else {
            word.push(ch);
        }
    }
    masked.push_str(&mask_word(&word));
    masked
}

fn is_separator(ch: char) -> bool {
    ch.is_whitespace() || "\"'`<>()[]{},;=|，。；：、（）「」".contains(ch)
}

fn mask_word(word: &str) -> String {
    if let Some((scheme, _)) = word.split_once("://") {
        return format!("{scheme}://{HIDDEN}");
    }
    if let Some((name, domain)) = word.rsplit_once('@')
        && !name.is_empty()
        && domain.contains('.')
    {
        let first: String = name.chars().take(1).collect();
        return format!("{first}***@{domain}");
    }
    let address = word.split('/').next().unwrap_or(word);
    let bare = address.rsplit_once(':').map_or(address, |(host, _)| host);
    if let Some(ip) = [address, bare]
        .iter()
        .find_map(|raw| raw.trim_matches('.').parse::<IpAddr>().ok())
    {
        return match ip {
            IpAddr::V4(ip) => {
                let [a, b, _, _] = ip.octets();
                format!("{a}.{b}.*.*")
            }
            IpAddr::V6(_) => HIDDEN.to_owned(),
        };
    }
    word.to_owned()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn redacted(mut value: Value) -> Value {
        redact(&mut value);
        value
    }

    #[test]
    fn amounts_and_usage_become_samples_but_public_prices_stay() {
        assert_eq!(
            redacted(json!({
                "balance_micros": 43_190_000, "amount_micros": -1900, "monthly_limit_micros": null,
                "input_price_micros": 1_000_000, "exchange_rate_micros": 7_000_000,
                "prompt_tokens": 321, "max_input_tokens": 200_000, "multiplier_bps": 800,
                "points": [{ "gmv_micros": 5, "tokens": 7, "requests": 9 }],
                "cost_micros": 9, "merchant_earning_micros": 8, "platform_fee_micros": 1,
            })),
            json!({
                "balance_micros": SAMPLE_AMOUNT_MICROS, "amount_micros": -SAMPLE_AMOUNT_MICROS,
                "monthly_limit_micros": null,
                "input_price_micros": 1_000_000, "exchange_rate_micros": 7_000_000,
                "prompt_tokens": SAMPLE_TOKENS, "max_input_tokens": 200_000, "multiplier_bps": 800,
                "points": [{
                    "gmv_micros": SAMPLE_AMOUNT_MICROS, "tokens": SAMPLE_TOKENS, "requests": 9,
                }],
                "cost_micros": SAMPLE_AMOUNT_MICROS,
                "merchant_earning_micros": SAMPLE_EARNING_MICROS,
                "platform_fee_micros": SAMPLE_FEE_MICROS,
            })
        );
    }

    #[test]
    fn personal_and_secret_fields_are_hidden() {
        assert_eq!(
            redacted(json!({
                "email": "carole@qq.com", "display_name": "小明", "client_ip": "1.2.3.4",
                "base_url": "https://up.example/v1", "ip_whitelist": ["1.2.3.0/24"],
                "account_info": [{ "key": "addr", "label": "地址", "value": "T9xx" }],
                "last_error": "dns up.example failed", "from_name": null,
            })),
            json!({
                "email": "c***@qq.com", "display_name": "****", "client_ip": "1.2.*.*",
                "base_url": "****", "ip_whitelist": ["****"],
                "account_info": [{ "key": "addr", "label": "地址", "value": "****" }],
                "last_error": "错误信息已隐藏", "from_name": null,
            })
        );
        assert_eq!(
            redacted(json!({ "id": "gpt", "display_name": "GPT", "description": "d" })),
            json!({ "id": "gpt", "display_name": "GPT", "description": "d" })
        );
    }

    #[test]
    fn notes_written_by_admins_are_hidden() {
        assert_eq!(
            redacted(json!([
                { "kind": "adjustment", "memo": "补偿 50 美元" },
                { "kind": "usage", "memo": "模型调用 gpt-6" },
            ])),
            json!([
                { "kind": "adjustment", "memo": "****" },
                { "kind": "usage", "memo": "模型调用 gpt-6" },
            ])
        );
    }

    #[test]
    fn free_text_loses_contacts_and_addresses_only() {
        for (raw, expected) in [
            ("模型调用 gpt-6.3-astra", "模型调用 gpt-6.3-astra"),
            ("退款给 bob@a.co，谢谢", "退款给 b***@a.co，谢谢"),
            (
                "见 https://x.example/a?b=1 与 10.0.0.8:443",
                "见 https://**** 与 10.0.*.*",
            ),
            ("[2001:db8::1]", "[****]"),
            ("claude-3.5 v1.2.3", "claude-3.5 v1.2.3"),
        ] {
            assert_eq!(mask_text(raw), expected);
        }
        let svg = json!({ "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"/>" });
        assert_eq!(redacted(svg.clone()), svg);
    }
}
