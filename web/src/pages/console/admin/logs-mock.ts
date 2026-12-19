export type GlobalUsageProtocol = "anthropic" | "openai" | "gemini"

export type AdminUsageLogRecord = {
  id: number
  request_id: string
  user_id: string
  user_email: string
  api_key_prefix: string
  merchant_id: string | null
  merchant_name: string
  merchant_slug: string
  channel_label: string
  listing_id: string | null
  base_model_id: string
  vendor: string
  protocol: GlobalUsageProtocol
  stream: boolean
  prompt_tokens: number
  completion_tokens: number
  cache_read_tokens: number
  cache_write_5m_tokens: number
  cache_write_1h_tokens: number
  multiplier_bps: number
  long_context: boolean
  long_context_multiplier_bps: number
  time_price_label: string | null
  time_price_multiplier_bps: number
  base_input_price_micros: number
  base_output_price_micros: number
  cache_read_price_micros: number
  cache_write_5m_price_micros: number
  cache_write_1h_price_micros: number
  merchant_fee_bps: number
  cost_micros: number
  merchant_earning_micros: number
  platform_fee_micros: number
  status_code: number
  error_message: string | null
  ttft_ms: number | null
  latency_ms: number | null
  client_ip: string
  created_at_ms: number
}

export const GLOBAL_PROTOCOL_LABELS: Record<GlobalUsageProtocol, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  gemini: "Gemini",
}

export function globalStatusBadgeVariant(
  code: number,
): "success" | "warning" | "destructive" | "secondary" {
  if (code >= 200 && code < 300) return "success"
  if (code === 429) return "warning"
  if (code >= 400) return "destructive"
  return "secondary"
}

export function totalInputTokensGlobal(log: AdminUsageLogRecord): number {
  return (
    log.prompt_tokens +
    log.cache_read_tokens +
    log.cache_write_5m_tokens +
    log.cache_write_1h_tokens
  )
}

export function combinedFactorGlobal(log: AdminUsageLogRecord): number {
  return (
    (log.multiplier_bps / 10_000) *
    (log.long_context_multiplier_bps / 10_000) *
    (log.time_price_multiplier_bps / 10_000)
  )
}

export function calculateAdminBreakdown(log: AdminUsageLogRecord) {
  const factor = combinedFactorGlobal(log)
  const calc = (tokens: number, pricePerMillionMicros: number) =>
    Math.round((tokens / 1_000_000) * pricePerMillionMicros * factor)

  const promptCost = calc(log.prompt_tokens, log.base_input_price_micros)
  const cacheReadCost = calc(log.cache_read_tokens, log.cache_read_price_micros)
  const cacheWrite5mCost = calc(log.cache_write_5m_tokens, log.cache_write_5m_price_micros)
  const cacheWrite1hCost = calc(log.cache_write_1h_tokens, log.cache_write_1h_price_micros)
  const completionCost = calc(log.completion_tokens, log.base_output_price_micros)

  return {
    factor,
    promptCost,
    cacheReadCost,
    cacheWrite5mCost,
    cacheWrite1hCost,
    completionCost,
  }
}

export function formatMicroUsdPrecise(micros: number): string {
  const usd = micros / 1_000_000
  if (micros === 0) return "$0.00"
  if (Math.abs(usd) < 0.01) {
    return `$${usd.toLocaleString("en-US", {
      minimumFractionDigits: 4,
      maximumFractionDigits: 5,
    })}`
  }
  return `$${usd.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  })}`
}

export function formatTimeSec(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function estimateGlobalTps(log: AdminUsageLogRecord): number | null {
  if (log.completion_tokens <= 0 || log.latency_ms === null) return null
  const genMs =
    log.ttft_ms !== null
      ? Math.max(50, log.latency_ms - log.ttft_ms)
      : Math.max(50, log.latency_ms)
  return log.completion_tokens / (genMs / 1000)
}

function buildGlobalLog(
  raw: Omit<
    AdminUsageLogRecord,
    "cost_micros" | "merchant_earning_micros" | "platform_fee_micros"
  >,
): AdminUsageLogRecord {
  const base: AdminUsageLogRecord = {
    ...raw,
    cost_micros: 0,
    merchant_earning_micros: 0,
    platform_fee_micros: 0,
  }
  if (raw.status_code >= 400) return base
  const b = calculateAdminBreakdown(base)
  const cost =
    b.promptCost + b.cacheReadCost + b.cacheWrite5mCost + b.cacheWrite1hCost + b.completionCost
  const platformFee = Math.round((cost * raw.merchant_fee_bps) / 10_000)
  const merchantEarning = cost - platformFee
  return {
    ...base,
    cost_micros: cost,
    merchant_earning_micros: merchantEarning,
    platform_fee_micros: platformFee,
  }
}

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export function createInitialAdminLogs(nowMs = Date.now()): AdminUsageLogRecord[] {
  return [
    buildGlobalLog({
      id: 940218,
      request_id: "req_01JFL9X2A8M7Q1K4",
      user_id: "u-004",
      user_email: "kai.zhang@indiecraft.app",
      api_key_prefix: "nx-live-5d1a",
      merchant_id: "m-001",
      merchant_name: "Aurora 算力节点",
      merchant_slug: "S001",
      channel_label: "官方直连",
      listing_id: "lst-s001-opus46",
      base_model_id: "claude-opus-4-6",
      vendor: "Anthropic",
      protocol: "anthropic",
      stream: true,
      prompt_tokens: 5_100,
      completion_tokens: 2_640,
      cache_read_tokens: 218_000,
      cache_write_5m_tokens: 0,
      cache_write_1h_tokens: 9_600,
      multiplier_bps: 8_500,
      long_context: true,
      long_context_multiplier_bps: 20_000,
      time_price_label: null,
      time_price_multiplier_bps: 10_000,
      base_input_price_micros: 15_000_000,
      base_output_price_micros: 75_000_000,
      cache_read_price_micros: 1_500_000,
      cache_write_5m_price_micros: 18_750_000,
      cache_write_1h_price_micros: 30_000_000,
      merchant_fee_bps: 500,
      status_code: 200,
      error_message: null,
      ttft_ms: 820,
      latency_ms: 34_210,
      client_ip: "203.0.113.42",
      created_at_ms: nowMs - 3 * MIN,
    }),
    buildGlobalLog({
      id: 940217,
      request_id: "req_01JFL9V0Z3C2P8N1",
      user_id: "u-002",
      user_email: "lin.chen@aurora-ai.dev",
      api_key_prefix: "nx-live-9a3f",
      merchant_id: "m-001",
      merchant_name: "Aurora 算力节点",
      merchant_slug: "S001",
      channel_label: "官方直连",
      listing_id: "lst-s001-sonnet45",
      base_model_id: "claude-sonnet-4-5",
      vendor: "Anthropic",
      protocol: "anthropic",
      stream: true,
      prompt_tokens: 2_480,
      completion_tokens: 1_720,
      cache_read_tokens: 64_200,
      cache_write_5m_tokens: 4_100,
      cache_write_1h_tokens: 0,
      multiplier_bps: 7_800,
      long_context: false,
      long_context_multiplier_bps: 10_000,
      time_price_label: null,
      time_price_multiplier_bps: 10_000,
      base_input_price_micros: 3_000_000,
      base_output_price_micros: 15_000_000,
      cache_read_price_micros: 300_000,
      cache_write_5m_price_micros: 3_750_000,
      cache_write_1h_price_micros: 6_000_000,
      merchant_fee_bps: 500,
      status_code: 200,
      error_message: null,
      ttft_ms: 392,
      latency_ms: 15_480,
      client_ip: "203.0.113.18",
      created_at_ms: nowMs - 9 * MIN,
    }),
    buildGlobalLog({
      id: 940216,
      request_id: "req_01JFL9T4D9N5K2H8",
      user_id: "u-005",
      user_email: "mia.wu@deepflow.io",
      api_key_prefix: "nx-live-2b7c",
      merchant_id: "m-002",
      merchant_name: "Vertex 官方直连",
      merchant_slug: "S002",
      channel_label: "企业高速",
      listing_id: "lst-s002-gpt52",
      base_model_id: "gpt-5.2",
      vendor: "OpenAI",
      protocol: "openai",
      stream: true,
      prompt_tokens: 8_940,
      completion_tokens: 2_180,
      cache_read_tokens: 34_500,
      cache_write_5m_tokens: 0,
      cache_write_1h_tokens: 0,
      multiplier_bps: 7_200,
      long_context: false,
      long_context_multiplier_bps: 10_000,
      time_price_label: null,
      time_price_multiplier_bps: 10_000,
      base_input_price_micros: 2_500_000,
      base_output_price_micros: 10_000_000,
      cache_read_price_micros: 625_000,
      cache_write_5m_price_micros: 0,
      cache_write_1h_price_micros: 0,
      merchant_fee_bps: 450,
      status_code: 200,
      error_message: null,
      ttft_ms: 264,
      latency_ms: 12_910,
      client_ip: "198.51.100.21",
      created_at_ms: nowMs - 26 * MIN,
    }),
    buildGlobalLog({
      id: 940215,
      request_id: "req_01JFL9P1W7E3U5B9",
      user_id: "u-005",
      user_email: "mia.wu@deepflow.io",
      api_key_prefix: "nx-live-2b7c",
      merchant_id: "m-003",
      merchant_name: "Nimbus Cloud",
      merchant_slug: "S004",
      channel_label: "低价经济",
      listing_id: "lst-s004-gpt52",
      base_model_id: "gpt-5.2",
      vendor: "OpenAI",
      protocol: "openai",
      stream: true,
      prompt_tokens: 0,
      completion_tokens: 0,
      cache_read_tokens: 0,
      cache_write_5m_tokens: 0,
      cache_write_1h_tokens: 0,
      multiplier_bps: 6_500,
      long_context: false,
      long_context_multiplier_bps: 10_000,
      time_price_label: null,
      time_price_multiplier_bps: 10_000,
      base_input_price_micros: 2_500_000,
      base_output_price_micros: 10_000_000,
      cache_read_price_micros: 625_000,
      cache_write_5m_price_micros: 0,
      cache_write_1h_price_micros: 0,
      merchant_fee_bps: 600,
      status_code: 429,
      error_message:
        "upstream rate_limit_exceeded: 渠道 S004 触发上游 RPM 限流，返回 429（网关已自动降权）",
      ttft_ms: null,
      latency_ms: 1_180,
      client_ip: "198.51.100.21",
      created_at_ms: nowMs - 48 * MIN,
    }),
    buildGlobalLog({
      id: 940214,
      request_id: "req_01JFL8M6R2J8L0V3",
      user_id: "u-003",
      user_email: "ops@vertex-cloud.net",
      api_key_prefix: "nx-live-7e1b",
      merchant_id: "m-002",
      merchant_name: "Vertex 官方直连",
      merchant_slug: "S002",
      channel_label: "Google Cloud",
      listing_id: "lst-s002-gemini25",
      base_model_id: "gemini-2.5-pro",
      vendor: "Google",
      protocol: "gemini",
      stream: false,
      prompt_tokens: 24_600,
      completion_tokens: 4_180,
      cache_read_tokens: 85_000,
      cache_write_5m_tokens: 0,
      cache_write_1h_tokens: 0,
      multiplier_bps: 8_000,
      long_context: false,
      long_context_multiplier_bps: 10_000,
      time_price_label: "夜间闲时 0.80x",
      time_price_multiplier_bps: 8_000,
      base_input_price_micros: 1_250_000,
      base_output_price_micros: 10_000_000,
      cache_read_price_micros: 312_500,
      cache_write_5m_price_micros: 0,
      cache_write_1h_price_micros: 0,
      merchant_fee_bps: 450,
      status_code: 200,
      error_message: null,
      ttft_ms: 580,
      latency_ms: 21_340,
      client_ip: "10.24.8.15",
      created_at_ms: nowMs - 6 * HOUR,
    }),
    buildGlobalLog({
      id: 940213,
      request_id: "req_01JFL6H9C4T1Y7W2",
      user_id: "u-004",
      user_email: "kai.zhang@indiecraft.app",
      api_key_prefix: "nx-live-5d1a",
      merchant_id: "m-003",
      merchant_name: "Nimbus Cloud",
      merchant_slug: "S004",
      channel_label: "低价经济",
      listing_id: "lst-s004-sonnet45",
      base_model_id: "claude-sonnet-4-5",
      vendor: "Anthropic",
      protocol: "anthropic",
      stream: true,
      prompt_tokens: 0,
      completion_tokens: 0,
      cache_read_tokens: 0,
      cache_write_5m_tokens: 0,
      cache_write_1h_tokens: 0,
      multiplier_bps: 6_800,
      long_context: false,
      long_context_multiplier_bps: 10_000,
      time_price_label: null,
      time_price_multiplier_bps: 10_000,
      base_input_price_micros: 3_000_000,
      base_output_price_micros: 15_000_000,
      cache_read_price_micros: 300_000,
      cache_write_5m_price_micros: 3_750_000,
      cache_write_1h_price_micros: 6_000_000,
      merchant_fee_bps: 600,
      status_code: 502,
      error_message: "bad_gateway: 上游 TLS 握手超时（3000ms），触发渠道健康计数 +1",
      ttft_ms: null,
      latency_ms: 3_018,
      client_ip: "203.0.113.42",
      created_at_ms: nowMs - 14 * HOUR,
    }),
    buildGlobalLog({
      id: 940212,
      request_id: "req_01JFK7A3Q8P5D9M0",
      user_id: "u-006",
      user_email: "abuse.bot99@temp-mail.xyz",
      api_key_prefix: "nx-live-0f9e",
      merchant_id: null,
      merchant_name: "—",
      merchant_slug: "",
      channel_label: "网关鉴权拦截",
      listing_id: null,
      base_model_id: "gpt-5.2",
      vendor: "OpenAI",
      protocol: "openai",
      stream: false,
      prompt_tokens: 0,
      completion_tokens: 0,
      cache_read_tokens: 0,
      cache_write_5m_tokens: 0,
      cache_write_1h_tokens: 0,
      multiplier_bps: 10_000,
      long_context: false,
      long_context_multiplier_bps: 10_000,
      time_price_label: null,
      time_price_multiplier_bps: 10_000,
      base_input_price_micros: 2_500_000,
      base_output_price_micros: 10_000_000,
      cache_read_price_micros: 625_000,
      cache_write_5m_price_micros: 0,
      cache_write_1h_price_micros: 0,
      merchant_fee_bps: 0,
      status_code: 403,
      error_message: "account_disabled: 所属开发者账号已被管理员禁用，请求在网关入口被拒绝",
      ttft_ms: null,
      latency_ms: 4,
      client_ip: "45.83.220.11",
      created_at_ms: nowMs - 2 * DAY,
    }),
  ]
}
