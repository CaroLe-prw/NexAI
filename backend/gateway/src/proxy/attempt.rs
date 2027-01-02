use std::time::Duration;

use axum::http::StatusCode;
use bytes::Bytes;
use common::{
    sse::{SseDecoder, SseEvent},
    upstream::{self, Protocol, authorize},
};
use reqwest::{
    Response,
    header::{CONTENT_TYPE, USER_AGENT},
};
use serde_json::Value;
use tokio::time::{Instant, timeout_at};

use super::Call;
use crate::{
    error::GatewayError, routing::Candidate, search::DirectTool, state::AppState,
    usage::UsageTracker,
};

const MAX_EVENT_BYTES: usize = 32 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 128 * 1024 * 1024;
const MAX_IMAGE_BYTES: usize = 256 * 1024 * 1024;
const MAX_ERROR_BODY_BYTES: usize = 64 * 1024;
const ERROR_BODY_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_SNIPPET_CHARS: usize = 200;
const GEMINI_INVALID_KEY: &str = "API_KEY_INVALID";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FailureKind {
    RateLimited,
    Timeout,
    Upstream,
}

#[derive(Debug)]
pub struct Failure {
    kind: FailureKind,
    pub unsupported: bool,
    pub detail: String,
}

impl Failure {
    fn new(kind: FailureKind, detail: impl Into<String>) -> Self {
        Self {
            kind,
            unsupported: false,
            detail: detail.into(),
        }
    }

    fn upstream(detail: impl Into<String>) -> Self {
        Self::new(FailureKind::Upstream, detail)
    }

    fn timeout() -> Self {
        Self::new(FailureKind::Timeout, "上游响应超时")
    }

    pub fn to_error(&self) -> GatewayError {
        match self.kind {
            FailureKind::RateLimited => GatewayError::new(
                StatusCode::TOO_MANY_REQUESTS,
                "upstream_rate_limited",
                "The upstream is rate limited. Please try again later",
            ),
            FailureKind::Timeout => GatewayError::new(
                StatusCode::GATEWAY_TIMEOUT,
                "upstream_timeout",
                "The upstream timed out. Please try again later",
            ),
            FailureKind::Upstream => GatewayError::new(
                StatusCode::BAD_GATEWAY,
                "upstream_error",
                "The upstream request failed. Please try again later",
            ),
        }
    }
}

pub struct OpenStream {
    pub response: Response,
    pub decoder: SseDecoder,
    pub tracker: UsageTracker,
    pub raw: Vec<Bytes>,
    pub events: Vec<SseEvent>,
    pub has_output: bool,
    pub ended: bool,
}

pub enum Reply {
    Full {
        body: Bytes,
        json: Value,
    },
    Stream(Box<OpenStream>),
    Rejected {
        status: StatusCode,
        content_type: String,
        body: Bytes,
    },
}

impl Reply {
    pub fn succeeded(&self) -> bool {
        !matches!(self, Self::Rejected { .. })
    }
}

pub async fn attempt(
    state: &AppState,
    call: &mut Call,
    candidate: &Candidate,
) -> Result<Reply, Failure> {
    let limit = if call.stream && call.image.is_none() {
        state.config.first_byte_timeout
    } else {
        state.config.request_timeout
    };
    let deadline = Instant::now() + limit;
    let api_key = state
        .cipher
        .decrypt(&candidate.api_key_ciphertext, &candidate.api_key_nonce)
        .ok()
        .and_then(|plain| String::from_utf8(plain).ok())
        .ok_or_else(|| Failure::upstream("渠道密钥解密失败"))?;
    let url = if let Some(action) = call.image_action {
        upstream::images_endpoint(&candidate.base_url, action.path())
    } else if let Some(tool) = call.tool {
        upstream::tool_endpoint(&candidate.base_url, tool.path())
    } else if call.responses {
        upstream::responses_endpoint(&candidate.base_url)
    } else {
        upstream::endpoint(
            call.protocol,
            &candidate.base_url,
            &candidate.upstream_model,
            call.stream,
        )
    }
    .ok_or_else(|| Failure::upstream("渠道接口地址无效"))?;
    let client = state.clients.get(&url).await.map_err(Failure::upstream)?;
    if call.protocol != Protocol::Gemini && !call.tool.is_some_and(DirectTool::is_deepseek) {
        call.body["model"] = Value::String(candidate.upstream_model.clone());
    }
    let (content_type, payload) = match &call.form {
        Some(form) => (form.content_type(), form.encode(&candidate.upstream_model)),
        None => (
            "application/json".to_owned(),
            serde_json::to_vec(&call.body).map_err(|_| Failure::upstream("请求体序列化失败"))?,
        ),
    };

    let mut request = client
        .post(url)
        .header(CONTENT_TYPE, content_type)
        .body(payload);
    if let Some(user_agent) = &call.user_agent {
        request = request.header(USER_AGENT, user_agent);
    }
    if call.stream {
        request = request.header("accept", "text/event-stream");
    }
    if call.protocol == Protocol::Anthropic {
        for beta in &call.anthropic_beta {
            request = request.header("anthropic-beta", beta);
        }
    }
    let send = authorize(request, call.protocol, &api_key).send();
    let mut response = match timeout_at(deadline, send).await {
        Err(_) => return Err(Failure::timeout()),
        Ok(Err(error)) if error.is_timeout() => return Err(Failure::timeout()),
        Ok(Err(error)) => {
            return Err(Failure::upstream(format!(
                "连接上游失败: {}",
                error.without_url()
            )));
        }
        Ok(Ok(response)) => response,
    };

    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/json")
        .to_owned();
    let status = response.status();
    if !status.is_success() {
        let body = tokio::time::timeout(
            ERROR_BODY_TIMEOUT,
            upstream::read_limited(&mut response, MAX_ERROR_BODY_BYTES),
        )
        .await
        .unwrap_or_default();
        if call.tool.is_some_and(|tool| tool.rejects(status.as_u16())) {
            return Ok(Reply::Rejected {
                status,
                content_type,
                body: body.into(),
            });
        }
        if call.tool.is_some() && status == StatusCode::BAD_REQUEST {
            return Err(Failure::upstream(format!(
                "上游返回 HTTP 400: {}",
                snippet(&String::from_utf8_lossy(&body))
            )));
        }
        return classify(status, content_type, body).map_err(|failure| Failure {
            unsupported: (call.responses || call.image_action.is_some())
                && matches!(status.as_u16(), 404 | 405),
            ..failure
        });
    }
    if call.stream && content_type.starts_with("text/event-stream") {
        open_stream(response, call.tracker(), deadline).await
    } else {
        let limit = if call.image.is_some() {
            MAX_IMAGE_BYTES
        } else {
            MAX_RESPONSE_BYTES
        };
        read_full(response, limit, deadline).await
    }
}

fn classify(status: StatusCode, content_type: String, body: Vec<u8>) -> Result<Reply, Failure> {
    let text = String::from_utf8_lossy(&body);
    let code = status.as_u16();
    if matches!(code, 401 | 403) || (code == 400 && text.contains(GEMINI_INVALID_KEY)) {
        return Err(Failure::upstream(format!("上游鉴权失败（HTTP {code}）")));
    }
    let detail = format!("上游返回 HTTP {code}: {}", snippet(&text));
    match code {
        429 => Err(Failure::new(FailureKind::RateLimited, detail)),
        408 => Err(Failure::new(FailureKind::Timeout, detail)),
        402 | 404 | 405 => Err(Failure::upstream(detail)),
        400..=499 => Ok(Reply::Rejected {
            status,
            content_type,
            body: body.into(),
        }),
        _ => Err(Failure::upstream(detail)),
    }
}

async fn read_full(
    mut response: Response,
    limit: usize,
    deadline: Instant,
) -> Result<Reply, Failure> {
    let mut body = Vec::new();
    while let Some(chunk) = next_chunk(&mut response, deadline).await? {
        if body.len() + chunk.len() > limit {
            return Err(Failure::upstream("上游响应过大"));
        }
        body.extend_from_slice(&chunk);
    }
    let json: Value = serde_json::from_slice(&body)
        .map_err(|_| Failure::upstream("上游返回内容不是合法的 JSON"))?;
    Ok(Reply::Full {
        body: body.into(),
        json,
    })
}

async fn open_stream(
    mut response: Response,
    mut tracker: UsageTracker,
    deadline: Instant,
) -> Result<Reply, Failure> {
    let limit = if tracker.images.is_some() {
        MAX_IMAGE_BYTES
    } else {
        MAX_EVENT_BYTES
    };
    let mut decoder = SseDecoder::with_limit(limit);
    let mut raw = Vec::new();
    let (events, ended) = loop {
        match next_chunk(&mut response, deadline).await? {
            Some(chunk) => {
                let events = decoder
                    .push(&chunk)
                    .map_err(|_| Failure::upstream("上游流式响应单条事件过大"))?;
                raw.push(chunk);
                if !events.is_empty() {
                    break (events, false);
                }
            }
            None => break (decoder.finish().into_iter().collect::<Vec<_>>(), true),
        }
    };
    if events.is_empty() {
        return Err(Failure::upstream("上游流式响应为空"));
    }
    let mut has_output = false;
    for event in &events {
        has_output |= tracker.apply_event(event);
    }
    if let Some(error) = &tracker.error {
        return Err(Failure::upstream(format!(
            "上游流式返回错误: {}",
            snippet(error)
        )));
    }
    Ok(Reply::Stream(Box::new(OpenStream {
        response,
        decoder,
        tracker,
        raw,
        events,
        has_output,
        ended,
    })))
}

async fn next_chunk(response: &mut Response, deadline: Instant) -> Result<Option<Bytes>, Failure> {
    match timeout_at(deadline, response.chunk()).await {
        Err(_) => Err(Failure::timeout()),
        Ok(Err(error)) => Err(Failure::upstream(format!(
            "读取上游响应失败: {}",
            error.without_url()
        ))),
        Ok(Ok(chunk)) => Ok(chunk),
    }
}

pub fn snippet(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_SNIPPET_CHARS)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upstream_errors_are_retried_except_bad_requests() {
        let run = |code: u16, body: &str| {
            classify(
                StatusCode::from_u16(code).unwrap(),
                "application/json".into(),
                body.as_bytes().to_vec(),
            )
        };
        for code in [301, 401, 402, 403, 404, 405, 408, 429, 500, 503, 529] {
            assert!(run(code, "").is_err(), "{code}");
        }
        assert!(run(400, "{\"reason\":\"API_KEY_INVALID\"}").is_err());
        for code in [400, 413, 422] {
            assert!(matches!(run(code, "x"), Ok(Reply::Rejected { .. })));
        }
        let leaked = run(401, "Incorrect API key provided: sk-secret")
            .err()
            .unwrap();
        assert!(!leaked.detail.contains("sk-secret"));
        assert_eq!(leaked.to_error().status, StatusCode::BAD_GATEWAY);
        assert_eq!(
            run(429, "").err().unwrap().to_error().status,
            StatusCode::TOO_MANY_REQUESTS
        );
    }
}
