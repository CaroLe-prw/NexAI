It takes three steps to go from signing up to your first reply.

## 1. Add funds

Log in and open [Wallet & top-up](/console/wallet). Choose a currency, amount and payment method. You'll see the fee and the amount you'll receive before you order.

## 2. Create an API key

Open [API keys](/console/keys) and choose "Create API key". For your first key we suggest:

- "Smart routing" with the "Recommended" preset
- "Automatic fallback" turned on, so requests are less likely to run out of providers
- A monthly spending limit, so testing can't cost more than you expect

> A key can spend your balance. Keep it out of frontend code, public repositories and screenshots. If it leaks, revoke it and create a new one.

## 3. Send a request

In [Models](/market), find a model that supports the OpenAI protocol and copy its model ID. Replace `YOUR_MODEL_ID` and `sk-YOUR_API_KEY` below with your own values.

```bash
curl {{BASE_URL}}/chat/completions \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "YOUR_MODEL_ID",
    "messages": [{"role": "user", "content": "Hello"}]
  }'
```

The model's reply is in `choices[0].message.content`.

## Check the charge

Open [Usage](/console/usage) to see the model, provider, token counts and amount paid for this request.

## Didn't work?

Check the HTTP status and error message against [Errors and FAQ](/docs/errors). The three most common causes are a wrong model ID, an empty balance, and a model that doesn't support the protocol you used.
