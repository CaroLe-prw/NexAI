GoLLM is a gateway to AI models sold by many providers. Providers list their own model channels here. With one account and one API key you can call them all, and choose who handles your requests by price, speed or reliability.

## How a request is handled

1. Your app sends a request with your API key to a single base URL.
2. The gateway checks the key, your balance and any access limits.
3. It picks a provider based on the key's routing settings and forwards the request.
4. If that provider fails, it retries with the next one that meets your conditions.
5. When the request succeeds, you're charged for actual usage and a usage record is created.

## Key terms

| Term | Meaning |
|---|---|
| Model ID | The platform-wide name you put in `model`. It's the same for every provider |
| Provider | A seller of model channels. Each has a prefix such as `S001` |
| Channel type | The kind of upstream a provider uses, shown on its card in Models |
| Multiplier | The provider's discount or markup on the base price. `0.80x` means 80% of the base price |
| API key | Starts with `sk-`. It controls which models and providers you can use and how much you can spend |

Image models don't use multipliers. Providers set a price per image instead.

## What you can compare

[Models](/market) shows the price, success rate, time to first token, cache hit rate and recent availability of every channel. Success rates and similar figures come from scheduled checks and real requests, so you can compare providers before choosing one.

> The platform forwards your requests, and the provider's upstream model processes the content. Don't send passwords, private keys or other secrets.

## Next steps

- New here? [Make your first request](/docs/quickstart)
- Moving existing code? [Base URL and authentication](/docs/authentication)
- Want to sell model access? [Become a provider](/docs/become-a-merchant)
