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
    http_options=types.HttpOptions(base_url="{{ORIGIN}}", api_version="v1beta"),
)

resp = client.models.generate_content(
    model="YOUR_MODEL_ID",
    contents="你好",
)
print(resp.text)
```

`api_version` 必须写成 `v1beta`，否则新版 SDK 会请求不存在的地址，返回 404。

## agy（Antigravity CLI）

需要 agy 1.1.13 或更高版本。先在 `~/.gemini/antigravity-cli/settings.json` 里加入：

```json
{ "modelProvider": "gemini" }
```

再设置环境变量并启动，地址不带 `/v1beta`：

```bash
export GEMINI_API_KEY="sk-YOUR_API_KEY"
export GOOGLE_GEMINI_BASE_URL="{{ORIGIN}}"
agy --model gemini-3.1-pro-high
```

Windows PowerShell：

```powershell
$env:GEMINI_API_KEY = "sk-YOUR_API_KEY"
$env:GOOGLE_GEMINI_BASE_URL = "{{ORIGIN}}"
agy --model gemini-3.1-pro-high
```

两步缺一不可，agy 也不会读取 `.env` 文件。

agy 只能用它内置的模型，名称末尾带思考强度，用 `agy models` 可以查看。例如 `gemini-3.1-pro-high` 实际调用 `gemini-3.1-pro-preview`。提示模型不存在时，说明没有商户上架对应的模型，换一个即可。

> 不想手动填写？在 [API 密钥](/console/keys)点密钥右侧的「使用密钥」，可以直接复制填好地址、密钥和模型的配置。

## OpenCode

把下面的内容合并到 `~/.config/opencode/opencode.json`，再用 `opencode -m gollm-gemini/YOUR_MODEL_ID` 启动：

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

## Gemini CLI（旧版）

Google 已把个人账号迁移到 agy，用 API 密钥的仍可继续使用 Gemini CLI。在 `~/.gemini/.env` 里写入：

```
GOOGLE_GEMINI_BASE_URL={{ORIGIN}}
GEMINI_API_KEY=sk-YOUR_API_KEY
GEMINI_MODEL=YOUR_MODEL_ID
```

再在 `~/.gemini/settings.json` 里加入：

```json
{ "security": { "auth": { "selectedType": "gemini-api-key" } } }
```

## 计费说明

思考内容按输出 Token 计费。缓存命中的输入单独计价，具体数量见调用明细。

用 Gemini 模型生成图片，请看[图片生成](/docs/images)。
