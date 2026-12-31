Each key has its own limits. Create a separate key for each purpose, so you can disable one without affecting the rest.

## Available limits

| Limit | What it does |
|---|---|
| Monthly spending limit | Rejects new requests once the key reaches the limit. Resets on the 1st of each month, Beijing time |
| Allowed models | Only the selected models can be called |
| Expiration | The key stops working after this date |
| IP allowlist | Only accepts requests from these addresses |
| IP blocklist | Rejects requests from these addresses |
| Max price per image | Skips providers above this price |

IP rules can be single addresses or ranges, such as `203.0.113.8` or `203.0.113.0/24`.

## Disable or revoke

- **Disable** pauses a key. You can turn it back on at any time.
- **Revoke** ends a key permanently. Use this if a key leaks.

## Good practice

1. Use different keys for development, testing and production.
2. Give test keys a low monthly limit.
3. If your server has a fixed outbound IP, add it to the allowlist.
4. Keep keys in environment variables or a secrets manager, not in code.

## Limits and concurrent requests

Before forwarding a request, the gateway estimates its cost and reserves that amount. It settles the actual cost when the request ends. If you send many requests at once, you may see `balance_reserved` or `monthly_limit_reserved` before your balance runs out. Wait for running requests to finish, or add funds, and try again.
