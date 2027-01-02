Use this with Claude Code, the official Anthropic SDKs and other clients of the Messages API. The base URL doesn't include `/v1`.

## Claude Code

```bash
export ANTHROPIC_BASE_URL="{{ORIGIN}}"
export ANTHROPIC_AUTH_TOKEN="sk-YOUR_API_KEY"
claude
```

In Windows PowerShell:

```powershell
$env:ANTHROPIC_BASE_URL = "{{ORIGIN}}"
$env:ANTHROPIC_AUTH_TOKEN = "sk-YOUR_API_KEY"
claude
```

If you see a "model not found" error, no provider lists the default model. Use `--model` to choose one from Models:

```bash
claude --model YOUR_MODEL_ID
```

To keep these settings, add them to `~/.claude/settings.json`:

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "{{ORIGIN}}",
    "ANTHROPIC_AUTH_TOKEN": "sk-YOUR_API_KEY"
  }
}
```

> Don't want to fill this in by hand? Open [API keys](/console/keys) and choose "Use key" next to a key to copy a setup with the address, key and model included.

## OpenCode

Merge this into `~/.config/opencode/opencode.json`, then start with `opencode -m gollm-claude/YOUR_MODEL_ID`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "gollm-claude": {
      "npm": "@ai-sdk/anthropic",
      "name": "GoLLM",
      "options": {
        "baseURL": "{{BASE_URL}}",
        "apiKey": "sk-YOUR_API_KEY"
      },
      "models": { "YOUR_MODEL_ID": { "name": "YOUR_MODEL_ID" } }
    }
  }
}
```

## Python SDK

```python
from anthropic import Anthropic

client = Anthropic(
    base_url="{{ORIGIN}}",
    api_key="sk-YOUR_API_KEY",
)

message = client.messages.create(
    model="YOUR_MODEL_ID",
    max_tokens=1024,
    messages=[{"role": "user", "content": "Hello"}],
)
print(message.content[0].text)
```

## cURL

```bash
curl {{ORIGIN}}/v1/messages \
  -H "x-api-key: sk-YOUR_API_KEY" \
  -H "anthropic-version: 2023-06-01" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "YOUR_MODEL_ID",
    "max_tokens": 1024,
    "messages": [{"role": "user", "content": "Hello"}]
  }'
```

## Prompt caching

`cache_control` is passed to the upstream unchanged. Cache reads, 5-minute writes and 1-hour writes are priced separately, and Usage shows the count for each.

To help you hit the cache, the gateway tries to keep a conversation on the same channel. After an hour without requests, or if the channel becomes unavailable, it may use another one, and the cache has to be built again.

## Notes

- The `anthropic-beta` header is forwarded. Whether it takes effect depends on the upstream.
- `count_tokens` isn't available.
