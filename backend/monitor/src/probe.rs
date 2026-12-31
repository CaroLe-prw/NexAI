mod sse;

use std::time::{Duration, Instant};

use common::{
    sse::SseDecoder,
    upstream::{self, Protocol, ResolveError, authorize, resolve_public},
};
use reqwest::{Client, Response, StatusCode, Url, redirect::Policy};
use serde_json::{Value, json};

use self::sse::StreamTracker;
use crate::config::MonitorConfig;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_ERROR_BODY_BYTES: usize = 64 * 1024;
const MAX_ERROR_CHARS: usize = 300;
const GEMINI_INVALID_KEY: &str = "API_KEY_INVALID";
const LISTING_TEST_PROMPT: &str = "hi";
const LISTING_TEST_MAX_TOKENS: u32 = 16;
const LIVENESS_REASONING_EFFORT: &str = "low";
const PROBE_FIXED_TOKENS: i32 = 30;
const ANTHROPIC_OUTPUT_LIMITS: [u32; 3] = [64_000, 32_000, 8_192];
const MAX_PARAM_RETRIES: u32 = 3;
const PROBE_PROMPT: &str =
    "Count from 1 to 40, separated by single spaces. Output only the numbers.";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorKind {
    Timeout,
    Connect,
    Auth,
    RateLimited,
    Http,
    Stream,
    InvalidUrl,
    ModelUnsupported,
}

impl ErrorKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Timeout => "timeout",
            Self::Connect => "connect",
            Self::Auth => "auth",
            Self::RateLimited => "rate_limited",
            Self::Http => "http",
            Self::Stream => "stream",
            Self::InvalidUrl => "invalid_url",
            Self::ModelUnsupported => "model_unsupported",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ProbeResult {
    pub error_kind: Option<ErrorKind>,
    pub status_code: Option<i32>,
    pub error_message: Option<String>,
    pub ttft_ms: Option<i32>,
    pub latency_ms: Option<i32>,
    pub prompt_tokens: Option<i32>,
    pub completion_tokens: Option<i32>,
    pub tokens_estimated: bool,
    pub output: Option<String>,
    pub truncated: bool,
}

impl ProbeResult {
    pub fn ok(&self) -> bool {
        self.error_kind.is_none()
    }

    pub fn failure(
        kind: ErrorKind,
        status: Option<StatusCode>,
        message: impl Into<String>,
    ) -> Self {
        let message: String = message.into().chars().take(MAX_ERROR_CHARS).collect();
        Self {
            error_kind: Some(kind),
            status_code: status.map(|s| i32::from(s.as_u16())),
            error_message: Some(message),
            ttft_ms: None,
            latency_ms: None,
            prompt_tokens: None,
            completion_tokens: None,
            tokens_estimated: false,
            output: None,
            truncated: false,
        }
    }

    pub fn injected_tokens(&self) -> Option<i32> {
        self.prompt_tokens
            .map(|tokens| tokens.saturating_sub(PROBE_FIXED_TOKENS).max(0))
    }

    fn with_latency(mut self, started: Instant) -> Self {
        self.latency_ms = Some(elapsed_ms(started));
        self
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TokenParam {
    MaxTokens,
    MaxCompletionTokens,
}

pub struct ChannelProber {
    protocol: Protocol,
    base_url: String,
    api_key: String,
    client: Client,
}

#[derive(Debug, Clone, Copy)]
pub struct ChatSpec<'a> {
    pub prompt: &'a str,
    pub max_tokens: Option<u32>,
    pub timeout: Duration,
    pub capture_limit: usize,
    pub reasoning_effort: Option<&'a str>,
    pub disable_thinking: bool,
}

impl ChatSpec<'static> {
    pub fn probe(config: &MonitorConfig) -> Self {
        Self {
            prompt: PROBE_PROMPT,
            max_tokens: Some(config.max_output_tokens),
            timeout: config.probe_timeout,
            capture_limit: 0,
            reasoning_effort: Some(LIVENESS_REASONING_EFFORT),
            disable_thinking: false,
        }
    }

    pub fn listing_test(config: &MonitorConfig) -> Self {
        Self {
            prompt: LISTING_TEST_PROMPT,
            max_tokens: Some(LISTING_TEST_MAX_TOKENS),
            timeout: config.test_timeout,
            capture_limit: 0,
            reasoning_effort: Some(LIVENESS_REASONING_EFFORT),
            disable_thinking: false,
        }
    }
}

impl ChannelProber {
    pub async fn connect(
        protocol: Protocol,
        base_url: &str,
        api_key: String,
    ) -> Result<Self, ProbeResult> {
        let url = Url::parse(base_url)
            .map_err(|_| ProbeResult::failure(ErrorKind::InvalidUrl, None, "接口地址无效"))?;
        let pinned = resolve_public(&url).await.map_err(|error| match error {
            ResolveError::NotPublic(detail) => {
                ProbeResult::failure(ErrorKind::InvalidUrl, None, detail)
            }
            ResolveError::Unreachable(detail) => {
                ProbeResult::failure(ErrorKind::Connect, None, detail)
            }
        })?;
        let mut builder = Client::builder()
            .user_agent(concat!("nexai-monitor/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(CONNECT_TIMEOUT)
            .redirect(Policy::none());
        if let Some((host, addrs)) = &pinned {
            builder = builder.resolve_to_addrs(host, addrs);
        }
        let client = builder.build().map_err(|error| {
            ProbeResult::failure(
                ErrorKind::Connect,
                None,
                format!("创建 HTTP 客户端失败: {error}"),
            )
        })?;
        Ok(Self {
            protocol,
            base_url: base_url.trim_end_matches('/').to_owned(),
            api_key,
            client,
        })
    }

    #[cfg(test)]
    pub fn for_test(protocol: Protocol, base_url: &str) -> Self {
        Self {
            protocol,
            base_url: base_url.to_owned(),
            api_key: "k".into(),
            client: Client::new(),
        }
    }

    pub async fn probe(&self, model: &str, spec: ChatSpec<'_>) -> ProbeResult {
        let started = Instant::now();
        match tokio::time::timeout(spec.timeout, self.probe_inner(model, spec)).await {
            Ok(result) => result,
            Err(_) => ProbeResult::failure(
                ErrorKind::Timeout,
                None,
                format!("探测超过 {} 秒未完成", spec.timeout.as_secs()),
            )
            .with_latency(started),
        }
    }

    async fn probe_inner(&self, model: &str, spec: ChatSpec<'_>) -> ProbeResult {
        let url = match self.endpoint(model) {
            Some(url) => url,
            None => return ProbeResult::failure(ErrorKind::InvalidUrl, None, "无法拼接探测地址"),
        };
        let mut spec = spec;
        let mut token_param = TokenParam::MaxTokens;
        let mut output_limits = ANTHROPIC_OUTPUT_LIMITS.into_iter();
        let unlimited = spec.max_tokens.is_none();
        if unlimited && self.protocol == Protocol::Anthropic {
            spec.max_tokens = output_limits.next();
        }
        let mut attempts = 0;
        loop {
            attempts += 1;
            let started = Instant::now();
            let mut response = match self.send(url.clone(), model, spec, token_param).await {
                Ok(response) => response,
                Err(result) => return result.with_latency(started),
            };
            let status = response.status();
            if status.is_success() {
                return self
                    .consume_stream(response, status, started, spec.capture_limit)
                    .await;
            }
            let body = read_error_body(&mut response).await;
            if unlimited
                && self.protocol == Protocol::Anthropic
                && status == StatusCode::BAD_REQUEST
                && body.contains("max_tokens")
                && let Some(limit) = output_limits.next()
            {
                spec.max_tokens = Some(limit);
                continue;
            }
            if spec.disable_thinking
                && matches!(
                    status,
                    StatusCode::BAD_REQUEST | StatusCode::UNPROCESSABLE_ENTITY
                )
            {
                spec.disable_thinking = false;
                continue;
            }
            let retry = self.protocol == Protocol::OpenAi
                && status == StatusCode::BAD_REQUEST
                && attempts < MAX_PARAM_RETRIES;
            if retry
                && token_param == TokenParam::MaxTokens
                && body.contains("max_completion_tokens")
            {
                token_param = TokenParam::MaxCompletionTokens;
                continue;
            }
            if retry && spec.reasoning_effort.is_some() && body.contains("reasoning_effort") {
                spec.reasoning_effort = None;
                continue;
            }
            return classify_status(status, &body).with_latency(started);
        }
    }

    async fn send(
        &self,
        url: Url,
        model: &str,
        spec: ChatSpec<'_>,
        token_param: TokenParam,
    ) -> Result<Response, ProbeResult> {
        let body = self.request_body(model, spec, token_param);
        let request = self
            .client
            .post(url)
            .header("content-type", "application/json")
            .header("accept", "text/event-stream")
            .body(body.to_string());
        authorize(request, self.protocol, &self.api_key)
            .send()
            .await
            .map_err(classify_send_error)
    }

    async fn consume_stream(
        &self,
        mut response: Response,
        status: StatusCode,
        started: Instant,
        capture_limit: usize,
    ) -> ProbeResult {
        let mut decoder = SseDecoder::default();
        let mut tracker = StreamTracker::with_capture(self.protocol, capture_limit);
        let mut ttft_ms: Option<i32> = None;
        loop {
            let chunk = match response.chunk().await {
                Ok(chunk) => chunk,
                Err(error) => {
                    let kind = if error.is_timeout() {
                        ErrorKind::Timeout
                    } else {
                        ErrorKind::Stream
                    };
                    return ProbeResult::failure(
                        kind,
                        Some(status),
                        format!("读取流式响应失败: {error}"),
                    )
                    .with_latency(started);
                }
            };
            let events = match &chunk {
                Some(bytes) => match decoder.push(bytes) {
                    Ok(events) => events,
                    Err(_) => {
                        return ProbeResult::failure(
                            ErrorKind::Stream,
                            Some(status),
                            "流式响应单条事件过大",
                        )
                        .with_latency(started);
                    }
                },
                None => decoder.finish().into_iter().collect(),
            };
            for event in &events {
                if tracker.apply(event) && ttft_ms.is_none() {
                    ttft_ms = Some(elapsed_ms(started));
                }
            }
            if let Some(error) = tracker.error.take() {
                return ProbeResult::failure(
                    ErrorKind::Stream,
                    Some(status),
                    format!("上游流式返回错误: {error}"),
                )
                .with_latency(started);
            }
            if chunk.is_none() {
                break;
            }
        }
        let latency_ms = elapsed_ms(started);
        if !tracker.finished {
            let mut result =
                ProbeResult::failure(ErrorKind::Stream, Some(status), "流式响应未正常结束");
            result.latency_ms = Some(latency_ms);
            result.ttft_ms = ttft_ms;
            return result;
        }
        let (completion_tokens, tokens_estimated) = match tracker.usage_output_tokens {
            Some(tokens) => (Some(tokens), false),
            None if tracker.output_chunks > 0 => (Some(tracker.output_chunks), true),
            None => (None, false),
        };
        ProbeResult {
            error_kind: None,
            status_code: Some(i32::from(status.as_u16())),
            error_message: None,
            ttft_ms,
            latency_ms: Some(latency_ms),
            prompt_tokens: tracker.usage_input_tokens,
            completion_tokens,
            tokens_estimated,
            output: (capture_limit > 0).then_some(tracker.text),
            truncated: tracker.truncated,
        }
    }

    fn endpoint(&self, model: &str) -> Option<Url> {
        upstream::endpoint(self.protocol, &self.base_url, model, true)
    }

    fn request_body(&self, model: &str, spec: ChatSpec<'_>, token_param: TokenParam) -> Value {
        let max_tokens = spec.max_tokens;
        let prompt = spec.prompt;
        match self.protocol {
            Protocol::OpenAi => {
                let mut body = json!({
                    "model": model,
                    "messages": [{ "role": "user", "content": prompt }],
                    "stream": true,
                    "stream_options": { "include_usage": true },
                });
                let key = match token_param {
                    TokenParam::MaxTokens => "max_tokens",
                    TokenParam::MaxCompletionTokens => "max_completion_tokens",
                };
                if let Some(max_tokens) = max_tokens {
                    body[key] = json!(max_tokens);
                }
                if spec.disable_thinking {
                    body["thinking"] = json!({ "type": "disabled" });
                } else if let Some(effort) = spec.reasoning_effort {
                    body["reasoning_effort"] = json!(effort);
                }
                body
            }
            Protocol::Anthropic => {
                let mut body = json!({
                    "model": model,
                    "max_tokens": max_tokens,
                    "stream": true,
                    "messages": [{ "role": "user", "content": prompt }],
                });
                if spec.disable_thinking {
                    body["thinking"] = json!({ "type": "disabled" });
                }
                body
            }
            Protocol::Gemini => {
                let mut body = json!({
                    "contents": [{ "role": "user", "parts": [{ "text": prompt }] }],
                });
                if let Some(max_tokens) = max_tokens {
                    body["generationConfig"] = json!({ "maxOutputTokens": max_tokens });
                }
                body
            }
        }
    }
}

fn classify_send_error(error: reqwest::Error) -> ProbeResult {
    if error.is_timeout() {
        ProbeResult::failure(ErrorKind::Timeout, None, "请求上游超时")
    } else if error.is_connect() {
        ProbeResult::failure(ErrorKind::Connect, None, format!("连接上游失败: {error}"))
    } else {
        ProbeResult::failure(ErrorKind::Connect, None, format!("请求上游失败: {error}"))
    }
}

fn classify_status(status: StatusCode, body: &str) -> ProbeResult {
    let kind = if status == StatusCode::UNAUTHORIZED
        || status == StatusCode::FORBIDDEN
        || (status == StatusCode::BAD_REQUEST && body.contains(GEMINI_INVALID_KEY))
    {
        ErrorKind::Auth
    } else if status == StatusCode::TOO_MANY_REQUESTS {
        ErrorKind::RateLimited
    } else if is_model_unsupported(status, body) {
        ErrorKind::ModelUnsupported
    } else {
        ErrorKind::Http
    };
    ProbeResult::failure(
        kind,
        Some(status),
        format!("上游返回 HTTP {}: {}", status.as_u16(), snippet(body)),
    )
}

fn is_model_unsupported(status: StatusCode, body: &str) -> bool {
    if !status.is_client_error() {
        return false;
    }
    let body = body.to_lowercase();
    body.contains("model_not_found")
        || (status == StatusCode::NOT_FOUND
            && body.contains("model")
            && ["not supported", "does not exist", "not found", "not_found"]
                .iter()
                .any(|marker| body.contains(marker)))
}

async fn read_error_body(response: &mut Response) -> String {
    let body = upstream::read_limited(response, MAX_ERROR_BODY_BYTES).await;
    String::from_utf8_lossy(&body).into_owned()
}

fn snippet(body: &str) -> String {
    body.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_ERROR_CHARS / 2)
        .collect()
}

fn elapsed_ms(started: Instant) -> i32 {
    i32::try_from(started.elapsed().as_millis()).unwrap_or(i32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn prober(protocol: Protocol, base_url: &str) -> ChannelProber {
        ChannelProber::for_test(protocol, base_url)
    }

    #[test]
    fn endpoints_per_protocol() {
        assert_eq!(
            prober(Protocol::OpenAi, "https://api.openai.com/v1")
                .endpoint("gpt-4o")
                .unwrap()
                .as_str(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            prober(Protocol::Anthropic, "https://api.anthropic.com/v1")
                .endpoint("claude")
                .unwrap()
                .as_str(),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            prober(
                Protocol::Gemini,
                "https://generativelanguage.googleapis.com/v1beta"
            )
            .endpoint("gemini-2.5-pro")
            .unwrap()
            .as_str(),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse"
        );
    }

    #[test]
    fn gemini_model_path_is_escaped() {
        let url = prober(Protocol::Gemini, "https://g.example.com/v1beta")
            .endpoint("../evil?x=1")
            .unwrap();
        assert_eq!(
            url.path(),
            "/v1beta/models/..%2Fevil%3Fx=1:streamGenerateContent"
        );
        assert_eq!(url.query(), Some("alt=sse"));
    }

    #[test]
    fn openai_token_param_switch() {
        let p = prober(Protocol::OpenAi, "https://api.openai.com/v1");
        let spec = ChatSpec {
            prompt: "hi",
            max_tokens: Some(64),
            timeout: Duration::from_secs(10),
            capture_limit: 0,
            reasoning_effort: None,
            disable_thinking: false,
        };
        let body = p.request_body("o3", spec, TokenParam::MaxTokens);
        assert_eq!(body["max_tokens"], 64);
        assert!(body.get("max_completion_tokens").is_none());
        let body = p.request_body("o3", spec, TokenParam::MaxCompletionTokens);
        assert_eq!(body["max_completion_tokens"], 64);
        assert!(body.get("max_tokens").is_none());
        assert_eq!(body["messages"][0]["content"], "hi");
        assert!(body.get("reasoning_effort").is_none());
        let high = ChatSpec {
            reasoning_effort: Some("high"),
            ..spec
        };
        let body = p.request_body("o3", high, TokenParam::MaxTokens);
        assert_eq!(body["reasoning_effort"], "high");
        let direct = ChatSpec {
            disable_thinking: true,
            ..high
        };
        let body = p.request_body("deepseek-flash", direct, TokenParam::MaxTokens);
        assert_eq!(body["thinking"]["type"], "disabled");
        assert!(body.get("reasoning_effort").is_none());
        let unlimited = ChatSpec {
            max_tokens: None,
            ..spec
        };
        let body = p.request_body("o3", unlimited, TokenParam::MaxTokens);
        assert!(body.get("max_tokens").is_none());
        let gemini = prober(Protocol::Gemini, "https://g.example.com/v1beta");
        let body = gemini.request_body("g", unlimited, TokenParam::MaxTokens);
        assert!(body.get("generationConfig").is_none());
    }

    #[test]
    fn status_classification() {
        let kind = |status, body| classify_status(status, body).error_kind;
        assert_eq!(kind(StatusCode::UNAUTHORIZED, ""), Some(ErrorKind::Auth));
        assert_eq!(kind(StatusCode::FORBIDDEN, ""), Some(ErrorKind::Auth));
        assert_eq!(
            kind(StatusCode::BAD_REQUEST, "{\"reason\":\"API_KEY_INVALID\"}"),
            Some(ErrorKind::Auth)
        );
        assert_eq!(
            kind(StatusCode::TOO_MANY_REQUESTS, ""),
            Some(ErrorKind::RateLimited)
        );
        assert_eq!(kind(StatusCode::BAD_GATEWAY, ""), Some(ErrorKind::Http));
    }

    #[test]
    fn unsupported_model_is_recognised() {
        let kind = |status, body| classify_status(status, body).error_kind;
        for body in [
            r#"{"error":{"message":"Model \"x\" is not supported by any configured account in this group","type":"model_not_found"}}"#,
            r#"{"type":"error","error":{"type":"not_found_error","message":"model: claude-x"}}"#,
            r#"{"error":{"message":"models/x is not found for API version v1beta"}}"#,
        ] {
            assert_eq!(
                kind(StatusCode::NOT_FOUND, body),
                Some(ErrorKind::ModelUnsupported)
            );
        }
        for (status, body) in [
            (StatusCode::NOT_FOUND, "404 page not found"),
            (
                StatusCode::BAD_REQUEST,
                "'max_tokens' is not supported with this model",
            ),
            (StatusCode::SERVICE_UNAVAILABLE, "model_not_found"),
        ] {
            assert_eq!(kind(status, body), Some(ErrorKind::Http), "{body}");
        }
    }
}
