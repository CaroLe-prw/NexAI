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

## Export

"Export CSV" downloads the records that match your current filters. If there are many, narrow the time range and export in batches.

## Counts differ from the upstream's console?

The platform converts each protocol's usage into five kinds of tokens that don't overlap. For example, OpenAI's input count includes cached tokens, while "Uncached input" here leaves them out. Add uncached input and all the cache counts to get total input.
