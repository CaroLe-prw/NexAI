use serde_json::{Map, Value};

const SUPPORTED_MODES: [&str; 2] = ["chat", "responses"];

const FEATURE_FLAGS: [(&str, &str); 7] = [
    ("supports_function_calling", "function_calling"),
    ("supports_reasoning", "reasoning"),
    ("supports_vision", "vision"),
    ("supports_audio_input", "audio_input"),
    ("supports_prompt_caching", "prompt_caching"),
    ("supports_response_schema", "response_schema"),
    ("supports_pdf_input", "pdf_input"),
];

#[derive(Debug, Clone, PartialEq)]
pub struct CatalogEntry {
    pub model_key: String,
    pub provider: String,
    pub mode: String,
    pub max_input_tokens: Option<i32>,
    pub max_output_tokens: Option<i32>,
    pub input_price_micros: i64,
    pub output_price_micros: i64,
    pub cache_read_price_micros: Option<i64>,
    pub cache_write_5m_price_micros: Option<i64>,
    pub cache_write_1h_price_micros: Option<i64>,
    pub long_context_threshold: Option<i32>,
    pub long_context_input_price_micros: Option<i64>,
    pub long_context_output_price_micros: Option<i64>,
    pub features: Vec<String>,
}

pub fn parse_catalog(body: &[u8]) -> Result<Vec<CatalogEntry>, String> {
    let root: Map<String, Value> =
        serde_json::from_slice(body).map_err(|e| format!("价格数据不是合法 JSON: {e}"))?;
    let mut entries: Vec<CatalogEntry> = root
        .iter()
        .filter(|(key, _)| key.as_str() != "sample_spec")
        .filter_map(|(key, value)| parse_entry(key, value.as_object()?))
        .collect();
    entries.sort_by(|a, b| a.model_key.cmp(&b.model_key));
    Ok(entries)
}

fn parse_entry(key: &str, spec: &Map<String, Value>) -> Option<CatalogEntry> {
    let model_key = key.trim();
    if model_key.is_empty() || model_key.len() > 255 {
        return None;
    }
    let mode = spec.get("mode")?.as_str()?;
    if !SUPPORTED_MODES.contains(&mode) {
        return None;
    }
    let provider = spec.get("litellm_provider")?.as_str()?.trim();
    if provider.is_empty() {
        return None;
    }
    let input_price_micros = price_micros(spec, "input_cost_per_token")?;
    let output_price_micros = price_micros(spec, "output_cost_per_token")?;
    let (long_context_threshold, long_context_input_price_micros, long_context_output_price_micros) =
        long_context_tier(spec);

    let features = FEATURE_FLAGS
        .iter()
        .filter(|(flag, _)| spec.get(*flag).and_then(Value::as_bool) == Some(true))
        .map(|(_, name)| (*name).to_owned())
        .collect();

    Some(CatalogEntry {
        model_key: model_key.to_owned(),
        provider: provider.to_owned(),
        mode: mode.to_owned(),
        max_input_tokens: token_count(spec, "max_input_tokens"),
        max_output_tokens: token_count(spec, "max_output_tokens"),
        input_price_micros,
        output_price_micros,
        cache_read_price_micros: price_micros(spec, "cache_read_input_token_cost"),
        cache_write_5m_price_micros: price_micros(spec, "cache_creation_input_token_cost"),
        cache_write_1h_price_micros: price_micros(
            spec,
            "cache_creation_input_token_cost_above_1hr",
        ),
        long_context_threshold,
        long_context_input_price_micros,
        long_context_output_price_micros,
        features,
    })
}

pub fn usd_per_token_to_micros_per_million(cost: f64) -> Option<i64> {
    if !cost.is_finite() || cost < 0.0 {
        return None;
    }
    let micros = (cost * 1e12).round();
    (micros <= i64::MAX as f64).then_some(micros as i64)
}

fn price_micros(spec: &Map<String, Value>, field: &str) -> Option<i64> {
    usd_per_token_to_micros_per_million(spec.get(field)?.as_f64()?)
}

fn token_count(spec: &Map<String, Value>, field: &str) -> Option<i32> {
    let value = spec.get(field)?.as_f64()?;
    if !value.is_finite() || value <= 0.0 || value > i32::MAX as f64 {
        return None;
    }
    Some(value as i32)
}

fn long_context_tier(spec: &Map<String, Value>) -> (Option<i32>, Option<i64>, Option<i64>) {
    let threshold_k = spec
        .keys()
        .filter_map(|key| {
            key.strip_prefix("input_cost_per_token_above_")?
                .strip_suffix("k_tokens")?
                .parse::<i32>()
                .ok()
        })
        .filter(|k| *k > 0)
        .min();
    let Some(threshold_k) = threshold_k else {
        return (None, None, None);
    };
    let input = price_micros(
        spec,
        &format!("input_cost_per_token_above_{threshold_k}k_tokens"),
    );
    let output = price_micros(
        spec,
        &format!("output_cost_per_token_above_{threshold_k}k_tokens"),
    );
    let threshold = threshold_k.checked_mul(1000);
    match (threshold, input) {
        (Some(threshold), Some(input)) => (Some(threshold), Some(input), output),
        _ => (None, None, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_per_token_usd_to_integer_micros_per_million() {
        assert_eq!(usd_per_token_to_micros_per_million(3e-06), Some(3_000_000));
        assert_eq!(
            usd_per_token_to_micros_per_million(1.5e-05),
            Some(15_000_000)
        );
        assert_eq!(usd_per_token_to_micros_per_million(2.8e-08), Some(28_000));
        assert_eq!(
            usd_per_token_to_micros_per_million(3.75e-06),
            Some(3_750_000)
        );
        assert_eq!(usd_per_token_to_micros_per_million(0.0), Some(0));
        assert_eq!(usd_per_token_to_micros_per_million(-1e-06), None);
        assert_eq!(usd_per_token_to_micros_per_million(f64::NAN), None);
    }

    #[test]
    fn parses_chat_models_and_skips_others() {
        let body = br#"{
            "sample_spec": {"mode": "chat", "litellm_provider": "x", "input_cost_per_token": 0.0, "output_cost_per_token": 0.0},
            "claude-sonnet-4-5": {
                "litellm_provider": "anthropic", "mode": "chat",
                "input_cost_per_token": 3e-06, "output_cost_per_token": 1.5e-05,
                "cache_read_input_token_cost": 3e-07,
                "cache_creation_input_token_cost": 3.75e-06,
                "cache_creation_input_token_cost_above_1hr": 6e-06,
                "input_cost_per_token_above_200k_tokens": 6e-06,
                "output_cost_per_token_above_200k_tokens": 2.25e-05,
                "max_input_tokens": 200000, "max_output_tokens": 64000,
                "supports_function_calling": true, "supports_vision": true, "supports_reasoning": false
            },
            "text-embedding-3-small": {"litellm_provider": "openai", "mode": "embedding", "input_cost_per_token": 2e-08, "output_cost_per_token": 0.0},
            "no-price": {"litellm_provider": "openai", "mode": "chat"}
        }"#;
        let entries = parse_catalog(body).unwrap();
        assert_eq!(entries.len(), 1);
        let e = &entries[0];
        assert_eq!(e.model_key, "claude-sonnet-4-5");
        assert_eq!(e.provider, "anthropic");
        assert_eq!(e.input_price_micros, 3_000_000);
        assert_eq!(e.output_price_micros, 15_000_000);
        assert_eq!(e.cache_read_price_micros, Some(300_000));
        assert_eq!(e.cache_write_5m_price_micros, Some(3_750_000));
        assert_eq!(e.cache_write_1h_price_micros, Some(6_000_000));
        assert_eq!(e.long_context_threshold, Some(200_000));
        assert_eq!(e.long_context_input_price_micros, Some(6_000_000));
        assert_eq!(e.long_context_output_price_micros, Some(22_500_000));
        assert_eq!(e.max_input_tokens, Some(200_000));
        assert_eq!(e.features, vec!["function_calling", "vision"]);
    }

    #[test]
    fn rejects_non_object_root() {
        assert!(parse_catalog(b"[1,2]").is_err());
        assert!(parse_catalog(b"not json").is_err());
    }
}
