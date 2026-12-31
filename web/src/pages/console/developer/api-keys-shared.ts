import { localized, t } from "@/lib/i18n"
import { GATEWAY_ORIGIN } from "@/lib/runtime-config"

export type ApiKeyStatus = "active" | "disabled" | "revoked"
export type KeyRoutingMode = "smart" | "merchants"
export type SmartRoutingPreset = "recommended" | "cheapest" | "cache" | "fastest" | "custom"
export type MerchantDispatchStrategy = "session_first" | "load_balance"

export type SmartRoutingConfig = {
  preset: SmartRoutingPreset
  min_multiplier: number | null
  max_multiplier: number | null
  min_cache_hit_pct: number | null
  min_success_rate_pct: number | null
  max_ttft_s: number | null
  session_cache_margin_pct: number | null
  session_success_margin_pct: number | null
}

export type MerchantBinding = {
  channel_id: string
  weight: number
}

export type MerchantRoutingConfig = {
  bindings: MerchantBinding[]
  dispatch_strategy: MerchantDispatchStrategy
  max_acceptable_multiplier: number | null
  auto_fallback: boolean
  fallback_min_multiplier: number | null
}

export type ApiKeyRouting = {
  mode: KeyRoutingMode
  smart: SmartRoutingConfig
  merchants: MerchantRoutingConfig
  max_image_price_micros: number | null
}

export type ApiKeyRecord = {
  id: string
  name: string
  key_prefix: string
  can_reveal: boolean
  monthly_limit_micros: number | null
  monthly_spent_micros: number
  monthly_requests: number
  allowed_models: string[] | null
  ip_whitelist: string[]
  ip_blacklist: string[]
  allow_balance_query: boolean
  routing: ApiKeyRouting
  status: ApiKeyStatus
  last_used_at_ms: number | null
  expires_at_ms: number | null
  created_at_ms: number
  updated_at_ms: number
}

export type ApiKeyDraft = {
  name: string
  monthly_limit_micros: number | null
  allowed_models: string[] | null
  ip_whitelist: string[]
  ip_blacklist: string[]
  allow_balance_query: boolean
  routing: ApiKeyRouting
  expires_at_ms: number | null
}

export type SelectableModelOption = {
  id: string
  display_name: string
  vendor: string
}

export type SnippetProtocol = "curl" | "openai" | "anthropic"

export const GATEWAY_BASE_URL = `${GATEWAY_ORIGIN}/v1`

export const SMART_PRESETS: Record<
  Exclude<SmartRoutingPreset, "custom">,
  { label: string; config: Omit<SmartRoutingConfig, "preset"> }
> = localized(() => ({
  recommended: {
    label: t("平台推荐"),
    config: {
      min_multiplier: 0.5,
      max_multiplier: 1.0,
      min_cache_hit_pct: 85,
      min_success_rate_pct: 98,
      max_ttft_s: null,
      session_cache_margin_pct: 20,
      session_success_margin_pct: 5,
    },
  },
  cheapest: {
    label: t("价格优先"),
    config: {
      min_multiplier: 0.1,
      max_multiplier: 0.78,
      min_cache_hit_pct: 75,
      min_success_rate_pct: 97,
      max_ttft_s: null,
      session_cache_margin_pct: 15,
      session_success_margin_pct: 5,
    },
  },
  cache: {
    label: t("缓存命中率优先"),
    config: {
      min_multiplier: 0.5,
      max_multiplier: 1.1,
      min_cache_hit_pct: 92,
      min_success_rate_pct: 98,
      max_ttft_s: null,
      session_cache_margin_pct: 10,
      session_success_margin_pct: 5,
    },
  },
  fastest: {
    label: t("低延迟优先"),
    config: {
      min_multiplier: 0.5,
      max_multiplier: 1.2,
      min_cache_hit_pct: 80,
      min_success_rate_pct: 99,
      max_ttft_s: 0.35,
      session_cache_margin_pct: 20,
      session_success_margin_pct: 3,
    },
  },
}))

export function createDefaultRouting(
  mode: KeyRoutingMode = "merchants",
  initialChannelIds: string[] = [],
): ApiKeyRouting {
  return {
    mode,
    smart: {
      preset: "recommended",
      ...SMART_PRESETS.recommended.config,
    },
    merchants: {
      bindings: initialChannelIds.map((channel_id) => ({ channel_id, weight: 1 })),
      dispatch_strategy: "session_first",
      max_acceptable_multiplier: 1.0,
      auto_fallback: false,
      fallback_min_multiplier: null,
    },
    max_image_price_micros: null,
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const MIN_MS = 60 * 1000

export function buildIntegrationSnippet(
  protocol: SnippetProtocol,
  apiKey: string,
  model = "YOUR_MODEL_ID",
): string {
  if (protocol === "curl") {
    return `curl ${GATEWAY_BASE_URL}/chat/completions \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${model}",
    "messages": [{"role": "user", "content": "Hello GoLLM"}]
  }'`
  }

  if (protocol === "openai") {
    return `from openai import OpenAI

client = OpenAI(
    base_url="${GATEWAY_BASE_URL}",
    api_key="${apiKey}",
)

resp = client.chat.completions.create(
    model="${model}",
    messages=[{"role": "user", "content": "Hello GoLLM"}],
)
print(resp.choices[0].message.content)`
  }

  return t("export ANTHROPIC_BASE_URL=\"{{GATEWAY_ORIGIN}}\"\nexport ANTHROPIC_API_KEY=\"{{apiKey}}\"\n\n# 启动 Claude Code 或直接调用 Anthropic SDK\nclaude", { GATEWAY_ORIGIN, apiKey })
}

export function formatRelativeTime(ms: number | null, nowMs = Date.now()): string {
  if (ms === null) return t("暂未使用")
  const diff = nowMs - ms
  if (diff < 60_000) return t("刚刚")
  if (diff < HOUR_MS) return t("{{minutes}} 分钟前", { minutes: Math.floor(diff / MIN_MS) })
  if (diff < DAY_MS) return t("{{hours}} 小时前", { hours: Math.floor(diff / HOUR_MS) })
  const days = Math.floor(diff / DAY_MS)
  if (days < 30) return t("{{days}} 天前", { days })
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function formatExpiryDate(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function toDateInputValue(ms: number): string {
  return formatExpiryDate(ms)
}

export function fromDateInputValueEndOfDay(dateStr: string): number | null {
  if (!dateStr) return null
  const [y, m, d] = dateStr.split("-").map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime()
}

const IPV4_PART = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/

function isValidIpv4(ip: string): boolean {
  const parts = ip.split(".")
  return parts.length === 4 && parts.every((part) => IPV4_PART.test(part))
}

function isValidIpv6(ip: string): boolean {
  if (!ip || ip.includes(":::")) return false
  const doubleColons = ip.split("::")
  if (doubleColons.length > 2) return false
  const isHexGroup = (g: string) => /^[0-9a-fA-F]{1,4}$/.test(g)
  if (doubleColons.length === 1) {
    const groups = ip.split(":")
    return groups.length === 8 && groups.every(isHexGroup)
  }
  const left = doubleColons[0] ? doubleColons[0].split(":") : []
  const right = doubleColons[1] ? doubleColons[1].split(":") : []
  return left.length + right.length < 8 && left.every(isHexGroup) && right.every(isHexGroup)
}

export function isValidIpRule(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  const slashIdx = trimmed.indexOf("/")
  if (slashIdx === -1) {
    return isValidIpv4(trimmed) || isValidIpv6(trimmed)
  }
  const ip = trimmed.slice(0, slashIdx)
  const prefixStr = trimmed.slice(slashIdx + 1)
  if (!/^\d+$/.test(prefixStr)) return false
  const prefix = Number(prefixStr)
  if (isValidIpv4(ip)) return prefix >= 0 && prefix <= 32
  if (isValidIpv6(ip)) return prefix >= 0 && prefix <= 128
  return false
}

export function parseIpRulesInput(raw: string): { entries: string[]; invalid: string[] } {
  const tokens = raw
    .split(/[\s,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean)
  const entries: string[] = []
  const seen = new Set<string>()
  const invalid: string[] = []
  for (const token of tokens) {
    if (!isValidIpRule(token)) {
      invalid.push(token)
      continue
    }
    const key = token.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      entries.push(token)
    }
  }
  return { entries, invalid }
}
