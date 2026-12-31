import { useCallback, useMemo, useState, type ReactNode } from "react"

import { errorMessage } from "@/lib/api"
import { listAdminWithdrawals, type Withdrawal } from "@/lib/finance"
import {
  createBaseModel as createBaseModelRequest,
  deleteBaseModel as deleteBaseModelRequest,
  listBaseModels,
  setBaseModelActive as setBaseModelActiveRequest,
  updateBaseModel as updateBaseModelRequest,
  type BaseModelDraft,
  type BaseModelInput,
} from "@/lib/base-models"
import { t } from "@/lib/i18n"
import {
  approveMerchant as approveMerchantRequest,
  getMyMerchantApplication,
  listMerchants,
  rejectMerchant as rejectMerchantRequest,
  setMerchantSuspended as setMerchantSuspendedRequest,
  submitMerchantApplication as submitMerchantApplicationRequest,
  updateMerchantFee as updateMerchantFeeRequest,
} from "@/lib/merchants"
import {
  getPlatformSettings,
  updatePlatformSettings,
  type PlatformSettings,
} from "@/lib/platform-settings"
import {
  listAdminChannels,
  listAdminListings,
  probeAdminChannel,
  setAdminListingBan,
} from "@/lib/supervision"
import {
  createTag as createTagRequest,
  deleteTag as deleteTagRequest,
  listTags,
  updateTag as updateTagRequest,
  type TagInput,
} from "@/lib/model-tags"
import {
  createTimePrice as createTimePriceRequest,
  deleteTimePrice as deleteTimePriceRequest,
  listTimePrices,
  setTimePriceActive as setTimePriceActiveRequest,
  updateTimePrice as updateTimePriceRequest,
  type TimePriceInput,
} from "@/lib/time-prices"

import {
  AdminMockContext,
  type BaseModel,
  type ChannelRecord,
  type ListingRecord,
  type MerchantApplicationInput,
  type MerchantRecord,
  type ModelTag,
  type ModelTimePrice,
} from "./admin-mock-context"

function sortMerchants(list: MerchantRecord[]): MerchantRecord[] {
  return [...list].sort(
    (a, b) =>
      Number(b.status === "pending") - Number(a.status === "pending") ||
      b.created_at_ms - a.created_at_ms,
  )
}

function toModelTag({ id, name, category, sort_order }: ModelTag): ModelTag {
  return { id, name, category, sort_order }
}

function sortTimePrices(list: ModelTimePrice[]): ModelTimePrice[] {
  return [...list].sort(
    (a, b) =>
      a.base_model_id.localeCompare(b.base_model_id) ||
      (a.windows[0]?.start_time ?? "").localeCompare(b.windows[0]?.start_time ?? "") ||
      a.created_at_ms - b.created_at_ms,
  )
}

function sortTags(list: ModelTag[]): ModelTag[] {
  return [...list].sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
}

export function AdminMockProvider({ children }: { children: ReactNode }) {
  const [baseModels, setBaseModels] = useState<BaseModel[]>([])
  const [baseModelsLoading, setBaseModelsLoading] = useState(false)
  const [baseModelsError, setBaseModelsError] = useState<string | null>(null)
  const [tags, setTags] = useState<ModelTag[]>([])
  const [tagsLoading, setTagsLoading] = useState(false)
  const [tagsError, setTagsError] = useState<string | null>(null)
  const [timePrices, setTimePrices] = useState<ModelTimePrice[]>([])
  const [timePricesLoading, setTimePricesLoading] = useState(false)
  const [timePricesError, setTimePricesError] = useState<string | null>(null)
  const [merchants, setMerchants] = useState<MerchantRecord[]>([])
  const [withdrawalQueue, setWithdrawalQueue] = useState<Withdrawal[]>([])
  const [withdrawalQueueTotal, setWithdrawalQueueTotal] = useState(0)
  const [pendingWithdrawalCount, setPendingWithdrawalCount] = useState(0)
  const [merchantsLoading, setMerchantsLoading] = useState(false)
  const [merchantsError, setMerchantsError] = useState<string | null>(null)
  const [myMerchant, setMyMerchant] = useState<MerchantRecord | null>(null)
  const [myMerchantLoaded, setMyMerchantLoaded] = useState(false)
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings | null>(null)
  const [channels, setChannels] = useState<ChannelRecord[]>([])
  const [channelsLoading, setChannelsLoading] = useState(false)
  const [channelsError, setChannelsError] = useState<string | null>(null)
  const [listings, setListings] = useState<ListingRecord[]>([])
  const [listingsLoading, setListingsLoading] = useState(false)
  const [listingsError, setListingsError] = useState<string | null>(null)

  const refreshChannels = useCallback(async (signal?: AbortSignal) => {
    setChannelsLoading(true)
    try {
      const { items } = await listAdminChannels(signal)
      setChannels(items)
      setChannelsError(null)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setChannelsError(errorMessage(error, t("上游渠道加载失败")))
    } finally {
      if (!signal?.aborted) setChannelsLoading(false)
    }
  }, [])

  const refreshListings = useCallback(async (signal?: AbortSignal) => {
    setListingsLoading(true)
    try {
      const { items } = await listAdminListings(signal)
      setListings(items)
      setListingsError(null)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setListingsError(errorMessage(error, t("在售报价加载失败")))
    } finally {
      if (!signal?.aborted) setListingsLoading(false)
    }
  }, [])

  const refreshBaseModels = useCallback(async (signal?: AbortSignal) => {
    setBaseModelsLoading(true)
    try {
      const { items } = await listBaseModels(signal)
      setBaseModels(items)
      setBaseModelsError(null)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setBaseModelsError(errorMessage(error, t("标准模型加载失败")))
    } finally {
      if (!signal?.aborted) setBaseModelsLoading(false)
    }
  }, [])

  const replaceBaseModel = useCallback((saved: BaseModel) => {
    setBaseModels((prev) => [saved, ...prev.filter((m) => m.id !== saved.id)])
  }, [])

  const createBaseModel = useCallback(
    async (draft: BaseModelDraft) => {
      const saved = await createBaseModelRequest(draft)
      replaceBaseModel(saved)
      return saved
    },
    [replaceBaseModel],
  )

  const updateBaseModel = useCallback(
    async (id: string, input: BaseModelInput) => {
      const saved = await updateBaseModelRequest(id, input)
      replaceBaseModel(saved)
      return saved
    },
    [replaceBaseModel],
  )

  const setBaseModelActive = useCallback(
    async (id: string, active: boolean) => {
      const saved = await setBaseModelActiveRequest(id, active)
      replaceBaseModel(saved)
      return saved
    },
    [replaceBaseModel],
  )

  const deleteBaseModel = useCallback(async (id: string) => {
    await deleteBaseModelRequest(id)
    setBaseModels((prev) => prev.filter((m) => m.id !== id))
    setTimePrices((prev) => prev.filter((tp) => tp.base_model_id !== id))
  }, [])

  const refreshTimePrices = useCallback(async (signal?: AbortSignal) => {
    setTimePricesLoading(true)
    try {
      const { items } = await listTimePrices(signal)
      setTimePrices(sortTimePrices(items))
      setTimePricesError(null)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setTimePricesError(errorMessage(error, t("分时定价加载失败")))
    } finally {
      if (!signal?.aborted) setTimePricesLoading(false)
    }
  }, [])

  const replaceTimePrice = useCallback((saved: ModelTimePrice) => {
    setTimePrices((prev) => sortTimePrices([...prev.filter((tp) => tp.id !== saved.id), saved]))
  }, [])

  const createTimePrice = useCallback(
    async (input: TimePriceInput) => {
      const saved = await createTimePriceRequest(input)
      replaceTimePrice(saved)
      return saved
    },
    [replaceTimePrice],
  )

  const updateTimePrice = useCallback(
    async (id: string, input: TimePriceInput) => {
      const saved = await updateTimePriceRequest(id, input)
      replaceTimePrice(saved)
      return saved
    },
    [replaceTimePrice],
  )

  const setTimePriceActive = useCallback(
    async (id: string, active: boolean) => {
      const saved = await setTimePriceActiveRequest(id, active)
      replaceTimePrice(saved)
      return saved
    },
    [replaceTimePrice],
  )

  const deleteTimePrice = useCallback(async (id: string) => {
    await deleteTimePriceRequest(id)
    setTimePrices((prev) => prev.filter((tp) => tp.id !== id))
  }, [])

  const refreshTags = useCallback(async (signal?: AbortSignal) => {
    setTagsLoading(true)
    try {
      const { items } = await listTags(signal)
      setTags(items.map(toModelTag))
      setTagsError(null)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setTagsError(errorMessage(error, t("标签字典加载失败")))
    } finally {
      if (!signal?.aborted) setTagsLoading(false)
    }
  }, [])

  const createTag = useCallback(async (tag: ModelTag) => {
    const saved = toModelTag(await createTagRequest(tag))
    setTags((prev) => sortTags([...prev.filter((t) => t.id !== saved.id), saved]))
    return saved
  }, [])

  const updateTag = useCallback(async (id: string, input: TagInput) => {
    const saved = toModelTag(await updateTagRequest(id, input))
    setTags((prev) => sortTags(prev.map((t) => (t.id === saved.id ? saved : t))))
    return saved
  }, [])

  const deleteTag = useCallback(async (id: string) => {
    await deleteTagRequest(id)
    setTags((prev) => prev.filter((t) => t.id !== id))
    setBaseModels((prev) =>
      prev.map((m) => ({ ...m, tag_ids: m.tag_ids.filter((tid) => tid !== id) })),
    )
  }, [])

  const refreshWithdrawalQueue = useCallback(async (signal?: AbortSignal) => {
    try {
      const [pending, approved] = await Promise.all([
        listAdminWithdrawals({ status: "pending", limit: 5 }, signal),
        listAdminWithdrawals({ status: "approved", limit: 5 }, signal),
      ])
      setWithdrawalQueue([...pending.items, ...approved.items].slice(0, 5))
      setWithdrawalQueueTotal(pending.total + approved.total)
      setPendingWithdrawalCount(pending.total)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setWithdrawalQueue([])
      setWithdrawalQueueTotal(0)
      setPendingWithdrawalCount(0)
    }
  }, [])

  const refreshMerchants = useCallback(async (signal?: AbortSignal) => {
    setMerchantsLoading(true)
    try {
      const { items } = await listMerchants(signal)
      setMerchants(sortMerchants(items))
      setMerchantsError(null)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setMerchantsError(errorMessage(error, t("商户列表加载失败")))
    } finally {
      if (!signal?.aborted) setMerchantsLoading(false)
    }
  }, [])

  const refreshMyMerchant = useCallback(async (signal?: AbortSignal) => {
    try {
      setMyMerchant(await getMyMerchantApplication(signal))
      setMyMerchantLoaded(true)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setMyMerchant(null)
      setMyMerchantLoaded(true)
    }
  }, [])

  const refreshPlatformSettings = useCallback(async (signal?: AbortSignal) => {
    try {
      setPlatformSettings(await getPlatformSettings(signal))
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setPlatformSettings(null)
    }
  }, [])

  const updateDefaultMerchantFee = useCallback(async (feeBps: number) => {
    const saved = await updatePlatformSettings(feeBps)
    setPlatformSettings({
      default_merchant_fee_bps: saved.default_merchant_fee_bps,
      updated_at_ms: saved.updated_at_ms,
    })
    setMerchants((prev) => prev.map((m) => ({ ...m, fee_bps: saved.default_merchant_fee_bps })))
    setMyMerchant((prev) => (prev ? { ...prev, fee_bps: saved.default_merchant_fee_bps } : prev))
    return saved
  }, [])

  const replaceMerchant = useCallback((saved: MerchantRecord) => {
    setMerchants((prev) => sortMerchants([...prev.filter((m) => m.id !== saved.id), saved]))
    setMyMerchant((prev) => (prev?.id === saved.id ? saved : prev))
  }, [])

  const approveMerchant = useCallback(
    async (id: string, slug: string, feeBps: number) => {
      const saved = await approveMerchantRequest(id, slug.trim(), feeBps)
      replaceMerchant(saved)
      return saved
    },
    [replaceMerchant],
  )

  const rejectMerchant = useCallback(
    async (id: string, reason: string) => {
      const saved = await rejectMerchantRequest(id, reason.trim())
      replaceMerchant(saved)
      return saved
    },
    [replaceMerchant],
  )

  const updateMerchantFee = useCallback(
    async (id: string, feeBps: number) => {
      const saved = await updateMerchantFeeRequest(id, feeBps)
      replaceMerchant(saved)
      return saved
    },
    [replaceMerchant],
  )

  const setMerchantSuspended = useCallback(
    async (id: string, suspended: boolean, reason?: string) => {
      const saved = await setMerchantSuspendedRequest(id, suspended, reason)
      replaceMerchant(saved)
      void refreshListings()
      return saved
    },
    [replaceMerchant, refreshListings],
  )

  const submitMerchantApplication = useCallback(
    async (input: MerchantApplicationInput) => {
      const saved = await submitMerchantApplicationRequest({
        name: input.name.trim(),
        description: input.description.trim(),
        contact_email: input.contact_email.trim(),
      })
      replaceMerchant(saved)
      setMyMerchant(saved)
      setMyMerchantLoaded(true)
      return saved
    },
    [replaceMerchant],
  )

  const setListingBanned = useCallback(async (id: string, banned: boolean, reason?: string) => {
    const saved = await setAdminListingBan(id, banned, reason)
    setListings((prev) => prev.map((l) => (l.id === id ? saved : l)))
    return saved
  }, [])

  const probeChannel = useCallback(async (id: string) => {
    const saved = await probeAdminChannel(id)
    setChannels((prev) => prev.map((ch) => (ch.id === id ? saved : ch)))
    setListings((prev) =>
      prev.map((l) => (l.channel_id === id ? { ...l, channel_status: saved.status } : l)),
    )
    return saved
  }, [])

  const value = useMemo(
    () => ({
      baseModels,
      tags,
      timePrices,
      merchants,
      merchantsLoading,
      merchantsError,
      refreshMerchants,
      myMerchant,
      myMerchantLoaded,
      refreshMyMerchant,
      platformSettings,
      refreshPlatformSettings,
      updateDefaultMerchantFee,
      channels,
      channelsLoading,
      channelsError,
      refreshChannels,
      listings,
      listingsLoading,
      listingsError,
      refreshListings,
      withdrawalQueue,
      withdrawalQueueTotal,
      pendingWithdrawalCount,
      refreshWithdrawalQueue,
      baseModelsLoading,
      baseModelsError,
      refreshBaseModels,
      createBaseModel,
      updateBaseModel,
      setBaseModelActive,
      deleteBaseModel,
      timePricesLoading,
      timePricesError,
      refreshTimePrices,
      createTimePrice,
      updateTimePrice,
      setTimePriceActive,
      deleteTimePrice,
      tagsLoading,
      tagsError,
      refreshTags,
      createTag,
      updateTag,
      deleteTag,
      approveMerchant,
      rejectMerchant,
      updateMerchantFee,
      setMerchantSuspended,
      submitMerchantApplication,
      setListingBanned,
      probeChannel,
    }),
    [
      baseModels,
      tags,
      timePrices,
      merchants,
      merchantsLoading,
      merchantsError,
      refreshMerchants,
      myMerchant,
      myMerchantLoaded,
      refreshMyMerchant,
      platformSettings,
      refreshPlatformSettings,
      updateDefaultMerchantFee,
      channels,
      channelsLoading,
      channelsError,
      refreshChannels,
      listings,
      listingsLoading,
      listingsError,
      refreshListings,
      withdrawalQueue,
      withdrawalQueueTotal,
      pendingWithdrawalCount,
      refreshWithdrawalQueue,
      baseModelsLoading,
      baseModelsError,
      refreshBaseModels,
      createBaseModel,
      updateBaseModel,
      setBaseModelActive,
      deleteBaseModel,
      timePricesLoading,
      timePricesError,
      refreshTimePrices,
      createTimePrice,
      updateTimePrice,
      setTimePriceActive,
      deleteTimePrice,
      tagsLoading,
      tagsError,
      refreshTags,
      createTag,
      updateTag,
      deleteTag,
      approveMerchant,
      rejectMerchant,
      updateMerchantFee,
      setMerchantSuspended,
      submitMerchantApplication,
      setListingBanned,
      probeChannel,
    ],
  )

  return <AdminMockContext value={value}>{children}</AdminMockContext>
}
