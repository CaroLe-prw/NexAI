These endpoints match DeepSeek's official Search and Fetch APIs. They return search results or page content directly, without calling a model.

## Search

```bash
curl {{BASE_URL}}/tools/search \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"query": "latest DeepSeek model", "count": 5}'
```

| Parameter | Meaning |
|---|---|
| `query` | What to search for. Operators such as `site:` are supported |
| `count` | Number of results, 1 to 50. Defaults to 10 |
| `need_content` | Whether to return page content. Defaults to `false` |
| `type` | Defaults to `text`. Use `text_to_image` or `image_to_image` for image search |

Results are in `results`, each with a title, URL and summary.

## Fetch a page

```bash
curl {{BASE_URL}}/tools/fetch \
  -H "Authorization: Bearer sk-YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://example.com/"}'
```

Returns the page `title` and its `content` as Markdown.

## Cost

Both default to $0.005 each, multiplied by the provider's multiplier, with no token cost. You aren't charged if the request fails, the search has no results or the page has no content. The request details show the actual price.

## Good to know

- Only DeepSeek channels with this option turned on can handle these requests. If none is available you get a 503 `no_available_route`.
- If your key has a model allowlist, it must include a DeepSeek model from the channel.
- A 404 from fetch usually means the page can't be opened or has no readable content.

> To let a model search the web by itself, use the search tool it supports in a normal conversation request instead.
