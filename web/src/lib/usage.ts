import { areAmountsHidden, formatMultiplierFromBps, HIDDEN_AMOUNT } from "./format"
import { normalizePage, request, withQuery, type Page } from "./api"
import { t } from "./i18n"

export type UsageProtocol = "anthropic" | "openai" | "gemini"
export type UsageRange = "24h" | "7d" | "30d" | "all"
export type UsageStatusFilter = "all" | "ok" | "error"

export type UsageLog = {
  id: number
  request_id: string
  api_key_id: string | null
  api_key_name: string | null
  api_key_prefix: string | null
  merchant_slug: string | null
  channel_name: string | null
  base_model_id: string
  vendor: string | null
  protocol: string
  stream: boolean
  prompt_tokens: number
  completion_tokens: number
  cache_read_tokens: number
  cache_write_5m_tokens: number
  cache_write_1h_tokens: number
  multiplier_bps: number
  long_context: boolean
  time_price_name: string | null
  input_price_micros: number | null
  output_price_micros: number | null
  cache_read_price_micros: number | null
  cache_write_5m_price_micros: number | null
  cache_write_1h_price_micros: number | null
  long_context_input_bps: number | null
  long_context_output_bps: number | null
  time_input_bps: number | null
  time_output_bps: number | null
  image_count: number | null
  image_size: string | null
  image_price_micros: number | null
  search_count?: number | null
  search_price_micros?: number | null
  search_kind?: "search" | "fetch" | null
  cost_micros: number
  cache_saved_micros: number | null
  status_code: number
  error_message: string | null
  ttft_ms: number | null
  latency_ms: number | null
  client_ip: string | null
  created_at_ms: number
}

export function logPriceText(log: Pick<UsageLog, "image_count" | "multiplier_bps">): string {
  return log.image_count && log.multiplier_bps === 10_000
    ? t("按张计价")
    : formatMultiplierFromBps(log.multiplier_bps)
}

export function searchCostMicros(
  log: Pick<UsageLog, "search_count" | "search_price_micros" | "multiplier_bps">,
): number {
  return Math.round(
    ((log.search_count ?? 0) * (log.search_price_micros ?? 0) * log.multiplier_bps) / 10_000,
  )
}

export function isSearchOnly(log: UsageLog): boolean {
  return Boolean(log.search_count) && totalTokens(log) === 0
}

export type UsageSummary = {
  total: number
  ok_count: number
  error_count: number
  cost_micros: number
  cache_saved_micros: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  avg_ttft_ms: number | null
  avg_latency_ms: number | null
}

export type UsageQuery = {
  range?: UsageRange
  status?: UsageStatusFilter
  api_key_id?: string
  model?: string
  protocol?: string
  q?: string
  cursor?: string | null
  page?: number
  limit?: number
}

const EMPTY_SUMMARY: UsageSummary = {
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
}

function toParams(query: UsageQuery) {
  const pick = (v: string | undefined) => (v && v !== "all" ? v : undefined)
  return {
    range: pick(query.range),
    status: pick(query.status),
    api_key_id: pick(query.api_key_id),
    model: pick(query.model),
    protocol: pick(query.protocol),
    q: query.q?.trim(),
    cursor: query.cursor,
    page: query.page,
    limit: query.limit,
  }
}

export async function listUsageLogs(
  query: UsageQuery,
  signal?: AbortSignal,
): Promise<Page<UsageLog>> {
  const page = await request<Partial<Page<UsageLog>>>(
    withQuery("/api/usage/logs", toParams(query)),
    { signal },
  )
  return normalizePage(page)
}

export async function getUsageSummary(
  query: UsageQuery,
  signal?: AbortSignal,
): Promise<UsageSummary> {
  const data = await request<Partial<UsageSummary> | null>(
    withQuery("/api/usage/summary", { ...toParams(query), cursor: undefined, limit: undefined }),
    { signal },
  )
  return { ...EMPTY_SUMMARY, ...data }
}

export const PROTOCOLS: UsageProtocol[] = ["anthropic", "openai", "gemini"]

export function configuredProtocols(values: string[]): UsageProtocol[] {
  return PROTOCOLS.filter((protocol) => values.includes(protocol))
}

export async function listUsageProtocols(signal?: AbortSignal): Promise<UsageProtocol[]> {
  const data = await request<{ items?: string[] } | null>("/api/usage/protocols", { signal })
  return configuredProtocols(data?.items ?? [])
}

export const PROTOCOL_LABELS: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  gemini: "Gemini",
}

export function protocolLabel(protocol: string): string {
  return PROTOCOL_LABELS[protocol] ?? protocol
}

export function statusBadgeVariant(
  code: number,
): "success" | "warning" | "destructive" | "secondary" {
  if (code >= 200 && code < 300) return "success"
  if (code === 429) return "warning"
  if (code >= 400) return "destructive"
  return "secondary"
}

export function totalInputTokens(log: UsageLog): number {
  return (
    log.prompt_tokens + log.cache_read_tokens + log.cache_write_5m_tokens + log.cache_write_1h_tokens
  )
}

export function totalTokens(log: UsageLog): number {
  return totalInputTokens(log) + log.completion_tokens
}

export function cacheHitRatePct(log: UsageLog): number | null {
  const input = totalInputTokens(log)
  if (input === 0) return null
  return (log.cache_read_tokens / input) * 100
}

export type UsageBreakdown = {
  inputFactor: number
  outputFactor: number
  rows: {
    label: string
    field: string
    tokens: number
    unitPriceMicros: number
    costMicros: number
    side: "input" | "output"
  }[]
}

export function usageBreakdown(log: UsageLog): UsageBreakdown | null {
  if (
    log.input_price_micros === null ||
    log.output_price_micros === null ||
    log.cache_read_price_micros === null ||
    log.cache_write_5m_price_micros === null ||
    log.cache_write_1h_price_micros === null
  ) {
    return null
  }
  const merchant = log.multiplier_bps / 10_000
  const inputFactor =
    merchant * ((log.long_context_input_bps ?? 10_000) / 10_000) * ((log.time_input_bps ?? 10_000) / 10_000)
  const outputFactor =
    merchant *
    ((log.long_context_output_bps ?? 10_000) / 10_000) *
    ((log.time_output_bps ?? 10_000) / 10_000)
  const cost = (tokens: number, price: number, factor: number) =>
    Math.round((tokens * price * factor) / 1_000_000)
  const rows: UsageBreakdown["rows"] = [
    {
      label: t("未缓存输入"),
      field: "prompt_tokens",
      tokens: log.prompt_tokens,
      unitPriceMicros: log.input_price_micros,
      costMicros: cost(log.prompt_tokens, log.input_price_micros, inputFactor),
      side: "input",
    },
    {
      label: t("缓存命中读取"),
      field: "cache_read_tokens",
      tokens: log.cache_read_tokens,
      unitPriceMicros: log.cache_read_price_micros,
      costMicros: cost(log.cache_read_tokens, log.cache_read_price_micros, inputFactor),
      side: "input",
    },
    {
      label: t("5 分钟缓存写入"),
      field: "cache_write_5m_tokens",
      tokens: log.cache_write_5m_tokens,
      unitPriceMicros: log.cache_write_5m_price_micros,
      costMicros: cost(log.cache_write_5m_tokens, log.cache_write_5m_price_micros, inputFactor),
      side: "input",
    },
    {
      label: t("1 小时缓存写入"),
      field: "cache_write_1h_tokens",
      tokens: log.cache_write_1h_tokens,
      unitPriceMicros: log.cache_write_1h_price_micros,
      costMicros: cost(log.cache_write_1h_tokens, log.cache_write_1h_price_micros, inputFactor),
      side: "input",
    },
    {
      label: t("模型输出"),
      field: "completion_tokens",
      tokens: log.completion_tokens,
      unitPriceMicros: log.output_price_micros,
      costMicros: cost(log.completion_tokens, log.output_price_micros, outputFactor),
      side: "output",
    },
  ]
  return { inputFactor, outputFactor, rows }
}

export function formatMicroUsdSmart(micros: number): string {
  if (areAmountsHidden()) return HIDDEN_AMOUNT
  const usd = micros / 1_000_000
  if (micros === 0) return "$0.00"
  if (Math.abs(usd) < 0.01) {
    return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 5 })}`
  }
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
}

export function formatTimestampSeconds(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function estimateOutputTps(log: UsageLog): number | null {
  if (log.completion_tokens <= 0 || log.latency_ms === null) return null
  const genMs =
    log.ttft_ms !== null
      ? Math.max(50, log.latency_ms - log.ttft_ms)
      : Math.max(50, log.latency_ms)
  return log.completion_tokens / (genMs / 1000)
}
