use std::{collections::HashMap, sync::LazyLock};

use serde::Deserialize;
use serde_json::{Value, json};

const CATALOG_VERSION: (u32, u32) = (0, 180);
const GENERIC_PRIORITY: i64 = 1000;
const GENERIC_PROMPT: &str = include_str!("../assets/codex/prompt.md");

#[derive(Deserialize)]
struct Catalog {
    models: Vec<Value>,
}

static CATALOG: LazyLock<HashMap<String, Value>> = LazyLock::new(|| {
    match serde_json::from_str::<Catalog>(include_str!("../assets/codex/models.json")) {
        Ok(catalog) => catalog
            .models
            .into_iter()
            .filter_map(|model| Some((model.get("slug")?.as_str()?.to_owned(), model)))
            .collect(),
        Err(error) => {
            tracing::error!(%error, "invalid embedded codex catalog");
            HashMap::new()
        }
    }
});

pub struct CodexModel<'a> {
    pub id: &'a str,
    pub display_name: &'a str,
    pub context_length: Option<i32>,
}

pub fn model_list<'a>(client_version: &str, models: impl Iterator<Item = CodexModel<'a>>) -> Value {
    let official = supports_catalog(client_version);
    let models: Vec<Value> = models
        .map(|model| {
            official
                .then(|| CATALOG.get(model.id))
                .flatten()
                .cloned()
                .unwrap_or_else(|| generic(&model))
        })
        .collect();
    json!({ "models": models })
}

fn supports_catalog(client_version: &str) -> bool {
    let mut parts = client_version.split('.').map(str::parse::<u32>);
    match (parts.next(), parts.next()) {
        (Some(Ok(major)), Some(Ok(minor))) => (major, minor) >= CATALOG_VERSION,
        _ => false,
    }
}

fn generic(model: &CodexModel<'_>) -> Value {
    let mut info = json!({
        "slug": model.id,
        "display_name": model.display_name,
        "description": null,
        "default_reasoning_level": "medium",
        "supported_reasoning_levels": [
            { "effort": "low", "description": "Fast responses with lighter reasoning" },
            { "effort": "medium", "description": "Balances speed and reasoning depth" },
            { "effort": "high", "description": "Greater reasoning depth for complex problems" },
        ],
        "shell_type": "shell_command",
        "visibility": "list",
        "supported_in_api": true,
        "priority": GENERIC_PRIORITY,
        "availability_nux": null,
        "upgrade": null,
        "base_instructions": GENERIC_PROMPT,
        "supports_reasoning_summaries": true,
        "support_verbosity": false,
        "default_verbosity": null,
        "apply_patch_tool_type": "freeform",
        "truncation_policy": { "mode": "tokens", "limit": 10_000 },
        "supports_parallel_tool_calls": true,
        "experimental_supported_tools": [],
    });
    if let Some(context) = model.context_length {
        info["context_window"] = context.into();
    }
    info
}

#[cfg(test)]
mod tests {
    use super::*;

    const REQUIRED: [&str; 11] = [
        "slug",
        "display_name",
        "supported_reasoning_levels",
        "shell_type",
        "visibility",
        "supported_in_api",
        "priority",
        "support_verbosity",
        "truncation_policy",
        "experimental_supported_tools",
        "base_instructions",
    ];

    fn list(client_version: &str) -> Vec<Value> {
        let models = ["gpt-6.3-astra", "custom-model"].map(|id| CodexModel {
            id,
            display_name: "Name",
            context_length: Some(200_000),
        });
        model_list(client_version, models.into_iter())["models"]
            .as_array()
            .unwrap()
            .clone()
    }

    #[test]
    fn every_entry_has_the_fields_codex_requires() {
        assert!(!CATALOG.is_empty());
        for model in CATALOG.values().chain(&list("0.180.0")) {
            for field in REQUIRED {
                assert!(!model[field].is_null(), "{} misses {field}", model["slug"]);
            }
            assert!(!model["base_instructions"].as_str().unwrap().is_empty());
        }
    }

    #[test]
    fn official_entries_need_a_recent_client() {
        let recent = list("0.180.0");
        assert_ne!(recent[0]["base_instructions"], GENERIC_PROMPT);
        assert_eq!(recent[1]["base_instructions"], GENERIC_PROMPT);
        assert_eq!(recent[1]["context_window"], 200_000);
        for old in ["0.99.0", "", "dev"] {
            assert_eq!(list(old)[0]["base_instructions"], GENERIC_PROMPT);
        }
        assert!(supports_catalog("1.0.0"));
    }
}
