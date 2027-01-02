适用于 Claude Code、Anthropic 官方 SDK，以及使用 Messages 接口的客户端。接口地址不带 `/v1`。

## Claude Code

```bash
export ANTHROPIC_BASE_URL="{{ORIGIN}}"
export ANTHROPIC_AUTH_TOKEN="sk-YOUR_API_KEY"
claude
```

Windows PowerShell：

```powershell
$env:ANTHROPIC_BASE_URL = "{{ORIGIN}}"
$env:ANTHROPIC_AUTH_TOKEN = "sk-YOUR_API_KEY"
claude
```

如果提示模型不存在，说明默认模型没有商户上架。可以用 `--model` 指定模型广场里有的模型：

```bash
claude --model YOUR_MODEL_ID
```

想长期生效，把它们写进 `~/.claude/settings.json`：

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "{{ORIGIN}}",
    "ANTHROPIC_AUTH_TOKEN": "sk-YOUR_API_KEY"
  }
}
```

> 不想手动填写？在 [API 密钥](/console/keys)点密钥右侧的「使用密钥」，可以直接复制填好地址、密钥和模型的配置。

## OpenCode

把下面的内容合并到 `~/.config/opencode/opencode.json`，再用 `opencode -m gollm-claude/YOUR_MODEL_ID` 启动：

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
    messages=[{"role": "user", "content": "你好"}],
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
    "messages": [{"role": "user", "content": "你好"}]
  }'
```

## 提示词缓存

`cache_control` 会原样发给上游。缓存读取、5 分钟写入和 1 小时写入分别计价，可以在调用明细里看到各自的数量。

为了命中缓存，网关会尽量让同一段对话使用同一条线路。一小时内没有新请求，或该线路不可用时，可能换到其他线路，缓存需要重新建立。

## 说明

- `anthropic-beta` 请求头会转发给上游，是否生效取决于上游。
- 不提供 `count_tokens` 接口。
