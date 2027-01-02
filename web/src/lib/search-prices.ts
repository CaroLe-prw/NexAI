import { request } from "./api"

export type SearchPrices = {
  codex_search_price_micros: number | null
  grok_search_price_micros: number | null
  gemini_search_price_micros: number | null
  deepseek_search_price_micros: number | null
  deepseek_fetch_price_micros: number | null
}

export const MAX_SEARCH_PRICE_MICROS = 100_000_000

const PATH = "/api/admin/search-prices"

function normalize(data: Partial<SearchPrices> | null): SearchPrices {
  return {
    codex_search_price_micros: data?.codex_search_price_micros ?? null,
    grok_search_price_micros: data?.grok_search_price_micros ?? null,
    gemini_search_price_micros: data?.gemini_search_price_micros ?? null,
    deepseek_search_price_micros: data?.deepseek_search_price_micros ?? null,
    deepseek_fetch_price_micros: data?.deepseek_fetch_price_micros ?? null,
  }
}

export async function getSearchPrices(signal?: AbortSignal): Promise<SearchPrices> {
  return normalize(await request<Partial<SearchPrices> | null>(PATH, { signal }))
}

export async function saveSearchPrices(prices: SearchPrices): Promise<SearchPrices> {
  return normalize(
    await request<Partial<SearchPrices> | null>(PATH, { method: "PUT", body: prices }),
  )
}
