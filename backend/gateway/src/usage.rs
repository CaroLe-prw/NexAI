use common::{openai_usage, sse::SseEvent, upstream::Protocol};
use serde_json::Value;

use crate::{
    image::{ImageRequest, ImageTally, Images},
    search::{SearchPolicy, SearchTally},
};
use common::billing::TokenUsage;

#[derive(Debug, Default)]
struct RawUsage {
    input: Option<i64>,
    output: Option<i64>,
    cached: Option<i64>,
    cache_write_total: Option<i64>,
    cache_write_5m: Option<i64>,
    cache_write_1h: Option<i64>,
}

#[derive(Debug)]
pub struct UsageTracker {
    protocol: Protocol,
    responses: bool,
    raw: RawUsage,
    usage_final: bool,
    pub finished: bool,
    pub error: Option<String>,
    pub response_id: Option<String>,
    pub images: Option<ImageTally>,
    searches: Option<SearchTally>,
}

impl UsageTracker {
    pub fn new(protocol: Protocol, responses: bool) -> Self {
        Self {
            protocol,
            responses,
            raw: RawUsage::default(),
            usage_final: false,
            finished: false,
            error: None,
            response_id: None,
            images: None,
            searches: None,
        }
    }

    pub fn with_images(mut self, request: Option<ImageRequest>) -> Self {
        self.images = request.map(ImageTally::new);
        self
    }

    pub fn with_searches(mut self, policy: Option<SearchPolicy>) -> Self {
        self.searches = policy.map(|policy| SearchTally::new(policy.kind));
        self
    }

    pub fn search_total(&self) -> i32 {
        self.searches.as_ref().map_or(0, SearchTally::total)
    }

    pub fn image_total(&self) -> Option<Images> {
        self.images.as_ref()?.total()
    }

    pub fn billable(&self) -> bool {
        match &self.images {
            Some(images) => images.total().is_some(),
            None => self.usage().is_some(),
        }
    }

    pub fn apply_event(&mut self, event: &SseEvent) -> bool {
        let data = event.data.trim();
        if let Some(images) = &mut self.images {
            images.add_event(self.protocol, event);
            if self.protocol == Protocol::OpenAi {
                return self.apply_image_event(data);
            }
        }
        if self.protocol == Protocol::OpenAi && data == "[DONE]" {
            self.finished = true;
            return false;
        }
        let Ok(json) = serde_json::from_str::<Value>(data) else {
            return false;
        };
        if let Some(searches) = &mut self.searches {
            searches.observe(&json);
        }
        if self.responses {
            return self.apply_responses(&json);
        }
        if let Some(error) = json.get("error").filter(|e| !e.is_null()) {
            self.error = Some(error_text(error));
            return false;
        }
        match self.protocol {
            Protocol::OpenAi => self.apply_openai(&json),
            Protocol::Anthropic => self.apply_anthropic(&json),
            Protocol::Gemini => self.apply_gemini(&json),
        }
    }

    fn apply_image_event(&mut self, data: &str) -> bool {
        if data == "[DONE]" {
            self.finished = true;
            return false;
        }
        let Ok(json) = serde_json::from_str::<Value>(data) else {
            return false;
        };
        let kind = json.get("type").and_then(Value::as_str).unwrap_or_default();
        if kind == "error" || json.get("error").is_some_and(|error| !error.is_null()) {
            self.error = Some(error_text(json.get("error").unwrap_or(&json)));
            return false;
        }
        self.finished |= self.images.as_ref().is_some_and(ImageTally::complete);
        kind.ends_with(".partial_image") || kind.ends_with(".completed")
    }

    pub fn apply_full(&mut self, json: &Value) {
        if let Some(images) = &mut self.images {
            images.add_full(self.protocol, json);
            self.finished = true;
            return;
        }
        if let Some(searches) = &mut self.searches {
            searches.observe(json);
        }
        if self.responses {
            self.read_response(json);
            self.finished = true;
            return;
        }
        match self.protocol {
            Protocol::OpenAi => {
                self.read_openai_usage(json);
            }
            Protocol::Anthropic => {
                if let Some(usage) = json.get("usage") {
                    self.read_anthropic_usage(usage);
                    self.usage_final = self.raw.output.is_some();
                }
            }
            Protocol::Gemini => {
                self.read_gemini_usage(json);
                self.usage_final = self.raw.input.is_some();
            }
        }
        self.finished = true;
    }

    pub fn usage(&self) -> Option<TokenUsage> {
        if !self.usage_final {
            return None;
        }
        let raw = &self.raw;
        let input = raw.input.unwrap_or(0);
        let cached = raw.cached.unwrap_or(0);
        let prompt = match self.protocol {
            Protocol::OpenAi | Protocol::Gemini => input - cached,
            Protocol::Anthropic => input,
        };
        if prompt < 0 {
            tracing::warn!(input, cached, "upstream cached tokens exceed input tokens");
        }
        let (write_5m, write_1h) = match (raw.cache_write_5m, raw.cache_write_1h) {
            (None, None) => (raw.cache_write_total.unwrap_or(0), 0),
            (five, hour) => (five.unwrap_or(0), hour.unwrap_or(0)),
        };
        Some(TokenUsage {
            prompt: clamp(prompt),
            completion: clamp(raw.output.unwrap_or(0)),
            cache_read: clamp(cached),
            cache_write_5m: clamp(write_5m),
            cache_write_1h: clamp(write_1h),
        })
    }

    fn apply_responses(&mut self, json: &Value) -> bool {
        let kind = json.get("type").and_then(Value::as_str).unwrap_or_default();
        if let Some(response) = json.get("response") {
            self.read_response(response);
        }
        match kind {
            "response.completed" | "response.incomplete" => self.finished = true,
            "response.failed" => {
                self.error = Some(
                    json.pointer("/response/error")
                        .filter(|error| !error.is_null())
                        .map_or_else(|| "上游返回 response.failed".to_owned(), error_text),
                );
            }
            "error" => self.error = Some(error_text(json.get("error").unwrap_or(json))),
            _ => {}
        }
        kind.ends_with(".delta")
    }

    fn read_response(&mut self, response: &Value) {
        if let Some(id) = response.get("id").and_then(Value::as_str) {
            self.response_id = Some(id.to_owned());
        }
        let Some(usage) = response.get("usage").filter(|usage| usage.is_object()) else {
            return;
        };
        set(&mut self.raw.input, usage.get("input_tokens"));
        self.raw.output = openai_usage::responses_output_tokens(usage).or(self.raw.output);
        set(
            &mut self.raw.cached,
            usage.pointer("/input_tokens_details/cached_tokens"),
        );
        self.usage_final = matches!(
            response.get("status").and_then(Value::as_str),
            None | Some("completed" | "incomplete")
        ) && (self.raw.input.is_some() || self.raw.output.is_some());
    }

    fn apply_openai(&mut self, json: &Value) -> bool {
        self.read_openai_usage(json);
        let Some(choices) = json.get("choices").and_then(Value::as_array) else {
            return false;
        };
        choices.iter().any(|choice| {
            choice
                .get("delta")
                .and_then(Value::as_object)
                .is_some_and(|delta| {
                    delta
                        .iter()
                        .any(|(key, value)| key != "role" && has_content(value))
                })
        })
    }

    fn apply_anthropic(&mut self, json: &Value) -> bool {
        match json.get("type").and_then(Value::as_str) {
            Some("message_start") => {
                if let Some(usage) = json.pointer("/message/usage") {
                    self.read_anthropic_usage(usage);
                }
                false
            }
            Some("message_delta") => {
                if let Some(usage) = json.get("usage") {
                    self.read_anthropic_usage(usage);
                    self.usage_final = usage.get("output_tokens").is_some_and(Value::is_number);
                }
                false
            }
            Some("message_stop") => {
                self.finished = true;
                false
            }
            Some("content_block_delta") => true,
            _ => false,
        }
    }

    fn apply_gemini(&mut self, json: &Value) -> bool {
        self.read_gemini_usage(json);
        if json
            .pointer("/candidates/0/finishReason")
            .is_some_and(|reason| !reason.is_null())
            || json
                .pointer("/promptFeedback/blockReason")
                .is_some_and(|reason| !reason.is_null())
        {
            self.finished = true;
        }
        self.usage_final = self.finished && self.raw.input.is_some();
        json.pointer("/candidates/0/content/parts")
            .is_some_and(has_content)
    }

    fn read_openai_usage(&mut self, json: &Value) {
        let Some(usage) = json.get("usage").filter(|usage| usage.is_object()) else {
            return;
        };
        set(&mut self.raw.input, usage.get("prompt_tokens"));
        self.raw.output = openai_usage::chat_output_tokens(usage).or(self.raw.output);
        set(
            &mut self.raw.cached,
            usage.pointer("/prompt_tokens_details/cached_tokens"),
        );
        self.usage_final = self.raw.input.is_some() || self.raw.output.is_some();
    }

    fn read_anthropic_usage(&mut self, usage: &Value) {
        set(&mut self.raw.input, usage.get("input_tokens"));
        set(&mut self.raw.output, usage.get("output_tokens"));
        set(&mut self.raw.cached, usage.get("cache_read_input_tokens"));
        set(
            &mut self.raw.cache_write_total,
            usage.get("cache_creation_input_tokens"),
        );
        set(
            &mut self.raw.cache_write_5m,
            usage.pointer("/cache_creation/ephemeral_5m_input_tokens"),
        );
        set(
            &mut self.raw.cache_write_1h,
            usage.pointer("/cache_creation/ephemeral_1h_input_tokens"),
        );
    }

    fn read_gemini_usage(&mut self, json: &Value) {
        let Some(usage) = json.get("usageMetadata") else {
            return;
        };
        set(&mut self.raw.input, usage.get("promptTokenCount"));
        set(&mut self.raw.cached, usage.get("cachedContentTokenCount"));
        let count = |key: &str| usage.get(key).and_then(Value::as_i64);
        let candidates = count("candidatesTokenCount");
        let thoughts = count("thoughtsTokenCount");
        if candidates.is_some() || thoughts.is_some() {
            self.raw.output = Some(
                candidates
                    .unwrap_or(0)
                    .saturating_add(thoughts.unwrap_or(0)),
            );
        }
    }
}

pub fn is_openai_usage_only(event: &SseEvent) -> bool {
    serde_json::from_str::<Value>(&event.data).is_ok_and(|json| {
        json.get("usage").is_some_and(Value::is_object)
            && json
                .get("choices")
                .and_then(Value::as_array)
                .is_none_or(Vec::is_empty)
    })
}

fn set(slot: &mut Option<i64>, value: Option<&Value>) {
    if let Some(value) = value.and_then(Value::as_i64) {
        *slot = Some(value);
    }
}

fn has_content(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::String(text) => !text.is_empty(),
        Value::Array(items) => !items.is_empty(),
        Value::Object(map) => !map.is_empty(),
        Value::Bool(_) | Value::Number(_) => true,
    }
}

fn clamp(value: i64) -> i32 {
    i32::try_from(value.max(0)).unwrap_or(i32::MAX)
}

fn error_text(error: &Value) -> String {
    error
        .get("message")
        .and_then(Value::as_str)
        .map_or_else(|| error.to_string(), str::to_owned)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn track(protocol: Protocol, events: &[Value]) -> UsageTracker {
        let mut tracker = UsageTracker::new(protocol, false);
        for data in events {
            tracker.apply_event(&SseEvent {
                event: None,
                data: data.to_string(),
            });
        }
        tracker
    }

    #[test]
    fn openai_subtracts_cached_tokens() {
        let tracker = track(
            Protocol::OpenAi,
            &[
                json!({"choices":[{"delta":{"content":"hi"}}],"usage":null}),
                json!({"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":7,
                    "prompt_tokens_details":{"cached_tokens":60}}}),
            ],
        );
        assert_eq!(
            tracker.usage(),
            Some(TokenUsage {
                prompt: 40,
                completion: 7,
                cache_read: 60,
                ..TokenUsage::default()
            })
        );
    }

    #[test]
    fn responses_usage_comes_from_completed_event() {
        let mut tracker = UsageTracker::new(Protocol::OpenAi, true);
        let mut apply = |data: Value| {
            tracker.apply_event(&SseEvent {
                event: None,
                data: data.to_string(),
            })
        };
        assert!(!apply(json!({"type":"response.created",
            "response":{"id":"resp_1","status":"in_progress","error":null,"usage":null}})));
        assert!(apply(
            json!({"type":"response.output_text.delta","delta":"hi"})
        ));
        assert!(!apply(
            json!({"type":"response.completed","response":{"id":"resp_1",
            "status":"completed","error":null,"usage":{"input_tokens":100,"output_tokens":9,
            "input_tokens_details":{"cached_tokens":70}}}})
        ));
        assert!(tracker.finished && tracker.error.is_none());
        assert_eq!(tracker.response_id.as_deref(), Some("resp_1"));
        let usage = tracker.usage().unwrap();
        assert_eq!(
            (usage.prompt, usage.cache_read, usage.completion),
            (30, 70, 9)
        );
    }

    #[test]
    fn separately_reported_reasoning_is_billed_as_output() {
        let chat = json!({"usage":{"prompt_tokens":32,"completion_tokens":9,"total_tokens":135,
            "prompt_tokens_details":{"cached_tokens":6},
            "completion_tokens_details":{"reasoning_tokens":94}}});
        let response = json!({"id":"r","status":"completed","usage":{"input_tokens":32,
            "output_tokens":9,"total_tokens":135,"input_tokens_details":{"cached_tokens":6},
            "output_tokens_details":{"reasoning_tokens":94}}});
        let expected = Some(TokenUsage {
            prompt: 26,
            completion: 103,
            cache_read: 6,
            ..TokenUsage::default()
        });
        assert_eq!(
            track(Protocol::OpenAi, std::slice::from_ref(&chat)).usage(),
            expected
        );
        for (responses, body) in [(false, &chat), (true, &response)] {
            let mut full = UsageTracker::new(Protocol::OpenAi, responses);
            full.apply_full(body);
            assert_eq!(full.usage(), expected);
        }
        let mut stream = UsageTracker::new(Protocol::OpenAi, true);
        stream.apply_event(&SseEvent {
            event: None,
            data: json!({"type":"response.completed","response":response}).to_string(),
        });
        assert_eq!(stream.usage(), expected);
    }

    #[test]
    fn responses_failures_are_errors() {
        for data in [
            json!({"type":"response.failed","response":{"status":"failed",
                "error":{"code":"server_error","message":"boom"}}}),
            json!({"type":"error","code":"x","message":"boom"}),
        ] {
            let mut tracker = UsageTracker::new(Protocol::OpenAi, true);
            tracker.apply_event(&SseEvent {
                event: None,
                data: data.to_string(),
            });
            assert_eq!(tracker.error.as_deref(), Some("boom"));
            assert_eq!(tracker.usage(), None);
        }
    }

    #[test]
    fn anthropic_merges_start_and_delta() {
        let start = json!({"type":"message_start","message":{"usage":{"input_tokens":10,
            "output_tokens":1,"cache_read_input_tokens":200,"cache_creation_input_tokens":50,
            "cache_creation":{"ephemeral_5m_input_tokens":20,"ephemeral_1h_input_tokens":30}}}});
        assert_eq!(
            track(Protocol::Anthropic, std::slice::from_ref(&start)).usage(),
            None
        );
        let tracker = track(
            Protocol::Anthropic,
            &[
                start,
                json!({"type":"message_delta","delta":{},"usage":{"output_tokens":33}}),
                json!({"type":"message_stop"}),
            ],
        );
        assert!(tracker.finished);
        assert_eq!(
            tracker.usage(),
            Some(TokenUsage {
                prompt: 10,
                completion: 33,
                cache_read: 200,
                cache_write_5m: 20,
                cache_write_1h: 30,
            })
        );
    }

    #[test]
    fn anthropic_total_cache_write_counts_as_5m() {
        let mut tracker = UsageTracker::new(Protocol::Anthropic, false);
        tracker.apply_full(&json!({"usage":{"input_tokens":1,"output_tokens":2,
            "cache_creation_input_tokens":9}}));
        let usage = tracker.usage().unwrap();
        assert_eq!((usage.cache_write_5m, usage.cache_write_1h), (9, 0));
    }

    #[test]
    fn gemini_counts_thoughts_and_needs_finish() {
        let partial = json!({"candidates":[{"content":{"parts":[{"text":"a"}]}}],
            "usageMetadata":{"promptTokenCount":10}});
        assert_eq!(
            track(Protocol::Gemini, std::slice::from_ref(&partial)).usage(),
            None
        );
        let tracker = track(
            Protocol::Gemini,
            &[
                partial,
                json!({"candidates":[{"finishReason":"STOP"}],"usageMetadata":{
                    "promptTokenCount":10,"cachedContentTokenCount":4,
                    "candidatesTokenCount":5,"thoughtsTokenCount":6}}),
            ],
        );
        let usage = tracker.usage().unwrap();
        assert_eq!(
            (usage.prompt, usage.cache_read, usage.completion),
            (6, 4, 11)
        );
    }

    #[test]
    fn output_and_errors_are_detected() {
        let mut tracker = UsageTracker::new(Protocol::OpenAi, false);
        let event = |data: Value| SseEvent {
            event: None,
            data: data.to_string(),
        };
        assert!(!tracker.apply_event(&event(
            json!({"choices":[{"delta":{"role":"assistant","content":""}}]})
        )));
        assert!(tracker.apply_event(&event(
            json!({"choices":[{"delta":{"tool_calls":[{"index":0}]}}]})
        )));
        tracker.apply_event(&event(json!({"error":{"message":"boom"}})));
        assert_eq!(tracker.error.as_deref(), Some("boom"));
        assert!(is_openai_usage_only(&event(
            json!({"choices":[],"usage":{"prompt_tokens":1}})
        )));
        assert!(!is_openai_usage_only(&event(
            json!({"choices":[{"delta":{}}],"usage":{"prompt_tokens":1}})
        )));
    }
}
