import { request, withQuery } from "./api"

export type OverviewRange = "today" | "7d" | "30d"

export type OverviewTotals = {
  gmv_micros: number
  fee_micros: number
  earning_micros: number
  requests: number
  error_requests: number
  tokens: number
  prompt_tokens: number
  cache_read_tokens: number
  prev_gmv_micros: number
  prev_fee_micros: number
  prev_requests: number
  prev_tokens: number
  start_at_ms: number
}

export type OverviewPoint = {
  label: string
  start_at_ms: number
  gmv_micros: number
  fee_micros: number
  earning_micros: number
  requests: number
  tokens: number
}

export type AdminOverview = {
  range: OverviewRange
  timezone: string
  totals: OverviewTotals
  series: OverviewPoint[]
}

const EMPTY_TOTALS: OverviewTotals = {
  gmv_micros: 0,
  fee_micros: 0,
  earning_micros: 0,
  requests: 0,
  error_requests: 0,
  tokens: 0,
  prompt_tokens: 0,
  cache_read_tokens: 0,
  prev_gmv_micros: 0,
  prev_fee_micros: 0,
  prev_requests: 0,
  prev_tokens: 0,
  start_at_ms: 0,
}

export async function getAdminOverview(
  range: OverviewRange,
  signal?: AbortSignal,
): Promise<AdminOverview> {
  const data = await request<Partial<AdminOverview> | null>(
    withQuery("/api/admin/overview", { range }),
    { signal },
  )
  return {
    range: data?.range ?? range,
    timezone: data?.timezone ?? "Asia/Shanghai",
    totals: { ...EMPTY_TOTALS, ...data?.totals },
    series: data?.series ?? [],
  }
}

export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null
  return ((current - previous) / previous) * 100
}
