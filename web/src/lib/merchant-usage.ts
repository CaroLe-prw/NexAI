import { normalizePage, request, withQuery, type Page } from "./api"
import type { UsageLog, UsageRange, UsageSummary } from "./usage"

export type MerchantUsageStatus = "all" | "2xx" | "4xx" | "5xx" | "error"

export type SplitUsageLog = UsageLog & {
  merchant_name?: string | null
  user_email?: string
  listing_id?: string | null
  merchant_earning_micros: number
  platform_fee_micros: number
}

export type MerchantUsageSummary = UsageSummary & {
  merchant_earning_micros: number
  platform_fee_micros: number
}

export type MerchantUsageQuery = {
  range?: UsageRange
  status?: MerchantUsageStatus
  channel_id?: string
  model?: string
  q?: string
  cursor?: string | null
  page?: number
  limit?: number
}

const EMPTY_SUMMARY: MerchantUsageSummary = {
  total: 0,
  ok_count: 0,
  error_count: 0,
  cost_micros: 0,
  cache_saved_micros: 0,
  input_tokens: 0,
  output_tokens: 0,
  cache_read_tokens: 0,
  avg_ttft_ms: null,
  avg_latency_ms: null,
  merchant_earning_micros: 0,
  platform_fee_micros: 0,
}

const HIDDEN_FIELDS = {
  api_key_id: null,
  api_key_name: null,
  api_key_prefix: null,
  merchant_name: null,
  merchant_slug: null,
  client_ip: null,
  cache_saved_micros: null,
}

function filterParams(query: MerchantUsageQuery) {
  const pick = (v: string | undefined) => (v && v !== "all" ? v : undefined)
  return {
    range: pick(query.range),
    status: pick(query.status),
    channel_id: pick(query.channel_id),
    model: pick(query.model),
    q: query.q?.trim(),
  }
}

export async function listMerchantUsageLogs(
  query: MerchantUsageQuery,
  signal?: AbortSignal,
): Promise<Page<SplitUsageLog>> {
  const page = normalizePage(
    await request<Partial<Page<Omit<SplitUsageLog, keyof typeof HIDDEN_FIELDS>>>>(
      withQuery("/api/merchant/usage/logs", {
        ...filterParams(query),
        cursor: query.cursor,
        page: query.page,
        limit: query.limit,
      }),
      { signal },
    ),
  )
  return { ...page, items: page.items.map((item) => ({ ...item, ...HIDDEN_FIELDS })) }
}

export async function getMerchantUsageSummary(
  query: MerchantUsageQuery,
  signal?: AbortSignal,
): Promise<MerchantUsageSummary> {
  const data = await request<Partial<MerchantUsageSummary> | null>(
    withQuery("/api/merchant/usage/summary", filterParams(query)),
    { signal },
  )
  return { ...EMPTY_SUMMARY, ...data }
}
