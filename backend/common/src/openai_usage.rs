use serde_json::Value;

struct Fields {
    input: &'static str,
    output: &'static str,
    reasoning: &'static str,
}

const CHAT: Fields = Fields {
    input: "prompt_tokens",
    output: "completion_tokens",
    reasoning: "/completion_tokens_details/reasoning_tokens",
};
const RESPONSES: Fields = Fields {
    input: "input_tokens",
    output: "output_tokens",
    reasoning: "/output_tokens_details/reasoning_tokens",
};

pub fn chat_output_tokens(usage: &Value) -> Option<i64> {
    output_tokens(usage, &CHAT)
}

pub fn responses_output_tokens(usage: &Value) -> Option<i64> {
    output_tokens(usage, &RESPONSES)
}

fn output_tokens(usage: &Value, fields: &Fields) -> Option<i64> {
    let count = |key: &str| usage.get(key).and_then(Value::as_i64);
    let output = count(fields.output)?;
    let reasoning = usage
        .pointer(fields.reasoning)
        .and_then(Value::as_i64)
        .filter(|tokens| *tokens > 0);
    let (Some(reasoning), Some(input), Some(total)) =
        (reasoning, count(fields.input), count("total_tokens"))
    else {
        return Some(output);
    };
    let with_reasoning = output.saturating_add(reasoning);
    if input.saturating_add(with_reasoning) == total {
        Some(with_reasoning)
    } else {
        Some(output)
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn separate_reasoning_is_added_to_the_output() {
        assert_eq!(
            chat_output_tokens(
                &json!({"prompt_tokens":32,"completion_tokens":9,"total_tokens":135,
                "completion_tokens_details":{"reasoning_tokens":94}})
            ),
            Some(103)
        );
        assert_eq!(
            responses_output_tokens(
                &json!({"input_tokens":32,"output_tokens":9,"total_tokens":151,
                "output_tokens_details":{"reasoning_tokens":110}})
            ),
            Some(119)
        );
    }

    #[test]
    fn included_reasoning_is_not_counted_twice() {
        assert_eq!(
            chat_output_tokens(&json!({"prompt_tokens":32,"completion_tokens":103,
                "total_tokens":135,"completion_tokens_details":{"reasoning_tokens":94}})),
            Some(103)
        );
        assert_eq!(
            responses_output_tokens(&json!({"input_tokens":32,"output_tokens":119,
                "total_tokens":151,"output_tokens_details":{"reasoning_tokens":110}})),
            Some(119)
        );
    }

    #[test]
    fn unclear_usage_keeps_the_reported_output() {
        for usage in [
            json!({"prompt_tokens":32,"completion_tokens":9}),
            json!({"prompt_tokens":32,"completion_tokens":9,"total_tokens":41}),
            json!({"prompt_tokens":32,"completion_tokens":9,
                "completion_tokens_details":{"reasoning_tokens":94}}),
            json!({"prompt_tokens":32,"completion_tokens":9,"total_tokens":140,
                "completion_tokens_details":{"reasoning_tokens":94}}),
            json!({"completion_tokens":9,"total_tokens":103,
                "completion_tokens_details":{"reasoning_tokens":94}}),
        ] {
            assert_eq!(chat_output_tokens(&usage), Some(9), "{usage}");
        }
        assert_eq!(chat_output_tokens(&json!({"prompt_tokens":32})), None);
    }
}
