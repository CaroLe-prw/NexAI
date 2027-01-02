Image models are billed per image, and each provider sets its own prices. Choose a group ending in "Image", such as OpenAI-Image, in [Models](/market) to compare prices by size.

## Generate with the OpenAI protocol

```bash
curl {{BASE_URL}}/images/generations \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "YOUR_IMAGE_MODEL_ID",
    "prompt": "An orange cat wearing a scarf, watercolor",
    "size": "1024x1024",
    "n": 1
  }'
```

| Parameter | Accepted values |
|---|---|
| `size` | `auto` or `WIDTHxHEIGHT`, such as `1024x1024` |
| `n` | 1 to 10 |
| `output_format` | `png`, `jpeg` or `webp` |

Images usually come back as Base64 in `data[].b64_json`. To save one:

```python
import base64
from openai import OpenAI

client = OpenAI(base_url="{{BASE_URL}}", api_key="sk-YOUR_API_KEY")

result = client.images.generate(
    model="YOUR_IMAGE_MODEL_ID",
    prompt="An orange cat wearing a scarf, watercolor",
    size="1024x1024",
)
with open("cat.png", "wb") as file:
    file.write(base64.b64decode(result.data[0].b64_json))
```

## Generate with Grok

The endpoint is the same, but Grok uses `resolution` for size and `aspect_ratio` for shape instead of `size`:

```bash
curl {{BASE_URL}}/images/generations \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "YOUR_GROK_IMAGE_MODEL_ID",
    "prompt": "An orange cat wearing a scarf, watercolor",
    "resolution": "2k",
    "aspect_ratio": "16:9"
  }'
```

- `resolution` can be `1k` (default), `1.5k` or `2k`. `1.5k` is billed as 2K.
- You get a link in `data[].url` by default. Links expire, so download the image soon. To get the image data instead, add `"response_format": "b64_json"`.
- Background generation (`deferred`) and custom upload addresses (`output`) aren't supported.

## Edit an image

```bash
curl {{BASE_URL}}/images/edits \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -F model="YOUR_IMAGE_MODEL_ID" \
  -F prompt="Change the background to snow" \
  -F image="@cat.png"
```

## Generate with the Gemini protocol

```bash
curl "{{ORIGIN}}/v1beta/models/YOUR_IMAGE_MODEL_ID:generateContent" \
  -H "x-goog-api-key: sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "contents": [{"parts": [{"text": "An orange cat wearing a scarf"}]}],
    "generationConfig": {"imageConfig": {"imageSize": "2K"}}
  }'
```

`imageSize` can be `512`, `1K`, `2K`, `4K` or `8K`. `512` is charged at the 1K price.

## What you pay

- Cost = number of images × the provider's price for that size.
- You're charged for the size actually returned, and never for a larger size than you requested.
- If no image is returned, there's no charge.
- Your balance must cover the highest possible cost of the request, or you'll get a 402 error.

> Always set a size if you can. Without one, the balance check and "Max price per image" both use the provider's highest price.

## Limits

- Image models work only with the endpoints on this page, not with chat endpoints.
- You can't use a size that a provider hasn't priced. If none of the providers available to your key supports it, you'll get a 400 error.
