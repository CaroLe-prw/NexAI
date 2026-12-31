import { normalizePage, request, withQuery, type Page } from "./api"
import type { UsageLog, UsageRange, UsageSummary } from "./usage"

export type AdminUsageStatus = "all" | "2xx" | "4xx" | "5xx" | "error"

export type AdminUsageLog = UsageLog & {
  merchant_name: string | null
  user_id: string
  user_email: string
  merchant_id: string | null
  listing_id: string | null
  merchant_earning_micros: number
  platform_fee_micros: number
}

export type AdminUsageSummary = UsageSummary & {
  merchant_earning_micros: number
  platform_fee_micros: number
  unbalanced_count: number
}

export type AdminUsageQuery = {
  range?: UsageRange
  status?: AdminUsageStatus
  user_email?: string
  merchant_id?: string
  model?: string
  protocol?: string
  q?: string
  cursor?: string | null
  page?: number
  limit?: number
}

const EMPTY_SUMMARY: AdminUsageSummary = {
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
  unbalanced_count: 0,
}

function filterParams(query: AdminUsageQuery) {
  const pick = (v: string | undefined) => (v && v !== "all" ? v : undefined)
  return {
    range: pick(query.range),
    status: pick(query.status),
    user_email: query.user_email?.trim(),
    merchant_id: pick(query.merchant_id),
    model: pick(query.model),
    protocol: pick(query.protocol),
    q: query.q?.trim(),
  }
}

export async function listAdminUsageLogs(
  query: AdminUsageQuery,
  signal?: AbortSignal,
): Promise<Page<AdminUsageLog>> {
  const page = await request<Partial<Page<AdminUsageLog>>>(
    withQuery("/api/admin/usage/logs", {
      ...filterParams(query),
      cursor: query.cursor,
      page: query.page,
      limit: query.limit,
    }),
    { signal },
  )
  return normalizePage(page)
}

export async function getAdminUsageSummary(
  query: AdminUsageQuery,
  signal?: AbortSignal,
): Promise<AdminUsageSummary> {
  const data = await request<Partial<AdminUsageSummary> | null>(
    withQuery("/api/admin/usage/summary", filterParams(query)),
    { signal },
  )
  return { ...EMPTY_SUMMARY, ...data }
}
