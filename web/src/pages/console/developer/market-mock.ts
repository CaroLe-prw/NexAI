import type { ChannelProtocol } from "@/lib/channels"
import type { TagCategory } from "@/lib/model-tags"

export type MarketHealthStatus = "healthy" | "fluctuating" | "degraded"
export type MarketTimeWindowKey = "2h" | "6h" | "12h" | "24h" | "7d"
export type TimelineSlotState = "ok" | "warn" | "err"

export type MarketTag = {
  id: string
  name: string
  category: TagCategory
}

export type MarketStandardModel = {
  id: string
  display_name: string
  vendor: string
  context_length: number
  input_price_micros: number
  output_price_micros: number
  cache_read_price_micros: number | null
  tag_ids: string[]
}

export type MarketMerchantListing = {
  id: string
  base_model_id: string
  channel_name: string
  tier_vendor: string
  tier_name: string
  protocol: ChannelProtocol
  multiplier_bps: number
  avg_ttft_ms: number
  rpm_limit: number | null
  today_requests: number
  has_time_discount?: boolean
}

export type MarketMerchant = {
  id: string
  name: string
  slug: string
  description: string
  primary_vendor: string
  tier_badges: string[]
  health: MarketHealthStatus
  success_rate_pct: number
  cache_hit_pct: number
  avg_total_latency_s: number
  avg_ttft_ms: number
  tps: number
  probe_passed: number
  probe_total: number
  rating: number
  review_count: number
  integrity_label: string
  integrity_tone: "success" | "warning"
  billing_note: string
  timeline_24: TimelineSlotState[]
  listings: MarketMerchantListing[]
}

export const MARKET_TAGS: MarketTag[] = [
  { id: "tools", name: "工具调用", category: "capability" },
  { id: "reasoning", name: "深度推理", category: "capability" },
  { id: "coding", name: "代码生成", category: "capability" },
  { id: "vision", name: "视觉理解", category: "modality" },
  { id: "audio", name: "原生音频", category: "modality" },
  { id: "prompt-cache", name: "上下文缓存", category: "feature" },
  { id: "long-context", name: "超长上下文", category: "feature" },
  { id: "json-schema", name: "结构化输出", category: "feature" },
]

export const STANDARD_MODELS: MarketStandardModel[] = [
  {
    id: "claude-sonnet-4-5",
    display_name: "Claude Sonnet 4.5",
    vendor: "Anthropic",
    context_length: 200_000,
    input_price_micros: 3_000_000,
    output_price_micros: 15_000_000,
    cache_read_price_micros: 300_000,
    tag_ids: ["tools", "reasoning", "coding", "vision", "prompt-cache", "long-context"],
  },
  {
    id: "gpt-4.1",
    display_name: "GPT-4.1",
    vendor: "OpenAI",
    context_length: 1_000_000,
    input_price_micros: 2_000_000,
    output_price_micros: 8_000_000,
    cache_read_price_micros: 500_000,
    tag_ids: ["tools", "coding", "vision", "prompt-cache", "long-context", "json-schema"],
  },
  {
    id: "gpt-4o",
    display_name: "GPT-4o",
    vendor: "OpenAI",
    context_length: 128_000,
    input_price_micros: 2_500_000,
    output_price_micros: 10_000_000,
    cache_read_price_micros: 1_250_000,
    tag_ids: ["tools", "vision", "audio", "prompt-cache", "json-schema"],
  },
  {
    id: "o3-mini",
    display_name: "o3-mini",
    vendor: "OpenAI",
    context_length: 200_000,
    input_price_micros: 1_100_000,
    output_price_micros: 4_400_000,
    cache_read_price_micros: 550_000,
    tag_ids: ["tools", "reasoning", "coding", "json-schema"],
  },
  {
    id: "gemini-2.5-pro",
    display_name: "Gemini 2.5 Pro",
    vendor: "Google",
    context_length: 1_000_000,
    input_price_micros: 1_250_000,
    output_price_micros: 10_000_000,
    cache_read_price_micros: 312_500,
    tag_ids: ["tools", "reasoning", "coding", "vision", "audio", "long-context", "json-schema"],
  },
  {
    id: "deepseek-reasoner",
    display_name: "DeepSeek R1",
    vendor: "DeepSeek",
    context_length: 128_000,
    input_price_micros: 550_000,
    output_price_micros: 2_190_000,
    cache_read_price_micros: 140_000,
    tag_ids: ["reasoning", "coding", "prompt-cache"],
  },
  {
    id: "deepseek-chat",
    display_name: "DeepSeek V3",
    vendor: "DeepSeek",
    context_length: 128_000,
    input_price_micros: 270_000,
    output_price_micros: 1_100_000,
    cache_read_price_micros: 70_000,
    tag_ids: ["tools", "coding", "prompt-cache", "json-schema"],
  },
  {
    id: "qwen-max",
    display_name: "Qwen Max",
    vendor: "Qwen",
    context_length: 128_000,
    input_price_micros: 1_600_000,
    output_price_micros: 6_400_000,
    cache_read_price_micros: 400_000,
    tag_ids: ["tools", "coding", "json-schema", "prompt-cache"],
  },
]

function makeTimeline(warns: number[] = [], errs: number[] = []): TimelineSlotState[] {
  const warnSet = new Set(warns)
  const errSet = new Set(errs)
  return Array.from({ length: 24 }, (_, i) => {
    if (errSet.has(i)) return "err"
    if (warnSet.has(i)) return "warn"
    return "ok"
  })
}

export const MARKET_MERCHANTS: MarketMerchant[] = [
  {
    id: "m-fast-cloud",
    name: "极速云算力",
    slug: "fast-cloud",
    description: "纯净 Pro 池，高缓存命中，多协议原生直连",
    primary_vendor: "OpenAI",
    tier_badges: ["OpenAI · Pro", "Anthropic · Max"],
    health: "healthy",
    success_rate_pct: 99.86,
    cache_hit_pct: 92.9,
    avg_total_latency_s: 4.18,
    avg_ttft_ms: 240,
    tps: 68.4,
    probe_passed: 24,
    probe_total: 24,
    rating: 4.9,
    review_count: 18,
    integrity_label: "模型完全符合 · 5 个模型中 5 个",
    integrity_tone: "success",
    billing_note: "输入 Token 正常 · 透传官方缓存命中",
    timeline_24: makeTimeline(),
    listings: [
      {
        id: "l-fc-1",
        base_model_id: "gpt-4o",
        channel_name: "FC01 - Plus",
        tier_vendor: "OpenAI",
        tier_name: "Plus",
        protocol: "openai",
        multiplier_bps: 6_500,
        avg_ttft_ms: 195,
        rpm_limit: 4_000,
        today_requests: 88_430,
      },
      {
        id: "l-fc-2",
        base_model_id: "claude-sonnet-4-5",
        channel_name: "FC02 - Max",
        tier_vendor: "Anthropic",
        tier_name: "Max",
        protocol: "anthropic",
        multiplier_bps: 7_200,
        avg_ttft_ms: 340,
        rpm_limit: 1_200,
        today_requests: 64_210,
      },
      {
        id: "l-fc-3",
        base_model_id: "gpt-4.1",
        channel_name: "FC03 - Pro",
        tier_vendor: "OpenAI",
        tier_name: "Pro",
        protocol: "openai",
        multiplier_bps: 8_200,
        avg_ttft_ms: 220,
        rpm_limit: 3_000,
        today_requests: 29_500,
        has_time_discount: true,
      },
      {
        id: "l-fc-4",
        base_model_id: "gemini-2.5-pro",
        channel_name: "FC04 - Studio",
        tier_vendor: "Google",
        tier_name: "AI Studio",
        protocol: "gemini",
        multiplier_bps: 8_000,
        avg_ttft_ms: 310,
        rpm_limit: 2_000,
        today_requests: 27_650,
      },
      {
        id: "l-fc-5",
        base_model_id: "deepseek-chat",
        channel_name: "FC05 - DeepSeek",
        tier_vendor: "DeepSeek",
        tier_name: "专线",
        protocol: "openai",
        multiplier_bps: 8_500,
        avg_ttft_ms: 175,
        rpm_limit: 5_000,
        today_requests: 56_200,
        has_time_discount: true,
      },
    ],
  },
  {
    id: "m-harbor-node",
    name: "硅港亚太专线",
    slug: "harbor-node",
    description: "亚太 BGP 极速节点，企业级稳定性保障",
    primary_vendor: "Anthropic",
    tier_badges: ["OpenAI · Team", "Anthropic · Enterprise"],
    health: "healthy",
    success_rate_pct: 99.94,
    cache_hit_pct: 94.6,
    avg_total_latency_s: 3.45,
    avg_ttft_ms: 185,
    tps: 74.2,
    probe_passed: 24,
    probe_total: 24,
    rating: 5.0,
    review_count: 27,
    integrity_label: "模型完全符合 · 4 个模型中 4 个",
    integrity_tone: "success",
    billing_note: "输入 Token 正常 · 支持 5m/1h 长缓存",
    timeline_24: makeTimeline(),
    listings: [
      {
        id: "l-hn-1",
        base_model_id: "gpt-4.1",
        channel_name: "HN01 - Team",
        tier_vendor: "OpenAI",
        tier_name: "Team",
        protocol: "openai",
        multiplier_bps: 7_800,
        avg_ttft_ms: 185,
        rpm_limit: 5_000,
        today_requests: 39_600,
        has_time_discount: true,
      },
      {
        id: "l-hn-2",
        base_model_id: "claude-sonnet-4-5",
        channel_name: "HN02 - Enterprise",
        tier_vendor: "Anthropic",
        tier_name: "Enterprise",
        protocol: "anthropic",
        multiplier_bps: 8_500,
        avg_ttft_ms: 215,
        rpm_limit: 3_000,
        today_requests: 48_900,
      },
      {
        id: "l-hn-3",
        base_model_id: "o3-mini",
        channel_name: "HN03 - Key",
        tier_vendor: "OpenAI",
        tier_name: "Key",
        protocol: "openai",
        multiplier_bps: 8_800,
        avg_ttft_ms: 350,
        rpm_limit: 2_000,
        today_requests: 14_320,
      },
      {
        id: "l-hn-4",
        base_model_id: "deepseek-reasoner",
        channel_name: "HN04 - DeepSeek",
        tier_vendor: "DeepSeek",
        tier_name: "官方直连",
        protocol: "openai",
        multiplier_bps: 9_500,
        avg_ttft_ms: 230,
        rpm_limit: 5_000,
        today_requests: 44_800,
        has_time_discount: true,
      },
    ],
  },
  {
    id: "m-whale-grid",
    name: "蓝鲸算力节点",
    slug: "whale-grid",
    description: "高并发低倍率集群，OpenAI 与国产推理专线",
    primary_vendor: "DeepSeek",
    tier_badges: ["OpenAI · Pro", "DeepSeek · H200"],
    health: "healthy",
    success_rate_pct: 99.62,
    cache_hit_pct: 89.4,
    avg_total_latency_s: 3.92,
    avg_ttft_ms: 210,
    tps: 82.6,
    probe_passed: 23,
    probe_total: 24,
    rating: 4.8,
    review_count: 14,
    integrity_label: "模型完全符合 · 4 个模型中 4 个",
    integrity_tone: "success",
    billing_note: "输入 Token 正常 · 支持闲时谷时叠乘",
    timeline_24: makeTimeline([14]),
    listings: [
      {
        id: "l-wg-1",
        base_model_id: "gpt-4.1",
        channel_name: "WG01 - Pro",
        tier_vendor: "OpenAI",
        tier_name: "Pro",
        protocol: "openai",
        multiplier_bps: 6_800,
        avg_ttft_ms: 260,
        rpm_limit: 2_500,
        today_requests: 52_140,
        has_time_discount: true,
      },
      {
        id: "l-wg-2",
        base_model_id: "o3-mini",
        channel_name: "WG02 - Pro",
        tier_vendor: "OpenAI",
        tier_name: "Pro",
        protocol: "openai",
        multiplier_bps: 7_500,
        avg_ttft_ms: 420,
        rpm_limit: 1_500,
        today_requests: 22_800,
      },
      {
        id: "l-wg-3",
        base_model_id: "deepseek-chat",
        channel_name: "WG03 - H200",
        tier_vendor: "DeepSeek",
        tier_name: "H200 集群",
        protocol: "openai",
        multiplier_bps: 7_500,
        avg_ttft_ms: 145,
        rpm_limit: 8_000,
        today_requests: 112_500,
        has_time_discount: true,
      },
      {
        id: "l-wg-4",
        base_model_id: "deepseek-reasoner",
        channel_name: "WG04 - H200",
        tier_vendor: "DeepSeek",
        tier_name: "H200 集群",
        protocol: "openai",
        multiplier_bps: 8_000,
        avg_ttft_ms: 280,
        rpm_limit: 3_000,
        today_requests: 74_100,
        has_time_discount: true,
      },
    ],
  },
  {
    id: "m-orbit-ai",
    name: "星轨智算",
    slug: "orbit-ai",
    description: "Team 号池高可用，Vertex 与百炼企业接入",
    primary_vendor: "Google",
    tier_badges: ["Google · Vertex", "OpenAI · Team", "Qwen · 企业"],
    health: "fluctuating",
    success_rate_pct: 98.74,
    cache_hit_pct: 86.1,
    avg_total_latency_s: 4.85,
    avg_ttft_ms: 295,
    tps: 54.0,
    probe_passed: 21,
    probe_total: 24,
    rating: 4.4,
    review_count: 9,
    integrity_label: "模型完全符合 · 4 个模型中 4 个",
    integrity_tone: "success",
    billing_note: "晚高峰偶发波动 · 已开启自动容灾切换",
    timeline_24: makeTimeline([9, 17, 18]),
    listings: [
      {
        id: "l-oa-1",
        base_model_id: "gemini-2.5-pro",
        channel_name: "OA01 - Vertex",
        tier_vendor: "Google",
        tier_name: "Vertex",
        protocol: "gemini",
        multiplier_bps: 7_000,
        avg_ttft_ms: 390,
        rpm_limit: 1_000,
        today_requests: 31_400,
      },
      {
        id: "l-oa-2",
        base_model_id: "gpt-4o",
        channel_name: "OA02 - Team",
        tier_vendor: "OpenAI",
        tier_name: "Team",
        protocol: "openai",
        multiplier_bps: 7_500,
        avg_ttft_ms: 168,
        rpm_limit: 6_000,
        today_requests: 41_900,
      },
      {
        id: "l-oa-3",
        base_model_id: "qwen-max",
        channel_name: "OA03 - 百炼",
        tier_vendor: "Qwen",
        tier_name: "百炼企业",
        protocol: "openai",
        multiplier_bps: 7_800,
        avg_ttft_ms: 160,
        rpm_limit: 4_000,
        today_requests: 28_300,
      },
      {
        id: "l-oa-4",
        base_model_id: "claude-sonnet-4-5",
        channel_name: "OA04 - Pro",
        tier_vendor: "Anthropic",
        tier_name: "Pro",
        protocol: "openai",
        multiplier_bps: 9_000,
        avg_ttft_ms: 290,
        rpm_limit: 800,
        today_requests: 19_450,
      },
    ],
  },
  {
    id: "m-spark-relay",
    name: "星火轻量中继",
    slug: "spark-relay",
    description: "低门槛 Key 池，适合开发测试与长尾模型调用",
    primary_vendor: "OpenAI",
    tier_badges: ["OpenAI · Key"],
    health: "fluctuating",
    success_rate_pct: 97.92,
    cache_hit_pct: 74.5,
    avg_total_latency_s: 5.42,
    avg_ttft_ms: 365,
    tps: 43.8,
    probe_passed: 20,
    probe_total: 24,
    rating: 4.1,
    review_count: 6,
    integrity_label: "模型可能符合 · 2 个模型中 2 个",
    integrity_tone: "warning",
    billing_note: "上游 Key 并发受限 · 不建议生产主链路",
    timeline_24: makeTimeline([4, 11, 12], [19]),
    listings: [
      {
        id: "l-sr-1",
        base_model_id: "gpt-4o",
        channel_name: "SR01 - Key",
        tier_vendor: "OpenAI",
        tier_name: "Key",
        protocol: "openai",
        multiplier_bps: 6_200,
        avg_ttft_ms: 345,
        rpm_limit: 600,
        today_requests: 9_120,
      },
      {
        id: "l-sr-2",
        base_model_id: "deepseek-chat",
        channel_name: "SR02 - Key",
        tier_vendor: "DeepSeek",
        tier_name: "Key",
        protocol: "openai",
        multiplier_bps: 6_900,
        avg_ttft_ms: 385,
        rpm_limit: 800,
        today_requests: 7_450,
      },
    ],
  },
  {
    id: "m-atlas-compute",
    name: "阿特拉斯算力",
    slug: "atlas-compute",
    description: "纯正官方企业号池，高并发保障无降智",
    primary_vendor: "OpenAI",
    tier_badges: ["OpenAI · Pro", "OpenAI · Team"],
    health: "healthy",
    success_rate_pct: 99.91,
    cache_hit_pct: 95.2,
    avg_total_latency_s: 3.62,
    avg_ttft_ms: 198,
    tps: 71.5,
    probe_passed: 24,
    probe_total: 24,
    rating: 4.9,
    review_count: 11,
    integrity_label: "模型完全符合 · 3 个模型中 3 个",
    integrity_tone: "success",
    billing_note: "输入 Token 正常 · 95%+ 缓存命中率",
    timeline_24: makeTimeline(),
    listings: [
      {
        id: "l-ac-1",
        base_model_id: "gpt-4.1",
        channel_name: "AC01 - Pro",
        tier_vendor: "OpenAI",
        tier_name: "Pro",
        protocol: "openai",
        multiplier_bps: 7_600,
        avg_ttft_ms: 190,
        rpm_limit: 4_500,
        today_requests: 33_200,
        has_time_discount: true,
      },
      {
        id: "l-ac-2",
        base_model_id: "gpt-4o",
        channel_name: "AC02 - Team",
        tier_vendor: "OpenAI",
        tier_name: "Team",
        protocol: "openai",
        multiplier_bps: 7_900,
        avg_ttft_ms: 172,
        rpm_limit: 5_000,
        today_requests: 28_700,
      },
      {
        id: "l-ac-3",
        base_model_id: "o3-mini",
        channel_name: "AC03 - Pro",
        tier_vendor: "OpenAI",
        tier_name: "Pro",
        protocol: "openai",
        multiplier_bps: 8_200,
        avg_ttft_ms: 230,
        rpm_limit: 2_000,
        today_requests: 15_900,
      },
    ],
  },
]

export function effectivePriceMicros(baseMicros: number, multiplierBps: number): number {
  return Math.round((baseMicros * multiplierBps) / 10_000)
}

export function merchantMultiplierRange(merchant: MarketMerchant): {
  minBps: number
  maxBps: number
  avgBps: number
} {
  const vals = merchant.listings.map((l) => l.multiplier_bps)
  const minBps = Math.min(...vals)
  const maxBps = Math.max(...vals)
  const avgBps = Math.round(vals.reduce((s, v) => s + v, 0) / vals.length)
  return { minBps, maxBps, avgBps }
}

export const DEFAULT_MERCHANT_RATING = 2.5

export function merchantPlaceholderRating(): { rating: number; review_count: number } {
  return { rating: DEFAULT_MERCHANT_RATING, review_count: 0 }
}
