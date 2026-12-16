import { useCallback, useMemo, useState, type ReactNode } from "react"

import { errorMessage } from "@/lib/api"
import {
  createBaseModel as createBaseModelRequest,
  deleteBaseModel as deleteBaseModelRequest,
  listBaseModels,
  setBaseModelActive as setBaseModelActiveRequest,
  updateBaseModel as updateBaseModelRequest,
  type BaseModelDraft,
  type BaseModelInput,
} from "@/lib/base-models"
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
  INITIAL_CHANNELS,
  INITIAL_LISTINGS,
  INITIAL_MERCHANTS,
  PENDING_WITHDRAWALS,
  type BaseModel,
  type ModelTag,
  type ModelTimePrice,
} from "./admin-mock-context"

function nowTimestamp(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

function toModelTag({ id, name, category, sort_order }: ModelTag): ModelTag {
  return { id, name, category, sort_order }
}

function sortTimePrices(list: ModelTimePrice[]): ModelTimePrice[] {
  return [...list].sort(
    (a, b) =>
      a.base_model_id.localeCompare(b.base_model_id) ||
      a.start_time.localeCompare(b.start_time) ||
      a.created_at_ms - b.created_at_ms,
  )
}

function sortTags(list: ModelTag[]): ModelTag[] {
  return [...list].sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id))
}

export function AdminMockProvider({ children }: { children: ReactNode }) {
  const [previewAsAdmin, setPreviewAsAdmin] = useState<boolean>(() => import.meta.env.DEV)
  const [baseModels, setBaseModels] = useState<BaseModel[]>([])
  const [baseModelsLoading, setBaseModelsLoading] = useState(false)
  const [baseModelsError, setBaseModelsError] = useState<string | null>(null)
  const [tags, setTags] = useState<ModelTag[]>([])
  const [tagsLoading, setTagsLoading] = useState(false)
  const [tagsError, setTagsError] = useState<string | null>(null)
  const [timePrices, setTimePrices] = useState<ModelTimePrice[]>([])
  const [timePricesLoading, setTimePricesLoading] = useState(false)
  const [timePricesError, setTimePricesError] = useState<string | null>(null)
  const [merchants, setMerchants] = useState(INITIAL_MERCHANTS)
  const [channels, setChannels] = useState(INITIAL_CHANNELS)
  const [listings, setListings] = useState(INITIAL_LISTINGS)

  const refreshBaseModels = useCallback(async (signal?: AbortSignal) => {
    setBaseModelsLoading(true)
    try {
      const { items } = await listBaseModels(signal)
      setBaseModels(items)
      setBaseModelsError(null)
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      setBaseModelsError(errorMessage(error, "标准模型加载失败"))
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
      setTimePricesError(errorMessage(error, "分时定价加载失败"))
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
      setTagsError(errorMessage(error, "标签字典加载失败"))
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

  const approveMerchant = useCallback((id: string, feeBps: number) => {
    setMerchants((prev) =>
      prev.map((m) =>
        m.id === id
          ? {
              ...m,
              status: "approved",
              fee_bps: feeBps,
              reject_reason: null,
              reviewed_at: nowTimestamp(),
            }
          : m,
      ),
    )
  }, [])

  const rejectMerchant = useCallback((id: string, reason: string) => {
    setMerchants((prev) =>
      prev.map((m) =>
        m.id === id
          ? {
              ...m,
              status: "rejected",
              reject_reason: reason,
              reviewed_at: nowTimestamp(),
            }
          : m,
      ),
    )
  }, [])

  const updateMerchantFee = useCallback((id: string, feeBps: number) => {
    setMerchants((prev) => prev.map((m) => (m.id === id ? { ...m, fee_bps: feeBps } : m)))
  }, [])

  const setMerchantSuspended = useCallback((id: string, suspended: boolean, reason?: string) => {
    setMerchants((prev) =>
      prev.map((m) =>
        m.id === id
          ? {
              ...m,
              status: suspended ? "suspended" : "approved",
              reject_reason: suspended ? (reason ?? m.reject_reason) : null,
              reviewed_at: nowTimestamp(),
            }
          : m,
      ),
    )
    if (suspended) {
      setListings((prev) =>
        prev.map((l) => (l.merchant_id === id && l.status === "active" ? { ...l, status: "banned" } : l)),
      )
    }
  }, [])

  const setListingBanned = useCallback((id: string, banned: boolean) => {
    setListings((prev) =>
      prev.map((l) => (l.id === id ? { ...l, status: banned ? "banned" : "paused" } : l)),
    )
  }, [])

  const probeChannel = useCallback((id: string) => {
    setChannels((prev) =>
      prev.map((ch) => {
        if (ch.id !== id) return ch
        const recovered = ch.status === "unhealthy"
        return {
          ...ch,
          status: recovered ? "active" : ch.status,
          last_latency_ms: recovered ? 295 : Math.max(110, (ch.last_latency_ms ?? 240) - 18),
          last_checked_at: "刚刚",
          last_error: recovered ? undefined : ch.last_error,
        }
      }),
    )
  }, [])

  const value = useMemo(
    () => ({
      previewAsAdmin,
      setPreviewAsAdmin,
      baseModels,
      tags,
      timePrices,
      merchants,
      channels,
      listings,
      withdrawals: PENDING_WITHDRAWALS,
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
      setListingBanned,
      probeChannel,
    }),
    [
      previewAsAdmin,
      baseModels,
      tags,
      timePrices,
      merchants,
      channels,
      listings,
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
      setListingBanned,
      probeChannel,
    ],
  )

  return <AdminMockContext value={value}>{children}</AdminMockContext>
}
