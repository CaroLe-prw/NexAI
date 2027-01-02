## 接口地址

| 用途 | 地址 |
|---|---|
| OpenAI SDK 及兼容客户端 | `{{BASE_URL}}` |
| Anthropic SDK、Claude Code | `{{ORIGIN}}` |
| Gemini 接口 | `{{ORIGIN}}/v1beta` |

很多连接失败都是因为 `/v1` 多写或漏写：OpenAI 类客户端要带 `/v1`，Anthropic 类客户端不要带。

## 支持的接口

| 方法 | 路径 | 协议 |
|---|---|---|
| POST | `/v1/chat/completions` | OpenAI |
| POST | `/v1/responses` | OpenAI |
| POST | `/v1/images/generations` | OpenAI |
| POST | `/v1/images/edits` | OpenAI |
| POST | `/v1/tools/search` | DeepSeek 搜索 |
| POST | `/v1/tools/fetch` | DeepSeek 网页抓取 |
| POST | `/v1/messages` | Anthropic |
| POST | `/v1beta/models/{model}:generateContent` | Gemini |
| POST | `/v1beta/models/{model}:streamGenerateContent` | Gemini |
| GET | `/v1/models`、`/v1beta/models` | 模型列表 |
| GET | `/v1/usage` | 余额查询 |

目前不提供向量（embeddings）、语音和 `count_tokens` 接口。

## 传递密钥

下面任意一种请求头都可以，所有接口通用：

```http
Authorization: Bearer sk-YOUR_API_KEY
x-api-key: sk-YOUR_API_KEY
x-goog-api-key: sk-YOUR_API_KEY
```

Gemini 接口还支持在地址后加 `?key=`，但密钥可能留在访问日志里，建议优先用请求头。

## 填写模型

`model` 有两种写法：

- `模型ID`：由密钥的路由设置决定走哪家商户；
- `商户前缀/模型ID`，如 `S001/YOUR_MODEL_ID`：只使用这家商户的线路。

指定商户后不会切换到其他商户，但密钥上的价格上限仍然生效。

## 协议要匹配

网关不会在不同协议之间转换请求。商户用哪种协议接入模型，就要用对应的接口调用，否则会返回 `no_available_route`。每条线路支持的协议可以在模型广场的商户卡片上看到。

## 查询可用模型

```bash
curl {{BASE_URL}}/models \
  -H "Authorization: Bearer sk-YOUR_API_KEY"
```

列表只包含这个密钥的模型白名单允许的模型。

## 其他限制

- 单个请求体最大 64 MB。
- 支持在浏览器里跨域调用。但写进网页的密钥，访客都能看到：自己开发的网站请从服务端发起请求，只有让用户填写自己密钥的工具才适合在浏览器里直接调用。
