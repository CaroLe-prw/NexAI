use std::{
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    time::{Duration, Instant},
};

use reqwest::{RequestBuilder, Response, StatusCode, Url, redirect::Policy};
use serde_json::Value;

use crate::response::ApiError;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;
const MAX_MODELS: usize = 1000;
const MAX_MODEL_ID_CHARS: usize = 128;
const MAX_BASE_URL_LEN: usize = 512;
const MAX_DETAIL_CHARS: usize = 200;
const ANTHROPIC_VERSION: &str = "2023-06-01";
const GEMINI_INVALID_KEY: &[u8] = b"API_KEY_INVALID";
const BLOCKED_HOST_SUFFIXES: [&str; 4] = [".localhost", ".local", ".internal", ".lan"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protocol {
    OpenAi,
    Anthropic,
    Gemini,
}

impl Protocol {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "openai" => Some(Self::OpenAi),
            "anthropic" => Some(Self::Anthropic),
            "gemini" => Some(Self::Gemini),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::OpenAi => "openai",
            Self::Anthropic => "anthropic",
            Self::Gemini => "gemini",
        }
    }
}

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

pub async fn list_models(
    protocol: Protocol,
    base_url: &str,
    api_key: &str,
) -> Result<ListOutcome, UpstreamFailure> {
    let url = models_url(protocol, base_url)
        .ok_or_else(|| UpstreamFailure::new(ApiError::ChannelUrlInvalid, "接口地址无效"))?;
    let pinned = resolve_public(&url).await?;

    let mut builder = reqwest::Client::builder()
        .user_agent(concat!("nexai-api/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .redirect(Policy::none());
    if let Some((host, addrs)) = &pinned {
        builder = builder.resolve_to_addrs(host, addrs);
    }
    let client = builder.build().map_err(|error| {
        UpstreamFailure::new(
            ApiError::ChannelUpstreamFailed,
            format!("创建 HTTP 客户端失败: {error}"),
        )
    })?;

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

fn authorize(request: RequestBuilder, protocol: Protocol, api_key: &str) -> RequestBuilder {
    match protocol {
        Protocol::OpenAi => request.bearer_auth(api_key),
        Protocol::Anthropic => request
            .header("x-api-key", api_key)
            .header("anthropic-version", ANTHROPIC_VERSION),
        Protocol::Gemini => request.header("x-goog-api-key", api_key),
    }
}

async fn resolve_public(url: &Url) -> Result<Option<(String, Vec<SocketAddr>)>, UpstreamFailure> {
    let host = url
        .host_str()
        .ok_or_else(|| UpstreamFailure::new(ApiError::ChannelUrlInvalid, "接口地址缺少主机名"))?;
    if let Some(ip) = parse_ip_host(host) {
        return if is_public_ip(ip) {
            Ok(None)
        } else {
            Err(UpstreamFailure::new(
                ApiError::ChannelUrlInvalid,
                "接口地址指向内网或本机",
            ))
        };
    }
    let port = url.port_or_known_default().unwrap_or(443);
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|error| {
            UpstreamFailure::new(
                ApiError::ChannelUpstreamUnreachable,
                format!("域名解析失败: {error}"),
            )
        })?
        .collect();
    if addrs.is_empty() {
        return Err(UpstreamFailure::new(
            ApiError::ChannelUpstreamUnreachable,
            "域名没有可用的解析记录",
        ));
    }
    if addrs.iter().any(|addr| !is_public_ip(addr.ip())) {
        return Err(UpstreamFailure::new(
            ApiError::ChannelUrlInvalid,
            "接口地址解析到内网或本机地址",
        ));
    }
    Ok(Some((host.to_owned(), addrs)))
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

fn parse_ip_host(host: &str) -> Option<IpAddr> {
    host.trim_start_matches('[')
        .trim_end_matches(']')
        .parse()
        .ok()
}

fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_public_v4(v4),
            None => is_public_v6(v6),
        },
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_multicast()
        || a == 0
        || a >= 240
        || (a == 100 && (64..=127).contains(&b))
        || (a == 192 && b == 0 && c == 0))
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    let segments = ip.segments();
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_multicast()
        || (segments[0] & 0xfe00) == 0xfc00
        || (segments[0] & 0xffc0) == 0xfe80
        || (segments[0] == 0x2001 && segments[1] == 0x0db8)
        || (segments[0] == 0x0064 && segments[1] == 0xff9b)
        || segments[..6].iter().all(|s| *s == 0))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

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
    fn public_ip_checks() {
        assert!(is_public_ip("1.1.1.1".parse().unwrap()));
        assert!(is_public_ip("198.18.5.18".parse().unwrap()));
        assert!(is_public_ip("2606:4700::1111".parse().unwrap()));
        for raw in [
            "0.0.0.0",
            "127.0.0.1",
            "10.1.2.3",
            "172.20.0.1",
            "192.168.0.1",
            "169.254.1.1",
            "100.100.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::",
            "::1",
            "fc00::1",
            "fe80::1",
            "2001:db8::1",
            "64:ff9b::a00:1",
            "::ffff:10.0.0.1",
        ] {
            assert!(!is_public_ip(raw.parse().unwrap()), "{raw}");
        }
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

    #[test]
    fn protocol_round_trip() {
        for p in [Protocol::OpenAi, Protocol::Anthropic, Protocol::Gemini] {
            assert_eq!(Protocol::parse(p.as_str()), Some(p));
        }
        assert_eq!(Protocol::parse("azure"), None);
    }
}
