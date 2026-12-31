适用于使用 Gemini 原生接口的程序。模型 ID 写在地址里，不写在请求体里。

## 普通请求

```bash
curl "{{ORIGIN}}/v1beta/models/YOUR_MODEL_ID:generateContent" \
  -H "x-goog-api-key: sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "contents": [{"parts": [{"text": "你好"}]}]
  }'
```

## 流式输出

地址改为 `streamGenerateContent`，并且必须带上 `?alt=sse`，否则会返回 400：

```bash
curl "{{ORIGIN}}/v1beta/models/YOUR_MODEL_ID:streamGenerateContent?alt=sse" \
  -H "x-goog-api-key: sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "contents": [{"parts": [{"text": "写一首短诗"}]}]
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
    contents="你好",
)
print(resp.text)
```

## 计费说明

思考内容按输出 Token 计费。缓存命中的输入单独计价，具体数量见调用明细。

用 Gemini 模型生成图片，请看[图片生成](/docs/images)。
