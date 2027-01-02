Use this with apps built on the native Gemini API. The model ID goes in the URL, not in the request body.

## Basic request

```bash
curl "{{ORIGIN}}/v1beta/models/YOUR_MODEL_ID:generateContent" \
  -H "x-goog-api-key: sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "contents": [{"parts": [{"text": "Hello"}]}]
  }'
```

## Streaming

Use `streamGenerateContent` and always add `?alt=sse`. Without it you'll get a 400 error:

```bash
curl "{{ORIGIN}}/v1beta/models/YOUR_MODEL_ID:streamGenerateContent?alt=sse" \
  -H "x-goog-api-key: sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "contents": [{"parts": [{"text": "Write a short poem"}]}]
  }'
```

## Python SDK

```python
from google import genai
from google.genai import types

client = genai.Client(
    api_key="sk-YOUR_API_KEY",
    http_options=types.HttpOptions(base_url="{{ORIGIN}}", api_version="v1beta"),
)

resp = client.models.generate_content(
    model="YOUR_MODEL_ID",
    contents="Hello",
)
print(resp.text)
```

Set `api_version` to `v1beta`. Otherwise newer SDK versions call an address that doesn't exist and return 404.

## agy (Antigravity CLI)

Requires agy 1.1.13 or later. First add this to `~/.gemini/antigravity-cli/settings.json`:

```json
{ "modelProvider": "gemini" }
```

Then set the environment variables and start agy. The address doesn't include `/v1beta`:

```bash
export GEMINI_API_KEY="sk-YOUR_API_KEY"
export GOOGLE_GEMINI_BASE_URL="{{ORIGIN}}"
agy --model gemini-3.1-pro-high
```

In Windows PowerShell:

```powershell
$env:GEMINI_API_KEY = "sk-YOUR_API_KEY"
$env:GOOGLE_GEMINI_BASE_URL = "{{ORIGIN}}"
agy --model gemini-3.1-pro-high
```

You need both steps, and agy doesn't read `.env` files.

agy only works with its built-in models. Their names end with a reasoning level, and `agy models` lists them. For example, `gemini-3.1-pro-high` calls `gemini-3.1-pro-preview`. If you see a "model not found" error, no provider lists that model, so choose another one.

> Don't want to fill this in by hand? Open [API keys](/console/keys) and choose "Use key" next to a key to copy a setup with the address, key and model included.

## OpenCode

Merge this into `~/.config/opencode/opencode.json`, then start with `opencode -m gollm-gemini/YOUR_MODEL_ID`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "gollm-gemini": {
      "npm": "@ai-sdk/google",
      "name": "GoLLM",
      "options": {
        "baseURL": "{{ORIGIN}}/v1beta",
        "apiKey": "sk-YOUR_API_KEY"
      },
      "models": { "YOUR_MODEL_ID": { "name": "YOUR_MODEL_ID" } }
    }
  }
}
```

## Gemini CLI (legacy)

Google has moved personal accounts to agy, but Gemini CLI still works with an API key. Add this to `~/.gemini/.env`:

```
GOOGLE_GEMINI_BASE_URL={{ORIGIN}}
GEMINI_API_KEY=sk-YOUR_API_KEY
GEMINI_MODEL=YOUR_MODEL_ID
```

Then add this to `~/.gemini/settings.json`:

```json
{ "security": { "auth": { "selectedType": "gemini-api-key" } } }
```

## Billing

Thinking is billed as output tokens. Cached input is priced separately, and Usage shows the counts.

To create images with a Gemini model, see [Image generation](/docs/images).
