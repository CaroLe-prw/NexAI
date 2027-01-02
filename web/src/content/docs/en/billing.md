## Add funds

In [Wallet & top-up](/console/wallet), choose a currency, amount and payment method. The exchange rate, fee and amount you'll receive are shown before you order, and the rate is locked when the order is created.

Your balance is in US dollars. Unpaid orders expire after 30 minutes. If a payment doesn't arrive, refresh the order list first. If it's still missing, contact support with your order number.

If you have a redemption code, switch to "Redemption code" on the same page, enter it and choose "Redeem". The amount is added to your balance right away. Each code works once and isn't case-sensitive. After 10 wrong attempts you'll need to wait 15 minutes.

## Text models

You pay by token:

```text
cost = Σ (tokens × base price) × provider multiplier × time-of-day factor × long-context factor
```

There are five kinds of tokens, each with its own price:

| Kind | Meaning |
|---|---|
| Uncached input | Input that wasn't in the cache |
| Cache read | Input found in the cache, usually cheaper |
| 5-minute cache write | Input written to the short-lived cache |
| 1-hour cache write | Input written to the long-lived cache |
| Output | What the model generates, including thinking |

The time-of-day and long-context factors apply only when the model or provider uses them. Otherwise they're 1. Provider cards show these rules.

### Example

A model's base price is $3 for input and $15 for output per 1M tokens, and the provider's multiplier is 0.80x. A request uses 10,000 input and 2,000 output tokens:

```text
Input:  10,000 ÷ 1,000,000 × $3  = $0.03
Output:  2,000 ÷ 1,000,000 × $15 = $0.03
Paid:   ($0.03 + $0.03) × 0.80   = $0.048
```

## Web search

Some searches are charged per use, also multiplied by the provider's multiplier:

| Search | Default price |
|---|---|
| Standalone searches from Codex | $0.01 each, with no token cost |
| Grok web, X and document searches | $0.005 each, added to token cost |
| [Standalone search and page fetch](/docs/web-search) | $0.005 each, with no token cost |

Web search used by Claude or GPT inside a conversation has no per-use charge. Its results count as input tokens. The request details show the actual count and price.

## Image models

You pay per image: number of images × the provider's price for that size. See [Image generation](/docs/images).

## When you aren't charged

- The request or search fails, or a stream breaks partway
- The upstream doesn't report usage
- An image request returns no image

> If your app closes the connection itself, the upstream may already be generating. The gateway keeps reading the result and charges for actual usage.

## Price changes

Price increases are announced in Models 10 minutes before they apply. Decreases apply immediately. Each request uses the price at that moment, and later changes don't affect past charges.

Your balance may occasionally go slightly below zero. This happens when the last request uses more than expected, and your next top-up covers it.
