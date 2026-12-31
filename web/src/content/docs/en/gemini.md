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
    http_options=types.HttpOptions(base_url="{{ORIGIN}}"),
)

resp = client.models.generate_content(
    model="YOUR_MODEL_ID",
    contents="Hello",
)
print(resp.text)
```

## Billing

Thinking is billed as output tokens. Cached input is priced separately, and Usage shows the counts.

To create images with a Gemini model, see [Image generation](/docs/images).
