use std::collections::HashSet;

use common::{PgPool, upstream::Protocol};
use serde_json::Value;

use crate::error::{GatewayError, internal};

const DEFAULT_CODEX_PRICE_MICROS: i64 = 10_000;
const DEFAULT_GROK_PRICE_MICROS: i64 = 5_000;
const DEFAULT_DEEPSEEK_PRICE_MICROS: i64 = 5_000;
const MAX_SEARCHES: usize = 10_000;
const GROK_SEARCH_COUNTERS: [&str; 3] = [
    "web_search_calls",
    "x_search_calls",
    "document_search_calls",
];
const CODEX_UNSUPPORTED_FIELDS: [&str; 3] = ["prompt_cache_key", "prompt_cache_retention", "store"];
const IMAGE_TOOL: &str = "image_generation";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DirectTool {
    CodexSearch,
    DeepSeekSearch,
    DeepSeekFetch,
}

impl DirectTool {
    pub fn path(self) -> &'static str {
        match self {
            Self::CodexSearch => "alpha/search",
            Self::DeepSeekSearch => "tools/search",
            Self::DeepSeekFetch => "tools/fetch",
        }
    }

    pub fn is_deepseek(self) -> bool {
        self != Self::CodexSearch
    }

    pub fn has_result(self, json: &Value) -> bool {
        match self {
            Self::CodexSearch => true,
            Self::DeepSeekSearch => json
                .get("results")
                .and_then(Value::as_array)
                .is_some_and(|results| !results.is_empty()),
            Self::DeepSeekFetch => json
                .get("content")
                .and_then(Value::as_str)
                .is_some_and(|content| !content.trim().is_empty()),
        }
    }

    pub fn rejects(self, status: u16) -> bool {
        match self {
            Self::CodexSearch => false,
            Self::DeepSeekSearch => status == 400,
            Self::DeepSeekFetch => matches!(status, 400 | 404),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchKind {
    Direct(DirectTool),
    Grok,
    Gemini,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SearchPolicy {
    pub kind: SearchKind,
    pub price_micros: i64,
}

#[derive(sqlx::FromRow)]
struct Prices {
    codex_search_price_micros: Option<i64>,
    grok_search_price_micros: Option<i64>,
    gemini_search_price_micros: Option<i64>,
    deepseek_search_price_micros: Option<i64>,
    deepseek_fetch_price_micros: Option<i64>,
}

impl Prices {
    fn policy(&self, kind: SearchKind) -> Option<SearchPolicy> {
        let price_micros = match kind {
            SearchKind::Direct(DirectTool::CodexSearch) => self
                .codex_search_price_micros
                .unwrap_or(DEFAULT_CODEX_PRICE_MICROS),
            SearchKind::Direct(DirectTool::DeepSeekSearch) => self
                .deepseek_search_price_micros
                .unwrap_or(DEFAULT_DEEPSEEK_PRICE_MICROS),
            SearchKind::Direct(DirectTool::DeepSeekFetch) => self
                .deepseek_fetch_price_micros
                .unwrap_or(DEFAULT_DEEPSEEK_PRICE_MICROS),
            SearchKind::Grok => self
                .grok_search_price_micros
                .unwrap_or(DEFAULT_GROK_PRICE_MICROS),
            SearchKind::Gemini => self.gemini_search_price_micros.filter(|price| *price > 0)?,
        };
        Some(SearchPolicy { kind, price_micros })
    }
}

pub fn native_kind(protocol: Protocol, model: &str) -> Option<SearchKind> {
    let model = model.to_ascii_lowercase();
    match protocol {
        Protocol::OpenAi if model.starts_with("grok") => Some(SearchKind::Grok),
        Protocol::Gemini if gemini_major(&model).is_some_and(|major| major >= 3) => {
            Some(SearchKind::Gemini)
        }
        _ => None,
    }
}

fn gemini_major(model: &str) -> Option<u32> {
    model
        .strip_prefix("gemini-")?
        .split(['.', '-'])
        .next()?
        .parse()
        .ok()
}

pub async fn load_policy(
    db: &PgPool,
    kind: SearchKind,
) -> Result<Option<SearchPolicy>, GatewayError> {
    let prices: Prices = sqlx::query_as(
        "SELECT codex_search_price_micros, grok_search_price_micros, gemini_search_price_micros,
            deepseek_search_price_micros, deepseek_fetch_price_micros
         FROM platform_settings",
    )
    .fetch_one(db)
    .await
    .map_err(internal("load search prices"))?;
    Ok(prices.policy(kind))
}

pub fn clean_codex_request(body: &mut Value) {
    if let Some(fields) = body.as_object_mut() {
        for field in CODEX_UNSUPPORTED_FIELDS {
            fields.remove(field);
        }
    }
}

pub fn remove_image_tool(body: &mut Value) -> Result<(), GatewayError> {
    let refused = || {
        GatewayError::invalid(
            "The image_generation tool is not supported. Use an image model with /v1/images/generations instead",
        )
    };
    if let Some(choice) = body.get_mut("tool_choice") {
        if is_image_tool(choice) {
            return Err(refused());
        }
        if remove_from(choice) && tools_empty(choice) {
            return Err(refused());
        }
    }
    for item in body
        .get_mut("input")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
        .filter(|item| item.get("type").and_then(Value::as_str) == Some("additional_tools"))
    {
        remove_from(item);
    }
    if remove_from(body)
        && tools_empty(body)
        && let Some(fields) = body.as_object_mut()
    {
        fields.remove("tools");
        fields.remove("tool_choice");
    }
    Ok(())
}

fn is_image_tool(tool: &Value) -> bool {
    tool.get("type").and_then(Value::as_str) == Some(IMAGE_TOOL)
}

fn remove_from(holder: &mut Value) -> bool {
    let Some(tools) = holder.get_mut("tools").and_then(Value::as_array_mut) else {
        return false;
    };
    let before = tools.len();
    tools.retain(|tool| !is_image_tool(tool));
    tools.len() < before
}

fn tools_empty(holder: &Value) -> bool {
    holder
        .get("tools")
        .and_then(Value::as_array)
        .is_some_and(Vec::is_empty)
}

#[derive(Debug)]
pub struct SearchTally {
    kind: SearchKind,
    seen: HashSet<String>,
    reported: Option<i64>,
}

impl SearchTally {
    pub fn new(kind: SearchKind) -> Self {
        Self {
            kind,
            seen: HashSet::new(),
            reported: None,
        }
    }

    pub fn total(&self) -> i32 {
        let seen = i64::try_from(self.seen.len()).unwrap_or(i64::MAX);
        let limit = i64::try_from(MAX_SEARCHES).unwrap_or(i64::MAX);
        let total = self.reported.unwrap_or(seen).clamp(0, limit);
        i32::try_from(total).unwrap_or(i32::MAX)
    }

    pub fn observe(&mut self, json: &Value) {
        match self.kind {
            SearchKind::Direct(_) => {}
            SearchKind::Grok => self.observe_grok(json),
            SearchKind::Gemini => self.observe_gemini(json),
        }
    }

    fn observe_grok(&mut self, json: &Value) {
        let response = json.get("response").unwrap_or(json);
        if let Some(details) = response
            .pointer("/usage/server_side_tool_usage_details")
            .filter(|details| details.is_object())
        {
            self.reported = Some(
                GROK_SEARCH_COUNTERS
                    .iter()
                    .filter_map(|key| details.get(key)?.as_i64())
                    .fold(0, |sum, count| sum.saturating_add(count.max(0))),
            );
        }
        match json.get("type").and_then(Value::as_str) {
            Some("response.output_item.done") => {
                if let Some(item) = json.get("item") {
                    self.add_item(item, json.get("output_index").and_then(Value::as_u64));
                }
            }
            None | Some("response.completed" | "response.incomplete" | "response.done") => {
                let items = response.get("output").and_then(Value::as_array);
                for (index, item) in (0..).zip(items.into_iter().flatten()) {
                    self.add_item(item, Some(index));
                }
            }
            _ => {}
        }
    }

    fn add_item(&mut self, item: &Value, index: Option<u64>) {
        let text = |key: &str| {
            item.get(key)
                .and_then(Value::as_str)
                .filter(|text| !text.is_empty())
        };
        let is_search = match text("type") {
            Some("web_search_call" | "x_search_call") => true,
            Some("custom_tool_call") => {
                text("call_id").is_some_and(|id| id.starts_with("xs_") || id.starts_with("as_"))
            }
            _ => false,
        };
        if !is_search || matches!(text("status"), Some("failed" | "incomplete")) {
            return;
        }
        let key = text("call_id")
            .or_else(|| text("id"))
            .map_or_else(|| format!("#{index:?}"), str::to_owned);
        self.remember(key);
    }

    fn observe_gemini(&mut self, json: &Value) {
        let queries = json
            .get("candidates")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|candidate| {
                candidate
                    .pointer("/groundingMetadata/webSearchQueries")?
                    .as_array()
            })
            .flatten()
            .filter_map(Value::as_str)
            .map(str::trim)
            .filter(|query| !query.is_empty());
        for query in queries {
            self.remember(query.to_owned());
        }
    }

    fn remember(&mut self, key: String) {
        if self.seen.len() < MAX_SEARCHES {
            self.seen.insert(key);
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn count(kind: SearchKind, events: &[Value]) -> i32 {
        let mut tally = SearchTally::new(kind);
        for event in events {
            tally.observe(event);
        }
        tally.total()
    }

    #[test]
    fn kinds_follow_protocol_and_model() {
        let kind = native_kind;
        assert_eq!(kind(Protocol::OpenAi, "Grok-4.5"), Some(SearchKind::Grok));
        assert_eq!(kind(Protocol::OpenAi, "gpt-6"), None);
        assert_eq!(kind(Protocol::Anthropic, "claude-opus-5-6"), None);
        assert_eq!(
            kind(Protocol::Gemini, "gemini-3.1-pro"),
            Some(SearchKind::Gemini)
        );
        assert_eq!(
            kind(Protocol::Gemini, "gemini-3-flash"),
            Some(SearchKind::Gemini)
        );
        for old in ["gemini-2.5-pro", "gemini-pro", "gemma-3"] {
            assert_eq!(kind(Protocol::Gemini, old), None, "{old}");
        }
    }

    #[test]
    fn blank_prices_use_defaults_except_gemini() {
        let price = |value, kind| {
            Prices {
                codex_search_price_micros: value,
                grok_search_price_micros: value,
                gemini_search_price_micros: value,
                deepseek_search_price_micros: value,
                deepseek_fetch_price_micros: value,
            }
            .policy(kind)
            .map(|policy| policy.price_micros)
        };
        let codex = SearchKind::Direct(DirectTool::CodexSearch);
        assert_eq!(price(None, codex), Some(10_000));
        for tool in [DirectTool::DeepSeekSearch, DirectTool::DeepSeekFetch] {
            assert_eq!(price(None, SearchKind::Direct(tool)), Some(5_000));
            assert_eq!(price(Some(0), SearchKind::Direct(tool)), Some(0));
        }
        assert_eq!(price(None, SearchKind::Grok), Some(5_000));
        assert_eq!(price(None, SearchKind::Gemini), None);
        assert_eq!(price(Some(0), codex), Some(0));
        assert_eq!(price(Some(0), SearchKind::Grok), Some(0));
        assert_eq!(price(Some(0), SearchKind::Gemini), None);
        assert_eq!(price(Some(14_000), SearchKind::Gemini), Some(14_000));
    }

    #[test]
    fn grok_items_are_counted_once() {
        let first = json!({"type":"web_search_call","id":"ws_1","status":"completed"});
        let second = json!({"type":"custom_tool_call","call_id":"xs_2"});
        let unnamed = json!({"type":"x_search_call"});
        let ignored = [
            json!({"type":"custom_tool_call","call_id":"call_9","name":"web_search"}),
            json!({"type":"function_call","call_id":"call_8","name":"web_search"}),
            json!({"type":"web_search_call","id":"ws_3","status":"failed"}),
            json!({"type":"message","id":"msg_1"}),
        ];
        let mut output = vec![first.clone(), second.clone(), unnamed.clone()];
        output.extend(ignored);
        let events = [
            json!({"type":"response.output_item.added","output_index":0,"item":first}),
            json!({"type":"response.output_item.done","output_index":0,"item":first}),
            json!({"type":"response.output_item.done","output_index":1,"item":second}),
            json!({"type":"response.output_item.done","output_index":2,"item":unnamed}),
            json!({"type":"response.completed","response":{"output":output}}),
        ];
        assert_eq!(count(SearchKind::Grok, &events), 3);
        assert_eq!(count(SearchKind::Grok, &[json!({"output": output})]), 3);
    }

    #[test]
    fn grok_reported_count_wins() {
        let item = json!({"type":"web_search_call","id":"ws_1"});
        let usage = json!({"server_side_tool_usage_details":{"web_search_calls":2,
            "x_search_calls":1,"document_search_calls":1,"code_interpreter_calls":9}});
        let events = [
            json!({"type":"response.output_item.done","item":item}),
            json!({"type":"response.completed","response":{"output":[item],"usage":usage}}),
        ];
        assert_eq!(count(SearchKind::Grok, &events), 4);
        assert_eq!(
            count(
                SearchKind::Grok,
                &[json!({"choices":[],"usage":usage}), json!({"choices":[]})]
            ),
            4
        );
        let none = json!({"server_side_tool_usage_details":{"web_search_calls":0}});
        assert_eq!(
            count(SearchKind::Grok, &[json!({"output":[item],"usage":none})]),
            0
        );
    }

    #[test]
    fn gemini_queries_are_distinct_across_frames() {
        let frame = |queries: Value| json!({"candidates":[{"groundingMetadata":{"webSearchQueries":queries}}]});
        let events = [
            frame(json!(["a", " b "])),
            frame(json!(["b", "", "c"])),
            json!({"candidates":[{"content":{}}]}),
        ];
        assert_eq!(count(SearchKind::Gemini, &events), 3);
    }

    #[test]
    fn deepseek_tools_need_a_result_to_be_billed() {
        let search = DirectTool::DeepSeekSearch;
        let fetch = DirectTool::DeepSeekFetch;
        assert!(search.has_result(&json!({"type":"text","results":[{"title":"a"}]})));
        for empty in [json!({"results":[]}), json!({}), json!({"results":null})] {
            assert!(!search.has_result(&empty));
        }
        assert!(fetch.has_result(&json!({"title":"","content":"x"})));
        assert!(!fetch.has_result(&json!({"title":"a","content":" "})));
        assert!(fetch.rejects(404) && !search.rejects(404));
        assert!(search.rejects(400) && !DirectTool::CodexSearch.rejects(400));
    }

    #[test]
    fn image_tool_is_removed_but_never_forced() {
        let mut body = json!({"tools":[{"type":"image_generation"},{"type":"web_search"}],
            "tool_choice":"auto","input":[{"type":"additional_tools",
                "tools":[{"type":"image_generation"},{"type":"custom"}]}]});
        remove_image_tool(&mut body).unwrap();
        assert_eq!(body["tools"], json!([{"type":"web_search"}]));
        assert_eq!(body["input"][0]["tools"], json!([{"type":"custom"}]));
        assert_eq!(body["tool_choice"], "auto");

        let mut only = json!({"tools":[{"type":"image_generation"}],"tool_choice":"auto"});
        remove_image_tool(&mut only).unwrap();
        assert_eq!(only, json!({}));

        let mut untouched = json!({"tools":[],"tool_choice":"none","input":"hi"});
        let before = untouched.clone();
        remove_image_tool(&mut untouched).unwrap();
        assert_eq!(untouched, before);

        for choice in [
            json!({"type":"image_generation"}),
            json!({"type":"allowed_tools","tools":[{"type":"image_generation"}]}),
        ] {
            let mut body = json!({"tools":[{"type":"image_generation"}],"tool_choice":choice});
            assert!(remove_image_tool(&mut body).is_err());
        }
    }
}
