import { request } from "./api"
import type { ImagePrices } from "./image-prices"

import { localized, t } from "@/lib/i18n"

export type ChannelProtocol = "openai" | "anthropic" | "gemini"
export type ChannelStatus = "active" | "disabled" | "unhealthy"
export type ListingStatus = "active" | "paused" | "banned"
export type ListingTestStatus = "pending" | "passed" | "failed"

export type TimePriceMode = "platform" | "off_peak" | "peak"

export const TIME_PRICE_MODES: readonly {
  value: TimePriceMode
  label: string
  description: string
}[] = localized(() => [
  {
    value: "platform",
    label: t("跟随平台"),
    description: t("按平台设置的分时规则计费，高峰与闲时自动切换。"),
  },
  {
    value: "off_peak",
    label: t("始终闲时价"),
    description: t("全天按分时规则中的最低倍率计费，高峰时段上游若涨价，差价由你承担。"),
  },
  {
    value: "peak",
    label: t("始终峰价"),
    description: t("全天按分时规则中的最高倍率计费，用户在闲时也按峰价付费。"),
  },
])

export type ChannelListing = {
  id: string
  channel_id: string
  base_model_id: string
  base_model_name: string
  base_model_vendor: string
  base_model_active: boolean
  upstream_model: string
  multiplier_bps: number
  rpm_limit: number | null
  status: ListingStatus
  ban_reason: string | null
  banned_at_ms: number | null
  test_status: ListingTestStatus | null
  test_error: string | null
  tested_at_ms: number | null
  fingerprint_enabled?: boolean
  input_price_micros: number
  output_price_micros: number
  is_image?: boolean
  image_prices_micros?: ImagePrices | null
  pending_image_prices_micros?: ImagePrices | null
  image_prices_effective_at_ms?: number | null
}

export type MerchantChannel = {
  id: string
  name: string
  tier_id: string | null
  tier_vendor: string | null
  tier_name: string | null
  protocol: ChannelProtocol
  base_url: string
  api_key_hint: string
  rpm_limit: number | null
  description: string | null
  long_context_surcharge?: boolean
  web_tools?: boolean
  time_price_mode?: TimePriceMode
  pending_multiplier_bps?: number | null
  multiplier_effective_at_ms?: number | null
  status: ChannelStatus
  last_latency_ms: number | null
  last_error: string | null
  breaker_reason: string | null
  breaker_tripped_at_ms: number | null
  last_checked_at_ms: number | null
  created_at_ms: number
  updated_at_ms: number
  models: ChannelListing[]
}

export type BaseModelOption = {
  id: string
  display_name: string
  vendor: string
  input_price_micros: number
  output_price_micros: number
  is_image?: boolean
  has_time_price?: boolean
  time_low_input_bps?: number
  time_low_output_bps?: number
  time_high_input_bps?: number
  time_high_output_bps?: number
}

export type DiscoveredModel = {
  upstream_model: string
  suggested_base_model_id: string | null
}

export type DiscoverResult = {
  latency_ms: number
  models: DiscoveredModel[]
}

export type ListingInput = {
  base_model_id: string
  upstream_model: string
  multiplier_bps: number
  image_prices_micros?: ImagePrices | null
  rpm_limit: number | null
  status: "active" | "paused"
  fingerprint_enabled: boolean
}

export type ChannelInput = {
  tier_id: string
  protocol: ChannelProtocol
  base_url: string
  api_key?: string
  rpm_limit: number | null
  description: string | null
  long_context_surcharge: boolean
  web_tools: boolean
  time_price_mode: TimePriceMode
  multiplier_bps?: number
  models: ListingInput[]
}

export type ListingPatch = {
  status: "active" | "paused"
}

export const MAX_CHANNEL_DESCRIPTION_CHARS = 200
export const MIN_MULTIPLIER_BPS = 10
export const MAX_MULTIPLIER_BPS = 50_000
export const DEFAULT_MULTIPLIER_BPS = 10_000

export const PROTOCOL_META: Record<
  ChannelProtocol,
  { label: string; defaultBaseUrl: string; keyPlaceholder: string }
> = {
  openai: {
    label: "OpenAI",
    defaultBaseUrl: "https://api.openai.com/v1",
    keyPlaceholder: "sk-proj-...",
  },
  anthropic: {
    label: "Anthropic",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    keyPlaceholder: "sk-ant-...",
  },
  gemini: {
    label: "Gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyPlaceholder: "AIzaSy...",
  },
}

export function completeBaseUrl(protocol: ChannelProtocol, input: string): string {
  const baseUrl = input.trim().replace(/\/+$/, "")
  let path: string
  try {
    const url = new URL(baseUrl)
    if (url.search || url.hash) return baseUrl
    path = url.pathname.replace(/^\/+/, "")
  } catch {
    return baseUrl
  }
  if (protocol === "gemini" && /^(.*\/)?v1$/.test(path)) return `${baseUrl}beta`
  if (path.split("/").some((segment) => /^v\d/.test(segment))) return baseUrl
  if (protocol === "gemini") return `${baseUrl}/v1beta`
  return protocol === "openai" && path ? baseUrl : `${baseUrl}/v1`
}

export function listMerchantBaseModels(signal?: AbortSignal) {
  return request<BaseModelOption[]>("/api/merchant/base-models", { signal })
}

export function listChannels(signal?: AbortSignal) {
  return request<MerchantChannel[]>("/api/merchant/channels", { signal })
}

export function createChannel(input: ChannelInput) {
  return request<MerchantChannel>("/api/merchant/channels", { method: "POST", body: input })
}

export function updateChannel(id: string, input: ChannelInput) {
  return request<MerchantChannel>(channelPath(id), { method: "PUT", body: input })
}

export function deleteChannel(id: string) {
  return request<{ id: string }>(channelPath(id), { method: "DELETE" })
}

export function setChannelStatus(id: string, status: "active" | "disabled") {
  return request<MerchantChannel>(channelPath(id, "status"), {
    method: "PATCH",
    body: { status },
  })
}

export function cancelMultiplierChange(id: string) {
  return request<MerchantChannel>(channelPath(id, "multiplier-change"), { method: "DELETE" })
}

export function probeChannel(id: string) {
  return request<MerchantChannel>(channelPath(id, "probe"), { method: "POST" })
}

export function discoverChannelModels(input: {
  protocol: ChannelProtocol
  base_url: string
  api_key?: string
  channel_id?: string
}) {
  return request<DiscoverResult>("/api/merchant/channels/discover", {
    method: "POST",
    body: input,
  })
}

export function updateListing(id: string, patch: ListingPatch) {
  return request<ChannelListing>(`/api/merchant/listings/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: patch,
  })
}

export function testListing(id: string) {
  return request<ChannelListing>(`/api/merchant/listings/${encodeURIComponent(id)}/test`, {
    method: "POST",
  })
}

export function deleteListing(id: string) {
  return request<{ id: string }>(`/api/merchant/listings/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
}

function channelPath(id: string, action?: string) {
  const base = `/api/merchant/channels/${encodeURIComponent(id)}`
  return action ? `${base}/${action}` : base
}

export type TimePriceTier = {
  label: string | null
  inputBps: number
  outputBps: number
}

export function timePriceTiers(
  model: BaseModelOption | undefined,
  mode: TimePriceMode,
): TimePriceTier[] {
  if (!model?.has_time_price) return [{ label: null, inputBps: 10_000, outputBps: 10_000 }]
  const low = {
    inputBps: model.time_low_input_bps ?? 10_000,
    outputBps: model.time_low_output_bps ?? 10_000,
  }
  const high = {
    inputBps: model.time_high_input_bps ?? 10_000,
    outputBps: model.time_high_output_bps ?? 10_000,
  }
  if (mode === "off_peak") return [{ label: t("全天闲时价"), ...low }]
  if (mode === "peak") return [{ label: t("全天峰价"), ...high }]
  return [
    { label: t("闲时"), ...low },
    { label: t("高峰"), ...high },
  ]
}

export function computeEffectiveAndNetMicros(
  baseMicros: number,
  multiplierBps: number,
  platformFeeBps: number,
  timeBps = 10_000,
): { userPriceMicros: number; netEarningMicros: number } {
  const userPriceMicros = Math.round((baseMicros * multiplierBps * timeBps) / 100_000_000)
  const feeMicros = Math.round((userPriceMicros * platformFeeBps) / 10_000)
  return {
    userPriceMicros,
    netEarningMicros: userPriceMicros - feeMicros,
  }
}

export function netMultiplierBps(multiplierBps: number, platformFeeBps: number): number {
  return Math.round((multiplierBps * (10_000 - platformFeeBps)) / 10_000)
}

export function parseValidMultiplierBps(input: string): number | null {
  const num = Number(input.trim())
  if (!input.trim() || !Number.isFinite(num)) return null
  const bps = Math.round(num * 1_000) * 10
  if (bps < MIN_MULTIPLIER_BPS || bps > MAX_MULTIPLIER_BPS) return null
  return bps
}

export function bpsToMultiplierInput(bps: number): string {
  const fixed = (bps / 10_000).toFixed(4).replace(/0+$/, "")
  const [whole, fraction = ""] = fixed.split(".")
  return `${whole}.${fraction.padEnd(2, "0")}`
}

export function formatCheckedAt(ms: number | null, now = Date.now()): string {
  if (ms === null) return t("未测速")
  const diffSeconds = Math.max(0, Math.round((now - ms) / 1000))
  if (diffSeconds < 60) return t("刚刚")
  const minutes = Math.floor(diffSeconds / 60)
  if (minutes < 60) return t("{{minutes}} 分钟前", { minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t("{{hours}} 小时前", { hours })
  return t("{{days}} 天前", { days: Math.floor(hours / 24) })
}

export function pickSuggestedUpstreams(models: DiscoveredModel[]): Map<string, string> {
  const picked = new Map<string, string>()
  for (const model of models) {
    const baseId = model.suggested_base_model_id
    if (!baseId) continue
    const current = picked.get(baseId)
    const isExact = model.upstream_model.toLowerCase().endsWith(baseId.toLowerCase())
    const currentExact = current?.toLowerCase().endsWith(baseId.toLowerCase()) ?? false
    if (!current || (isExact && !currentExact) || (!currentExact && model.upstream_model > current)) {
      picked.set(baseId, model.upstream_model)
    }
  }
  return picked
}
