Every request leaves a record in [Usage](/console/usage), so you can check charges one by one.

## What's recorded

- Request ID, time, API key and source IP
- Model, protocol, provider and channel
- Counts for the five kinds of tokens, or the number and size of images
- The prices and multiplier at the time, and the amount paid
- Status code, time to first token, total time and any error

Conversation content isn't included.

## Check a charge

1. Find the record by request ID, key, model or time.
2. Open "Details" to see the count and price for each kind of token.
3. Add up the amounts and multiply by the factors shown. The result should match the amount paid.

The total is rounded only once, at the end, to one millionth of a dollar. Rounding each line by hand can give a tiny difference.

## Track a request by ID

Every response has an `x-request-id` header that matches the request ID in Usage. It helps to write it to your own logs:

```python
resp = client.chat.completions.with_raw_response.create(
    model="YOUR_MODEL_ID",
    messages=[{"role": "user", "content": "Hello"}],
)
print(resp.headers.get("x-request-id"))
completion = resp.parse()
```

When you contact support, send the request ID. Never send your full API key.

## See your balance in CC Switch

Open [API keys](/console/keys) and choose "More → Import to CC Switch" next to a key. Pick Claude Code, Codex, agy or Gemini CLI, and the address, key and balance check are filled in for you. Importing to agy requires CC Switch 4.0.45 or later.

If you added the provider by hand, open "More → Configure usage query" on its card in CC Switch, turn it on and choose the **Sub2API** template. Leave the other fields blank.

If the key has a monthly limit, you'll see your balance or what's left of the limit, whichever is lower. To hide your balance from people using a key, turn off balance checks in the key's settings.

To check from your own code:

```bash
curl {{BASE_URL}}/usage \
  -H "Authorization: Bearer sk-YOUR_API_KEY"
```

`remaining` is the amount you can still spend, in US dollars. Checking is free.

## Export

"Export CSV" downloads the records that match your current filters. If there are many, narrow the time range and export in batches.

## Counts differ from the upstream's console?

The platform converts each protocol's usage into five kinds of tokens that don't overlap. For example, OpenAI's input count includes cached tokens, while "Uncached input" here leaves them out. Add uncached input and all the cache counts to get total input.
