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
  merchant_id: string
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
}

export type ApiKeyRecord = {
  id: string
  name: string
  key_prefix: string
  monthly_limit_micros: number | null
  monthly_spent_micros: number
  monthly_requests: number
  allowed_models: string[] | null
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

export const GATEWAY_BASE_URL = "https://api.nexai.io/v1"

export const SMART_PRESETS: Record<
  Exclude<SmartRoutingPreset, "custom">,
  { label: string; config: Omit<SmartRoutingConfig, "preset"> }
> = {
  recommended: {
    label: "平台推荐",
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
    label: "价格优先",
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
    label: "缓存命中率优先",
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
    label: "低延迟优先",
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
}

export function createDefaultRouting(
  mode: KeyRoutingMode = "merchants",
  initialMerchantIds: string[] = [],
): ApiKeyRouting {
  return {
    mode,
    smart: {
      preset: "recommended",
      ...SMART_PRESETS.recommended.config,
    },
    merchants: {
      bindings: initialMerchantIds.map((merchant_id) => ({ merchant_id, weight: 1 })),
      dispatch_strategy: "session_first",
      max_acceptable_multiplier: 1.0,
      auto_fallback: false,
      fallback_min_multiplier: null,
    },
  }
}

export const SAMPLE_MODELS: SelectableModelOption[] = [
  { id: "claude-sonnet-4-5", display_name: "Claude Sonnet 4.5", vendor: "Anthropic" },
  { id: "gpt-4.1", display_name: "GPT-4.1", vendor: "OpenAI" },
  { id: "gpt-4o", display_name: "GPT-4o", vendor: "OpenAI" },
  { id: "o3-mini", display_name: "o3-mini", vendor: "OpenAI" },
  { id: "gemini-2.5-pro", display_name: "Gemini 2.5 Pro", vendor: "Google" },
  { id: "deepseek-reasoner", display_name: "DeepSeek R1", vendor: "DeepSeek" },
  { id: "deepseek-chat", display_name: "DeepSeek V3", vendor: "DeepSeek" },
  { id: "qwen-max", display_name: "Qwen Max", vendor: "Qwen" },
]

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000
const MIN_MS = 60 * 1000

export function createInitialApiKeys(nowMs = Date.now()): ApiKeyRecord[] {
  return [
    {
      id: "ak-prod-01",
      name: "生产环境主力 Key",
      key_prefix: "nx-live-8a9f",
      monthly_limit_micros: 200_000_000,
      monthly_spent_micros: 42_850_000,
      monthly_requests: 12_480,
      allowed_models: null,
      allow_balance_query: true,
      routing: createDefaultRouting("smart"),
      status: "active",
      last_used_at_ms: nowMs - 8 * MIN_MS,
      expires_at_ms: null,
      created_at_ms: nowMs - 45 * DAY_MS,
      updated_at_ms: nowMs - 2 * DAY_MS,
    },
    {
      id: "ak-cli-02",
      name: "Claude Code CLI",
      key_prefix: "nx-live-3c7d",
      monthly_limit_micros: 25_000_000,
      monthly_spent_micros: 21_500_000,
      monthly_requests: 4_312,
      allowed_models: ["claude-sonnet-4-5", "gpt-4.1"],
      allow_balance_query: true,
      routing: {
        mode: "merchants",
        smart: { preset: "recommended", ...SMART_PRESETS.recommended.config },
        merchants: {
          bindings: [
            { merchant_id: "m-fast-cloud", weight: 1 },
            { merchant_id: "m-harbor-node", weight: 1 },
          ],
          dispatch_strategy: "session_first",
          max_acceptable_multiplier: 1.0,
          auto_fallback: true,
          fallback_min_multiplier: null,
        },
      },
      status: "active",
      last_used_at_ms: nowMs - 2 * HOUR_MS,
      expires_at_ms: nowMs + 5 * DAY_MS,
      created_at_ms: nowMs - 25 * DAY_MS,
      updated_at_ms: nowMs - 5 * DAY_MS,
    },
    {
      id: "ak-dev-03",
      name: "本地调试脚本",
      key_prefix: "nx-live-91e2",
      monthly_limit_micros: null,
      monthly_spent_micros: 3_450_000,
      monthly_requests: 1_628,
      allowed_models: ["deepseek-chat", "gpt-4o"],
      allow_balance_query: false,
      routing: {
        mode: "merchants",
        smart: { preset: "cheapest", ...SMART_PRESETS.cheapest.config },
        merchants: {
          bindings: [
            { merchant_id: "m-whale-grid", weight: 2 },
            { merchant_id: "m-fast-cloud", weight: 1 },
          ],
          dispatch_strategy: "load_balance",
          max_acceptable_multiplier: 0.9,
          auto_fallback: false,
          fallback_min_multiplier: null,
        },
      },
      status: "disabled",
      last_used_at_ms: nowMs - 6 * DAY_MS,
      expires_at_ms: null,
      created_at_ms: nowMs - 18 * DAY_MS,
      updated_at_ms: nowMs - 3 * DAY_MS,
    },
    {
      id: "ak-ci-04",
      name: "旧版 CI 流水线 Key",
      key_prefix: "nx-live-04b1",
      monthly_limit_micros: 100_000_000,
      monthly_spent_micros: 64_200_000,
      monthly_requests: 8_940,
      allowed_models: ["gpt-4o", "claude-sonnet-4-5"],
      allow_balance_query: false,
      routing: {
        mode: "smart",
        smart: { preset: "cache", ...SMART_PRESETS.cache.config },
        merchants: {
          bindings: [],
          dispatch_strategy: "session_first",
          max_acceptable_multiplier: 1.0,
          auto_fallback: false,
          fallback_min_multiplier: null,
        },
      },
      status: "revoked",
      last_used_at_ms: nowMs - 21 * DAY_MS,
      expires_at_ms: null,
      created_at_ms: nowMs - 72 * DAY_MS,
      updated_at_ms: nowMs - 20 * DAY_MS,
    },
  ]
}

const KEY_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"

export function generateMockApiKey(): { plaintext: string; keyPrefix: string } {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  let token = ""
  for (const b of bytes) {
    token += KEY_ALPHABET[b % KEY_ALPHABET.length]
  }
  const plaintext = `nx-live-${token}`
  return {
    plaintext,
    keyPrefix: plaintext.slice(0, 12),
  }
}

export function buildIntegrationSnippet(protocol: SnippetProtocol, apiKey: string): string {
  if (protocol === "curl") {
    return `curl ${GATEWAY_BASE_URL}/chat/completions \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "claude-sonnet-4-5",
    "messages": [{"role": "user", "content": "Hello NexAI"}]
  }'`
  }

  if (protocol === "openai") {
    return `from openai import OpenAI

client = OpenAI(
    base_url="${GATEWAY_BASE_URL}",
    api_key="${apiKey}",
)

resp = client.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "Hello NexAI"}],
)
print(resp.choices[0].message.content)`
  }

  return `export ANTHROPIC_BASE_URL="https://api.nexai.io"
export ANTHROPIC_API_KEY="${apiKey}"

# 启动 Claude Code 或直接调用 Anthropic SDK
claude`
}

export function formatRelativeTime(ms: number | null, nowMs = Date.now()): string {
  if (ms === null) return "暂未使用"
  const diff = nowMs - ms
  if (diff < 60_000) return "刚刚"
  if (diff < HOUR_MS) return `${Math.floor(diff / MIN_MS)} 分钟前`
  if (diff < DAY_MS) return `${Math.floor(diff / HOUR_MS)} 小时前`
  const days = Math.floor(diff / DAY_MS)
  if (days < 30) return `${days} 天前`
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
