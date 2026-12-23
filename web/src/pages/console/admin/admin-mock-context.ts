import { createContext, useContext } from "react"

import type { BaseModel, BaseModelDraft, BaseModelInput } from "@/lib/base-models"
import type { Withdrawal } from "@/lib/finance"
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
  withdrawalQueue: Withdrawal[]
  withdrawalQueueTotal: number
  pendingWithdrawalCount: number
  refreshWithdrawalQueue: (signal?: AbortSignal) => Promise<void>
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
