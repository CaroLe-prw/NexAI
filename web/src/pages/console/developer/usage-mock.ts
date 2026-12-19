export type UsageProtocol = "anthropic" | "openai" | "gemini"

export type UsageLogRecord = {
  id: number
  request_id: string
  api_key_id: string
  api_key_name: string
  api_key_prefix: string
  merchant_name: string
  merchant_slug: string
  channel_label: string
  base_model_id: string
  vendor: string
  protocol: UsageProtocol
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
  /** 标准基础单价快照（每百万 tokens micros），用于前端透明展示五类 Token 计费拆解与缓存节省 */
  base_input_price_micros: number
  base_output_price_micros: number
  cache_read_price_micros: number
  cache_write_5m_price_micros: number
  cache_write_1h_price_micros: number
  cost_micros: number
  status_code: number
  error_message: string | null
  ttft_ms: number | null
  latency_ms: number | null
  client_ip: string
  created_at_ms: number
}

export const PROTOCOL_LABELS: Record<UsageProtocol, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  gemini: "Gemini",
}

export function statusBadgeVariant(
  code: number,
): "success" | "warning" | "destructive" | "secondary" {
  if (code >= 200 && code < 300) return "success"
  if (code === 429) return "warning"
  if (code >= 400) return "destructive"
  return "secondary"
}

export function totalInputTokens(log: UsageLogRecord): number {
  return (
    log.prompt_tokens +
    log.cache_read_tokens +
    log.cache_write_5m_tokens +
    log.cache_write_1h_tokens
  )
}

export function totalTokens(log: UsageLogRecord): number {
  return totalInputTokens(log) + log.completion_tokens
}

export function cacheHitRatePct(log: UsageLogRecord): number | null {
  const input = totalInputTokens(log)
  if (input === 0) return null
  return (log.cache_read_tokens / input) * 100
}

export function combinedFactor(log: UsageLogRecord): number {
  return (
    (log.multiplier_bps / 10_000) *
    (log.long_context_multiplier_bps / 10_000) *
    (log.time_price_multiplier_bps / 10_000)
  )
}

export function calculateLogBreakdown(log: UsageLogRecord) {
  const factor = combinedFactor(log)
  const calc = (tokens: number, pricePerMillionMicros: number) =>
    Math.round((tokens / 1_000_000) * pricePerMillionMicros * factor)

  const promptCost = calc(log.prompt_tokens, log.base_input_price_micros)
  const cacheReadCost = calc(log.cache_read_tokens, log.cache_read_price_micros)
  const cacheWrite5mCost = calc(log.cache_write_5m_tokens, log.cache_write_5m_price_micros)
  const cacheWrite1hCost = calc(log.cache_write_1h_tokens, log.cache_write_1h_price_micros)
  const completionCost = calc(log.completion_tokens, log.base_output_price_micros)

  const uncachedEquivalentForReads = calc(log.cache_read_tokens, log.base_input_price_micros)
  const cacheSavedMicros = Math.max(0, uncachedEquivalentForReads - cacheReadCost)

  return {
    factor,
    promptCost,
    cacheReadCost,
    cacheWrite5mCost,
    cacheWrite1hCost,
    completionCost,
    cacheSavedMicros,
  }
}

export function formatMicroUsdSmart(micros: number): string {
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

export function formatTimestampSeconds(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function estimateOutputTps(log: UsageLogRecord): number | null {
  if (log.completion_tokens <= 0 || log.latency_ms === null) return null
  const genMs = log.ttft_ms !== null ? Math.max(50, log.latency_ms - log.ttft_ms) : Math.max(50, log.latency_ms)
  return log.completion_tokens / (genMs / 1000)
}

function buildLog(
  raw: Omit<UsageLogRecord, "cost_micros"> & { cost_micros?: number },
): UsageLogRecord {
  const placeholder: UsageLogRecord = { ...raw, cost_micros: 0 }
  if (raw.status_code >= 400) {
    return { ...placeholder, cost_micros: raw.cost_micros ?? 0 }
  }
  const b = calculateLogBreakdown(placeholder)
  const computed =
    b.promptCost + b.cacheReadCost + b.cacheWrite5mCost + b.cacheWrite1hCost + b.completionCost
  return { ...placeholder, cost_micros: raw.cost_micros ?? computed }
}

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export function createInitialUsageLogs(nowMs = Date.now()): UsageLogRecord[] {
  return [
    buildLog({
      id: 88219,
      request_id: "req_01JFL6P2X9A4W8M1",
      api_key_id: "key-prod-cc",
      api_key_name: "Claude Code 主力开发",
      api_key_prefix: "nx-live-9a3f",
      merchant_name: "Aurora 算力节点",
      merchant_slug: "S001",
      channel_label: "官方直连",
      base_model_id: "claude-sonnet-4-5",
      vendor: "Anthropic",
      protocol: "anthropic",
      stream: true,
      prompt_tokens: 1_820,
      completion_tokens: 1_460,
      cache_read_tokens: 48_600,
      cache_write_5m_tokens: 3_200,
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
      status_code: 200,
      error_message: null,
      ttft_ms: 412,
      latency_ms: 14_820,
      client_ip: "203.0.113.18",
      created_at_ms: nowMs - 4 * MIN,
    }),
    buildLog({
      id: 88218,
      request_id: "req_01JFL6K8D2N7R3C4",
      api_key_id: "key-prod-cc",
      api_key_name: "Claude Code 主力开发",
      api_key_prefix: "nx-live-9a3f",
      merchant_name: "Aurora 算力节点",
      merchant_slug: "S001",
      channel_label: "官方直连",
      base_model_id: "claude-opus-4-6",
      vendor: "Anthropic",
      protocol: "anthropic",
      stream: true,
      prompt_tokens: 4_250,
      completion_tokens: 2_380,
      cache_read_tokens: 215_000,
      cache_write_5m_tokens: 0,
      cache_write_1h_tokens: 8_400,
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
      status_code: 200,
      error_message: null,
      ttft_ms: 890,
      latency_ms: 36_450,
      client_ip: "203.0.113.18",
      created_at_ms: nowMs - 19 * MIN,
    }),
    buildLog({
      id: 88217,
      request_id: "req_01JFL6C0V5B1Q9T7",
      api_key_id: "key-backend-svc",
      api_key_name: "后端智能客服网关",
      api_key_prefix: "nx-live-4c8d",
      merchant_name: "Vertex 官方直连",
      merchant_slug: "S002",
      channel_label: "企业高速",
      base_model_id: "gpt-5.2",
      vendor: "OpenAI",
      protocol: "openai",
      stream: true,
      prompt_tokens: 3_640,
      completion_tokens: 820,
      cache_read_tokens: 14_200,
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
      status_code: 200,
      error_message: null,
      ttft_ms: 285,
      latency_ms: 7_940,
      client_ip: "10.24.8.15",
      created_at_ms: nowMs - 42 * MIN,
    }),
    buildLog({
      id: 88216,
      request_id: "req_01JFL5Z9M4K2P6H2",
      api_key_id: "key-backend-svc",
      api_key_name: "后端智能客服网关",
      api_key_prefix: "nx-live-4c8d",
      merchant_name: "Nimbus Cloud",
      merchant_slug: "S004",
      channel_label: "低价经济",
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
      status_code: 429,
      error_message:
        "upstream rate_limit_exceeded: 渠道 S004 RPM 触发上游限流，重试 1 次后仍返回 429（已触发自动降权）",
      ttft_ms: null,
      latency_ms: 1_240,
      client_ip: "10.24.8.15",
      created_at_ms: nowMs - 1 * HOUR - 12 * MIN,
    }),
    buildLog({
      id: 88215,
      request_id: "req_01JFL4R3H7J9L5N8",
      api_key_id: "key-eval-batch",
      api_key_name: "夜间离线评测脚本",
      api_key_prefix: "nx-live-7e1b",
      merchant_name: "Vertex 官方直连",
      merchant_slug: "S002",
      channel_label: "Google Cloud",
      base_model_id: "gemini-2.5-pro",
      vendor: "Google",
      protocol: "gemini",
      stream: false,
      prompt_tokens: 18_400,
      completion_tokens: 3_120,
      cache_read_tokens: 62_000,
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
      status_code: 200,
      error_message: null,
      ttft_ms: 620,
      latency_ms: 19_640,
      client_ip: "198.51.100.44",
      created_at_ms: nowMs - 8 * HOUR,
    }),
    buildLog({
      id: 88214,
      request_id: "req_01JFL3A1W6E3U2Y5",
      api_key_id: "key-prod-cc",
      api_key_name: "Claude Code 主力开发",
      api_key_prefix: "nx-live-9a3f",
      merchant_name: "Aurora 算力节点",
      merchant_slug: "S001",
      channel_label: "官方直连",
      base_model_id: "claude-sonnet-4-5",
      vendor: "Anthropic",
      protocol: "anthropic",
      stream: true,
      prompt_tokens: 2_910,
      completion_tokens: 940,
      cache_read_tokens: 82_400,
      cache_write_5m_tokens: 1_850,
      cache_write_1h_tokens: 0,
      multiplier_bps: 7_800,
      long_context: false,
      long_context_multiplier_bps: 10_000,
      time_price_label: "夜间闲时 0.85x",
      time_price_multiplier_bps: 8_500,
      base_input_price_micros: 3_000_000,
      base_output_price_micros: 15_000_000,
      cache_read_price_micros: 300_000,
      cache_write_5m_price_micros: 3_750_000,
      cache_write_1h_price_micros: 6_000_000,
      status_code: 200,
      error_message: null,
      ttft_ms: 368,
      latency_ms: 9_850,
      client_ip: "203.0.113.18",
      created_at_ms: nowMs - 11 * HOUR,
    }),
    buildLog({
      id: 88213,
      request_id: "req_01JFK9T4D9N5K2X0",
      api_key_id: "key-eval-batch",
      api_key_name: "夜间离线评测脚本",
      api_key_prefix: "nx-live-7e1b",
      merchant_name: "Nimbus Cloud",
      merchant_slug: "S004",
      channel_label: "低价经济",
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
      status_code: 502,
      error_message:
        "bad_gateway: 上游连接在首字节前重置 (connection reset by peer)，未产生计费扣款",
      ttft_ms: null,
      latency_ms: 5_012,
      client_ip: "198.51.100.44",
      created_at_ms: nowMs - 2 * DAY,
    }),
    buildLog({
      id: 88212,
      request_id: "req_01JFK2B8P1Q4Z7V9",
      api_key_id: "key-backend-svc",
      api_key_name: "后端智能客服网关",
      api_key_prefix: "nx-live-4c8d",
      merchant_name: "Vertex 官方直连",
      merchant_slug: "S002",
      channel_label: "企业高速",
      base_model_id: "gpt-5.2",
      vendor: "OpenAI",
      protocol: "openai",
      stream: false,
      prompt_tokens: 6_120,
      completion_tokens: 1_540,
      cache_read_tokens: 28_900,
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
      status_code: 200,
      error_message: null,
      ttft_ms: 310,
      latency_ms: 11_420,
      client_ip: "10.24.8.15",
      created_at_ms: nowMs - 4 * DAY,
    }),
    buildLog({
      id: 88211,
      request_id: "req_01JF9X8P0T2D5B6M",
      api_key_id: "key-prod-cc",
      api_key_name: "Claude Code 主力开发",
      api_key_prefix: "nx-live-9a3f",
      merchant_name: "—",
      merchant_slug: "",
      channel_label: "网关鉴权拦截",
      base_model_id: "claude-opus-4-6",
      vendor: "Anthropic",
      protocol: "anthropic",
      stream: true,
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
      base_input_price_micros: 15_000_000,
      base_output_price_micros: 75_000_000,
      cache_read_price_micros: 1_500_000,
      cache_write_5m_price_micros: 18_750_000,
      cache_write_1h_price_micros: 30_000_000,
      status_code: 403,
      error_message:
        "ip_not_allowed: 来源 IP 198.51.100.99 不在该 API Key 配置的 IP 白名单范围内，请求已拦截",
      ttft_ms: null,
      latency_ms: 6,
      client_ip: "198.51.100.99",
      created_at_ms: nowMs - 9 * DAY,
    }),
  ]
}
