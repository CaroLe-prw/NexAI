Check the HTTP status first, then the message. OpenAI-protocol responses also include `error.code`, which you can look up here.

## Error codes

| Status | `code` | Cause and fix |
|---|---|---|
| 400 | `invalid_request` | A parameter is wrong. Follow the error message |
| 401 | `invalid_api_key` | The key is missing, wrong, disabled or expired |
| 402 | `insufficient_balance` | Your balance is too low. Add funds |
| 402 | `balance_reserved` | Running requests are holding your balance. Try again shortly or add funds |
| 402 | `monthly_limit_exceeded` | The key reached its monthly limit. Raise it or wait for next month |
| 402 | `monthly_limit_reserved` | Running requests are holding the rest of the monthly limit. Try again shortly |
| 403 | `account_disabled` | Your account is disabled. Contact support |
| 403 | `ip_not_allowed` | The source IP doesn't match the key's IP rules |
| 403 | `model_not_allowed` | The key isn't allowed to use this model |
| 403 | `balance_query_not_allowed` | Balance checks are off for this key. Turn them on in its settings |
| 404 | `model_not_found` | The model doesn't exist or is disabled. Check the model ID |
| 404 | `not_found` | The endpoint URL is wrong |
| 413 | `request_too_large` | The request body is over 64 MB |
| 429 | `rate_limited` | Every available channel reached its per-minute limit |
| 429 | `upstream_rate_limited` | The upstream is rate limited. Slow down and try again |
| 502 | `upstream_error` | The upstream request failed. Try again or use another provider |
| 503 | `no_available_route` | No channel meets your conditions. See below |
| 504 | `upstream_timeout` | The upstream timed out. Try again |

If an error doesn't match this table, it's usually a parameter error returned by the upstream. Follow its message.

## No available provider

Check these in order:

1. **Protocol**: does a provider support this model through the endpoint you're using?
2. **Multiplier range**: is the maximum too low, or the minimum too high?
3. **Selected providers**: are they still on sale, and do they list this model?
4. **Image price**: is it above your "Max price per image"?
5. **Automatic fallback**: when it's off, requests fail as soon as your selected channels are unavailable.

## Common questions

### My client shows 404 or can't connect

The base URL probably has an extra or missing `/v1`. See [Base URL and authentication](/docs/authentication).

### I get a cross-origin error in the browser

The gateway accepts direct browser requests. If you still see this error, check that the base URL starts with `https://` and the domain is right, then check whether a browser extension or your network is blocking the request. If the key has an IP allowlist, it must include the visitor's IP, not your web server's.

### My key lists a model but calling it fails

The model list checks only allowed models, not routing conditions. Work through "No available provider" above.

### A stream stopped partway

If a channel drops, you'll receive an error event in the stream. That request isn't charged, so you can retry it.

### Which errors should I retry?

Retry `429`, `502`, `503` and `504` about three times, waiting longer each time. For `400`, `401`, `403` and `404`, fix the problem first. Retrying won't help.

### What should I send to support?

The request ID (`x-request-id` header), the time, the model ID and the error message. Never send your full API key.
