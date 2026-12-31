use common::upstream::Protocol;
use serde_json::Value;

use common::billing::TokenUsage;

const MAX_TEXT_BYTES: usize = 800;
const MAX_MESSAGES: i64 = 8;
const BASE_OVERHEAD_TOKENS: i64 = 10;
const MESSAGE_OVERHEAD_TOKENS: i64 = 6;
const NEUTRAL_KEYS: [&str; 30] = [
    "model",
    "stream",
    "stream_options",
    "temperature",
    "top_p",
    "top_k",
    "max_tokens",
    "max_completion_tokens",
    "max_output_tokens",
    "reasoning",
    "reasoning_effort",
    "thinking",
    "output_config",
    "store",
    "user",
    "metadata",
    "stop",
    "stop_sequences",
    "seed",
    "n",
    "presence_penalty",
    "frequency_penalty",
    "logprobs",
    "top_logprobs",
    "service_tier",
    "prompt_cache_key",
    "safety_identifier",
    "include",
    "truncation",
    "safetySettings",
];

#[derive(Default)]
struct Content {
    text_bytes: usize,
    tokens: i64,
    messages: i64,
}

impl Content {
    fn text(&mut self, text: &str) -> Option<()> {
        self.text_bytes += text.len();
        if self.text_bytes > MAX_TEXT_BYTES {
            return None;
        }
        self.tokens += upper_tokens(text);
        Some(())
    }

    fn message(&mut self) -> Option<()> {
        self.messages += 1;
        (self.messages <= MAX_MESSAGES).then_some(())
    }

    fn block(&mut self, value: &Value) -> Option<()> {
        match value {
            Value::String(text) => self.text(text),
            Value::Array(parts) => parts.iter().try_for_each(|part| self.part(part)),
            _ => None,
        }
    }

    fn part(&mut self, part: &Value) -> Option<()> {
        let part = part.as_object()?;
        let plain = part.iter().all(|(key, value)| match key.as_str() {
            "text" | "cache_control" => true,
            "type" => matches!(value.as_str(), Some("text" | "input_text" | "output_text")),
            _ => false,
        });
        if !plain {
            return None;
        }
        self.text(part.get("text")?.as_str()?)
    }

    fn turns(&mut self, turns: &Value, content_key: &str) -> Option<()> {
        for turn in turns.as_array()? {
            let turn = turn.as_object()?;
            let plain = turn.iter().all(|(key, value)| match key.as_str() {
                "role" => true,
                "type" => value.as_str() == Some("message"),
                key => key == content_key,
            });
            if !plain {
                return None;
            }
            self.message()?;
            self.block(turn.get(content_key)?)?;
        }
        Some(())
    }
}

pub fn estimate(protocol: Protocol, body: &Value, usage: &TokenUsage) -> Option<i32> {
    let reported = usage.total_input();
    if reported <= 0 {
        return None;
    }
    let content = own_content(protocol, body)?;
    let own = content.tokens + BASE_OVERHEAD_TOKENS + content.messages * MESSAGE_OVERHEAD_TOKENS;
    i32::try_from((reported - own).max(0)).ok()
}

fn own_content(protocol: Protocol, body: &Value) -> Option<Content> {
    let mut content = Content::default();
    let mut has_turns = false;
    for (key, value) in body.as_object()? {
        if value.is_null() || NEUTRAL_KEYS.contains(&key.as_str()) {
            continue;
        }
        match (protocol, key.as_str()) {
            (_, "tools") if value.as_array().is_some_and(Vec::is_empty) => {}
            (Protocol::OpenAi | Protocol::Anthropic, "messages") => {
                content.turns(value, "content")?;
                has_turns = true;
            }
            (Protocol::OpenAi, "input") => {
                if let Some(text) = value.as_str() {
                    content.message()?;
                    content.text(text)?;
                } else {
                    content.turns(value, "content")?;
                }
                has_turns = true;
            }
            (Protocol::OpenAi, "instructions") | (Protocol::Anthropic, "system") => {
                content.message()?;
                content.block(value)?;
            }
            (Protocol::Gemini, "contents") => {
                content.turns(value, "parts")?;
                has_turns = true;
            }
            (Protocol::Gemini, "systemInstruction" | "system_instruction") => {
                content.message()?;
                content.block(value.get("parts")?)?;
            }
            (Protocol::Gemini, "generationConfig" | "generation_config") => {
                let config = value.as_object()?;
                if config
                    .keys()
                    .any(|key| key.to_lowercase().contains("schema"))
                {
                    return None;
                }
            }
            _ => return None,
        }
    }
    (has_turns && content.messages > 0).then_some(content)
}

fn upper_tokens(text: &str) -> i64 {
    let mut tokens = 0;
    let mut run = 0;
    for ch in text.chars() {
        if ch.is_ascii_alphabetic() {
            run += 1;
            if run % 3 == 1 {
                tokens += 1;
            }
            continue;
        }
        run = 0;
        if ch == ' ' {
            continue;
        }
        tokens += if ch.is_ascii() { 1 } else { 2 };
    }
    tokens
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn usage(prompt: i32, cache_read: i32) -> TokenUsage {
        TokenUsage {
            prompt,
            cache_read,
            ..TokenUsage::default()
        }
    }

    #[test]
    fn clean_short_requests_have_no_injection() {
        for (protocol, body, reported) in [
            (
                Protocol::OpenAi,
                json!({"model":"m","messages":[{"role":"user","content":"hi"}],"stream":true,"tools":[]}),
                8,
            ),
            (
                Protocol::OpenAi,
                json!({"model":"m","instructions":"Be brief.","input":"What is the capital of France?"}),
                22,
            ),
            (
                Protocol::Anthropic,
                json!({"model":"m","max_tokens":9,"system":[{"type":"text","text":"Be brief.","cache_control":{"type":"ephemeral"}}],
                    "messages":[{"role":"user","content":[{"type":"text","text":"你好，请介绍一下你自己"}]}]}),
                32,
            ),
            (
                Protocol::Gemini,
                json!({"contents":[{"role":"user","parts":[{"text":"hello world"}]}],"generationConfig":{"temperature":1}}),
                3,
            ),
        ] {
            assert_eq!(
                estimate(protocol, &body, &usage(reported, 0)),
                Some(0),
                "{body}"
            );
        }
    }

    #[test]
    fn injected_tokens_include_cached_prefix() {
        let body = json!({"messages":[{"role":"user","content":"hi"}]});
        let injected = estimate(Protocol::OpenAi, &body, &usage(207, 1024)).unwrap();
        assert!((1200..=1231).contains(&injected), "{injected}");
    }

    #[test]
    fn requests_that_cannot_be_measured_are_skipped() {
        let message = json!([{"role":"user","content":"hi"}]);
        for body in [
            json!({"messages":message,"tools":[{"type":"function"}]}),
            json!({"messages":message,"response_format":{"type":"json_schema"}}),
            json!({"input":"hi","previous_response_id":"resp_1"}),
            json!({"input":[{"type":"function_call_output","output":"x"}]}),
            json!({"messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"x"}}]}]}),
            json!({"messages":[{"role":"assistant","content":"a","reasoning_content":"b"}]}),
            json!({"messages":[{"role":"user","content":"a".repeat(801)}]}),
            json!({"messages":[]}),
        ] {
            assert_eq!(
                estimate(Protocol::OpenAi, &body, &usage(5000, 0)),
                None,
                "{body}"
            );
        }
        let body = json!({"messages":message});
        assert_eq!(estimate(Protocol::OpenAi, &body, &usage(0, 0)), None);
        let body = json!({"contents":[{"parts":[{"text":"hi"}]}],"generationConfig":{"responseSchema":{}}});
        assert_eq!(estimate(Protocol::Gemini, &body, &usage(99, 0)), None);
    }
}
