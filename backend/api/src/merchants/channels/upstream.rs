use std::time::{Duration, Instant};

pub use common::upstream::Protocol;
use common::upstream::{
    CHECK_USER_AGENT, PinnedAddrs, ResolveError, authorize, is_public_ip, parse_ip_host,
    tool_endpoint,
};
use reqwest::{Client, Response, StatusCode, Url, header::CONTENT_TYPE, redirect::Policy};
use serde_json::{Value, json};

use crate::response::ApiError;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const WEB_TOOLS_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;
const MAX_MODELS: usize = 1000;
const MAX_MODEL_ID_CHARS: usize = 128;
const MAX_BASE_URL_LEN: usize = 512;
const MAX_DETAIL_CHARS: usize = 200;
const GEMINI_INVALID_KEY: &[u8] = b"API_KEY_INVALID";
const BLOCKED_HOST_SUFFIXES: [&str; 4] = [".localhost", ".local", ".internal", ".lan"];

#[derive(Debug)]
pub struct UpstreamFailure {
    pub kind: ApiError,
    pub detail: String,
}

impl UpstreamFailure {
    fn new(kind: ApiError, detail: impl Into<String>) -> Self {
        Self {
            kind,
            detail: detail.into(),
        }
    }
}

pub struct ListOutcome {
    pub models: Vec<String>,
    pub latency_ms: i32,
}

pub fn normalize_base_url(raw: &str) -> Result<String, ApiError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_BASE_URL_LEN {
        return Err(ApiError::ChannelUrlInvalid);
    }
    let url = Url::parse(trimmed).map_err(|_| ApiError::ChannelUrlInvalid)?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(ApiError::ChannelUrlInvalid);
    }
    let host = url.host_str().ok_or(ApiError::ChannelUrlInvalid)?;
    match parse_ip_host(host) {
        Some(ip) if !is_public_ip(ip) => return Err(ApiError::ChannelUrlInvalid),
        Some(_) => {}
        None => {
            let domain = host.trim_end_matches('.').to_ascii_lowercase();
            if domain == "localhost"
                || !domain.contains('.')
                || BLOCKED_HOST_SUFFIXES
                    .iter()
                    .any(|suffix| domain.ends_with(suffix))
            {
                return Err(ApiError::ChannelUrlInvalid);
            }
        }
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

pub fn channel_base_url(protocol: Protocol, raw: &str) -> Result<String, ApiError> {
    let completed = complete_version(protocol, normalize_base_url(raw)?);
    if completed.len() > MAX_BASE_URL_LEN {
        return Err(ApiError::ChannelUrlInvalid);
    }
    Ok(completed)
}

fn complete_version(protocol: Protocol, base_url: String) -> String {
    let path = Url::parse(&base_url)
        .map(|url| url.path().trim_matches('/').to_owned())
        .unwrap_or_default();
    if protocol == Protocol::Gemini
        && let Some(prefix) = base_url.strip_suffix("/v1")
    {
        return format!("{prefix}/v1beta");
    }
    if path.split('/').any(is_version) {
        return base_url;
    }
    match protocol {
        Protocol::OpenAi if !path.is_empty() => base_url,
        Protocol::OpenAi | Protocol::Anthropic => format!("{base_url}/v1"),
        Protocol::Gemini => format!("{base_url}/v1beta"),
    }
}

fn is_version(segment: &str) -> bool {
    segment
        .strip_prefix('v')
        .is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
}

pub async fn list_models(
    protocol: Protocol,
    base_url: &str,
    api_key: &str,
) -> Result<ListOutcome, UpstreamFailure> {
    let url = models_url(protocol, base_url)
        .ok_or_else(|| UpstreamFailure::new(ApiError::ChannelUrlInvalid, "接口地址无效"))?;
    let client = pinned_client(&url, REQUEST_TIMEOUT).await?;

    let request = authorize(client.get(url), protocol, api_key);
    let started = Instant::now();
    let mut response = request.send().await.map_err(classify_send_error)?;
    let latency_ms = i32::try_from(started.elapsed().as_millis()).unwrap_or(i32::MAX);

    let status = response.status();
    let body = read_limited(&mut response).await?;
    if is_auth_failure(status, &body) {
        return Err(UpstreamFailure::new(
            ApiError::ChannelUpstreamAuthFailed,
            status_detail(status, &body),
        ));
    }
    if !status.is_success() {
        return Err(UpstreamFailure::new(
            ApiError::ChannelUpstreamFailed,
            status_detail(status, &body),
        ));
    }

    let json: Value = serde_json::from_slice(&body).map_err(|_| {
        UpstreamFailure::new(
            ApiError::ChannelUpstreamFailed,
            format!("上游返回的不是 JSON: {}", snippet(&body)),
        )
    })?;
    let models = extract_model_ids(protocol, &json).ok_or_else(|| {
        UpstreamFailure::new(
            ApiError::ChannelUpstreamFailed,
            format!("无法识别上游模型列表格式: {}", snippet(&body)),
        )
    })?;
    Ok(ListOutcome { models, latency_ms })
}

pub async fn test_web_tools(base_url: &str, api_key: &str) -> Result<(), UpstreamFailure> {
    let url = tool_endpoint(base_url, "tools/search")
        .ok_or_else(|| UpstreamFailure::new(ApiError::ChannelUrlInvalid, "接口地址无效"))?;
    let client = pinned_client(&url, WEB_TOOLS_TIMEOUT).await?;
    let request = authorize(client.post(url), Protocol::OpenAi, api_key)
        .header(CONTENT_TYPE, "application/json")
        .body(json!({ "query": "DeepSeek", "count": 1 }).to_string());
    let mut response = request.send().await.map_err(classify_send_error)?;
    let status = response.status();
    let body = read_limited(&mut response).await?;
    if status == StatusCode::UNAUTHORIZED {
        return Err(UpstreamFailure::new(
            ApiError::ChannelUpstreamAuthFailed,
            status_detail(status, &body),
        ));
    }
    if status.is_success() && is_search_result(&body) {
        Ok(())
    } else {
        Err(UpstreamFailure::new(
            ApiError::ChannelWebToolsUnsupported,
            status_detail(status, &body),
        ))
    }
}

fn is_search_result(body: &[u8]) -> bool {
    serde_json::from_slice::<Value>(body)
        .is_ok_and(|json| json.get("results").is_some_and(Value::is_array))
}

async fn pinned_client(url: &Url, timeout: Duration) -> Result<Client, UpstreamFailure> {
    let pinned = resolve_public(url).await?;
    let mut builder = Client::builder()
        .user_agent(CHECK_USER_AGENT)
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(timeout)
        .redirect(Policy::none());
    if let Some((host, addrs)) = &pinned {
        builder = builder.resolve_to_addrs(host, addrs);
    }
    builder.build().map_err(|error| {
        UpstreamFailure::new(
            ApiError::ChannelUpstreamFailed,
            format!("创建 HTTP 客户端失败: {error}"),
        )
    })
}

pub fn suggest_base_model<'a>(upstream: &str, base_ids: &'a [String]) -> Option<&'a str> {
    let name = upstream
        .rsplit('/')
        .next()
        .unwrap_or(upstream)
        .to_ascii_lowercase();
    if let Some(exact) = base_ids.iter().find(|id| id.eq_ignore_ascii_case(&name)) {
        return Some(exact);
    }
    base_ids
        .iter()
        .filter(|id| {
            let id = id.to_ascii_lowercase();
            name.len() > id.len() + 1
                && name.starts_with(&id)
                && name.as_bytes()[id.len()] == b'-'
                && is_version_suffix(&name[id.len() + 1..])
        })
        .max_by_key(|id| id.len())
        .map(String::as_str)
}

fn is_version_suffix(suffix: &str) -> bool {
    suffix == "latest"
        || (!suffix.is_empty()
            && suffix.bytes().any(|b| b.is_ascii_digit())
            && suffix.bytes().all(|b| b.is_ascii_digit() || b == b'-'))
}

fn models_url(protocol: Protocol, base_url: &str) -> Option<Url> {
    let mut url = Url::parse(&format!("{base_url}/models")).ok()?;
    match protocol {
        Protocol::OpenAi => {}
        Protocol::Anthropic => {
            url.query_pairs_mut().append_pair("limit", "1000");
        }
        Protocol::Gemini => {
            url.query_pairs_mut().append_pair("pageSize", "1000");
        }
    }
    Some(url)
}

async fn resolve_public(url: &Url) -> Result<PinnedAddrs, UpstreamFailure> {
    common::upstream::resolve_public(url)
        .await
        .map_err(|error| match error {
            ResolveError::NotPublic(detail) => {
                UpstreamFailure::new(ApiError::ChannelUrlInvalid, detail)
            }
            ResolveError::Unreachable(detail) => {
                UpstreamFailure::new(ApiError::ChannelUpstreamUnreachable, detail)
            }
        })
}

fn classify_send_error(error: reqwest::Error) -> UpstreamFailure {
    if error.is_timeout() {
        UpstreamFailure::new(ApiError::ChannelUpstreamUnreachable, "请求上游超时")
    } else if error.is_connect() {
        UpstreamFailure::new(
            ApiError::ChannelUpstreamUnreachable,
            format!("连接上游失败: {error}"),
        )
    } else {
        UpstreamFailure::new(
            ApiError::ChannelUpstreamFailed,
            format!("请求上游失败: {error}"),
        )
    }
}

async fn read_limited(response: &mut Response) -> Result<Vec<u8>, UpstreamFailure> {
    if response
        .content_length()
        .is_some_and(|len| len > MAX_BODY_BYTES as u64)
    {
        return Err(UpstreamFailure::new(
            ApiError::ChannelUpstreamFailed,
            "上游响应体过大",
        ));
    }
    let mut body = Vec::new();
    loop {
        let chunk = response.chunk().await.map_err(|error| {
            if error.is_timeout() {
                UpstreamFailure::new(ApiError::ChannelUpstreamUnreachable, "读取上游响应超时")
            } else {
                UpstreamFailure::new(
                    ApiError::ChannelUpstreamFailed,
                    format!("读取上游响应失败: {error}"),
                )
            }
        })?;
        let Some(chunk) = chunk else {
            return Ok(body);
        };
        if body.len() + chunk.len() > MAX_BODY_BYTES {
            return Err(UpstreamFailure::new(
                ApiError::ChannelUpstreamFailed,
                "上游响应体过大",
            ));
        }
        body.extend_from_slice(&chunk);
    }
}

fn is_auth_failure(status: StatusCode, body: &[u8]) -> bool {
    status == StatusCode::UNAUTHORIZED
        || status == StatusCode::FORBIDDEN
        || (status == StatusCode::BAD_REQUEST
            && body
                .windows(GEMINI_INVALID_KEY.len())
                .any(|w| w == GEMINI_INVALID_KEY))
}

fn status_detail(status: StatusCode, body: &[u8]) -> String {
    format!("上游返回 HTTP {}: {}", status.as_u16(), snippet(body))
}

fn snippet(body: &[u8]) -> String {
    String::from_utf8_lossy(body)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_DETAIL_CHARS)
        .collect()
}

fn extract_model_ids(protocol: Protocol, json: &Value) -> Option<Vec<String>> {
    let items = json
        .get("data")
        .and_then(Value::as_array)
        .or_else(|| json.get("models").and_then(Value::as_array))
        .or_else(|| json.as_array())?;
    let mut ids: Vec<String> = items
        .iter()
        .filter(|item| protocol != Protocol::Gemini || supports_generate_content(item))
        .filter_map(|item| {
            item.get("id")
                .and_then(Value::as_str)
                .or_else(|| item.get("name").and_then(Value::as_str))
                .or_else(|| item.as_str())
        })
        .map(|id| id.trim().trim_start_matches("models/").to_owned())
        .filter(|id| {
            !id.is_empty()
                && id.chars().count() <= MAX_MODEL_ID_CHARS
                && !id.chars().any(char::is_whitespace)
        })
        .collect();
    ids.sort();
    ids.dedup();
    ids.truncate(MAX_MODELS);
    Some(ids)
}

fn supports_generate_content(item: &Value) -> bool {
    match item
        .get("supportedGenerationMethods")
        .and_then(Value::as_array)
    {
        Some(methods) => methods
            .iter()
            .any(|method| method.as_str() == Some("generateContent")),
        None => true,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn web_tools_check_needs_a_results_array() {
        assert!(is_search_result(br#"{"type":"text","results":[]}"#));
        for bad in [&b"{}"[..], b"<html>", br#"{"results":null}"#, b"[]"] {
            assert!(!is_search_result(bad));
        }
    }

    #[test]
    fn missing_versions_are_completed() {
        use Protocol::{Anthropic, Gemini, OpenAi};
        for (protocol, raw, expected) in [
            (OpenAi, "https://a.com", "https://a.com/v1"),
            (OpenAi, "https://a.com/v1/", "https://a.com/v1"),
            (OpenAi, "https://a.com/api/v3", "https://a.com/api/v3"),
            (
                OpenAi,
                "https://a.com/v1beta/openai",
                "https://a.com/v1beta/openai",
            ),
            (OpenAi, "https://a.com/inference", "https://a.com/inference"),
            (Anthropic, "https://a.com/", "https://a.com/v1"),
            (Anthropic, "https://a.com/v1", "https://a.com/v1"),
            (
                Anthropic,
                "https://a.com/anthropic",
                "https://a.com/anthropic/v1",
            ),
            (Gemini, "https://a.com", "https://a.com/v1beta"),
            (Gemini, "https://a.com/v1", "https://a.com/v1beta"),
            (Gemini, "https://a.com/v1beta", "https://a.com/v1beta"),
            (Gemini, "https://a.com/v1alpha", "https://a.com/v1alpha"),
            (
                Gemini,
                "https://a.com/gemini",
                "https://a.com/gemini/v1beta",
            ),
        ] {
            assert_eq!(
                channel_base_url(protocol, raw).unwrap(),
                expected,
                "{protocol:?} {raw}"
            );
        }
        assert!(channel_base_url(OpenAi, "https://127.0.0.1").is_err());
    }

    #[test]
    fn normalize_base_url_accepts_public_https() {
        assert_eq!(
            normalize_base_url(" https://api.openai.com/v1/ ").unwrap(),
            "https://api.openai.com/v1"
        );
        assert_eq!(
            normalize_base_url("https://api.anthropic.com").unwrap(),
            "https://api.anthropic.com"
        );
        assert_eq!(
            normalize_base_url("https://8.8.8.8/v1").unwrap(),
            "https://8.8.8.8/v1"
        );
    }

    #[test]
    fn normalize_base_url_rejects_unsafe() {
        for raw in [
            "",
            "http://api.openai.com/v1",
            "ftp://api.openai.com",
            "https://user:pass@api.openai.com",
            "https://api.openai.com/v1?x=1",
            "https://api.openai.com/v1#frag",
            "https://localhost/v1",
            "https://foo.localhost",
            "https://intranet",
            "https://svc.internal/v1",
            "https://127.0.0.1/v1",
            "https://10.0.0.8",
            "https://192.168.1.1",
            "https://172.16.0.1",
            "https://169.254.169.254/latest",
            "https://100.64.0.1",
            "https://[::1]/v1",
            "https://[fd00::1]",
            "https://[fe80::1]",
            "https://[::ffff:127.0.0.1]",
            "not a url",
        ] {
            assert_eq!(
                normalize_base_url(raw).unwrap_err(),
                ApiError::ChannelUrlInvalid,
                "{raw}"
            );
        }
    }

    #[test]
    fn suggest_prefers_exact_then_dated_suffix() {
        let ids: Vec<String> = ["gpt-4.1", "gpt-4.1-mini", "claude-3-7-sonnet", "gpt-4o"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(suggest_base_model("gpt-4.1", &ids), Some("gpt-4.1"));
        assert_eq!(
            suggest_base_model("gpt-4.1-2025-04-14", &ids),
            Some("gpt-4.1")
        );
        assert_eq!(
            suggest_base_model("gpt-4.1-mini-2025-04-14", &ids),
            Some("gpt-4.1-mini")
        );
        assert_eq!(
            suggest_base_model("claude-3-7-sonnet-20250219", &ids),
            Some("claude-3-7-sonnet")
        );
        assert_eq!(
            suggest_base_model("claude-3-7-sonnet-latest", &ids),
            Some("claude-3-7-sonnet")
        );
        assert_eq!(suggest_base_model("openai/GPT-4o", &ids), Some("gpt-4o"));
        assert_eq!(suggest_base_model("gpt-4o-audio-preview", &ids), None);
        assert_eq!(suggest_base_model("gpt-4.1-nano", &ids), None);
    }

    #[test]
    fn extract_openai_and_anthropic_lists() {
        let body = json!({ "data": [{ "id": "gpt-4o" }, { "id": "gpt-4.1" }, { "id": "gpt-4o" }, { "id": "bad id" }] });
        assert_eq!(
            extract_model_ids(Protocol::OpenAi, &body).unwrap(),
            vec!["gpt-4.1", "gpt-4o"]
        );
        let body = json!({ "data": [{ "id": "claude-sonnet-4-20250514", "type": "model" }], "has_more": false });
        assert_eq!(
            extract_model_ids(Protocol::Anthropic, &body).unwrap(),
            vec!["claude-sonnet-4-20250514"]
        );
        assert!(extract_model_ids(Protocol::OpenAi, &json!({ "error": "x" })).is_none());
    }

    #[test]
    fn extract_gemini_filters_generate_content() {
        let body = json!({ "models": [
            { "name": "models/gemini-2.5-pro", "supportedGenerationMethods": ["generateContent", "countTokens"] },
            { "name": "models/text-embedding-004", "supportedGenerationMethods": ["embedContent"] },
        ] });
        assert_eq!(
            extract_model_ids(Protocol::Gemini, &body).unwrap(),
            vec!["gemini-2.5-pro"]
        );
    }

    #[test]
    fn auth_failure_detection() {
        assert!(is_auth_failure(StatusCode::UNAUTHORIZED, b""));
        assert!(is_auth_failure(StatusCode::FORBIDDEN, b""));
        assert!(is_auth_failure(
            StatusCode::BAD_REQUEST,
            br#"{"error":{"details":[{"reason":"API_KEY_INVALID"}]}}"#
        ));
        assert!(!is_auth_failure(StatusCode::BAD_REQUEST, b"bad request"));
        assert!(!is_auth_failure(StatusCode::INTERNAL_SERVER_ERROR, b""));
    }
}
