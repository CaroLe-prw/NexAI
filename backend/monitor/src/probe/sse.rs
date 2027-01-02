use common::{openai_usage, sse::SseEvent, upstream::Protocol};
use serde_json::Value;

#[derive(Debug)]
pub struct StreamTracker {
    protocol: Protocol,
    pub output_chunks: i32,
    pub usage_input_tokens: Option<i32>,
    pub usage_output_tokens: Option<i32>,
    pub finished: bool,
    pub truncated: bool,
    pub error: Option<String>,
    pub text: String,
    text_limit: usize,
}

impl StreamTracker {
    pub fn with_capture(protocol: Protocol, text_limit: usize) -> Self {
        Self {
            protocol,
            output_chunks: 0,
            usage_input_tokens: None,
            usage_output_tokens: None,
            finished: false,
            truncated: false,
            error: None,
            text: String::new(),
            text_limit,
        }
    }

    fn capture(&mut self, piece: Option<&Value>) {
        let Some(piece) = piece.and_then(Value::as_str) else {
            return;
        };
        let room = self.text_limit.saturating_sub(self.text.len());
        if room == 0 {
            return;
        }
        if piece.len() <= room {
            self.text.push_str(piece);
        } else {
            let mut end = room;
            while !piece.is_char_boundary(end) {
                end -= 1;
            }
            self.text.push_str(&piece[..end]);
        }
    }

    fn record_input(&mut self, tokens: i64) {
        if let Ok(tokens) = i32::try_from(tokens)
            && tokens > 0
        {
            self.usage_input_tokens = self.usage_input_tokens.max(Some(tokens));
        }
    }

    pub fn apply(&mut self, event: &SseEvent) -> bool {
        let data = event.data.trim();
        if data.is_empty() {
            return false;
        }
        if self.protocol == Protocol::OpenAi && data == "[DONE]" {
            self.finished = true;
            return false;
        }
        let Ok(json) = serde_json::from_str::<Value>(data) else {
            return false;
        };
        let output = match self.protocol {
            Protocol::OpenAi => self.apply_openai(&json),
            Protocol::Anthropic => self.apply_anthropic(&json),
            Protocol::Gemini => self.apply_gemini(&json),
        };
        if output {
            self.output_chunks = self.output_chunks.saturating_add(1);
        }
        output
    }

    fn apply_openai(&mut self, json: &Value) -> bool {
        if let Some(error) = json.get("error") {
            self.error = Some(error_text(error));
            return false;
        }
        if let Some(tokens) = json
            .get("usage")
            .and_then(openai_usage::chat_output_tokens)
            .and_then(|tokens| i32::try_from(tokens).ok())
        {
            self.usage_output_tokens = Some(tokens);
        }
        if let Some(tokens) = json.pointer("/usage/prompt_tokens").and_then(Value::as_i64) {
            self.record_input(tokens);
        }
        let Some(choice) = json.pointer("/choices/0") else {
            return false;
        };
        if let Some(reason) = choice.get("finish_reason").filter(|r| !r.is_null()) {
            self.finished = true;
            if reason.as_str() == Some("length") {
                self.truncated = true;
            }
        }
        let Some(delta) = choice.get("delta") else {
            return false;
        };
        self.capture(delta.get("content"));
        ["content", "reasoning_content", "reasoning"]
            .iter()
            .any(|key| non_empty_str(delta.get(*key)))
    }

    fn apply_anthropic(&mut self, json: &Value) -> bool {
        for usage in ["/message/usage", "/usage"]
            .iter()
            .filter_map(|path| json.pointer(path))
        {
            self.record_input(
                [
                    "input_tokens",
                    "cache_read_input_tokens",
                    "cache_creation_input_tokens",
                ]
                .iter()
                .filter_map(|key| usage.get(*key).and_then(Value::as_i64))
                .sum(),
            );
        }
        match json.get("type").and_then(Value::as_str) {
            Some("content_block_delta") => {
                let Some(delta) = json.get("delta") else {
                    return false;
                };
                if delta.get("type").and_then(Value::as_str) == Some("text_delta") {
                    self.capture(delta.get("text"));
                }
                ["text", "thinking", "partial_json"]
                    .iter()
                    .any(|key| non_empty_str(delta.get(*key)))
            }
            Some("message_delta") => {
                if json.pointer("/delta/stop_reason").and_then(Value::as_str) == Some("max_tokens")
                {
                    self.truncated = true;
                }
                if let Some(tokens) = json.pointer("/usage/output_tokens").and_then(as_i32) {
                    self.usage_output_tokens = Some(tokens);
                }
                false
            }
            Some("message_stop") => {
                self.finished = true;
                false
            }
            Some("error") => {
                self.error = Some(
                    json.get("error")
                        .map_or_else(|| "上游返回 error 事件".to_owned(), error_text),
                );
                false
            }
            _ => false,
        }
    }

    fn apply_gemini(&mut self, json: &Value) -> bool {
        if let Some(error) = json.get("error") {
            self.error = Some(error_text(error));
            return false;
        }
        if let Some(tokens) = json
            .pointer("/usageMetadata/candidatesTokenCount")
            .and_then(as_i32)
        {
            self.usage_output_tokens = Some(tokens);
        }
        if let Some(tokens) = json
            .pointer("/usageMetadata/promptTokenCount")
            .and_then(Value::as_i64)
        {
            self.record_input(tokens);
        }
        let Some(candidate) = json.pointer("/candidates/0") else {
            return false;
        };
        if let Some(reason) = candidate.get("finishReason").filter(|r| !r.is_null()) {
            self.finished = true;
            if reason.as_str() == Some("MAX_TOKENS") {
                self.truncated = true;
            }
        }
        let Some(parts) = candidate
            .pointer("/content/parts")
            .and_then(Value::as_array)
        else {
            return false;
        };
        for part in parts {
            if part.get("thought").and_then(Value::as_bool) != Some(true) {
                self.capture(part.get("text"));
            }
        }
        parts.iter().any(|part| non_empty_str(part.get("text")))
    }
}

fn non_empty_str(value: Option<&Value>) -> bool {
    value
        .and_then(Value::as_str)
        .is_some_and(|text| !text.is_empty())
}

fn as_i32(value: &Value) -> Option<i32> {
    value.as_i64().and_then(|v| i32::try_from(v).ok())
}

fn error_text(error: &Value) -> String {
    error
        .get("message")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .unwrap_or_else(|| error.to_string())
}

#[cfg(test)]
mod tests {
    use common::sse::SseDecoder;

    use super::*;

    fn decode_all(chunks: &[&str]) -> Vec<SseEvent> {
        let mut decoder = SseDecoder::default();
        let mut events = Vec::new();
        for chunk in chunks {
            events.extend(decoder.push(chunk.as_bytes()).unwrap());
        }
        events.extend(decoder.finish());
        events
    }

    fn track(protocol: Protocol, chunks: &[&str]) -> (StreamTracker, Vec<bool>) {
        let mut tracker = StreamTracker::with_capture(protocol, 0);
        let outputs = decode_all(chunks)
            .iter()
            .map(|event| tracker.apply(event))
            .collect();
        (tracker, outputs)
    }

    #[test]
    fn openai_adds_separately_reported_reasoning() {
        let (tracker, _) = track(
            Protocol::OpenAi,
            &[
                "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":32,\"completion_tokens\":9,\"total_tokens\":135,\"completion_tokens_details\":{\"reasoning_tokens\":94}}}\n\n",
            ],
        );
        assert_eq!(tracker.usage_output_tokens, Some(103));
    }

    #[test]
    fn openai_stream() {
        let (tracker, outputs) = track(
            Protocol::OpenAi,
            &[
                "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"1 2\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\n",
                "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":25,\"completion_tokens\":42}}\n\n",
                "data: [DONE]\n\n",
            ],
        );
        assert_eq!(outputs, vec![false, true, false, false, false]);
        assert!(tracker.finished);
        assert_eq!(tracker.usage_output_tokens, Some(42));
        assert_eq!(tracker.usage_input_tokens, Some(25));
        assert_eq!(tracker.output_chunks, 1);
        assert!(tracker.error.is_none());
    }

    #[test]
    fn openai_reasoning_counts_as_output() {
        let (_, outputs) = track(
            Protocol::OpenAi,
            &["data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"hm\"}}]}\n\n"],
        );
        assert_eq!(outputs, vec![true]);
    }

    #[test]
    fn openai_error_chunk() {
        let (tracker, _) = track(
            Protocol::OpenAi,
            &["data: {\"error\":{\"message\":\"overloaded\"}}\n\n"],
        );
        assert_eq!(tracker.error.as_deref(), Some("overloaded"));
    }

    #[test]
    fn anthropic_stream() {
        let (tracker, outputs) = track(
            Protocol::Anthropic,
            &[
                "event: message_start\ndata: {\"type\":\"message_start\",\"message\":{\"usage\":{\"input_tokens\":10,\"cache_read_input_tokens\":900,\"output_tokens\":1}}}\n\n",
                "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"1\"}}\n\n",
                "event: message_delta\ndata: {\"type\":\"message_delta\",\"usage\":{\"output_tokens\":30}}\n\n",
                "event: message_stop\ndata: {\"type\":\"message_stop\"}\n\n",
            ],
        );
        assert_eq!(outputs, vec![false, true, false, false]);
        assert!(tracker.finished);
        assert_eq!(tracker.usage_output_tokens, Some(30));
        assert_eq!(tracker.usage_input_tokens, Some(910));
    }

    #[test]
    fn anthropic_error_event() {
        let (tracker, _) = track(
            Protocol::Anthropic,
            &[
                "event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}\n\n",
            ],
        );
        assert_eq!(tracker.error.as_deref(), Some("Overloaded"));
        assert!(!tracker.finished);
    }

    #[test]
    fn gemini_stream() {
        let (tracker, outputs) = track(
            Protocol::Gemini,
            &[
                "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"1 2\"}]}}],\"usageMetadata\":{\"candidatesTokenCount\":3}}\r\n\r\n",
                "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\" 3\"}]},\"finishReason\":\"STOP\"}],\"usageMetadata\":{\"promptTokenCount\":21,\"candidatesTokenCount\":25}}\r\n\r\n",
            ],
        );
        assert_eq!(outputs, vec![true, true]);
        assert!(tracker.finished);
        assert_eq!(tracker.usage_output_tokens, Some(25));
        assert_eq!(tracker.usage_input_tokens, Some(21));
        assert_eq!(tracker.output_chunks, 2);
    }

    fn track_capture(protocol: Protocol, chunks: &[&str], limit: usize) -> StreamTracker {
        let mut tracker = StreamTracker::with_capture(protocol, limit);
        for event in decode_all(chunks) {
            tracker.apply(&event);
        }
        tracker
    }

    #[test]
    fn capture_openai_content_only() {
        let tracker = track_capture(
            Protocol::OpenAi,
            &[
                "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"think\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"最终答案：\"}}]}\n\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"21\"},\"finish_reason\":\"length\"}]}\n\n",
            ],
            1024,
        );
        assert_eq!(tracker.text, "最终答案：21");
        assert!(tracker.truncated);
    }

    #[test]
    fn capture_respects_limit_on_char_boundary() {
        let tracker = track_capture(
            Protocol::OpenAi,
            &["data: {\"choices\":[{\"delta\":{\"content\":\"答案二十一\"}}]}\n\n"],
            7,
        );
        assert_eq!(tracker.text, "答案");
        let tracker = track_capture(
            Protocol::OpenAi,
            &["data: {\"choices\":[{\"delta\":{\"content\":\"abc\"}}]}\n\n"],
            0,
        );
        assert!(tracker.text.is_empty());
    }

    #[test]
    fn capture_anthropic_and_gemini() {
        let tracker = track_capture(
            Protocol::Anthropic,
            &[
                "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"hm\"}}\n\n",
                "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"<svg/>\"}}\n\n",
                "event: message_delta\ndata: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"},\"usage\":{\"output_tokens\":9}}\n\n",
            ],
            1024,
        );
        assert_eq!(tracker.text, "<svg/>");
        assert!(tracker.truncated);
        let tracker = track_capture(
            Protocol::Gemini,
            &[
                "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"plan\",\"thought\":true},{\"text\":\"ok\"}]},\"finishReason\":\"STOP\"}]}\n\n",
            ],
            1024,
        );
        assert_eq!(tracker.text, "ok");
        assert!(!tracker.truncated);
    }
}
