适用于 OpenAI 官方 SDK，以及大多数可以自定义接口地址的客户端。

## Python

```python
from openai import OpenAI

client = OpenAI(
    base_url="{{BASE_URL}}",
    api_key="sk-YOUR_API_KEY",
)

resp = client.chat.completions.create(
    model="YOUR_MODEL_ID",
    messages=[{"role": "user", "content": "你好"}],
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
  messages: [{ role: "user", content: "你好" }],
})
console.log(resp.choices[0].message.content)
```

## 流式输出

把 `stream` 设为 `true`，内容会分段返回：

```python
stream = client.chat.completions.create(
    model="YOUR_MODEL_ID",
    messages=[{"role": "user", "content": "写一首短诗"}],
    stream=True,
)
for chunk in stream:
    if chunk.choices:
        print(chunk.choices[0].delta.content or "", end="")
```

需要在流里拿到用量时，加上 `stream_options={"include_usage": True}`。不加也会正常计费，用量可以在调用明细里查看。

## Responses 接口

```python
resp = client.responses.create(
    model="YOUR_MODEL_ID",
    input="你好",
)
print(resp.output_text)
```

不支持后台模式，传 `background: true` 会返回 400。并非所有商户的上游都支持 Responses 接口。

## 在 Codex 中使用

在 `~/.codex/config.toml` 中加入：

```toml
model = "YOUR_MODEL_ID"
model_provider = "gollm"

[model_providers.gollm]
name = "GoLLM"
base_url = "{{BASE_URL}}"
model_catalog_url = "{{BASE_URL}}/models"
env_key = "GOLLM_API_KEY"
wire_api = "responses"
```

然后设置环境变量并启动：

```bash
export GOLLM_API_KEY="sk-YOUR_API_KEY"
codex
```

`model` 和 `model_provider` 必须放在文件最上面。`model_catalog_url` 让 Codex 读取平台的模型列表，需要 Codex 0.156 或更高版本。

> 不想手动填写？在 [API 密钥](/console/keys)点密钥右侧的「使用密钥」，可以直接复制填好地址、密钥和模型的配置。

## OpenCode

把下面的内容合并到 `~/.config/opencode/opencode.json`，再用 `opencode -m gollm-gpt/YOUR_MODEL_ID` 启动：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "gollm-gpt": {
      "npm": "@ai-sdk/openai",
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

## 其他客户端

在客户端设置里选择「OpenAI 兼容」或「自定义接口」，填写：

- 接口地址：`{{BASE_URL}}`
- API 密钥：你的 `sk-` 密钥
- 模型：模型广场里的模型 ID

如果客户端会自动补上 `/v1`，接口地址改填 `{{ORIGIN}}`。
