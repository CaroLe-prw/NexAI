use std::fmt::Write;

use axum::http::HeaderMap;
use common::upstream::Protocol;
use serde_json::Value;
use sha2::{Digest, Sha256};

const SESSION_HEADERS: [&str; 4] = [
    "x-session-id",
    "session_id",
    "session-id",
    "x-claude-code-session-id",
];

pub fn fingerprint(
    protocol: Protocol,
    model: &str,
    merchant: Option<&str>,
    headers: &HeaderMap,
    body: &Value,
) -> String {
    let mut hasher = Sha256::new();
    let mut feed = |part: &[u8]| {
        hasher.update((part.len() as u64).to_le_bytes());
        hasher.update(part);
    };
    feed(protocol.as_str().as_bytes());
    feed(model.as_bytes());
    feed(merchant.unwrap_or_default().to_lowercase().as_bytes());
    if let Some(explicit) = explicit_session(protocol, headers, body) {
        feed(b"id");
        feed(explicit.as_bytes());
    } else {
        feed(b"content");
        for part in opening(protocol, body) {
            feed(part.to_string().as_bytes());
        }
    }
    hex(&hasher.finalize())
}

pub fn response_key(response_id: &str) -> String {
    let hash = Sha256::digest(response_id.as_bytes());
    format!("response:{}", hex(&hash))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().fold(String::new(), |mut hex, b| {
        let _ = write!(hex, "{b:02x}");
        hex
    })
}

fn explicit_session(protocol: Protocol, headers: &HeaderMap, body: &Value) -> Option<String> {
    let from_header = SESSION_HEADERS
        .iter()
        .find_map(|name| headers.get(*name)?.to_str().ok());
    let from_body = match protocol {
        Protocol::OpenAi => body.get("prompt_cache_key"),
        Protocol::Anthropic => body.pointer("/metadata/user_id"),
        Protocol::Gemini => None,
    }
    .and_then(Value::as_str);
    from_header
        .or(from_body)
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
}

fn opening(protocol: Protocol, body: &Value) -> Vec<&Value> {
    let (system, messages) = match protocol {
        Protocol::OpenAi => (
            body.get("instructions"),
            body.get("messages").or_else(|| body.get("input")),
        ),
        Protocol::Anthropic => (body.get("system"), body.get("messages")),
        Protocol::Gemini => (
            body.get("systemInstruction")
                .or_else(|| body.get("system_instruction")),
            body.get("contents"),
        ),
    };
    let mut parts: Vec<&Value> = system.into_iter().collect();
    parts.extend(messages.filter(|value| value.is_string()));
    for message in messages.and_then(Value::as_array).into_iter().flatten() {
        parts.push(message);
        let role = message.get("role").and_then(Value::as_str);
        if !matches!(role, Some("system" | "developer")) {
            break;
        }
    }
    parts
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn print(headers: &HeaderMap, body: &Value) -> String {
        fingerprint(Protocol::OpenAi, "m", None, headers, body)
    }

    #[test]
    fn later_turns_keep_the_same_session() {
        let none = HeaderMap::new();
        let first =
            json!({"messages":[{"role":"system","content":"s"},{"role":"user","content":"a"}]});
        let later = json!({"messages":[{"role":"system","content":"s"},{"role":"user","content":"a"},
            {"role":"assistant","content":"b"},{"role":"user","content":"c"}]});
        let other =
            json!({"messages":[{"role":"system","content":"s"},{"role":"user","content":"z"}]});
        assert_eq!(print(&none, &first), print(&none, &later));
        assert_ne!(print(&none, &first), print(&none, &other));
        assert_eq!(print(&none, &first).len(), 64);
    }

    #[test]
    fn responses_input_defines_the_session() {
        let none = HeaderMap::new();
        let text = |input: &str| print(&none, &json!({"instructions":"s","input":input}));
        assert_eq!(text("a"), text("a"));
        assert_ne!(text("a"), text("b"));
        let first = json!({"input":[{"role":"user","content":"a"}]});
        let later = json!({"input":[{"role":"user","content":"a"},{"role":"user","content":"b"}]});
        assert_eq!(print(&none, &first), print(&none, &later));
    }

    #[test]
    fn explicit_id_takes_precedence() {
        let mut headers = HeaderMap::new();
        headers.insert("x-session-id", "abc".parse().unwrap());
        let a = json!({"messages":[{"role":"user","content":"a"}]});
        let b = json!({"messages":[{"role":"user","content":"b"}]});
        assert_eq!(print(&headers, &a), print(&headers, &b));
        assert_ne!(
            fingerprint(Protocol::OpenAi, "m", Some("S001"), &headers, &a),
            print(&headers, &a)
        );
    }
}
