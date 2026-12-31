Several providers often sell the same model. A key's routing settings decide which one handles your request.

## Two modes

| Mode | Best for | How it chooses |
|---|---|---|
| Smart routing | Most cases | Picks from every channel on sale using your conditions |
| Selected providers | Providers you already trust | Uses only the channels you select, by order or weight |

## Smart routing

Start with a preset: Recommended, Lowest price, Best cache hit rate or Lowest latency. Or set your own conditions:

- Minimum and maximum multiplier
- Minimum cache hit rate and success rate
- Maximum time to first token

"Tolerance for ongoing sessions" lets a conversation stay with its provider through small dips, so frequent switching doesn't waste your cache.

> The minimum multiplier rules out providers too. If a cheaper channel is never chosen, check that the minimum isn't too high.

## Selected providers

Select your channels, then choose how to spread requests:

- **Keep sessions together** uses channels in list order and tries to keep a conversation on one channel
- **Load balancing** spreads requests by weight

"Maximum multiplier" protects you from price increases. If a provider's multiplier goes above it, that provider stops receiving your requests.

## Automatic fallback

- With selected providers, requests go to other providers when none of your selected channels is available.
- With smart routing, the cache, success rate and latency conditions are relaxed when nothing fully matches. Multiplier limits still apply.

## Use a provider once

You don't have to change the key. Write the model as `S001/YOUR_MODEL_ID` and that request goes only to that provider.

## When a provider fails

If a channel times out, is rate limited or returns a server error, the gateway tries other channels that meet your conditions. If the request itself is invalid, you get the upstream's error straight away with no retries. Once a streamed reply has started, it can't move to another channel.

## Image models

Image models are priced per image, so multiplier conditions don't apply. Use "Max price per image" to rule out providers above your limit.
