import type { BaseModelDraft } from "./base-models"
import { request } from "./api"

export type CatalogEntry = {
  model_key: string
  provider: string
  mode: string
  max_input_tokens: number | null
  max_output_tokens: number | null
  input_price_micros: number
  output_price_micros: number
  cache_read_price_micros: number | null
  cache_write_5m_price_micros: number | null
  cache_write_1h_price_micros: number | null
  long_context_threshold: number | null
  long_context_input_price_micros: number | null
  long_context_output_price_micros: number | null
  features: string[]
  synced_at_ms: number
}

export type CatalogProvider = {
  provider: string
  count: number
}

export type CatalogSyncRun = {
  id: number
  trigger: "schedule" | "manual"
  status: "running" | "success" | "unchanged" | "failed"
  total_count: number
  error: string | null
  started_at_ms: number
  finished_at_ms: number | null
}

export type CatalogStatus = {
  enabled: boolean
  source_url: string
  interval_secs: number
  total_count: number
  last_run: CatalogSyncRun | null
  last_success_at_ms: number | null
}

export function searchCatalog(
  params: { q: string; provider?: string; limit?: number },
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({ q: params.q, limit: String(params.limit ?? 30) })
  if (params.provider) query.set("provider", params.provider)
  return request<{ items: CatalogEntry[] }>(`/api/admin/model-catalog?${query}`, { signal })
}

export function lookupCatalog(keys: string[], signal?: AbortSignal) {
  return request<{ items: CatalogEntry[] }>("/api/admin/model-catalog/lookup", {
    method: "POST",
    body: { keys },
    signal,
  })
}

export function listCatalogProviders(signal?: AbortSignal) {
  return request<CatalogProvider[]>("/api/admin/model-catalog/providers", { signal })
}

export function getCatalogStatus(signal?: AbortSignal) {
  return request<CatalogStatus>("/api/admin/model-catalog/status", { signal })
}

export function syncCatalog() {
  return request<CatalogStatus>("/api/admin/model-catalog/sync", { method: "POST" })
}

const PROVIDER_VENDOR: Array<[RegExp, string]> = [
  [/anthropic|claude/i, "Anthropic"],
  [/openai|azure|gpt|^o\d/i, "OpenAI"],
  [/gemini|vertex|google|palm/i, "Google"],
  [/deepseek/i, "DeepSeek"],
  [/qwen|dashscope|alibaba/i, "Qwen"],
  [/meta|llama/i, "Meta"],
  [/mistral|codestral/i, "Mistral"],
  [/xai|grok/i, "xAI"],
  [/moonshot|kimi/i, "Moonshot"],
  [/zhipu|glm/i, "Zhipu"],
  [/minimax/i, "MiniMax"],
]

export function guessVendor(entry: Pick<CatalogEntry, "provider" | "model_key">): string {
  const modelName = entry.model_key.split("/").pop() ?? entry.model_key
  for (const [pattern, vendor] of PROVIDER_VENDOR) {
    if (pattern.test(modelName)) return vendor
  }
  for (const [pattern, vendor] of PROVIDER_VENDOR) {
    if (pattern.test(entry.provider)) return vendor
  }
  return entry.provider
}

export function suggestModelId(modelKey: string): string {
  const name = modelKey.split("/").pop() ?? modelKey
  return name
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[^a-z0-9]+|[-.]+$/g, "")
    .slice(0, 63)
}

const UPPER_WORDS = new Set(["gpt", "glm", "r1", "v3", "vl", "ai"])

export function suggestDisplayName(modelKey: string): string {
  const name = modelKey.split("/").pop() ?? modelKey
  return name
    .split(/[-_]/)
    .filter(Boolean)
    .map((part) => {
      if (UPPER_WORDS.has(part.toLowerCase())) return part.toUpperCase()
      if (/^\d{8}$/.test(part)) return part
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join(" ")
}

const FEATURE_TAGS: Record<string, string> = {
  function_calling: "tools",
  reasoning: "reasoning",
  vision: "vision",
  audio_input: "audio",
  prompt_caching: "prompt-cache",
  response_schema: "json-schema",
}

export function featuresToTagIds(features: string[], availableTagIds: string[]): string[] {
  const available = new Set(availableTagIds)
  return Array.from(
    new Set(
      features
        .map((feature) => FEATURE_TAGS[feature])
        .filter((tagId): tagId is string => Boolean(tagId) && available.has(tagId)),
    ),
  )
}

export function multiplierBps(tierMicros: number | null, baseMicros: number): number | null {
  if (tierMicros === null || baseMicros <= 0) return null
  return Math.round((tierMicros / baseMicros) * 10_000)
}

export function formatDateTime(ms: number | null): string {
  if (ms === null) return "—"
  return new Date(ms).toLocaleString("zh-CN", { hour12: false })
}

export const DEFAULT_CONTEXT_LENGTH = 128_000

const MIN_LONG_CONTEXT_BPS = 10_000
const MAX_LONG_CONTEXT_BPS = 100_000

function clampLongContextBps(bps: number | null): number {
  if (bps === null) return 20_000
  const rounded = Math.round(bps / 100) * 100
  return Math.min(MAX_LONG_CONTEXT_BPS, Math.max(MIN_LONG_CONTEXT_BPS, rounded))
}

export function catalogEntryToDraft(
  entry: CatalogEntry,
  availableTagIds: string[],
  isActive: boolean,
): BaseModelDraft {
  const longContextEnabled =
    entry.long_context_threshold !== null && entry.long_context_input_price_micros !== null
  return {
    id: suggestModelId(entry.model_key),
    display_name: suggestDisplayName(entry.model_key).slice(0, 64),
    vendor: guessVendor(entry).slice(0, 64),
    description: "",
    context_length:
      entry.max_input_tokens !== null && entry.max_input_tokens > 0
        ? entry.max_input_tokens
        : DEFAULT_CONTEXT_LENGTH,
    input_price_micros: entry.input_price_micros,
    output_price_micros: entry.output_price_micros,
    cache_read_price_micros: entry.cache_read_price_micros,
    cache_write_5m_price_micros: entry.cache_write_5m_price_micros,
    cache_write_1h_price_micros: entry.cache_write_1h_price_micros,
    long_context_enabled: longContextEnabled,
    long_context_threshold: longContextEnabled ? entry.long_context_threshold : null,
    long_context_input_multiplier_bps: longContextEnabled
      ? clampLongContextBps(multiplierBps(entry.long_context_input_price_micros, entry.input_price_micros))
      : 20_000,
    long_context_output_multiplier_bps: longContextEnabled
      ? clampLongContextBps(multiplierBps(entry.long_context_output_price_micros, entry.output_price_micros))
      : 20_000,
    tag_ids: featuresToTagIds(entry.features, availableTagIds),
    is_active: isActive,
    price_source_key: entry.model_key,
    image_prices_micros: null,
  }
}

const DATED_SNAPSHOT = /-(\d{4}-\d{2}-\d{2}|\d{8})$/

export function isDatedSnapshot(modelKey: string): boolean {
  const name = modelKey.split("/").pop() ?? modelKey
  return DATED_SNAPSHOT.test(name)
}

export function preferCatalogEntry(a: CatalogEntry, b: CatalogEntry): CatalogEntry {
  const aNative = !a.model_key.includes("/")
  const bNative = !b.model_key.includes("/")
  if (aNative !== bNative) return aNative ? a : b
  return a.model_key.length <= b.model_key.length ? a : b
}
