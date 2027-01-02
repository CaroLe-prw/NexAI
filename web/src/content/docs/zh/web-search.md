这两个接口与 DeepSeek 官方的 Search 和 Fetch API 一致，不经过模型，直接返回搜索结果或网页正文。

## 搜索

```bash
curl {{BASE_URL}}/tools/search \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query": "DeepSeek 最新模型", "count": 5}'
```

| 参数 | 说明 |
|---|---|
| `query` | 搜索词，支持 `site:` 等语法 |
| `count` | 返回条数，1 到 50，默认 10 |
| `need_content` | 是否返回网页正文，默认 `false` |
| `type` | 默认 `text`；以文搜图用 `text_to_image`，以图搜图用 `image_to_image` |

结果在 `results` 里，每条包含标题、网址和摘要。

## 抓取网页

```bash
curl {{BASE_URL}}/tools/fetch \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com/"}'
```

返回网页的 `title`，以及 Markdown 格式的正文 `content`。

## 费用

默认都是 $0.005 一次，乘商户倍率，不收 Token 费。请求失败、没有搜索结果或没有抓到正文时不收费。实际单价以调用详情为准。

## 注意事项

- 只有开启了这项功能的 DeepSeek 渠道可以处理请求。没有可用渠道时返回 503 `no_available_route`。
- 密钥设置了模型白名单时，需要包含渠道里的 DeepSeek 模型。
- 抓取返回 404，通常表示目标网页打不开或没有可提取的正文。

> 想让模型自己联网搜索，直接在对话请求里使用模型支持的搜索工具，不需要调用这两个接口。
