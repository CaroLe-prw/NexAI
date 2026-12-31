use std::time::Duration;

use axum::http::StatusCode;
use common::{PgPool, RedisPool, redis, upstream::Protocol};
use serde_json::Value;
use uuid::Uuid;

use crate::error::{GatewayError, internal};
use common::billing::{ModelPricing, TimePriceMode, TokenUsage, bill};

const ASCII_CHARS_PER_TOKEN: i64 = 4;
const ENCODED_BLOB_CHARS: usize = 2000;
const ENCODED_BLOB_TOKENS: i64 = 1600;
const HOLD_GRACE: Duration = Duration::from_secs(120);
const PLACE_SCRIPT: &str = "local now = tonumber(redis.call('TIME')[1])
local held = {}
for i, key in ipairs(KEYS) do
    local sum, count = 0, 0
    local entries = redis.call('HGETALL', key)
    for j = 1, #entries, 2 do
        local amount, expires = string.match(entries[j + 1], '^(%d+):(%d+)$')
        if not amount or tonumber(expires) <= now then
            redis.call('HDEL', key, entries[j])
        elseif entries[j] ~= ARGV[1] then
            sum = sum + tonumber(amount)
            count = count + 1
        end
    end
    redis.call('HSET', key, ARGV[1], ARGV[2] .. ':' .. string.format('%.0f', now + tonumber(ARGV[3])))
    redis.call('EXPIRE', key, ARGV[3])
    held[#held + 1] = sum
    held[#held + 1] = count
end
return held";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Held {
    amount: i64,
    count: i64,
}

#[derive(Debug, Clone, Copy, sqlx::FromRow)]
struct Funds {
    balance_micros: i64,
    monthly_limit_micros: Option<i64>,
    monthly_spent_micros: i64,
}

pub struct HoldRequest<'a> {
    pub request_id: &'a str,
    pub user_id: Uuid,
    pub key_id: Uuid,
    pub estimate_micros: i64,
    pub exact: bool,
    pub lifetime: Duration,
}

pub async fn place(
    db: &PgPool,
    pool: &RedisPool,
    request: &HoldRequest<'_>,
) -> Result<(), GatewayError> {
    let held = match reserve(pool, request).await {
        Ok(held) => Some(held),
        Err(error) => {
            tracing::warn!(%error, request_id = request.request_id, "place hold failed, only checking balance");
            None
        }
    };
    let decision = load_funds(db, request.user_id, request.key_id)
        .await
        .and_then(|funds| {
            if request.exact {
                afford(&funds, request.estimate_micros)?;
            }
            check(&funds, held, request.estimate_micros)
        });
    if decision.is_err() {
        release(pool, request.request_id, request.user_id, request.key_id).await;
    }
    decision
}

pub async fn release(pool: &RedisPool, request_id: &str, user_id: Uuid, key_id: Uuid) {
    let result: Result<(), String> = async {
        let mut conn = pool.get().await.map_err(|error| error.to_string())?;
        redis::pipe()
            .cmd("HDEL")
            .arg(user_hold_key(user_id))
            .arg(request_id)
            .ignore()
            .cmd("HDEL")
            .arg(api_key_hold_key(key_id))
            .arg(request_id)
            .ignore()
            .query_async(&mut conn)
            .await
            .map_err(|error| error.to_string())
    }
    .await;
    if let Err(error) = result {
        tracing::warn!(%error, request_id, "release hold failed");
    }
}

pub fn estimate_micros(
    pricing: &ModelPricing,
    multiplier_bps: i32,
    long_context_surcharge: bool,
    time_price_mode: TimePriceMode,
    protocol: Protocol,
    body: &Value,
    default_output_tokens: i64,
) -> i64 {
    let output = output_tokens(
        protocol,
        body,
        default_output_tokens,
        pricing.context_length,
    );
    let clamp = |tokens: i64| i32::try_from(tokens).unwrap_or(i32::MAX);
    let usage = TokenUsage {
        prompt: clamp(input_tokens(body)),
        completion: clamp(output),
        ..TokenUsage::default()
    };
    bill(
        pricing,
        multiplier_bps,
        0,
        long_context_surcharge,
        time_price_mode,
        &usage,
    )
    .map_or(i64::MAX / 4, |bill| bill.cost_micros)
}

fn output_tokens(
    protocol: Protocol,
    body: &Value,
    default_tokens: i64,
    context_length: Option<i32>,
) -> i64 {
    let positive = |path: &str| {
        body.pointer(path)
            .and_then(Value::as_i64)
            .filter(|value| *value > 0)
    };
    let (limit, choices) = match protocol {
        Protocol::OpenAi => (
            positive("/max_completion_tokens")
                .or_else(|| positive("/max_tokens"))
                .or_else(|| positive("/max_output_tokens")),
            positive("/n"),
        ),
        Protocol::Anthropic => (positive("/max_tokens"), None),
        Protocol::Gemini => (
            positive("/generationConfig/maxOutputTokens")
                .or_else(|| positive("/generation_config/max_output_tokens")),
            positive("/generationConfig/candidateCount"),
        ),
    };
    let limit = limit.unwrap_or(default_tokens);
    let limit = context_length.map_or(limit, |max| limit.min(i64::from(max)));
    limit.saturating_mul(choices.unwrap_or(1))
}

fn input_tokens(value: &Value) -> i64 {
    match value {
        Value::String(text) => text_tokens(text),
        Value::Array(items) => items.iter().map(input_tokens).sum(),
        Value::Object(map) => map
            .iter()
            .map(|(key, value)| text_tokens(key) + input_tokens(value))
            .sum(),
        Value::Null | Value::Bool(_) | Value::Number(_) => 1,
    }
}

fn text_tokens(text: &str) -> i64 {
    if text.len() > ENCODED_BLOB_CHARS && text.bytes().all(|b| b.is_ascii_graphic()) {
        return ENCODED_BLOB_TOKENS;
    }
    let (ascii, other) = text.chars().fold((0i64, 0i64), |(ascii, other), c| {
        if c.is_ascii() {
            (ascii + 1, other)
        } else {
            (ascii, other + 1)
        }
    });
    (ascii + ASCII_CHARS_PER_TOKEN - 1) / ASCII_CHARS_PER_TOKEN + other
}

fn check(funds: &Funds, held: Option<[Held; 2]>, estimate: i64) -> Result<(), GatewayError> {
    let [user, key] = held.unwrap_or(
        [Held {
            amount: 0,
            count: 0,
        }; 2],
    );
    let refuse = |code, message| {
        Err(GatewayError::new(
            StatusCode::PAYMENT_REQUIRED,
            code,
            message,
        ))
    };
    if let Some(limit) = funds.monthly_limit_micros {
        let remaining = limit - funds.monthly_spent_micros;
        if remaining <= 0 {
            return refuse(
                "monthly_limit_exceeded",
                "This API key has reached its monthly spending limit",
            );
        }
        if !covers(remaining, key, estimate) {
            return refuse(
                "monthly_limit_reserved",
                "The remaining monthly limit of this API key cannot cover more concurrent requests. Please wait for running requests to finish",
            );
        }
    }
    if funds.balance_micros <= 0 {
        return refuse(
            "insufficient_balance",
            "Insufficient balance. Please top up and try again",
        );
    }
    if !covers(funds.balance_micros, user, estimate) {
        return refuse(
            "balance_reserved",
            "Your balance cannot cover more concurrent requests. Wait for running requests to finish, or top up",
        );
    }
    Ok(())
}

fn afford(funds: &Funds, cost: i64) -> Result<(), GatewayError> {
    let refuse = |code, message| {
        Err(GatewayError::new(
            StatusCode::PAYMENT_REQUIRED,
            code,
            message,
        ))
    };
    if funds.balance_micros < cost {
        return refuse(
            "insufficient_balance",
            "Insufficient balance. Please top up and try again",
        );
    }
    if funds
        .monthly_limit_micros
        .is_some_and(|limit| limit - funds.monthly_spent_micros < cost)
    {
        return refuse(
            "monthly_limit_exceeded",
            "This API key has reached its monthly spending limit",
        );
    }
    Ok(())
}

fn covers(available: i64, held: Held, estimate: i64) -> bool {
    held.count == 0 || available.saturating_sub(held.amount) >= estimate
}

async fn reserve(pool: &RedisPool, request: &HoldRequest<'_>) -> Result<[Held; 2], String> {
    let mut conn = pool.get().await.map_err(|error| error.to_string())?;
    let held: (i64, i64, i64, i64) = redis::cmd("EVAL")
        .arg(PLACE_SCRIPT)
        .arg(2)
        .arg(user_hold_key(request.user_id))
        .arg(api_key_hold_key(request.key_id))
        .arg(request.request_id)
        .arg(request.estimate_micros.max(0))
        .arg((request.lifetime + HOLD_GRACE).as_secs())
        .query_async(&mut conn)
        .await
        .map_err(|error| error.to_string())?;
    Ok([
        Held {
            amount: held.0,
            count: held.1,
        },
        Held {
            amount: held.2,
            count: held.3,
        },
    ])
}

async fn load_funds(db: &PgPool, user_id: Uuid, key_id: Uuid) -> Result<Funds, GatewayError> {
    let funds: Option<Funds> = sqlx::query_as(
        "SELECT COALESCE(w.balance_micros, 0) AS balance_micros, k.monthly_limit_micros,
            CASE WHEN k.monthly_limit_micros IS NULL THEN 0
                 ELSE COALESCE((
                    SELECT sum(ul.cost_micros) FROM usage_logs ul
                    WHERE ul.api_key_id = k.id
                      AND ul.created_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Shanghai')
                                           AT TIME ZONE 'Asia/Shanghai'), 0)
            END::bigint AS monthly_spent_micros
         FROM api_keys k
         LEFT JOIN wallets w ON w.user_id = k.user_id AND w.kind = 'consumer'
         WHERE k.id = $1 AND k.user_id = $2",
    )
    .bind(key_id)
    .bind(user_id)
    .fetch_optional(db)
    .await
    .map_err(internal("load available funds"))?;
    funds.ok_or_else(|| {
        GatewayError::new(
            StatusCode::UNAUTHORIZED,
            "invalid_api_key",
            "Invalid API key",
        )
    })
}

fn user_hold_key(user_id: Uuid) -> String {
    format!("gateway:hold:user:{user_id}")
}

fn api_key_hold_key(key_id: Uuid) -> String {
    format!("gateway:hold:key:{key_id}")
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn funds(balance: i64, limit: Option<i64>, spent: i64) -> Funds {
        Funds {
            balance_micros: balance,
            monthly_limit_micros: limit,
            monthly_spent_micros: spent,
        }
    }

    fn held(user: (i64, i64), key: (i64, i64)) -> Option<[Held; 2]> {
        let make = |(amount, count)| Held { amount, count };
        Some([make(user), make(key)])
    }

    fn code(result: Result<(), GatewayError>) -> &'static str {
        result.map_or_else(|error| error.code, |()| "ok")
    }

    #[test]
    fn images_need_enough_balance_up_front() {
        let funds = |balance_micros, limit| Funds {
            balance_micros,
            monthly_limit_micros: limit,
            monthly_spent_micros: 10,
        };
        assert!(afford(&funds(100, None), 100).is_ok());
        assert_eq!(
            afford(&funds(99, None), 100).unwrap_err().code,
            "insufficient_balance"
        );
        assert_eq!(
            afford(&funds(500, Some(100)), 100).unwrap_err().code,
            "monthly_limit_exceeded"
        );
    }

    #[test]
    fn single_request_passes_but_concurrent_ones_need_cover() {
        let none = held((0, 0), (0, 0));
        assert_eq!(code(check(&funds(1, None, 0), none, 1000)), "ok");
        assert_eq!(
            code(check(&funds(0, None, 0), none, 1000)),
            "insufficient_balance"
        );
        let one = held((1000, 1), (1000, 1));
        assert_eq!(code(check(&funds(2000, None, 0), one, 1000)), "ok");
        assert_eq!(
            code(check(&funds(1999, None, 0), one, 1000)),
            "balance_reserved"
        );
        assert_eq!(code(check(&funds(1, None, 0), None, 1000)), "ok");
    }

    #[test]
    fn monthly_limit_follows_the_same_rule() {
        let rich = |limit, spent| funds(1_000_000, Some(limit), spent);
        let none = held((0, 0), (0, 0));
        assert_eq!(code(check(&rich(100, 99), none, 1000)), "ok");
        assert_eq!(
            code(check(&rich(100, 100), none, 1)),
            "monthly_limit_exceeded"
        );
        assert_eq!(
            code(check(&rich(1999, 0), held((1000, 1), (1000, 1)), 1000)),
            "monthly_limit_reserved"
        );
        assert_eq!(
            code(check(&rich(1999, 0), held((1000, 1), (0, 0)), 1000)),
            "ok"
        );
    }

    #[test]
    fn output_limit_is_read_per_protocol() {
        let output = |protocol, body: Value| output_tokens(protocol, &body, 4096, Some(100_000));
        assert_eq!(output(Protocol::OpenAi, json!({})), 4096);
        assert_eq!(
            output(Protocol::OpenAi, json!({"max_tokens": 5, "n": 3})),
            15
        );
        assert_eq!(
            output(
                Protocol::OpenAi,
                json!({"max_tokens": 5, "max_completion_tokens": 7})
            ),
            7
        );
        assert_eq!(
            output(Protocol::Anthropic, json!({"max_tokens": 9_000_000})),
            100_000
        );
        assert_eq!(output(Protocol::Anthropic, json!({"max_tokens": -1})), 4096);
        assert_eq!(
            output(
                Protocol::Gemini,
                json!({"generationConfig": {"maxOutputTokens": 8}})
            ),
            8
        );
    }

    #[test]
    fn input_estimate_handles_languages_and_images() {
        assert_eq!(text_tokens("abcdefgh"), 2);
        assert_eq!(text_tokens("你好"), 2);
        assert_eq!(text_tokens(&"A".repeat(1_000_000)), ENCODED_BLOB_TOKENS);
        assert_eq!(text_tokens(&"word ".repeat(1000)), 1250);
        assert_eq!(input_tokens(&json!({"role": "你好"})), 3);
    }
}
