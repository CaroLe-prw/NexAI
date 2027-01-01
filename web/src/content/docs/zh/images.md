生图模型按张计费，每张价格由商户标出。在[模型广场](/market)选择带 Image 的分组（如 OpenAI-Image），可以比较各商户不同尺寸的价格。

## 用 OpenAI 协议生成

```bash
curl {{BASE_URL}}/images/generations \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "YOUR_IMAGE_MODEL_ID",
    "prompt": "一只戴着围巾的橘猫，水彩风格",
    "size": "1024x1024",
    "n": 1
  }'
```

| 参数 | 要求 |
|---|---|
| `size` | `auto` 或 `宽x高`，如 `1024x1024` |
| `n` | 1 到 10 |
| `output_format` | `png`、`jpeg` 或 `webp` |

图片通常以 Base64 放在 `data[].b64_json` 里，保存方法：

```python
import base64
from openai import OpenAI

client = OpenAI(base_url="{{BASE_URL}}", api_key="sk-YOUR_API_KEY")

result = client.images.generate(
    model="YOUR_IMAGE_MODEL_ID",
    prompt="一只戴着围巾的橘猫，水彩风格",
    size="1024x1024",
)
with open("cat.png", "wb") as file:
    file.write(base64.b64decode(result.data[0].b64_json))
```

## 编辑图片

```bash
curl {{BASE_URL}}/images/edits \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -F model="YOUR_IMAGE_MODEL_ID" \
  -F prompt="把背景换成雪地" \
  -F image="@cat.png"
```

## 用 Gemini 协议生成

```bash
curl "{{ORIGIN}}/v1beta/models/YOUR_IMAGE_MODEL_ID:generateContent" \
  -H "x-goog-api-key: sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "contents": [{"parts": [{"text": "一只戴着围巾的橘猫"}]}],
    "generationConfig": {"imageConfig": {"imageSize": "2K"}}
  }'
```

`imageSize` 可填 `512`、`1K`、`2K`、`4K` 或 `8K`，其中 `512` 按 1K 计价。

## 怎么计费

- 费用 = 图片张数 × 商户该尺寸的每张价格。
- 按实际返回的图片尺寸计费，且不会超过你请求的尺寸档位。
- 没有返回图片时不收费。
- 请求前余额必须够付这次的最高可能费用，否则返回 402。

> 建议总是写明尺寸。不写时，余额检查和「生图每张最高价」都按商户最贵的一档判断。

## 限制

- 生图模型只能用上面这些接口调用，不能用于对话接口。
- 商户没有标价的尺寸不可用。密钥可用的商户都不支持时，会返回 400。
