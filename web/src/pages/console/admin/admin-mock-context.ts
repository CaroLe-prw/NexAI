import { createContext, useContext } from "react"

import type { BaseModel, BaseModelDraft, BaseModelInput } from "@/lib/base-models"
import type { ModelTag, TagInput } from "@/lib/model-tags"
import type { ModelTimePrice, TimePriceInput } from "@/lib/time-prices"

export type { BaseModel, BaseModelDraft, BaseModelInput } from "@/lib/base-models"

export type { ModelTag, TagCategory } from "@/lib/model-tags"

export type { ModelTimePrice, TimePriceInput } from "@/lib/time-prices"


export type MerchantStatus = "pending" | "approved" | "rejected" | "suspended"

export type MerchantRecord = {
  id: string
  owner_email: string
  slug: string
  name: string
  description: string
  contact_email: string
  status: MerchantStatus
  fee_bps: number
  reject_reason: string | null
  created_at: string
  reviewed_at: string | null
  today_gmv_micros: number
  balance_micros: number
}

export type ChannelProtocol = "openai" | "anthropic" | "gemini"
export type ChannelStatus = "active" | "disabled" | "unhealthy"

export type ChannelRecord = {
  id: string
  merchant_id: string
  name: string
  protocol: ChannelProtocol
  base_url: string
  api_key_hint: string
  rpm_limit: number | null
  status: ChannelStatus
  last_latency_ms: number | null
  last_checked_at: string
  last_error?: string
}

export type ListingStatus = "active" | "paused" | "banned"

export type ListingRecord = {
  id: string
  merchant_id: string
  base_model_id: string
  channel_id: string
  upstream_model: string
  multiplier_bps: number
  weight: number
  rpm_limit: number | null
  status: ListingStatus
  today_requests: number
  avg_ttft_ms: number
}

export type PendingWithdrawalPreview = {
  id: string
  merchant_name: string
  merchant_slug: string
  amount_micros: number
  fee_micros: number
  method_name: string
  payout_display: string
  status: "pending" | "approved"
  created_at: string
}

export type HourlyMetricPoint = {
  hour: string
  gmv_usd: number
  fee_usd: number
  requests: number
  tokens_m: number
}

export const INITIAL_MERCHANTS: MerchantRecord[] = [
  {
    id: "m-pending-1",
    owner_email: "ops@nebula-compute.io",
    slug: "nebula-ai",
    name: "星云智算节点",
    description: "持有 AWS Bedrock 美东企业级高配额与 Google Vertex AI 专线通道，可稳定提供 4000 RPM 并发。",
    contact_email: "bd@nebula-compute.io",
    status: "pending",
    fee_bps: 500,
    reject_reason: null,
    created_at: "2026-12-12 13:42",
    reviewed_at: null,
    today_gmv_micros: 0,
    balance_micros: 0,
  },
  {
    id: "m-pending-2",
    owner_email: "founder@tokyo-relay.jp",
    slug: "tokyo-direct",
    name: "Tokyo Direct Relay",
    description: "日本东京机房直连 OpenAI Tier-5 账号池与 Anthropic 官方集群，亚太首字延迟低于 420ms。",
    contact_email: "support@tokyo-relay.jp",
    status: "pending",
    fee_bps: 500,
    reject_reason: null,
    created_at: "2026-12-12 11:18",
    reviewed_at: null,
    today_gmv_micros: 0,
    balance_micros: 0,
  },
  {
    id: "m-pending-3",
    owner_email: "gpu@kunlun-matrix.cn",
    slug: "kunlun-deepseek",
    name: "昆仑 H800 推理矩阵",
    description: "自有 8×H800 SGLang 满血版 DeepSeek R1 / V3 私有部署集群，支持高吞吐 FP8 原生缓存。",
    contact_email: "noc@kunlun-matrix.cn",
    status: "pending",
    fee_bps: 500,
    reject_reason: null,
    created_at: "2026-12-12 09:50",
    reviewed_at: null,
    today_gmv_micros: 0,
    balance_micros: 0,
  },
  {
    id: "m-approved-1",
    owner_email: "admin@fast-cloud.ai",
    slug: "fast-cloud",
    name: "极速云算力",
    description: "北美多区域 Anthropic & OpenAI 企业级聚合节点，战略合作低抽成商户。",
    contact_email: "noc@fast-cloud.ai",
    status: "approved",
    fee_bps: 400,
    reject_reason: null,
    created_at: "2026-11-18 10:00",
    reviewed_at: "2026-11-18 11:20",
    today_gmv_micros: 5_420_800_000,
    balance_micros: 18_940_000_000,
  },
  {
    id: "m-approved-2",
    owner_email: "team@aurora-vertex.dev",
    slug: "aurora-grid",
    name: "极光多云网格",
    description: "专注 Gemini 2.5 与 Claude 系列高权重稳定供给，7×24 自动熔断切换。",
    contact_email: "alert@aurora-vertex.dev",
    status: "approved",
    fee_bps: 500,
    reject_reason: null,
    created_at: "2026-11-24 15:30",
    reviewed_at: "2026-11-24 16:05",
    today_gmv_micros: 3_860_250_000,
    balance_micros: 9_120_500_000,
  },
  {
    id: "m-approved-3",
    owner_email: "service@silicon-harbor.hk",
    slug: "harbor-node",
    name: "硅港亚太专线",
    description: "香港 CN2 GIA 边缘接入，聚合 DeepSeek 与 OpenAI 常用编码模型。",
    contact_email: "ops@silicon-harbor.hk",
    status: "approved",
    fee_bps: 500,
    reject_reason: null,
    created_at: "2026-12-01 09:10",
    reviewed_at: "2026-12-01 10:00",
    today_gmv_micros: 2_194_400_000,
    balance_micros: 4_650_000_000,
  },
  {
    id: "m-suspended-1",
    owner_email: "cheap@grey-pool.net",
    slug: "grey-relay",
    name: "灰鲸低价中转",
    description: "混合第三方渠道池。",
    contact_email: "cheap@grey-pool.net",
    status: "suspended",
    fee_bps: 600,
    reject_reason: "巡检发现上游实际返回模型与申报的 claude-3-7-sonnet 不一致（疑似降级替换）。",
    created_at: "2026-11-29 14:10",
    reviewed_at: "2026-12-09 19:45",
    today_gmv_micros: 0,
    balance_micros: 1_230_000_000,
  },
  {
    id: "m-rejected-1",
    owner_email: "test99@temp-mail.org",
    slug: "flash-api",
    name: "闪电个人节点",
    description: "个人逆向网页端接口测试。",
    contact_email: "test99@temp-mail.org",
    status: "rejected",
    fee_bps: 500,
    reject_reason: "平台严禁接入网页逆向或非官方标准协议渠道，仅接受官方 API / 企业云配额 / 自建开源算力。",
    created_at: "2026-12-10 20:15",
    reviewed_at: "2026-12-10 21:00",
    today_gmv_micros: 0,
    balance_micros: 0,
  },
]

export const INITIAL_CHANNELS: ChannelRecord[] = [
  {
    id: "ch-1",
    merchant_id: "m-approved-1",
    name: "US-East-Anthropic-Tier4",
    protocol: "anthropic",
    base_url: "https://api.anthropic.com/v1",
    api_key_hint: "sk-ant-***9f2a",
    rpm_limit: 4000,
    status: "active",
    last_latency_ms: 312,
    last_checked_at: "1 分钟前",
  },
  {
    id: "ch-2",
    merchant_id: "m-approved-1",
    name: "US-West-OpenAI-Enterprise",
    protocol: "openai",
    base_url: "https://api.openai.com/v1",
    api_key_hint: "sk-proj-***4c81",
    rpm_limit: 5000,
    status: "active",
    last_latency_ms: 268,
    last_checked_at: "1 分钟前",
  },
  {
    id: "ch-3",
    merchant_id: "m-approved-2",
    name: "GCP-Vertex-Global-01",
    protocol: "gemini",
    base_url: "https://aiplatform.googleapis.com/v1",
    api_key_hint: "AIzaSy***77eB",
    rpm_limit: 3000,
    status: "active",
    last_latency_ms: 245,
    last_checked_at: "2 分钟前",
  },
  {
    id: "ch-4",
    merchant_id: "m-approved-2",
    name: "Bedrock-Claude-Backup",
    protocol: "anthropic",
    base_url: "https://bedrock-runtime.us-west-2.amazonaws.com",
    api_key_hint: "AKIA***Q92M",
    rpm_limit: 1500,
    status: "unhealthy",
    last_latency_ms: 4820,
    last_checked_at: "40 秒前",
    last_error: "HTTP 429 TooManyRequests: 上游配额耗尽触发自动熔断",
  },
  {
    id: "ch-5",
    merchant_id: "m-approved-3",
    name: "HK-DeepSeek-SGLang-Cluster",
    protocol: "openai",
    base_url: "https://infer-hk.silicon-harbor.hk/v1",
    api_key_hint: "nx-up-***30d9",
    rpm_limit: 2400,
    status: "active",
    last_latency_ms: 142,
    last_checked_at: "1 分钟前",
  },
  {
    id: "ch-6",
    merchant_id: "m-suspended-1",
    name: "Grey-Mixed-Upstream",
    protocol: "openai",
    base_url: "https://relay.grey-pool.net/v1",
    api_key_hint: "sk-***110f",
    rpm_limit: 600,
    status: "disabled",
    last_latency_ms: null,
    last_checked_at: "3 天前",
  },
]

export const INITIAL_LISTINGS: ListingRecord[] = [
  {
    id: "lst-1",
    merchant_id: "m-approved-1",
    base_model_id: "claude-3-7-sonnet",
    channel_id: "ch-1",
    upstream_model: "claude-3-7-sonnet-20250219",
    multiplier_bps: 8_200,
    weight: 300,
    rpm_limit: 2000,
    status: "active",
    today_requests: 84_210,
    avg_ttft_ms: 410,
  },
  {
    id: "lst-2",
    merchant_id: "m-approved-1",
    base_model_id: "claude-sonnet-4",
    channel_id: "ch-1",
    upstream_model: "claude-sonnet-4-20250514",
    multiplier_bps: 8_800,
    weight: 250,
    rpm_limit: 1500,
    status: "active",
    today_requests: 63_540,
    avg_ttft_ms: 465,
  },
  {
    id: "lst-3",
    merchant_id: "m-approved-1",
    base_model_id: "gpt-4.1",
    channel_id: "ch-2",
    upstream_model: "gpt-4.1-2025-04-14",
    multiplier_bps: 7_800,
    weight: 280,
    rpm_limit: 3000,
    status: "active",
    today_requests: 92_105,
    avg_ttft_ms: 330,
  },
  {
    id: "lst-4",
    merchant_id: "m-approved-2",
    base_model_id: "gemini-2.5-pro",
    channel_id: "ch-3",
    upstream_model: "gemini-2.5-pro-preview-06-05",
    multiplier_bps: 7_500,
    weight: 320,
    rpm_limit: 2000,
    status: "active",
    today_requests: 71_880,
    avg_ttft_ms: 380,
  },
  {
    id: "lst-5",
    merchant_id: "m-approved-2",
    base_model_id: "claude-3-7-sonnet",
    channel_id: "ch-4",
    upstream_model: "anthropic.claude-3-7-sonnet-20250219-v1:0",
    multiplier_bps: 8_500,
    weight: 180,
    rpm_limit: 1200,
    status: "paused",
    today_requests: 19_400,
    avg_ttft_ms: 690,
  },
  {
    id: "lst-6",
    merchant_id: "m-approved-3",
    base_model_id: "deepseek-r1",
    channel_id: "ch-5",
    upstream_model: "deepseek-ai/DeepSeek-R1",
    multiplier_bps: 7_000,
    weight: 400,
    rpm_limit: 2400,
    status: "active",
    today_requests: 118_620,
    avg_ttft_ms: 215,
  },
  {
    id: "lst-7",
    merchant_id: "m-suspended-1",
    base_model_id: "claude-3-7-sonnet",
    channel_id: "ch-6",
    upstream_model: "claude-3-7-sonnet",
    multiplier_bps: 5_200,
    weight: 100,
    rpm_limit: 600,
    status: "banned",
    today_requests: 0,
    avg_ttft_ms: 940,
  },
]

export const PENDING_WITHDRAWALS: PendingWithdrawalPreview[] = [
  {
    id: "wd-1042",
    merchant_name: "极速云算力",
    merchant_slug: "fast-cloud",
    amount_micros: 5_000_000_000,
    fee_micros: 25_000_000,
    method_name: "USDT (TRC20)",
    payout_display: "4,965.05 USDT",
    status: "pending",
    created_at: "25 分钟前",
  },
  {
    id: "wd-1041",
    merchant_name: "硅港亚太专线",
    merchant_slug: "harbor-node",
    amount_micros: 1_800_000_000,
    fee_micros: 18_000_000,
    method_name: "对公银行电汇",
    payout_display: "¥12,830.40 CNY",
    status: "approved",
    created_at: "2 小时前",
  },
]

export const HOURLY_METRICS_24H: HourlyMetricPoint[] = [
  { hour: "00:00", gmv_usd: 340, fee_usd: 15.8, requests: 14_200, tokens_m: 98 },
  { hour: "02:00", gmv_usd: 260, fee_usd: 12.1, requests: 12_800, tokens_m: 112 },
  { hour: "04:00", gmv_usd: 215, fee_usd: 10.0, requests: 11_400, tokens_m: 105 },
  { hour: "06:00", gmv_usd: 290, fee_usd: 13.4, requests: 13_900, tokens_m: 118 },
  { hour: "08:00", gmv_usd: 520, fee_usd: 24.2, requests: 21_600, tokens_m: 164 },
  { hour: "10:00", gmv_usd: 1180, fee_usd: 54.6, requests: 46_800, tokens_m: 342 },
  { hour: "12:00", gmv_usd: 1040, fee_usd: 48.1, requests: 41_200, tokens_m: 305 },
  { hour: "14:00", gmv_usd: 1490, fee_usd: 69.3, requests: 58_400, tokens_m: 438 },
  { hour: "16:00", gmv_usd: 1680, fee_usd: 78.2, requests: 64_900, tokens_m: 492 },
  { hour: "18:00", gmv_usd: 1390, fee_usd: 64.5, requests: 52_100, tokens_m: 389 },
  { hour: "20:00", gmv_usd: 1560, fee_usd: 72.8, requests: 59_700, tokens_m: 451 },
  { hour: "22:00", gmv_usd: 1510, fee_usd: 70.1, requests: 52_755, tokens_m: 416 },
]

export type AdminMockContextValue = {
  /** 开发预览：当登录账号不是 admin 时，允许在侧边栏一键切换查看 Admin 菜单与普通用户视图 */
  previewAsAdmin: boolean
  setPreviewAsAdmin: (val: boolean) => void
  baseModels: BaseModel[]
  tags: ModelTag[]
  timePrices: ModelTimePrice[]
  merchants: MerchantRecord[]
  channels: ChannelRecord[]
  listings: ListingRecord[]
  withdrawals: PendingWithdrawalPreview[]
  baseModelsLoading: boolean
  baseModelsError: string | null
  refreshBaseModels: (signal?: AbortSignal) => Promise<void>
  createBaseModel: (draft: BaseModelDraft) => Promise<BaseModel>
  updateBaseModel: (id: string, input: BaseModelInput) => Promise<BaseModel>
  setBaseModelActive: (id: string, active: boolean) => Promise<BaseModel>
  deleteBaseModel: (id: string) => Promise<void>
  timePricesLoading: boolean
  timePricesError: string | null
  refreshTimePrices: (signal?: AbortSignal) => Promise<void>
  createTimePrice: (input: TimePriceInput) => Promise<ModelTimePrice>
  updateTimePrice: (id: string, input: TimePriceInput) => Promise<ModelTimePrice>
  setTimePriceActive: (id: string, active: boolean) => Promise<ModelTimePrice>
  deleteTimePrice: (id: string) => Promise<void>
  tagsLoading: boolean
  tagsError: string | null
  refreshTags: (signal?: AbortSignal) => Promise<void>
  createTag: (tag: ModelTag) => Promise<ModelTag>
  updateTag: (id: string, input: TagInput) => Promise<ModelTag>
  deleteTag: (id: string) => Promise<void>
  approveMerchant: (id: string, feeBps: number) => void
  rejectMerchant: (id: string, reason: string) => void
  updateMerchantFee: (id: string, feeBps: number) => void
  setMerchantSuspended: (id: string, suspended: boolean, reason?: string) => void
  setListingBanned: (id: string, banned: boolean) => void
  probeChannel: (id: string) => void
}

export const AdminMockContext = createContext<AdminMockContextValue | null>(null)

export function useAdminMock() {
  const ctx = useContext(AdminMockContext)
  if (!ctx) throw new Error("useAdminMock 必须在 <AdminMockProvider> 内使用")
  return ctx
}
