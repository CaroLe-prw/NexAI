import {
  ClockIcon,
  DatabaseZapIcon,
  LayersIcon,
  PencilIcon,
  RefreshCwIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  TagIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Pagination } from "@/components/ui/pagination"
import { SearchableSelect, type SearchableSelectOption } from "@/components/ui/searchable-select"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { TimeSelect } from "@/components/ui/time-select"
import {
  formatMultiplierFromBps,
  formatTokens,
  formatUnitPrice,
  multiplierInputToBps,
} from "@/lib/format"
import { errorMessage } from "@/lib/api"
import { localized, t } from "@/lib/i18n"
import {
  formatDateTime,
  getCatalogStatus,
  lookupCatalog,
  syncCatalog,
  type CatalogEntry,
  type CatalogStatus,
  type CatalogSyncRun,
} from "@/lib/model-catalog"
import { toBaseModelInput } from "@/lib/base-models"
import { scaledImagePrices } from "@/lib/image-prices"
import { localizeCatalogError } from "@/lib/server-text"
import {
  ALL_TIME_PRICE_TIMEZONES,
  DEFAULT_TIME_PRICE_TIMEZONE,
  formatTimeWindow,
  formatTimeWindows,
  formatWeekdays,
  FULL_DAY_WINDOW,
  MAX_TIME_WINDOWS,
  nextTimeWindow,
  parseMinutes,
  sameWeekdays,
  toMinuteSegments,
  validateTimeWindows,
  WEEKDAY_PRESETS,
  WEEKDAYS,
  windowsOverlap,
  type TimeWindow,
} from "@/lib/time-prices"
import { usePagedRows } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import {
  useAdminMock,
  type BaseModel,
  type BaseModelDraft,
  type ModelTag,
  type ModelTimePrice,
  type TagCategory,
} from "./admin-mock-context"
import { CatalogBatchImportDialog } from "./catalog-batch-import-dialog"
import { ModelFormDialog } from "./model-form-dialog"

type PageTab = "models" | "time-prices" | "tags"

const MAX_VISIBLE_MODEL_TAGS = 3

const DEFAULT_TIME_WINDOW: TimeWindow = { start_time: "00:30", end_time: "08:30" }

const CATEGORY_META: Record<TagCategory, { label: string; badge: "default" | "success" | "outline" }> = localized(() => ({
  capability: { label: t("核心能力"), badge: "default" },
  modality: { label: t("输入/输出模态"), badge: "success" },
  feature: { label: t("网关特性"), badge: "outline" },
}))

type TimelineMarker = {
  label: string
  style: CSSProperties
}

function clampMarkerStyle(minutes: number, edgePadPct = 5): CSSProperties {
  const pct = (minutes / 1440) * 100
  if (pct <= edgePadPct) return { left: "0%" }
  if (pct >= 100 - edgePadPct) return { right: "0%" }
  return { left: `${pct}%`, transform: "translateX(-50%)" }
}

/** 计算 24h 时间轴上起止时刻标签的定位，避免端点过近或贴边时重叠裁切 */
function buildTimelineMarkers(start: string, end: string): TimelineMarker[] {
  const s = parseMinutes(start)
  const rawE = parseMinutes(end)
  const e = rawE === 0 && s > 0 ? 1440 : rawE
  if (s === e) return []

  if (s < e) {
    if (e - s < 160) {
      return [{ label: `${start} ~ ${end}`, style: clampMarkerStyle((s + e) / 2, 12) }]
    }
    return [
      { label: start, style: clampMarkerStyle(s) },
      { label: end, style: clampMarkerStyle(e) },
    ]
  }

  if (s - e < 160) {
    return [
      {
        label: end,
        style:
          e <= 140
            ? { left: "0%" }
            : { left: `${(e / 1440) * 100}%`, transform: "translateX(-100%)" },
      },
      {
        label: start,
        style: s >= 1300 ? { right: "0%" } : { left: `${(s / 1440) * 100}%` },
      },
    ]
  }

  return [
    { label: end, style: clampMarkerStyle(e) },
    { label: start, style: clampMarkerStyle(s) },
  ]
}

function catalogDrift(model: BaseModel, entry: CatalogEntry | undefined): boolean {
  if (!entry) return false
  return (
    model.input_price_micros !== entry.input_price_micros ||
    model.output_price_micros !== entry.output_price_micros ||
    model.cache_read_price_micros !== entry.cache_read_price_micros ||
    model.cache_write_5m_price_micros !== entry.cache_write_5m_price_micros ||
    model.cache_write_1h_price_micros !== entry.cache_write_1h_price_micros
  )
}

const SYNC_STATUS_LABEL: Record<CatalogSyncRun["status"], string> = localized(() => ({
  running: t("同步中"),
  success: t("已更新"),
  unchanged: t("无变化"),
  failed: t("失败"),
}))

export function AdminModelsPage() {
  const { toast } = useToast()
  const {
    baseModels,
    tags,
    timePrices,
    listings,
    baseModelsLoading,
    baseModelsError,
    refreshBaseModels,
    refreshListings,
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
  } = useAdminMock()

  const [tab, setTab] = useState<PageTab>("models")
  const [search, setSearch] = useState("")
  const [vendorFilter, setVendorFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all")

  // 标准模型编辑弹窗
  const [modelDialogOpen, setModelDialogOpen] = useState(false)
  const [batchImportOpen, setBatchImportOpen] = useState(false)
  const [editingModel, setEditingModel] = useState<BaseModel | null>(null)
  const [deletingModel, setDeletingModel] = useState<BaseModel | null>(null)
  const [pendingModelIds, setPendingModelIds] = useState<Set<string>>(() => new Set())

  // 分时定价编辑弹窗
  const [tpDialogOpen, setTpDialogOpen] = useState(false)
  const [editingTp, setEditingTp] = useState<ModelTimePrice | null>(null)
  const [tpModelId, setTpModelId] = useState(baseModels[0]?.id ?? "")
  const [tpName, setTpName] = useState("")
  const [tpWindows, setTpWindows] = useState<TimeWindow[]>([DEFAULT_TIME_WINDOW])
  const [tpWeekdays, setTpWeekdays] = useState<number[]>([...WEEKDAY_PRESETS[0].days])
  const [tpTimezone, setTpTimezone] = useState(DEFAULT_TIME_PRICE_TIMEZONE)
  const [tpInMult, setTpInMult] = useState("0.50")
  const [tpOutMult, setTpOutMult] = useState("0.50")
  const [deletingTp, setDeletingTp] = useState<ModelTimePrice | null>(null)
  const [savingTp, setSavingTp] = useState(false)
  const [pendingTpIds, setPendingTpIds] = useState<Set<string>>(() => new Set())

  // 标签编辑弹窗
  const [tagDialogOpen, setTagDialogOpen] = useState(false)
  const [editingTag, setEditingTag] = useState<ModelTag | null>(null)
  const [tagId, setTagId] = useState("")
  const [tagName, setTagName] = useState("")
  const [tagCategory, setTagCategory] = useState<TagCategory>("capability")
  const [tagSortOrder, setTagSortOrder] = useState("50")
  const [deletingTag, setDeletingTag] = useState<ModelTag | null>(null)
  const [savingTag, setSavingTag] = useState(false)

  const [catalogStatus, setCatalogStatus] = useState<CatalogStatus | null>(null)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [catalogEntries, setCatalogEntries] = useState<Map<string, CatalogEntry>>(new Map())

  useEffect(() => {
    const controller = new AbortController()
    void refreshTags(controller.signal)
    void refreshBaseModels(controller.signal)
    void refreshTimePrices(controller.signal)
    void refreshListings(controller.signal)
    return () => controller.abort()
  }, [refreshTags, refreshBaseModels, refreshTimePrices, refreshListings])

  useEffect(() => {
    const controller = new AbortController()
    getCatalogStatus(controller.signal)
      .then((status) => {
        setCatalogStatus(status)
        setCatalogError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setCatalogError(errorMessage(error, t("价格库状态获取失败")))
      })
    return () => controller.abort()
  }, [])

  const sourceKeys = useMemo(
    () =>
      Array.from(
        new Set(baseModels.map((m) => m.price_source_key).filter((k): k is string => Boolean(k))),
      ).sort(),
    [baseModels],
  )
  const sourceKeysSignature = sourceKeys.join("\n")
  const lastSuccessAt = catalogStatus?.last_success_at_ms ?? null

  useEffect(() => {
    const keys = sourceKeysSignature ? sourceKeysSignature.split("\n") : []
    if (keys.length === 0 || lastSuccessAt === null) return
    const controller = new AbortController()
    lookupCatalog(keys, controller.signal)
      .then((result) => setCatalogEntries(new Map(result.items.map((e) => [e.model_key, e]))))
      .catch(() => undefined)
    return () => controller.abort()
  }, [sourceKeysSignature, lastSuccessAt])

  async function handleSyncCatalog() {
    if (syncing) return
    setSyncing(true)
    try {
      const status = await syncCatalog()
      setCatalogStatus(status)
      setCatalogError(null)
      const run = status.last_run
      toast.success(
        run?.status === "unchanged"
          ? t("上游价格无变化，价格库共 {{total_count}} 个模型", { total_count: status.total_count })
          : t("价格库已更新，共 {{total_count}} 个模型", { total_count: status.total_count }),
        t("同步完成"),
      )
    } catch (error) {
      toast.error(errorMessage(error, t("价格库同步失败")), t("同步失败"))
      getCatalogStatus()
        .then(setCatalogStatus)
        .catch(() => undefined)
    } finally {
      setSyncing(false)
    }
  }

  async function runModelAction(id: string, action: () => Promise<void>) {
    if (pendingModelIds.has(id)) return
    setPendingModelIds((prev) => new Set(prev).add(id))
    try {
      await action()
    } finally {
      setPendingModelIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    }
  }

  function applyCatalogPrice(model: BaseModel, entry: CatalogEntry) {
    void runModelAction(model.id, async () => {
      try {
        await updateBaseModel(model.id, {
          ...toBaseModelInput(model),
          input_price_micros: entry.input_price_micros,
          output_price_micros: entry.output_price_micros,
          cache_read_price_micros: entry.cache_read_price_micros,
          cache_write_5m_price_micros: entry.cache_write_5m_price_micros,
          cache_write_1h_price_micros: entry.cache_write_1h_price_micros,
        })
        toast.success(t("「{{display_name}}」已采用价格库最新参考价", { display_name: model.display_name }), t("定价已更新"))
      } catch (error) {
        toast.error(errorMessage(error, t("参考价应用失败，请稍后重试")), t("更新失败"))
      }
    })
  }

  function toggleModelActive(model: BaseModel, checked: boolean) {
    void runModelAction(model.id, async () => {
      try {
        await setBaseModelActive(model.id, checked)
        toast.success(
          checked ? t("已开放「{{display_name}}」上架与调用", { display_name: model.display_name }) : t("已停用「{{display_name}}」", { display_name: model.display_name }),
          t("模型状态已更新"),
        )
      } catch (error) {
        toast.error(errorMessage(error, t("模型状态更新失败，请稍后重试")), t("更新失败"))
      }
    })
  }

  function handleDeleteModel(model: BaseModel) {
    void runModelAction(model.id, async () => {
      try {
        await deleteBaseModel(model.id)
        toast.success(t("已删除标准模型「{{display_name}}」", { display_name: model.display_name }), t("已删除"))
      } catch (error) {
        toast.error(errorMessage(error, t("模型删除失败，请稍后重试")), t("删除失败"))
      }
    })
  }

  async function handleSaveModel(draft: BaseModelDraft) {
    if (editingModel) {
      const { id: _id, ...input } = draft
      await updateBaseModel(editingModel.id, input)
    } else {
      await createBaseModel(draft)
    }
  }

  const vendors = Array.from(new Set(baseModels.map((m) => m.vendor))).sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  )
  const vendorsKey = vendors.join("\n")

  const vendorOptions = useMemo<SearchableSelectOption[]>(() => {
    const list = vendorsKey ? vendorsKey.split("\n") : []
    return [
      {
        value: "all",
        label: t("全部厂商"),
        separatorAfter: list.length > 0,
        render: (
          <>
            <LayersIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span>{t("全部厂商")}</span>
          </>
        ),
      },
      ...list.map((v) => ({
        value: v,
        label: v,
        render: (
          <>
            <ProviderIcon provider={v} className="size-4 shrink-0" />
            <span className="truncate">{v}</span>
          </>
        ),
        triggerRender: (
          <span className="flex min-w-0 items-center gap-1.5">
            <ProviderIcon provider={v} className="size-3.5 shrink-0" />
            <span className="truncate">{v}</span>
          </span>
        ),
      })),
    ]
  }, [vendorsKey])

  const baseModelOptions = useMemo<SearchableSelectOption[]>(
    () =>
      baseModels.map((m) => ({
        value: m.id,
        label: `${m.display_name} (${m.id})`,
        keywords: [m.vendor, m.id, m.display_name],
        render: (
          <>
            <ProviderIcon provider={m.vendor} className="size-4 shrink-0" />
            <span className="truncate">
              {m.display_name} ({m.id})
            </span>
          </>
        ),
        triggerRender: (
          <span className="flex min-w-0 items-center gap-1.5">
            <ProviderIcon provider={m.vendor} className="size-3.5 shrink-0" />
            <span className="truncate">
              {m.display_name} ({m.id})
            </span>
          </span>
        ),
      })),
    [baseModels],
  )

  const timezoneOptions = useMemo<SearchableSelectOption[]>(() => {
    const list = ALL_TIME_PRICE_TIMEZONES.includes(tpTimezone)
      ? ALL_TIME_PRICE_TIMEZONES
      : [tpTimezone, ...ALL_TIME_PRICE_TIMEZONES]
    return list.map((tz) => ({
      value: tz,
      label: tz,
      render: <span className="truncate font-mono">{tz}</span>,
      triggerRender: <span className="truncate font-mono">{tz}</span>,
    }))
  }, [tpTimezone])

  const tagCategoryOptions = useMemo<SearchableSelectOption[]>(
    () =>
      (Object.keys(CATEGORY_META) as TagCategory[]).map((cat) => ({
        value: cat,
        label: CATEGORY_META[cat].label,
        keywords: [cat],
      })),
    [],
  )
  const tagMap = new Map(tags.map((t) => [t.id, t]))

  const filteredModels = baseModels.filter((m) => {
    if (vendorFilter !== "all" && m.vendor !== vendorFilter) return false
    if (statusFilter === "active" && !m.is_active) return false
    if (statusFilter === "inactive" && m.is_active) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      m.id.toLowerCase().includes(q) ||
      m.display_name.toLowerCase().includes(q) ||
      m.vendor.toLowerCase().includes(q)
    )
  })
  const modelPages = usePagedRows(
    filteredModels,
    JSON.stringify([search.trim(), vendorFilter, statusFilter]),
  )

  function modelTimezone(modelId: string, excludeId?: string): string | null {
    const active = timePrices.find(
      (tp) => tp.base_model_id === modelId && tp.is_active && tp.id !== excludeId,
    )
    return active?.timezone ?? null
  }

  function openTimePriceModal(item: ModelTimePrice | null) {
    setEditingTp(item)
    if (item) {
      setTpModelId(item.base_model_id)
      setTpName(item.name)
      setTpWindows(item.windows.length > 0 ? item.windows : [DEFAULT_TIME_WINDOW])
      setTpWeekdays(item.weekdays)
      setTpTimezone(item.timezone)
      setTpInMult((item.input_multiplier_bps / 10_000).toFixed(2))
      setTpOutMult((item.output_multiplier_bps / 10_000).toFixed(2))
    } else {
      const firstModelId = baseModels[0]?.id ?? ""
      setTpModelId(firstModelId)
      setTpName("")
      setTpWindows([DEFAULT_TIME_WINDOW])
      setTpWeekdays([...WEEKDAY_PRESETS[0].days])
      setTpTimezone(modelTimezone(firstModelId) ?? DEFAULT_TIME_PRICE_TIMEZONE)
      setTpInMult("0.50")
      setTpOutMult("0.50")
    }
    setTpDialogOpen(true)
  }

  const tpWindowsError = validateTimeWindows(tpWindows)
  const tpNextWindow = tpWindows.length < MAX_TIME_WINDOWS ? nextTimeWindow(tpWindows) : null

  function updateTpWindow(index: number, patch: Partial<TimeWindow>) {
    setTpWindows((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  function toggleTpWeekday(day: number) {
    setTpWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    )
  }

  function handleTpModelChange(modelId: string) {
    setTpModelId(modelId)
    const timezone = modelTimezone(modelId, editingTp?.id)
    if (timezone) setTpTimezone(timezone)
  }

  function findTimePriceConflict(
    candidate: Pick<
      ModelTimePrice,
      "base_model_id" | "windows" | "weekdays" | "timezone"
    >,
    excludeId?: string,
  ): string | null {
    for (const other of timePrices) {
      if (other.id === excludeId || other.base_model_id !== candidate.base_model_id || !other.is_active) {
        continue
      }
      if (other.timezone !== candidate.timezone) {
        return t("同一模型的启用时段必须使用相同时区，已启用时段「{{name}}」使用 {{timezone}}", { name: other.name, timezone: other.timezone })
      }
      const sharesDay = other.weekdays.some((day) => candidate.weekdays.includes(day))
      if (!sharesDay) continue
      const overlapped = other.windows.find((window) =>
        candidate.windows.some((item) => windowsOverlap(item, window)),
      )
      if (overlapped) {
        return t("与同模型已启用时段「{{name}} ({{weekdays}} {{timeWindow}})」存在时间重叠", { name: other.name, weekdays: formatWeekdays(other.weekdays), timeWindow: formatTimeWindow(overlapped) })
      }
    }
    return null
  }

  async function handleSaveTimePrice(e: FormEvent) {
    e.preventDefault()
    if (savingTp) return
    const name = tpName.trim()
    if (!tpModelId || !name) {
      toast.error(t("请选择关联模型并填写时段名称"), t("信息不完整"))
      return
    }
    if (tpWindowsError) {
      toast.error(tpWindowsError, t("时间段无效"))
      return
    }
    if (tpWeekdays.length === 0) {
      toast.error(t("请至少选择一天"), t("生效星期未选择"))
      return
    }
    const inBps = multiplierInputToBps(tpInMult)
    const outBps = multiplierInputToBps(tpOutMult)
    const inRange = (bps: number | null) => bps !== null && bps >= 100 && bps <= 100_000
    if (!inRange(inBps) || !inRange(outBps)) {
      toast.error(t("输入与输出倍数需在 0.01 ~ 10.00 之间（如 0.50 表示 5 折）"), t("倍数格式错误"))
      return
    }

    const input = {
      base_model_id: tpModelId,
      name,
      windows: tpWindows,
      weekdays: tpWeekdays,
      timezone: tpTimezone,
      input_multiplier_bps: inBps as number,
      output_multiplier_bps: outBps as number,
    }
    if (editingTp?.is_active ?? true) {
      const conflict = findTimePriceConflict(input, editingTp?.id)
      if (conflict) {
        toast.error(conflict, t("时段校验未通过"))
        return
      }
    }

    setSavingTp(true)
    try {
      if (editingTp) {
        await updateTimePrice(editingTp.id, input)
      } else {
        await createTimePrice(input)
      }
      setTpDialogOpen(false)
      toast.success(t("已保存分时策略「{{name}}」", { name }), t("分时定价已更新"))
    } catch (error) {
      toast.error(errorMessage(error, t("分时时段保存失败")), t("保存失败"))
    } finally {
      setSavingTp(false)
    }
  }

  async function handleToggleTimePrice(tp: ModelTimePrice, checked: boolean) {
    if (checked) {
      const conflict = findTimePriceConflict(tp, tp.id)
      if (conflict) {
        toast.error(conflict, t("无法启用"))
        return
      }
    }
    setPendingTpIds((prev) => new Set(prev).add(tp.id))
    try {
      await setTimePriceActive(tp.id, checked)
      toast.success(checked ? t("已启用「{{name}}」", { name: tp.name }) : t("已停用「{{name}}」", { name: tp.name }), t("分时策略已更新"))
    } catch (error) {
      toast.error(errorMessage(error, t("分时时段状态更新失败")), checked ? t("启用失败") : t("停用失败"))
    } finally {
      setPendingTpIds((prev) => {
        const next = new Set(prev)
        next.delete(tp.id)
        return next
      })
    }
  }

  async function handleDeleteTimePrice(tp: ModelTimePrice) {
    try {
      await deleteTimePrice(tp.id)
      toast.success(t("已删除分时时段「{{name}}」", { name: tp.name }), t("已删除"))
    } catch (error) {
      toast.error(errorMessage(error, t("分时时段删除失败")), t("删除失败"))
    }
  }

  function openTagModal(item: ModelTag | null) {
    setEditingTag(item)
    if (item) {
      setTagId(item.id)
      setTagName(item.name)
      setTagCategory(item.category)
      setTagSortOrder(String(item.sort_order))
    } else {
      setTagId("")
      setTagName("")
      setTagCategory("capability")
      setTagSortOrder(String(tags.reduce((max, t) => Math.max(max, t.sort_order), 0) + 10))
    }
    setTagDialogOpen(true)
  }

  async function handleSaveTag(e: FormEvent) {
    e.preventDefault()
    if (savingTag) return
    const cleanId = tagId.trim().toLowerCase()
    if (!editingTag && !/^[a-z0-9][a-z0-9-]*$/.test(cleanId)) {
      toast.error(t("标签标识仅限小写字母、数字和连字符，如 vision、long-context"), t("标识格式错误"))
      return
    }
    if (!editingTag && tags.some((t) => t.id === cleanId)) {
      toast.error(t("标签标识 \"{{cleanId}}\" 已存在", { cleanId }), t("保存失败"))
      return
    }
    const cleanName = tagName.trim()
    if (!cleanName) {
      toast.error(t("请填写标签显示名称"), t("信息不完整"))
      return
    }
    const sortOrder = Number(tagSortOrder)
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 99999) {
      toast.error(t("排序值须为 0 到 99999 的整数"), t("排序值错误"))
      return
    }
    const input = { name: cleanName, category: tagCategory, sort_order: sortOrder }
    setSavingTag(true)
    try {
      if (editingTag) {
        await updateTag(editingTag.id, input)
      } else {
        await createTag({ id: cleanId, ...input })
      }
      setTagDialogOpen(false)
      toast.success(t("标签「{{cleanName}}」已保存", { cleanName }), editingTag ? t("标签已更新") : t("标签已新增"))
    } catch (error) {
      toast.error(errorMessage(error, t("标签保存失败，请稍后重试")), t("保存失败"))
    } finally {
      setSavingTag(false)
    }
  }

  async function handleDeleteTag(tag: ModelTag) {
    try {
      await deleteTag(tag.id)
      toast.success(t("已删除标签「{{name}}」", { name: tag.name }), t("已删除"))
    } catch (error) {
      toast.error(errorMessage(error, t("标签删除失败，请稍后重试")), t("删除失败"))
    }
  }

  return (
    <div className="space-y-5">
      {/* 页头与主操作 */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("模型与定价中心")}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("统一维护平台标准模型目录、缓存读写基准价、长上下文阶梯与分时闲时折扣")}
          </p>
        </div>

        <div>
          {tab === "models" && (
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => setBatchImportOpen(true)}>
                <DatabaseZapIcon data-icon="inline-start" />
                {t("从价格库批量导入")}
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setEditingModel(null)
                  setModelDialogOpen(true)
                }}
              >
                <PlusIcon data-icon="inline-start" />
                {t("新增标准模型")}
              </Button>
            </div>
          )}
          {tab === "time-prices" && (
            <Button
              size="sm"
              disabled={baseModels.length === 0}
              onClick={() => openTimePriceModal(null)}
            >
              <PlusIcon data-icon="inline-start" />
              {t("新增分时时段")}
            </Button>
          )}
          {tab === "tags" && (
            <Button size="sm" onClick={() => openTagModal(null)}>
              <PlusIcon data-icon="inline-start" />
              {t("新增能力标签")}
            </Button>
          )}
        </div>
      </div>

      {/* 顶部子标签页切换 */}
      <div className="flex flex-wrap items-center gap-1.5 border-b pb-3">
        <button
          type="button"
          onClick={() => setTab("models")}
          className={cn(
            "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
            tab === "models"
              ? "bg-primary text-primary-foreground shadow-2xs"
              : "border bg-card text-muted-foreground hover:text-foreground",
          )}
        >
          <span>{t("标准模型目录")}</span>
          <span
            className={cn(
              "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
              tab === "models" ? "bg-primary-foreground/20" : "bg-muted",
            )}
          >
            {baseModels.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setTab("time-prices")}
          className={cn(
            "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
            tab === "time-prices"
              ? "bg-primary text-primary-foreground shadow-2xs"
              : "border bg-card text-muted-foreground hover:text-foreground",
          )}
        >
          <ClockIcon className="size-3.5" />
          <span>{t("分时定价（峰谷 / 闲时）")}</span>
          <span
            className={cn(
              "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
              tab === "time-prices" ? "bg-primary-foreground/20" : "bg-muted",
            )}
          >
            {timePrices.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setTab("tags")}
          className={cn(
            "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
            tab === "tags"
              ? "bg-primary text-primary-foreground shadow-2xs"
              : "border bg-card text-muted-foreground hover:text-foreground",
          )}
        >
          <TagIcon className="size-3.5" />
          <span>{t("能力标签字典")}</span>
          <span
            className={cn(
              "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
              tab === "tags" ? "bg-primary-foreground/20" : "bg-muted",
            )}
          >
            {tags.length}
          </span>
        </button>
      </div>

      {/* Tab 1: 标准模型目录 */}
      {tab === "models" && (
        <div className="space-y-4">
          <div className="flex flex-col justify-between gap-2 rounded-xl border bg-card px-4 py-3 text-xs sm:flex-row sm:items-center">
            <div className="flex min-w-0 items-start gap-2">
              <DatabaseZapIcon className="mt-0.5 size-4 shrink-0 text-primary" />
              {catalogError ? (
                <span className="text-muted-foreground">{t("价格库不可用：{{catalogError}}", { catalogError })}</span>
              ) : catalogStatus ? (
                <div className="min-w-0 space-y-0.5">
                  <div>
                    <span className="font-semibold">{t("价格库")}</span>
                    <span className="text-muted-foreground">
                      {" "}{t("· {{total}} 个模型 · 最近成功同步 {{dateTime}} ·", { total: catalogStatus.total_count.toLocaleString("en-US"), dateTime: formatDateTime(catalogStatus.last_success_at_ms) })}{" "}
                      {catalogStatus.enabled
                        ? t("每 {{percent}} 小时自动同步", { percent: Math.round(catalogStatus.interval_secs / 3600) })
                        : t("自动同步已关闭")}
                    </span>
                  </div>
                  {catalogStatus.last_run && (
                    <div className="text-[12px] text-muted-foreground">
                      {catalogStatus.last_run.trigger === "manual" ? t("上次手动同步：") : t("上次定时同步：")}
                      <span
                        className={cn(
                          catalogStatus.last_run.status === "failed" && "text-destructive",
                        )}
                      >
                        {SYNC_STATUS_LABEL[catalogStatus.last_run.status]}
                      </span>
                      {catalogStatus.last_run.error && ` · ${localizeCatalogError(catalogStatus.last_run.error)}`}
                    </div>
                  )}
                </div>
              ) : (
                <span className="text-muted-foreground">{t("正在读取价格库状态…")}</span>
              )}
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={syncing || Boolean(catalogError)}
              onClick={handleSyncCatalog}
            >
              <RefreshCwIcon className={cn(syncing && "animate-spin")} />
              {syncing ? t("同步中…") : t("立即同步价格库")}
            </Button>
          </div>

          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div className="relative max-w-xs flex-1">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("搜索模型 ID、名称或厂商…")}
                className="h-9 bg-card pl-8.5 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SearchableSelect
                ariaLabel={t("按厂商筛选")}
                value={vendorFilter}
                onValueChange={setVendorFilter}
                options={vendorOptions}
                searchPlaceholder={t("搜索厂商…")}
                emptyText={t("无匹配厂商")}
                className="w-36 bg-card"
                contentClassName="w-48"
              />

              <div className="inline-flex rounded-xl border bg-card p-0.5 text-xs">
                {(
                  [
                    ["all", t("全部")],
                    ["active", t("开放中")],
                    ["inactive", t("已停用")],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStatusFilter(key)}
                    className={cn(
                      "rounded-lg px-2.5 py-1 font-medium transition-colors",
                      statusFilter === key
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
            <TooltipProvider delay={120}>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-muted-foreground">
                    <th className="py-3 pr-2.5 pl-4 font-medium whitespace-nowrap">{t("厂商")}</th>
                    <th className="px-2.5 py-3 font-medium whitespace-nowrap">{t("标准模型")}</th>
                    <th className="px-2.5 py-3 font-medium whitespace-nowrap">{t("能力标签")}</th>
                    <th className="px-2.5 py-3 font-medium whitespace-nowrap">{t("上下文")}</th>
                    <th className="px-2.5 py-3 font-medium whitespace-nowrap">{t("基准价 (/1M)")}</th>
                    <th className="px-2.5 py-3 font-medium whitespace-nowrap">{t("缓存读")}</th>
                    <th className="px-2.5 py-3 font-medium whitespace-nowrap">{t("缓存写")}</th>
                    <th className="px-2.5 py-3 font-medium whitespace-nowrap">{t("长上下文阈值")}</th>
                    <th className="px-2.5 py-3 font-medium whitespace-nowrap">{t("长上下文价")}</th>
                    <th className="px-2.5 py-3 text-center font-medium whitespace-nowrap">{t("在售报价")}</th>
                    <th className="px-2.5 py-3 text-center font-medium whitespace-nowrap">{t("开放状态")}</th>
                    <th className="py-3 pr-4 pl-3 text-right font-medium whitespace-nowrap">{t("操作")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {modelPages.items.map((model) => {
                    const catalogEntry = model.price_source_key
                      ? catalogEntries.get(model.price_source_key)
                      : undefined
                    const drifted = catalogDrift(model, catalogEntry)
                    const activeOfferCount = listings.filter(
                      (l) => l.base_model_id === model.id && l.status === "active",
                    ).length
                    const modelTags = model.tag_ids
                      .map((tid) => tagMap.get(tid))
                      .filter((t): t is ModelTag => Boolean(t))
                    const hasLongContext =
                      model.long_context_enabled && model.long_context_threshold !== null
                    const longContextInputPriceMicros = Math.round(
                      (model.input_price_micros * model.long_context_input_multiplier_bps) / 10_000,
                    )
                    const longContextOutputPriceMicros = Math.round(
                      (model.output_price_micros * model.long_context_output_multiplier_bps) /
                        10_000,
                    )
                    return (
                      <tr
                        key={model.id}
                        className={cn(
                          "transition-colors hover:bg-muted/30",
                          !model.is_active && "opacity-60",
                        )}
                      >
                        <td className="py-3.5 pr-2.5 pl-4 whitespace-nowrap">
                          <Badge variant="outline" className="text-[12px]">
                            <ProviderIcon provider={model.vendor} className="size-3.5" />
                            {model.vendor}
                          </Badge>
                        </td>

                        <td className="px-2.5 py-3.5 whitespace-nowrap">
                          <div className="font-semibold text-foreground">{model.display_name}</div>
                          <div className="mt-0.5 font-mono text-[12px] text-muted-foreground">
                            {model.id}
                          </div>
                        </td>

                        <td className="min-w-[132px] max-w-[168px] px-2.5 py-3.5">
                          {modelTags.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1">
                              {modelTags.slice(0, MAX_VISIBLE_MODEL_TAGS).map((t) => (
                                <span
                                  key={t.id}
                                  className="rounded-md bg-secondary px-1.5 py-0.5 text-[12px] text-secondary-foreground"
                                >
                                  {t.name}
                                </span>
                              ))}
                              {modelTags.length > MAX_VISIBLE_MODEL_TAGS && (
                                <Tooltip>
                                  <TooltipTrigger
                                    type="button"
                                    aria-label={t("查看全部 {{count}} 个能力标签", { count: modelTags.length })}
                                    className="inline-flex cursor-default items-center rounded-md border border-border/70 bg-muted/60 px-1.5 py-0.5 font-mono text-[12px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary"
                                  >
                                    +{modelTags.length - MAX_VISIBLE_MODEL_TAGS}
                                  </TooltipTrigger>
                                  <TooltipContent align="start" className="max-w-64 p-2.5">
                                    <div className="mb-1.5 text-[12px] font-medium text-muted-foreground">
                                      {t("全部能力标签 ({{count}})", { count: modelTags.length })}
                                    </div>
                                    <div className="flex flex-wrap gap-1">
                                      {modelTags.map((t) => (
                                        <span
                                          key={t.id}
                                          className="rounded-md bg-secondary px-1.5 py-0.5 text-[12px] text-secondary-foreground"
                                        >
                                          {t.name}
                                        </span>
                                      ))}
                                    </div>
                                  </TooltipContent>
                                </Tooltip>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>

                        <td className="px-2.5 py-3.5 font-mono font-medium whitespace-nowrap">
                          {model.image_prices_micros ? "—" : formatTokens(model.context_length)}
                        </td>

                        <td className="px-2.5 py-3.5 font-mono whitespace-nowrap">
                          {model.image_prices_micros ? (
                            scaledImagePrices(model.image_prices_micros).map(({ size, micros }) => (
                              <div key={size}>
                                <span className="text-muted-foreground">{size}</span>{" "}
                                <span className="font-semibold text-foreground">
                                  {t("{{price}}/张", { price: formatUnitPrice(micros) })}
                                </span>
                              </div>
                            ))
                          ) : (
                            <>
                              <div className="font-semibold text-foreground">
                                {t("入 {{unitPrice}}", { unitPrice: formatUnitPrice(model.input_price_micros) })}
                              </div>
                              <div className="mt-0.5 text-muted-foreground">
                                {t("出 {{unitPrice}}", { unitPrice: formatUnitPrice(model.output_price_micros) })}
                              </div>
                            </>
                          )}
                          {drifted && catalogEntry && (
                            <Badge
                              variant="warning"
                              className="mt-1 text-[11px]"
                              title={t("价格库 {{model_key}}：入 {{unitPrice}} / 出 {{unitPrice2}}", { model_key: catalogEntry.model_key, unitPrice: formatUnitPrice(catalogEntry.input_price_micros), unitPrice2: formatUnitPrice(catalogEntry.output_price_micros) })}
                            >
                              {t("参考价已变更")}
                            </Badge>
                          )}
                        </td>

                        <td className="px-2.5 py-3.5 font-mono whitespace-nowrap">
                          {model.image_prices_micros ? (
                            <span className="text-muted-foreground">—</span>
                          ) : model.cache_read_price_micros !== null ? (
                            <span className="font-medium text-success">
                              {formatUnitPrice(model.cache_read_price_micros)}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">{t("同输入")}</span>
                          )}
                        </td>

                        <td className="px-2.5 py-3.5 font-mono text-[12px] whitespace-nowrap">
                          {model.image_prices_micros ? (
                            <span className="text-muted-foreground">—</span>
                          ) : (
                            <>
                              <div className="text-foreground">
                                <span className="text-muted-foreground">5m </span>
                                {model.cache_write_5m_price_micros !== null
                                  ? formatUnitPrice(model.cache_write_5m_price_micros)
                                  : t("同输入")}
                              </div>
                              <div className="mt-0.5 text-muted-foreground">
                                <span>1h </span>
                                {model.cache_write_1h_price_micros !== null
                                  ? formatUnitPrice(model.cache_write_1h_price_micros)
                                  : t("同输入")}
                              </div>
                            </>
                          )}
                        </td>

                        <td className="px-2.5 py-3.5 whitespace-nowrap">
                          {hasLongContext && model.long_context_threshold !== null ? (
                            <Badge variant="warning">
                              <SparklesIcon />
                              &gt;{formatTokens(model.long_context_threshold)}
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">{t("未开启")}</span>
                          )}
                        </td>

                        <td className="px-2.5 py-3.5 font-mono whitespace-nowrap">
                          {hasLongContext ? (
                            <>
                              <div className="font-medium text-foreground">
                                {t("入 {{unitPrice}}", { unitPrice: formatUnitPrice(longContextInputPriceMicros) })}{" "}
                                <span className="text-[12px] font-normal text-muted-foreground">
                                  ({formatMultiplierFromBps(model.long_context_input_multiplier_bps)})
                                </span>
                              </div>
                              <div className="mt-0.5 text-muted-foreground">
                                {t("出 {{unitPrice}}", { unitPrice: formatUnitPrice(longContextOutputPriceMicros) })}{" "}
                                <span className="text-[12px]">
                                  ({formatMultiplierFromBps(model.long_context_output_multiplier_bps)})
                                </span>
                              </div>
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>

                        <td className="px-2.5 py-3.5 text-center font-mono whitespace-nowrap">
                          {activeOfferCount > 0 ? t("{{activeOfferCount}} 家", { activeOfferCount }) : "0"}
                        </td>

                        <td className="px-2.5 py-3.5 text-center whitespace-nowrap">
                          <Switch
                            checked={model.is_active}
                            disabled={pendingModelIds.has(model.id)}
                            aria-label={t("切换 {{display_name}} 状态", { display_name: model.display_name })}
                            onCheckedChange={(checked) => toggleModelActive(model, checked)}
                          />
                        </td>

                        <td className="py-3.5 pr-4 pl-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-2">
                            <Button
                              size="xs"
                              variant="outline"
                              className="px-2.5"
                              onClick={() => {
                                setEditingModel(model)
                                setModelDialogOpen(true)
                              }}
                            >
                              <PencilIcon />
                              {t("编辑")}
                            </Button>
                            <Button
                              size="xs"
                              variant="destructive"
                              className="px-2.5"
                              disabled={pendingModelIds.has(model.id)}
                              onClick={() => setDeletingModel(model)}
                            >
                              <Trash2Icon />
                              {t("删除")}
                            </Button>
                          </div>
                          {drifted && catalogEntry && (
                            <div className="mt-1.5 flex justify-end">
                              <Button
                                size="xs"
                                variant="outline"
                                className="px-2.5"
                                disabled={pendingModelIds.has(model.id)}
                                onClick={() => applyCatalogPrice(model, catalogEntry)}
                              >
                                <RefreshCwIcon />
                                {t("应用参考价")}
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                  {filteredModels.length === 0 && (
                    <tr>
                      <td colSpan={12} className="px-5 py-10 text-center text-muted-foreground">
                        {baseModelsError ? (
                          <div className="flex flex-col items-center gap-3">
                            <span>{baseModelsError}</span>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={baseModelsLoading}
                              onClick={() => void refreshBaseModels()}
                            >
                              {baseModelsLoading ? t("加载中…") : t("重新加载")}
                            </Button>
                          </div>
                        ) : baseModelsLoading && baseModels.length === 0 ? (
                          t("标准模型加载中…")
                        ) : baseModels.length === 0 ? (
                          t("暂无标准模型，点击右上角「新增标准模型」开始添加")
                        ) : (
                          t("没有符合筛选条件的模型")
                        )}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            </TooltipProvider>
            {modelPages.total > 0 && <Pagination list={modelPages} unit={t("个")} />}
          </div>
        </div>
      )}

      {/* Tab 2: 分时定价 */}
      {tab === "time-prices" && (
        <div className="space-y-4">
          <div className="rounded-2xl border bg-card p-4 text-xs text-muted-foreground">
            {t("按网关收到请求的时间在目标时区判定。当结束时间小于开始时间（如")}{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground">
              23:00 ~ 07:00
            </code>
            {t("）自动按跨零点时段处理，零点之后的部分按次日的星期判断；同一标准模型在同一天的启用时段不允许重叠，未命中任何时段时按原价")}{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground">1.00x</code>{" "}{t("计费。")}
          </div>

          {timePricesError && timePrices.length === 0 && (
            <div className="flex flex-col items-center gap-3 rounded-2xl border bg-card px-4 py-10 text-center text-xs text-muted-foreground">
              <span>{timePricesError}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={timePricesLoading}
                onClick={() => void refreshTimePrices()}
              >
                {timePricesLoading ? t("加载中…") : t("重新加载")}
              </Button>
            </div>
          )}

          {timePricesLoading && timePrices.length === 0 && !timePricesError && (
            <div className="rounded-2xl border bg-card px-4 py-10 text-center text-xs text-muted-foreground">
              {t("分时定价加载中…")}
            </div>
          )}

          {!timePricesLoading && !timePricesError && timePrices.length === 0 && (
            <div className="rounded-2xl border bg-card px-4 py-10 text-center text-xs text-muted-foreground">
              {t("暂无分时时段，点击右上角「新增分时时段」创建")}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {timePrices.map((tp) => {
              const model = baseModels.find((m) => m.id === tp.base_model_id)
              const crossMidnight = tp.windows.some(
                (window) => parseMinutes(window.end_time) < parseMinutes(window.start_time),
              )
              const segments = tp.windows.flatMap(toMinuteSegments)
              const markers =
                tp.windows.length === 1
                  ? buildTimelineMarkers(tp.windows[0].start_time, tp.windows[0].end_time)
                  : []
              return (
                <div
                  key={tp.id}
                  className={cn(
                    "flex flex-col justify-between rounded-2xl border bg-card p-4 shadow-2xs transition-opacity",
                    !tp.is_active && "opacity-60",
                  )}
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">{tp.name}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                            {tp.timezone}
                          </span>
                          <Badge variant="default">{formatWeekdays(tp.weekdays)}</Badge>
                          {crossMidnight && <Badge variant="outline">{t("跨零点")}</Badge>}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                          {model && <ProviderIcon provider={model.vendor} className="size-3.5 shrink-0" />}
                          <span className="truncate">
                            {model?.display_name ?? tp.base_model_id} ({tp.base_model_id})
                          </span>
                        </div>
                      </div>
                      <Switch
                        checked={tp.is_active}
                        aria-label={t("启用 {{name}}", { name: tp.name })}
                        disabled={pendingTpIds.has(tp.id)}
                        onCheckedChange={(checked) => void handleToggleTimePrice(tp, checked)}
                      />
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border bg-background p-2.5 text-xs">
                      <div>
                        <div className="text-[12px] text-muted-foreground">{t("生效时段")}</div>
                        <div className="mt-0.5 font-mono font-semibold">
                          {tp.windows.map((window) => (
                            <div key={formatTimeWindow(window)} className="whitespace-nowrap">
                              {window.start_time} ~ {window.end_time}
                            </div>
                          ))}
                        </div>
                      </div>
                      <div>
                        <div className="text-[12px] text-muted-foreground">{t("输入倍数")}</div>
                        <div className="mt-0.5 font-mono font-semibold text-success">
                          {formatMultiplierFromBps(tp.input_multiplier_bps)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[12px] text-muted-foreground">{t("输出倍数")}</div>
                        <div className="mt-0.5 font-mono font-semibold text-success">
                          {formatMultiplierFromBps(tp.output_multiplier_bps)}
                        </div>
                      </div>
                    </div>

                    {/* 24 小时时间轴可视化覆盖条 */}
                    <div className="mt-3 space-y-1">
                      {markers.length > 0 && (
                        <div className="relative h-4 font-mono text-[11px] leading-none font-semibold text-primary">
                          {markers.map((m, i) => (
                            <span key={i} style={m.style} className="absolute whitespace-nowrap">
                              {m.label}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="relative h-2.5 overflow-hidden rounded-full bg-muted">
                        {segments.map(([s, e], i) => (
                          <div
                            key={i}
                            style={{
                              left: `${(s / 1440) * 100}%`,
                              width: `${((e - s) / 1440) * 100}%`,
                            }}
                            className="absolute inset-y-0 bg-primary"
                          />
                        ))}
                        <span className="pointer-events-none absolute inset-y-0 left-1/4 w-px bg-background/70" />
                        <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-background/70" />
                        <span className="pointer-events-none absolute inset-y-0 left-3/4 w-px bg-background/70" />
                      </div>
                      <div className="relative h-4 font-mono text-[11px] leading-none text-muted-foreground">
                        <span className="absolute left-0">00:00</span>
                        <span className="absolute left-1/4 -translate-x-1/2">06:00</span>
                        <span className="absolute left-1/2 -translate-x-1/2">12:00</span>
                        <span className="absolute left-3/4 -translate-x-1/2">18:00</span>
                        <span className="absolute right-0">24:00</span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-end gap-2 border-t pt-3">
                    <Button
                      size="xs"
                      variant="outline"
                      className="px-2.5"
                      onClick={() => openTimePriceModal(tp)}
                    >
                      <PencilIcon />
                      {t("编辑")}
                    </Button>
                    <Button
                      size="xs"
                      variant="destructive"
                      className="px-2.5"
                      onClick={() => setDeletingTp(tp)}
                    >
                      <Trash2Icon />
                      {t("删除")}
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Tab 3: 能力标签字典 */}
      {tab === "tags" && tagsError && tags.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-2xl border bg-card px-4 py-10 text-center text-xs text-muted-foreground">
          <span>{tagsError}</span>
          <Button size="sm" variant="outline" disabled={tagsLoading} onClick={() => void refreshTags()}>
            {tagsLoading ? t("加载中…") : t("重新加载")}
          </Button>
        </div>
      )}

      {tab === "tags" && tagsLoading && tags.length === 0 && !tagsError && (
        <div className="rounded-2xl border bg-card px-4 py-10 text-center text-xs text-muted-foreground">
          {t("标签字典加载中…")}
        </div>
      )}

      {tab === "tags" && (tags.length > 0 || (!tagsLoading && !tagsError)) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {(Object.keys(CATEGORY_META) as TagCategory[]).map((cat) => {
            const meta = CATEGORY_META[cat]
            const catTags = tags.filter((t) => t.category === cat)
            return (
              <div key={cat} className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
                <div className="flex items-center justify-between border-b bg-muted/40 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Badge variant={meta.badge}>{meta.label}</Badge>
                    <span className="font-mono text-xs text-muted-foreground">{cat}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">{t("{{count}} 项", { count: catTags.length })}</span>
                </div>

                <div className="divide-y">
                  {catTags.map((tag) => {
                    const usedCount = baseModels.filter((m) => m.tag_ids.includes(tag.id)).length
                    return (
                      <div
                        key={tag.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-xs transition-colors hover:bg-muted/30"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-foreground">{tag.name}</div>
                          <div className="mt-0.5 truncate font-mono text-[12px] text-muted-foreground">
                            {t("{{id}} · 排序 {{sort_order}} · {{usedCount}} 个模型", { id: tag.id, sort_order: tag.sort_order, usedCount })}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <Button
                            size="xs"
                            variant="outline"
                            className="px-2.5"
                            onClick={() => openTagModal(tag)}
                          >
                            <PencilIcon />
                            {t("编辑")}
                          </Button>
                          <Button
                            size="xs"
                            variant="destructive"
                            className="px-2.5"
                            onClick={() => setDeletingTag(tag)}
                          >
                            <Trash2Icon />
                            {t("删除")}
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                  {catTags.length === 0 && (
                    <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                      {t("暂无{{label}}标签", { label: meta.label })}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* 新增/编辑标准模型弹窗 */}
      <ModelFormDialog
        open={modelDialogOpen}
        onOpenChange={setModelDialogOpen}
        editing={editingModel}
        existingIds={baseModels.map((m) => m.id)}
        tags={tags}
        onSave={handleSaveModel}
      />

      <CatalogBatchImportDialog
        open={batchImportOpen}
        onOpenChange={setBatchImportOpen}
        existingIds={baseModels.map((m) => m.id)}
        availableTagIds={tags.map((t) => t.id)}
        onImported={() => void refreshBaseModels()}
      />

      {/* 新增/编辑分时定价弹窗 */}
      <Dialog
        open={tpDialogOpen}
        onOpenChange={(open) => {
          if (!savingTp) setTpDialogOpen(open)
        }}
      >
        <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
          <div className="space-y-1 pr-6">
            <DialogTitle>{editingTp ? t("编辑分时定价时段") : t("新增分时定价时段")}</DialogTitle>
            <DialogDescription>
              {t("可添加多个时间段，支持跨零点（如 23:00 ~ 07:00）；同一模型在同一天的启用时段不能重叠，且需使用相同时区。")}
            </DialogDescription>
          </div>

          <form noValidate onSubmit={(e) => void handleSaveTimePrice(e)} className="mt-4 space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="tp-model">{t("关联标准模型")}</Label>
              <SearchableSelect
                id="tp-model"
                value={tpModelId}
                onValueChange={handleTpModelChange}
                options={baseModelOptions}
                placeholder={t("选择标准模型")}
                searchPlaceholder={t("搜索模型名称、ID 或厂商…")}
                emptyText={t("无匹配模型")}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="tp-name">{t("时段名称")}</Label>
              <Input
                id="tp-name"
                value={tpName}
                onChange={(e) => setTpName(e.target.value)}
                maxLength={64}
                placeholder={t("如 夜间闲时五折")}
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>{t("生效星期")}</Label>
                <div className="flex items-center gap-2 text-[12px]">
                  {WEEKDAY_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setTpWeekdays([...preset.days])}
                      className={cn(
                        "transition-colors hover:text-primary",
                        sameWeekdays(preset.days, tpWeekdays)
                          ? "font-medium text-primary"
                          : "text-muted-foreground",
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {WEEKDAYS.map((day) => {
                  const selected = tpWeekdays.includes(day.value)
                  return (
                    <button
                      key={day.value}
                      type="button"
                      aria-label={t("周{{label}}", { label: day.label })}
                      aria-pressed={selected}
                      onClick={() => toggleTpWeekday(day.value)}
                      className={cn(
                        "h-9 rounded-xl border text-xs font-medium transition-colors",
                        selected
                          ? "border-primary bg-primary/10 text-primary"
                          : "bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {day.label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label>{t("生效时间段（含开始，不含结束）")}</Label>
                <button
                  type="button"
                  onClick={() => setTpWindows([FULL_DAY_WINDOW])}
                  className="text-[12px] text-primary hover:underline"
                >
                  {t("设为全天")}
                </button>
              </div>
              <div className="space-y-2">
                {tpWindows.map((window, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <TimeSelect
                        aria-label={t("第 {{value}} 段开始时间", { value: i + 1 })}
                        value={window.start_time}
                        onValueChange={(value) => updateTpWindow(i, { start_time: value })}
                      />
                    </div>
                    <span className="text-xs text-muted-foreground">{t("至")}</span>
                    <div className="min-w-0 flex-1">
                      <TimeSelect
                        aria-label={t("第 {{value}} 段结束时间", { value: i + 1 })}
                        allowEndOfDay
                        value={window.end_time}
                        onValueChange={(value) => updateTpWindow(i, { end_time: value })}
                      />
                    </div>
                    {tpWindows.length > 1 && (
                      <button
                        type="button"
                        aria-label={t("删除第 {{value}} 个时间段", { value: i + 1 })}
                        onClick={() => setTpWindows((prev) => prev.filter((_, index) => index !== i))}
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                      >
                        <XIcon className="size-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {tpWindowsError && (
                <p role="alert" className="text-xs text-destructive">
                  {tpWindowsError}
                </p>
              )}
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={!tpNextWindow}
                onClick={() => {
                  if (tpNextWindow) setTpWindows((prev) => [...prev, tpNextWindow])
                }}
              >
                <PlusIcon />
                {t("添加时间段")}
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="tp-tz">{t("时区")}</Label>
              <SearchableSelect
                id="tp-tz"
                value={tpTimezone}
                onValueChange={setTpTimezone}
                options={timezoneOptions}
                placeholder={DEFAULT_TIME_PRICE_TIMEZONE}
                searchPlaceholder={t("搜索时区，如 Shanghai、Tokyo、UTC…")}
                emptyText={t("无匹配时区")}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tp-in">{t("输入价格倍数 (0.01 ~ 10.00)")}</Label>
                <Input
                  id="tp-in"
                  value={tpInMult}
                  onChange={(e) => setTpInMult(e.target.value)}
                  className="h-9 font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tp-out">{t("输出价格倍数 (0.01 ~ 10.00)")}</Label>
                <Input
                  id="tp-out"
                  value={tpOutMult}
                  onChange={(e) => setTpOutMult(e.target.value)}
                  className="h-9 font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={savingTp}
                onClick={() => setTpDialogOpen(false)}
              >
                {t("取消")}
              </Button>
              <Button type="submit" disabled={savingTp}>
                {savingTp ? t("保存中…") : t("保存时段")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* 新增/编辑能力标签弹窗 */}
      <Dialog
        open={tagDialogOpen}
        onOpenChange={(open) => {
          if (!savingTag) setTagDialogOpen(open)
        }}
      >
        <DialogContent className="max-w-sm">
          <div className="space-y-1 pr-6">
            <DialogTitle>{editingTag ? t("编辑能力标签") : t("新增能力标签")}</DialogTitle>
            <DialogDescription>{t("统一管理模型广场筛选标签，避免拼写不一致。")}</DialogDescription>
          </div>

          <form noValidate onSubmit={handleSaveTag} className="mt-4 space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="tag-id">{t("标签标识 (小写英文/连字符)")}</Label>
              <Input
                id="tag-id"
                value={tagId}
                disabled={Boolean(editingTag)}
                onChange={(e) => setTagId(e.target.value)}
                maxLength={64}
                placeholder={t("如 vision、tools")}
                className="h-9 font-mono text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="tag-name">{t("显示名称")}</Label>
              <Input
                id="tag-name"
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                maxLength={32}
                placeholder={t("如 视觉理解")}
                className="h-9 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tag-cat">{t("所属分类")}</Label>
                <SearchableSelect
                  id="tag-cat"
                  value={tagCategory}
                  onValueChange={(value) => setTagCategory(value as TagCategory)}
                  options={tagCategoryOptions}
                  placeholder={t("选择分类")}
                  searchPlaceholder={t("搜索分类…")}
                  emptyText={t("无匹配分类")}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tag-sort">{t("排序值 (越小越前)")}</Label>
                <Input
                  id="tag-sort"
                  type="number"
                  min={0}
                  max={99999}
                  step={1}
                  value={tagSortOrder}
                  onChange={(e) => setTagSortOrder(e.target.value)}
                  className="h-9 font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={savingTag}
                onClick={() => setTagDialogOpen(false)}
              >
                {t("取消")}
              </Button>
              <Button type="submit" disabled={savingTag}>
                {savingTag ? t("保存中…") : t("保存标签")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* 删除分时策略确认弹框 */}
      <ConfirmDialog
        open={Boolean(deletingTp)}
        onOpenChange={(open) => {
          if (!open) setDeletingTp(null)
        }}
        title={t("确认删除该分时时段？")}
        description={
          deletingTp
            ? t("删除「{{name}} ({{timeWindows}})」后，该时段新请求将恢复按标准原价计费，历史账单保留但不再关联该时段。", { name: deletingTp.name, timeWindows: formatTimeWindows(deletingTp.windows) })
            : ""
        }
        confirmLabel={t("确认删除")}
        tone="destructive"
        onConfirm={() => {
          if (!deletingTp) return
          void handleDeleteTimePrice(deletingTp)
        }}
      />

      {/* 删除标准模型确认弹框 */}
      <ConfirmDialog
        open={Boolean(deletingModel)}
        onOpenChange={(open) => {
          if (!open) setDeletingModel(null)
        }}
        title={t("确认删除该标准模型？")}
        description={
          deletingModel
            ? t("删除「{{display_name}} ({{id}})」会同时删除它的标签绑定与分时定价；已有商户报价的模型无法删除，请先停用。", { display_name: deletingModel.display_name, id: deletingModel.id })
            : ""
        }
        confirmLabel={t("确认删除")}
        tone="destructive"
        onConfirm={() => {
          if (!deletingModel) return
          handleDeleteModel(deletingModel)
        }}
      />

      {/* 删除标签确认弹框 */}
      <ConfirmDialog
        open={Boolean(deletingTag)}
        onOpenChange={(open) => {
          if (!open) setDeletingTag(null)
        }}
        title={t("确认删除该能力标签？")}
        description={
          deletingTag
            ? t("删除标签「{{name}} ({{id}})」会同步解除已关联模型的标签绑定。", { name: deletingTag.name, id: deletingTag.id })
            : ""
        }
        confirmLabel={t("确认删除")}
        tone="destructive"
        onConfirm={() => {
          if (!deletingTag) return
          void handleDeleteTag(deletingTag)
        }}
      />
    </div>
  )
}
