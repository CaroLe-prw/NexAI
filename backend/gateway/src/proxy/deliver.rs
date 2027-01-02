use std::{
    convert::Infallible,
    time::{Duration, Instant},
};

use axum::{
    body::Body,
    http::{HeaderValue, StatusCode, header},
    response::Response,
};
use bytes::Bytes;
use common::{billing::TokenUsage, sse::SseEvent, upstream::Protocol};
use serde_json::{Value, json};
use tokio::sync::{mpsc, oneshot};
use tokio_stream::wrappers::ReceiverStream;

use super::{
    Call, Outcome,
    attempt::{OpenStream, Reply, snippet},
    elapsed_ms, record,
};
use crate::{
    error::{GatewayError, set_request_id},
    routing::Candidate,
    session,
    state::AppState,
    traffic,
    usage::{UsageTracker, is_openai_usage_only},
};

const CLIENT_BUFFER: usize = 64;
const CLIENT_WRITE_TIMEOUT: Duration = Duration::from_secs(60);
const TRAILING_TIMEOUT: Duration = Duration::from_secs(5);
const MISSING_USAGE: &str = "上游未返回用量，本次未计费";
const MISSING_IMAGE: &str = "上游未返回图片，本次未计费";
const EMPTY_RESULT: &str = "上游没有返回内容，本次未计费";
const CLIENT_LEFT: &str = "客户端提前断开，已按上游实际用量结算";

pub async fn deliver(
    state: &AppState,
    call: &Call,
    candidate: &Candidate,
    reply: Reply,
    started: Instant,
    sender: oneshot::Sender<Response>,
) -> bool {
    let outcome = match reply {
        Reply::Full { body, json } => {
            remember_response(
                state,
                call,
                candidate,
                json.get("id").and_then(Value::as_str),
            )
            .await;
            full(call, body, &json, started, sender)
        }
        Reply::Rejected {
            status,
            content_type,
            body,
        } => {
            let error = format!(
                "上游返回 HTTP {}: {}",
                status.as_u16(),
                snippet(&String::from_utf8_lossy(&body))
            );
            let _ = sender.send(response(status, &content_type, Body::from(body), call));
            Outcome {
                status,
                usage: None,
                images: None,
                searches: 0,
                error: Some(error),
                ttft_ms: None,
                latency_ms: elapsed_ms(started),
            }
        }
        Reply::Stream(stream) => {
            let response_id = stream.tracker.response_id.clone();
            remember_response(state, call, candidate, response_id.as_deref()).await;
            pump(state, call, *stream, started, sender).await
        }
    };
    record(state, call, Some(candidate), outcome).await
}

async fn remember_response(
    state: &AppState,
    call: &Call,
    candidate: &Candidate,
    response_id: Option<&str>,
) {
    if let Some(id) = response_id.filter(|_| call.responses) {
        let session = session::response_key(id);
        traffic::remember_session(&state.redis, call.key.id, &session, candidate.listing_id).await;
    }
}

fn full(
    call: &Call,
    body: Bytes,
    json: &Value,
    started: Instant,
    sender: oneshot::Sender<Response>,
) -> Outcome {
    let mut tracker = call.tracker();
    if call.tool.is_none() {
        tracker.apply_full(json);
    }
    let delivered = sender
        .send(response(
            StatusCode::OK,
            "application/json",
            Body::from(body),
            call,
        ))
        .is_ok();
    if let Some(tool) = call.tool {
        let billed = tool.has_result(json);
        return Outcome {
            status: StatusCode::OK,
            error: if !billed {
                Some(EMPTY_RESULT.to_owned())
            } else {
                (!delivered).then(|| CLIENT_LEFT.to_owned())
            },
            usage: None,
            images: None,
            searches: i32::from(billed),
            ttft_ms: None,
            latency_ms: elapsed_ms(started),
        };
    }
    Outcome {
        status: StatusCode::OK,
        searches: billed_searches(&tracker),
        error: note(&tracker, delivered),
        usage: chat_usage(&tracker),
        images: tracker.image_total(),
        ttft_ms: None,
        latency_ms: elapsed_ms(started),
    }
}

async fn pump(
    state: &AppState,
    call: &Call,
    mut stream: OpenStream,
    started: Instant,
    sender: oneshot::Sender<Response>,
) -> Outcome {
    let (tx, rx) = mpsc::channel(CLIENT_BUFFER);
    let _ = sender.send(response(
        StatusCode::OK,
        "text/event-stream",
        Body::from_stream(ReceiverStream::new(rx)),
        call,
    ));
    let mut client = Client { tx: Some(tx) };
    let mut ttft_ms = stream.has_output.then(|| elapsed_ms(started));
    if call.hide_usage {
        client.send_events(&stream.events).await;
    } else {
        for chunk in std::mem::take(&mut stream.raw) {
            client.send(chunk).await;
        }
    }

    let deadline = started + state.config.request_timeout;
    let mut broken: Option<&'static str> = None;
    while !stream.ended {
        let remaining = deadline.saturating_duration_since(Instant::now());
        let wait = if stream.tracker.finished {
            TRAILING_TIMEOUT
        } else {
            if call.image.is_some() {
                remaining
            } else {
                state.config.idle_timeout.min(remaining)
            }
        };
        let (chunk, events) = match tokio::time::timeout(wait, stream.response.chunk()).await {
            Err(_) => {
                broken = Some("上游流式响应超时");
                break;
            }
            Ok(Err(_)) => {
                broken = Some("上游流式响应中断");
                break;
            }
            Ok(Ok(Some(chunk))) => match stream.decoder.push(&chunk) {
                Ok(events) => (Some(chunk), events),
                Err(_) => {
                    broken = Some("上游流式响应单条事件过大");
                    break;
                }
            },
            Ok(Ok(None)) => {
                stream.ended = true;
                (None, stream.decoder.finish().into_iter().collect())
            }
        };
        for event in &events {
            if stream.tracker.apply_event(event) && ttft_ms.is_none() {
                ttft_ms = Some(elapsed_ms(started));
            }
        }
        if call.hide_usage {
            client.send_events(&events).await;
        } else if let Some(chunk) = chunk {
            client.send(chunk).await;
        }
    }

    let failure = if stream.tracker.finished && stream.tracker.error.is_none() {
        None
    } else if let Some(error) = &stream.tracker.error {
        Some(format!("上游流式返回错误: {}", snippet(error)))
    } else if let Some(reason) = broken {
        Some(reason.to_owned())
    } else if !stream.tracker.billable() {
        Some("上游流式响应未正常结束".to_owned())
    } else {
        None
    };
    let latency_ms = elapsed_ms(started);
    if let Some(error) = failure {
        if stream.tracker.error.is_none() {
            client.send(error_event(call)).await;
        }
        return Outcome {
            status: StatusCode::BAD_GATEWAY,
            usage: None,
            images: None,
            searches: 0,
            error: Some(error),
            ttft_ms,
            latency_ms,
        };
    }
    Outcome {
        status: StatusCode::OK,
        searches: billed_searches(&stream.tracker),
        error: note(&stream.tracker, client.tx.is_some()),
        usage: chat_usage(&stream.tracker),
        images: stream.tracker.image_total(),
        ttft_ms,
        latency_ms,
    }
}

struct Client {
    tx: Option<mpsc::Sender<Result<Bytes, Infallible>>>,
}

impl Client {
    async fn send(&mut self, bytes: Bytes) {
        let Some(tx) = &self.tx else {
            return;
        };
        let sent = tokio::time::timeout(CLIENT_WRITE_TIMEOUT, tx.send(Ok(bytes))).await;
        if !matches!(sent, Ok(Ok(()))) {
            self.tx = None;
        }
    }

    async fn send_events(&mut self, events: &[SseEvent]) {
        let mut out = String::new();
        for event in events.iter().filter(|event| !is_openai_usage_only(event)) {
            if let Some(name) = &event.event {
                out.push_str(&format!("event: {name}\n"));
            }
            for line in event.data.split('\n') {
                out.push_str(&format!("data: {line}\n"));
            }
            out.push('\n');
        }
        if !out.is_empty() {
            self.send(out.into()).await;
        }
    }
}

fn chat_usage(tracker: &UsageTracker) -> Option<TokenUsage> {
    tracker.images.is_none().then(|| tracker.usage()).flatten()
}

fn billed_searches(tracker: &UsageTracker) -> i32 {
    if tracker.billable() {
        tracker.search_total()
    } else {
        0
    }
}

fn note(tracker: &UsageTracker, delivered: bool) -> Option<String> {
    if !tracker.billable() {
        let missing = if tracker.images.is_some() {
            MISSING_IMAGE
        } else {
            MISSING_USAGE
        };
        Some(missing.to_owned())
    } else if !delivered {
        Some(CLIENT_LEFT.to_owned())
    } else {
        None
    }
}

fn error_event(call: &Call) -> Bytes {
    let error = GatewayError::new(
        StatusCode::BAD_GATEWAY,
        "upstream_error",
        "The upstream stream was interrupted. Please try again",
    );
    if call.responses {
        let body = json!({
            "type": "response.failed",
            "response": {
                "id": call.request_id,
                "object": "response",
                "status": "failed",
                "error": { "code": "server_error", "message": error.message },
            },
        });
        return format!("\n\nevent: response.failed\ndata: {body}\n\n").into();
    }
    let body = error.body(call.protocol, &call.request_id);
    let prefix = if call.protocol == Protocol::Anthropic {
        "event: error\n"
    } else {
        ""
    };
    format!("\n\n{prefix}data: {body}\n\n").into()
}

fn response(status: StatusCode, content_type: &str, body: Body, call: &Call) -> Response {
    let mut response = Response::new(body);
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(content_type).unwrap_or(HeaderValue::from_static("application/json")),
    );
    if content_type == "text/event-stream" {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
        headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    }
    set_request_id(&mut response, &call.request_id);
    response
}
