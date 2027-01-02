## Base URLs

| Use with | URL |
|---|---|
| OpenAI SDKs and compatible clients | `{{BASE_URL}}` |
| Anthropic SDKs and Claude Code | `{{ORIGIN}}` |
| Gemini API | `{{ORIGIN}}/v1beta` |

Many connection problems come from an extra or missing `/v1`. OpenAI-style clients need it. Anthropic-style clients don't.

## Endpoints

| Method | Path | Protocol |
|---|---|---|
| POST | `/v1/chat/completions` | OpenAI |
| POST | `/v1/responses` | OpenAI |
| POST | `/v1/images/generations` | OpenAI |
| POST | `/v1/images/edits` | OpenAI |
| POST | `/v1/tools/search` | DeepSeek search |
| POST | `/v1/tools/fetch` | DeepSeek page fetch |
| POST | `/v1/messages` | Anthropic |
| POST | `/v1beta/models/{model}:generateContent` | Gemini |
| POST | `/v1beta/models/{model}:streamGenerateContent` | Gemini |
| GET | `/v1/models`, `/v1beta/models` | Model list |
| GET | `/v1/usage` | Balance |

Embeddings, audio and `count_tokens` aren't available.

## Send your key

Use any one of these headers. They work on every endpoint:

```http
Authorization: Bearer sk-YOUR_API_KEY
x-api-key: sk-YOUR_API_KEY
x-goog-api-key: sk-YOUR_API_KEY
```

Gemini endpoints also accept `?key=` in the URL. URLs can end up in access logs, so a header is safer.

## Choose a model

You can write `model` in two ways:

- `MODEL_ID` uses the key's routing settings to choose a provider
- `PREFIX/MODEL_ID`, such as `S001/YOUR_MODEL_ID`, uses only that provider

With a prefix, requests never move to another provider. The key's price limits still apply.

## Match the protocol

The gateway doesn't convert requests between protocols. Call a model through the protocol its provider supports, or you'll get `no_available_route`. Each provider's card in Models shows its protocol.

## List available models

```bash
curl {{BASE_URL}}/models \
  -H "Authorization: Bearer sk-YOUR_API_KEY"
```

The list includes only models allowed by the key.

## Other limits

- A request body can be up to 64 MB.
- You can call the gateway directly from a browser on any site. Visitors can read any key you put in a web page, so send requests from your server if it's your key. Direct browser calls suit tools where people enter their own key.
