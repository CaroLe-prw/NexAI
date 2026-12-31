Use this with the official OpenAI SDKs and most clients that let you set a custom base URL.

## Python

```python
from openai import OpenAI

client = OpenAI(
    base_url="{{BASE_URL}}",
    api_key="sk-YOUR_API_KEY",
)

resp = client.chat.completions.create(
    model="YOUR_MODEL_ID",
    messages=[{"role": "user", "content": "Hello"}],
)
print(resp.choices[0].message.content)
```

## Node.js

```javascript
import OpenAI from "openai"

const client = new OpenAI({
  baseURL: "{{BASE_URL}}",
  apiKey: process.env.GOLLM_API_KEY,
})

const resp = await client.chat.completions.create({
  model: "YOUR_MODEL_ID",
  messages: [{ role: "user", content: "Hello" }],
})
console.log(resp.choices[0].message.content)
```

## Streaming

Set `stream` to `true` to receive the reply in pieces:

```python
stream = client.chat.completions.create(
    model="YOUR_MODEL_ID",
    messages=[{"role": "user", "content": "Write a short poem"}],
    stream=True,
)
for chunk in stream:
    if chunk.choices:
        print(chunk.choices[0].delta.content or "", end="")
```

To get token counts in the stream, add `stream_options={"include_usage": True}`. Billing works the same without it, and you can see the counts in Usage.

## Responses API

```python
resp = client.responses.create(
    model="YOUR_MODEL_ID",
    input="Hello",
)
print(resp.output_text)
```

Background mode isn't supported, so `background: true` returns 400. Not every provider's upstream supports the Responses API.

## Codex

Add this to `~/.codex/config.toml`:

```toml
model = "YOUR_MODEL_ID"
model_provider = "gollm"

[model_providers.gollm]
name = "GoLLM"
base_url = "{{BASE_URL}}"
env_key = "GOLLM_API_KEY"
wire_api = "responses"
```

Then set the environment variable and start Codex:

```bash
export GOLLM_API_KEY="sk-YOUR_API_KEY"
codex
```

## Other clients

Choose "OpenAI compatible" or "Custom endpoint" in the client's settings and enter:

- Base URL: `{{BASE_URL}}`
- API key: your `sk-` key
- Model: a model ID from Models

If the client adds `/v1` by itself, use `{{ORIGIN}}` instead.
