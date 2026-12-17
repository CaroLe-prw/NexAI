import { createContext, useContext } from "react"

import type { BaseModel, BaseModelDraft, BaseModelInput } from "@/lib/base-models"
import type { Merchant, MerchantApplicationInput } from "@/lib/merchants"
import type { ModelTag, TagInput } from "@/lib/model-tags"
import type { PlatformSettings, UpdatedPlatformSettings } from "@/lib/platform-settings"
import type { AdminChannel, AdminListing } from "@/lib/supervision"
import type { ModelTimePrice, TimePriceInput } from "@/lib/time-prices"

export type { BaseModel, BaseModelDraft, BaseModelInput } from "@/lib/base-models"

export type { ModelTag, TagCategory } from "@/lib/model-tags"

export type { ModelTimePrice, TimePriceInput } from "@/lib/time-prices"

export type { MerchantApplicationInput, MerchantStatus } from "@/lib/merchants"

export { MERCHANT_SLUG_PATTERN } from "@/lib/merchants"

export type MerchantRecord = Merchant

export type { ChannelProtocol, ChannelStatus, ListingStatus } from "@/lib/channels"

export type ChannelRecord = AdminChannel

export type ListingRecord = AdminListing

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
  baseModels: BaseModel[]
  tags: ModelTag[]
  timePrices: ModelTimePrice[]
  merchants: MerchantRecord[]
  merchantsLoading: boolean
  merchantsError: string | null
  refreshMerchants: (signal?: AbortSignal) => Promise<void>
  myMerchant: MerchantRecord | null
  myMerchantLoaded: boolean
  platformSettings: PlatformSettings | null
  refreshPlatformSettings: (signal?: AbortSignal) => Promise<void>
  updateDefaultMerchantFee: (feeBps: number) => Promise<UpdatedPlatformSettings>
  refreshMyMerchant: (signal?: AbortSignal) => Promise<void>
  channels: ChannelRecord[]
  channelsLoading: boolean
  channelsError: string | null
  refreshChannels: (signal?: AbortSignal) => Promise<void>
  listings: ListingRecord[]
  listingsLoading: boolean
  listingsError: string | null
  refreshListings: (signal?: AbortSignal) => Promise<void>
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
  approveMerchant: (id: string, slug: string, feeBps: number) => Promise<MerchantRecord>
  rejectMerchant: (id: string, reason: string) => Promise<MerchantRecord>
  updateMerchantFee: (id: string, feeBps: number) => Promise<MerchantRecord>
  setMerchantSuspended: (
    id: string,
    suspended: boolean,
    reason?: string,
  ) => Promise<MerchantRecord>
  submitMerchantApplication: (input: MerchantApplicationInput) => Promise<MerchantRecord>
  setListingBanned: (id: string, banned: boolean, reason?: string) => Promise<ListingRecord>
  probeChannel: (id: string) => Promise<ChannelRecord>
}

export const AdminMockContext = createContext<AdminMockContextValue | null>(null)

export function useAdminMock() {
  const ctx = useContext(AdminMockContext)
  if (!ctx) throw new Error("useAdminMock 必须在 <AdminMockProvider> 内使用")
  return ctx
}
