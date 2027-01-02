import {
  CheckSquareIcon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { listMerchantChannelTiers, type ChannelTierOption } from "@/lib/channel-tiers"
import {
  bpsToMultiplierInput,
  cancelMultiplierChange,
  completeBaseUrl,
  createChannel,
  DEFAULT_MULTIPLIER_BPS,
  discoverChannelModels,
  MAX_CHANNEL_DESCRIPTION_CHARS,
  netMultiplierBps,
  listMerchantBaseModels,
  parseValidMultiplierBps,
  pickSuggestedUpstreams,
  PROTOCOL_META,
  updateChannel,
  type BaseModelOption,
  type ChannelInput,
  type ChannelProtocol,
  type ListingInput,
  type MerchantChannel,
  TIME_PRICE_MODES,
  type TimePriceMode,
} from "@/lib/channels"
import { formatMultiplierFromBps, formatPercentFromBps } from "@/lib/format"
import {
  IMAGE_SIZES,
  imagePriceInputs,
  parseImagePrice,
  parseImagePrices,
  type ImagePrices,
} from "@/lib/image-prices"
import { LIST_SEPARATOR, t } from "@/lib/i18n"
import { useMinutesUntil } from "@/lib/use-multiplier-change"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { ImagePriceChangeBadge } from "../multiplier-change-badge"
import { ImageListingPrice, ListingPrice } from "./listing-price"

type DraftModelRow = {
  id: string
  selected: boolean
  base_model_id: string
  upstream_model: string
  multiplier_input: string
  image_inputs: string[]
  rpm_input: string
  status: "active" | "paused"
  fingerprint: boolean
  source: "listing" | "upstream" | "manual"
}

type RowFilter = "all" | "selected" | "unmapped"

const MULTIPLIER_PRESETS = [0.75, 0.85, 1.0, 1.2, 1.5] as const

let draftSeq = 0

function vendorToProtocol(vendor: string): ChannelProtocol {
  if (/anthropic|claude/i.test(vendor)) return "anthropic"
  if (/gemini|google|vertex|\bpalm\b/i.test(vendor)) return "gemini"
  return "openai"
}

function vendorFamily(vendor: string): string {
  const protocol = vendorToProtocol(vendor)
  return protocol === "openai" ? vendor.trim().toLowerCase() : protocol
}

function nextDraftId() {
  draftSeq += 1
  return `draft-${draftSeq}`
}

function buildDraftRowsFromChannel(channel: MerchantChannel): DraftModelRow[] {
  return channel.models.filter((m) => m.status !== "banned").map((m) => ({
    id: m.id,
    selected: true,
    base_model_id: m.base_model_id,
    upstream_model: m.upstream_model,
    multiplier_input: bpsToMultiplierInput(m.multiplier_bps),
    image_inputs: imagePriceInputs(m.image_prices_micros),
    rpm_input: m.rpm_limit !== null ? String(m.rpm_limit) : "",
    status: m.status === "paused" && m.test_status !== "pending" ? "paused" : "active",
    fingerprint: m.fingerprint_enabled ?? true,
    source: "listing",
  }))
}

function ImagePriceInputs({
  model,
  inputs,
  required,
  onChange,
}: {
  model: string
  inputs: string[]
  required: boolean
  onChange: (inputs: string[]) => void
}) {
  const empty = inputs.every((input) => !input.trim())
  return (
    <div className="grid w-52 grid-cols-2 gap-1.5">
      {IMAGE_SIZES.map((size, index) => (
        <label key={size} className="flex items-center gap-1.5">
          <span className="w-5 shrink-0 font-mono text-[11px] text-muted-foreground">{size}</span>
          <Input
            inputMode="decimal"
            value={inputs[index]}
            onChange={(e) =>
              onChange(inputs.map((input, at) => (at === index ? e.target.value : input)))
            }
            placeholder={t("不支持")}
            aria-label={t("{{model}} 的 {{size}} 每张价格", { model, size })}
            aria-invalid={
              (required && empty) ||
              (inputs[index].trim() !== "" && parseImagePrice(inputs[index]) === null)
            }
            className="h-7 rounded-lg px-2 font-mono text-xs"
          />
        </label>
      ))}
    </div>
  )
}

export function ChannelFormDialog({
  open,
  onOpenChange,
  editingChannel,
  autoDiscover,
  baseModels,
  platformFeeBps,
  onSaved,
  onChannelChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingChannel: MerchantChannel | null
  autoDiscover: boolean
  baseModels: BaseModelOption[]
  platformFeeBps: number
  onSaved: (channel: MerchantChannel, isEdit: boolean) => void
  onChannelChange: (channel: MerchantChannel) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
        {open && (
          <ChannelFormBody
            key={editingChannel?.id ?? "new"}
            editingChannel={editingChannel}
            autoDiscover={autoDiscover}
            baseModels={baseModels}
            platformFeeBps={platformFeeBps}
            onClose={() => onOpenChange(false)}
            onSaved={onSaved}
            onChannelChange={onChannelChange}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ChannelFormBody({
  editingChannel,
  autoDiscover,
  baseModels,
  platformFeeBps,
  onClose,
  onSaved,
  onChannelChange,
}: {
  editingChannel: MerchantChannel | null
  autoDiscover: boolean
  baseModels: BaseModelOption[]
  platformFeeBps: number
  onClose: () => void
  onSaved: (channel: MerchantChannel, isEdit: boolean) => void
  onChannelChange: (channel: MerchantChannel) => void
}) {
  const { toast } = useToast()
  const [baseModelList, setBaseModelList] = useState<BaseModelOption[]>(baseModels)
  const baseModelMap = useMemo(
    () => new Map(baseModelList.map((m) => [m.id, m])),
    [baseModelList],
  )
  const listingMap = useMemo(
    () => new Map((editingChannel?.models ?? []).map((m) => [m.base_model_id, m])),
    [editingChannel],
  )
  const bannedCount = editingChannel?.models.filter((m) => m.status === "banned").length ?? 0

  const [tierId, setTierId] = useState(() => editingChannel?.tier_id ?? "")
  const [tiers, setTiers] = useState<ChannelTierOption[]>([])
  const [tiersLoaded, setTiersLoaded] = useState(false)
  const [protocol, setProtocol] = useState<ChannelProtocol>(
    () => editingChannel?.protocol ?? "openai",
  )
  const [baseUrl, setBaseUrl] = useState(
    () => editingChannel?.base_url ?? PROTOCOL_META.openai.defaultBaseUrl,
  )

  useEffect(() => {
    const controller = new AbortController()
    listMerchantChannelTiers(controller.signal)
      .then((result) => {
        setTiers(result.items)
        setTiersLoaded(true)
        if (!editingChannel && result.items.length > 0) {
          const nextProtocols = Array.from(
            new Set(result.items.map((t) => vendorToProtocol(t.vendor))),
          )
          if (!nextProtocols.includes("openai")) {
            const next = nextProtocols[0]
            setProtocol(next)
            setBaseUrl((prevUrl) =>
              !prevUrl.trim() || prevUrl.trim() === PROTOCOL_META.openai.defaultBaseUrl
                ? PROTOCOL_META[next].defaultBaseUrl
                : prevUrl,
            )
          }
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setTiersLoaded(true)
        toast.error(errorMessage(error, t("渠道类型加载失败")), t("加载失败"))
      })
    return () => controller.abort()
  }, [toast, editingChannel])

  const selectedTier = tiers.find((t) => t.id === tierId)
  const keepsInactiveTier =
    Boolean(editingChannel?.tier_id) && tierId === editingChannel?.tier_id && !selectedTier
  const availableProtocols = useMemo<ChannelProtocol[]>(() => {
    const seen = new Set<ChannelProtocol>()
    const list: ChannelProtocol[] = []
    for (const tier of tiers) {
      const p = vendorToProtocol(tier.vendor)
      if (!seen.has(p)) {
        seen.add(p)
        list.push(p)
      }
    }
    if (editingChannel && !seen.has(editingChannel.protocol)) {
      list.push(editingChannel.protocol)
    }
    return list
  }, [tiers, editingChannel])
  const effectiveProtocol: ChannelProtocol | null = availableProtocols.includes(protocol)
    ? protocol
    : (availableProtocols[0] ?? null)
  const [apiKey, setApiKey] = useState("")
  const [channelRpmInput, setChannelRpmInput] = useState(() =>
    editingChannel?.rpm_limit !== null && editingChannel?.rpm_limit !== undefined
      ? String(editingChannel.rpm_limit)
      : "",
  )
  const [description, setDescription] = useState(() => editingChannel?.description ?? "")
  const [longContextSurcharge, setLongContextSurcharge] = useState(
    () => editingChannel?.long_context_surcharge ?? true,
  )
  const [webTools, setWebTools] = useState(() => editingChannel?.web_tools ?? false)
  const [timePriceMode, setTimePriceMode] = useState<TimePriceMode>(
    () => editingChannel?.time_price_mode ?? "platform",
  )
  const [rows, setRows] = useState<DraftModelRow[]>(() =>
    editingChannel ? buildDraftRowsFromChannel(editingChannel) : [],
  )
  const isImageModel = (id: string) =>
    (baseModelMap.get(id) ?? listingMap.get(id))?.is_image ?? false
  const isImageTier = selectedTier
    ? (selectedTier.is_image ?? false)
    : (editingChannel?.models.some((m) => m.is_image) ?? false)
  const tierVendor =
    selectedTier?.vendor ??
    (tierId === editingChannel?.tier_id ? editingChannel?.tier_vendor : undefined)
  const selectableModels = modelsForTier(baseModelList)
  const showMultiplier =
    !isImageTier || rows.some((r) => r.selected && r.base_model_id && !isImageModel(r.base_model_id))
  const tokenListings = editingChannel?.models.filter((m) => !m.is_image) ?? []
  const hasPendingImagePrices =
    editingChannel?.models.some((m) => m.pending_image_prices_micros) ?? false
  const timePricedModels = baseModelList
    .filter((m) => m.has_time_price && rows.some((r) => r.selected && r.base_model_id === m.id))
    .map((m) => m.id)
  const isOpenAIVendor = (vendor: string | null | undefined) =>
    vendor?.trim().toLowerCase() === "openai"
  const showLongContextSurcharge =
    showMultiplier &&
    effectiveProtocol === "openai" &&
    (isOpenAIVendor(tierVendor) ||
      rows.some((r) => r.selected && isOpenAIVendor(baseModelMap.get(r.base_model_id)?.vendor)))
  const showWebTools =
    effectiveProtocol === "openai" &&
    rows.some(
      (r) =>
        r.selected &&
        (baseModelMap.get(r.base_model_id)?.vendor.trim().toLowerCase() === "deepseek" ||
          r.base_model_id.startsWith("deepseek")),
    )
  const [batchMultiplierInput, setBatchMultiplierInput] = useState(() => {
    const first = tokenListings.find((m) => m.status !== "banned") ?? tokenListings[0]
    return bpsToMultiplierInput(first?.multiplier_bps ?? DEFAULT_MULTIPLIER_BPS)
  })
  const [multiplierTouched, setMultiplierTouched] = useState(false)
  const pendingBps = editingChannel?.pending_multiplier_bps ?? null
  const currentBps =
    tokenListings.length > 0 ? Math.min(...tokenListings.map((m) => m.multiplier_bps)) : null
  const [cancelling, setCancelling] = useState(false)
  const pendingMinutes = useMinutesUntil(editingChannel?.multiplier_effective_at_ms ?? 0)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [hasFetched, setHasFetched] = useState(() => Boolean(editingChannel))
  const [saving, setSaving] = useState(false)
  const [upstreamOptions, setUpstreamOptions] = useState<string[]>([])
  const autoDiscoverStarted = useRef(false)

  const [rowQuery, setRowQuery] = useState("")
  const [rowFilter, setRowFilter] = useState<RowFilter>("all")

  const selectedCount = rows.filter((r) => r.selected).length
  const batchPreviewBps = parseValidMultiplierBps(batchMultiplierInput)
  const raises =
    multiplierTouched &&
    currentBps !== null &&
    batchPreviewBps !== null &&
    batchPreviewBps > currentBps
  const raiseBlocked = raises && pendingBps !== null
  const lowers =
    multiplierTouched &&
    batchPreviewBps !== null &&
    tokenListings.some((m) => batchPreviewBps < m.multiplier_bps) &&
    !raises
  const multiplierHint = describeMultiplier()
  const unifiedMultiplierInput = bpsToMultiplierInput(batchPreviewBps ?? DEFAULT_MULTIPLIER_BPS)
  const unmappedCount = rows.filter((r) => r.selected && !r.base_model_id).length
  const visibleRows = useMemo(() => {
    const q = rowQuery.trim().toLowerCase()
    return rows.filter((r) => {
      if (rowFilter === "selected" && !r.selected) return false
      if (rowFilter === "unmapped" && (!r.selected || r.base_model_id)) return false
      if (!q) return true
      return r.upstream_model.toLowerCase().includes(q) || r.base_model_id.toLowerCase().includes(q)
    })
  }, [rows, rowQuery, rowFilter])

  function modelsForTier(models: BaseModelOption[]): BaseModelOption[] {
    if (!tierId) return models
    const sameKind = models.filter((m) => (m.is_image ?? false) === isImageTier)
    if (!tierVendor) return sameKind
    const family = vendorFamily(tierVendor)
    const sameVendor = sameKind.filter((m) => vendorFamily(m.vendor) === family)
    return sameVendor.length > 0 ? sameVendor : sameKind
  }

  function handleProtocolChange(next: ChannelProtocol | null) {
    if (!next) return
    const prevDefault = PROTOCOL_META[protocol].defaultBaseUrl
    setProtocol(next)
    if (!baseUrl.trim() || baseUrl.trim() === prevDefault) {
      setBaseUrl(PROTOCOL_META[next].defaultBaseUrl)
    } else {
      const plainUrl =
        protocol === "gemini" ? baseUrl.trim().replace(/\/v1beta\/*$/, "/v1") : baseUrl
      setBaseUrl(completeBaseUrl(next, plainUrl))
    }
  }

  function handleTierChange(nextTierId: string | null) {
    if (!nextTierId) return
    setTierId(nextTierId)
    if (!editingChannel) {
      const tier = tiers.find((t) => t.id === nextTierId)
      if (tier) {
        handleProtocolChange(vendorToProtocol(tier.vendor))
      }
    }
  }

  async function handleDiscoverModels() {
    if (!baseUrl.trim()) {
      toast.error(t("请先填写上游接口地址 Base URL"), t("无法读取模型"))
      return
    }
    if (!editingChannel && !apiKey.trim()) {
      toast.error(t("请先填写上游 API Key 再读取可用模型"), t("无法读取模型"))
      return
    }

    if (!effectiveProtocol) {
      toast.error(t("平台暂未配置可用协议，请联系管理员先配置渠道类型"), t("无法读取模型"))
      return
    }

    const requestUrl = completeBaseUrl(effectiveProtocol, baseUrl)
    setBaseUrl(requestUrl)
    setFetchingModels(true)
    try {
      const [result, freshBaseModels] = await Promise.all([
        discoverChannelModels({
          protocol: effectiveProtocol,
          base_url: requestUrl,
          api_key: apiKey.trim() || undefined,
          channel_id: editingChannel?.id,
        }),
        listMerchantBaseModels(),
      ])
      setBaseModelList(freshBaseModels)
      const freshIds = new Set(
        modelsForTier(freshBaseModels).map((m) => m.id),
      )
      const suggested = pickSuggestedUpstreams(result.models)
      const suggestionByUpstream = new Map(
        result.models.map((m) => [m.upstream_model.toLowerCase(), m.suggested_base_model_id]),
      )
      setUpstreamOptions(result.models.map((m) => m.upstream_model))

      const usedBaseIds = new Set(rows.filter((r) => r.base_model_id).map((r) => r.base_model_id))
      const canAutoMap = (upstream: string, suggestion: string | null): suggestion is string =>
        suggestion !== null &&
        freshIds.has(suggestion) &&
        suggested.get(suggestion) === upstream &&
        !usedBaseIds.has(suggestion)

      let filledCount = 0
      const updatedRows = rows.map((r) => {
        if (r.base_model_id || r.source !== "upstream") return r
        const suggestion = suggestionByUpstream.get(r.upstream_model.toLowerCase()) ?? null
        if (!canAutoMap(r.upstream_model, suggestion)) return r
        usedBaseIds.add(suggestion)
        filledCount += 1
        return { ...r, base_model_id: suggestion }
      })

      const knownUpstreams = new Set(rows.map((r) => r.upstream_model.trim().toLowerCase()))
      const matched: DraftModelRow[] = []
      const unmapped: DraftModelRow[] = []
      for (const model of result.models) {
        if (knownUpstreams.has(model.upstream_model.toLowerCase())) continue
        const suggestion = model.suggested_base_model_id
        const autoMap = canAutoMap(model.upstream_model, suggestion)
        if (autoMap) usedBaseIds.add(suggestion)
        const row: DraftModelRow = {
          id: nextDraftId(),
          selected: false,
          base_model_id: autoMap ? suggestion : "",
          upstream_model: model.upstream_model,
          multiplier_input: unifiedMultiplierInput,
          image_inputs: imagePriceInputs(null),
          rpm_input: "",
          status: "active",
          fingerprint: true,
          source: "upstream",
        }
        if (autoMap) matched.push(row)
        else unmapped.push(row)
      }
      const additions = [...matched, ...unmapped]
      setRows([...updatedRows, ...additions])
      setHasFetched(true)

      if (additions.length > 0) {
        toast.success(
          t("上游共 {{count}} 个模型，新增 {{count2}} 行（{{count3}} 个已自动匹配标准模型），默认未上架，请打开需要上架的模型（延迟 {{latency_ms}} ms）", { count: result.models.length, count2: additions.length, count3: matched.length, latency_ms: result.latency_ms }),
          t("模型读取成功"),
        )
      } else {
        toast(
          filledCount > 0
            ? t("上游共 {{count}} 个模型，已为 {{filledCount}} 个已列出的模型补上标准模型", { count: result.models.length, filledCount })
            : t("上游共 {{count}} 个模型，均已在列表中", { count: result.models.length }),
          t("读取完成"),
        )
      }
    } catch (error) {
      toast.error(errorMessage(error, t("读取上游模型失败，请稍后重试")), t("读取失败"))
    } finally {
      setFetchingModels(false)
    }
  }

  useEffect(() => {
    if (!autoDiscover || autoDiscoverStarted.current) return
    autoDiscoverStarted.current = true
    void handleDiscoverModels()
  })

  function describeMultiplier() {
    if (currentBps === null) return null
    if (lowers) {
      return {
        className: "text-success",
        text:
          pendingBps !== null
            ? t("降价保存后立即生效，并取消还没生效的涨价。")
            : t("降价保存后立即生效。"),
      }
    }
    if (pendingBps !== null) {
      const when = pendingMinutes > 0 ? t("约 {{count}} 分钟后生效", { count: pendingMinutes }) : t("即将生效")
      return {
        className: raiseBlocked ? "text-destructive" : "text-warning",
        text: t("已提交调为 {{multiplier}}，{{when}}；生效前只能把倍率降到 {{multiplier2}} 以下，其他设置可以照常保存。", { multiplier: formatMultiplierFromBps(pendingBps), when, multiplier2: formatMultiplierFromBps(currentBps) }),
      }
    }
    if (raises) {
      return {
        className: "text-warning",
        text: t("涨价会先在模型广场预告，10 分钟后才生效；等待期间按原倍率计费，不能再涨。"),
      }
    }
    return {
      className: "text-muted-foreground",
      text: t("降价保存后立即生效；涨价会先在模型广场预告，10 分钟后才生效。"),
    }
  }

  async function handleCancelMultiplierChange() {
    if (!editingChannel || cancelling) return
    setCancelling(true)
    try {
      onChannelChange(await cancelMultiplierChange(editingChannel.id))
      toast.success(t("已取消，继续按当前价格计费"), t("调价已取消"))
    } catch (error) {
      toast.error(errorMessage(error, t("取消失败，请稍后重试")), t("取消失败"))
    } finally {
      setCancelling(false)
    }
  }

  function changeUnifiedMultiplier(valueStr: string) {
    setMultiplierTouched(true)
    setBatchMultiplierInput(valueStr)
    const bps = parseValidMultiplierBps(valueStr)
    if (bps === null) return
    const formatted = bpsToMultiplierInput(bps)
    setRows((prev) => prev.map((r) => ({ ...r, multiplier_input: formatted })))
  }

  function handleAddManualRow() {
    const usedIds = new Set(rows.map((r) => r.base_model_id))
    const fallback = selectableModels.find((m) => !usedIds.has(m.id)) ?? selectableModels[0]
    if (!fallback) {
      toast.error(isImageTier ? t("平台暂无可上架的生图模型，请联系管理员") : t("平台暂无可上架的标准模型，请联系管理员"), t("无法添加"))
      return
    }

    setRows((prev) => [
      ...prev,
      {
        id: nextDraftId(),
        selected: true,
        base_model_id: fallback.id,
        upstream_model: fallback.id,
        multiplier_input: unifiedMultiplierInput,
        image_inputs: imagePriceInputs(null),
        rpm_input: "",
        status: "active",
        fingerprint: true,
        source: "manual",
      },
    ])
    setHasFetched(true)
  }

  function toggleAll(checked: boolean) {
    const visibleIds = new Set(visibleRows.map((r) => r.id))
    setRows((prev) => prev.map((r) => (visibleIds.has(r.id) ? { ...r, selected: checked } : r)))
  }

  function updateRow(id: string, patch: Partial<DraftModelRow>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  function removeRow(id: string) {
    setRows((prev) => prev.filter((r) => r.id !== id))
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return

    if (!tierId) {
      toast.error(t("请选择渠道类型"), t("表单校验"))
      return
    }

    const trimmedUrl = completeBaseUrl(effectiveProtocol ?? protocol, baseUrl)
    if (!/^https:\/\/.+/.test(trimmedUrl)) {
      toast.error(t("请填写合法的 https:// 接口地址"), t("表单校验"))
      return
    }

    if (!editingChannel && !apiKey.trim()) {
      toast.error(t("新增渠道时必须填写上游 API Key"), t("表单校验"))
      return
    }

    if (raiseBlocked) {
      toast.error(t("上一次涨价还未生效，生效前只能降低倍率"), t("不能涨价"))
      return
    }

    let parsedChannelRpm: number | null = null
    if (channelRpmInput.trim()) {
      const n = Number(channelRpmInput.trim())
      if (!Number.isInteger(n) || n <= 0) {
        toast.error(t("渠道 RPM 上限必须为正整数，或留空表示不限"), t("表单校验"))
        return
      }
      parsedChannelRpm = n
    }

    const selectedRows = rows.filter((r) => r.selected)
    if (!editingChannel && selectedRows.length === 0) {
      toast.error(t("请至少勾选 1 个模型并设置价格后再保存"), t("未选择模型"))
      return
    }

    const unmappedRows = selectedRows.filter((r) => !r.base_model_id)
    if (unmappedRows.length > 0) {
      setRowFilter("unmapped")
      setRowQuery("")
      toast.error(
        t("还有 {{count}} 个已勾选的上游模型未选择标准模型（如 {{upstream_model}}），请选择标准模型或取消勾选", { count: unmappedRows.length, upstream_model: unmappedRows[0].upstream_model }),
        t("未选择标准模型"),
      )
      return
    }

    const seenBaseModels = new Set<string>()
    const nextModels: ListingInput[] = []

    for (const row of selectedRows) {
      const baseId = row.base_model_id.trim()
      const upstream = row.upstream_model.trim()
      if (!baseId || !upstream) {
        toast.error(t("已勾选模型的标准模型与上游映射名不能为空"), t("表单校验"))
        return
      }
      if (/\s/.test(upstream)) {
        toast.error(t("模型 {{baseId}} 的上游模型名不能包含空格", { baseId }), t("表单校验"))
        return
      }
      if (seenBaseModels.has(baseId)) {
        toast.error(t("同一渠道下标准模型「{{baseId}}」不能重复上架", { baseId }), t("模型重复"))
        return
      }
      seenBaseModels.add(baseId)

      const isImage = isImageModel(baseId)
      if (isImage !== isImageTier && !listingMap.has(baseId)) {
        toast.error(
          isImageTier
            ? t("所选渠道类型属于 Image 分组，不能上架非生图模型 {{baseId}}", { baseId })
            : t("生图模型 {{baseId}} 只能上架到 Image 分组的渠道类型", { baseId }),
          t("模型与渠道类型不匹配"),
        )
        return
      }

      let imagePrices: ImagePrices | null = null
      if (isImage) {
        imagePrices = parseImagePrices(row.image_inputs)
        if (!imagePrices) {
          toast.error(t("请为 {{baseId}} 至少填写一档每张价格，价格须大于 0 且不超过 $1000", { baseId }), t("价格无效"))
          return
        }
      }

      const multiplierBps = isImage
        ? DEFAULT_MULTIPLIER_BPS
        : parseValidMultiplierBps(row.multiplier_input)
      if (multiplierBps === null) {
        toast.error(t("模型 {{baseId}} 的倍率必须在 0.001x ~ 5.00x 之间", { baseId }), t("倍率无效"))
        return
      }

      let modelRpm: number | null = null
      if (row.rpm_input.trim()) {
        const rpmVal = Number(row.rpm_input.trim())
        if (!Number.isInteger(rpmVal) || rpmVal <= 0) {
          toast.error(t("模型 {{baseId}} 的 RPM 上限须为正整数", { baseId }), t("限流无效"))
          return
        }
        modelRpm = rpmVal
      }

      nextModels.push({
        base_model_id: baseId,
        upstream_model: upstream,
        multiplier_bps: multiplierBps,
        image_prices_micros: imagePrices,
        rpm_limit: modelRpm,
        status: row.status,
        fingerprint_enabled: row.fingerprint,
      })
    }

    if (!effectiveProtocol) {
      toast.error(t("平台暂未配置可用协议，请联系管理员先配置渠道类型"), t("无法保存"))
      return
    }

    const trimmedDescription = description.trim()
    if ([...trimmedDescription].length > MAX_CHANNEL_DESCRIPTION_CHARS) {
      toast.error(t("渠道描述请控制在 {{max}} 个字符以内", { max: MAX_CHANNEL_DESCRIPTION_CHARS }), t("描述过长"))
      return
    }

    const payload: ChannelInput = {
      tier_id: tierId,
      protocol: effectiveProtocol,
      base_url: trimmedUrl,
      api_key: apiKey.trim() || undefined,
      rpm_limit: parsedChannelRpm,
      description: trimmedDescription || null,
      long_context_surcharge: !showLongContextSurcharge || longContextSurcharge,
      web_tools: showWebTools && webTools,
      time_price_mode: timePriceMode,
      multiplier_bps:
        currentBps !== null && multiplierTouched ? (batchPreviewBps ?? undefined) : undefined,
      models: nextModels,
    }

    setSaving(true)
    try {
      const saved = editingChannel
        ? await updateChannel(editingChannel.id, payload)
        : await createChannel(payload)
      onSaved(saved, Boolean(editingChannel))
      onClose()
    } catch (error) {
      toast.error(errorMessage(error, t("保存渠道失败，请稍后重试")), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="shrink-0 border-b px-6 py-4 pr-12">
        <DialogTitle>{editingChannel ? t("编辑渠道与模型价格") : t("接入上游渠道并设置价格")}</DialogTitle>
        <DialogDescription className="mt-1">
          {isImageTier
            ? t("配置上游接口与密钥后点击「读取可用模型」，直接在下方勾选模型并填写每张图片的价格即可上架。")
            : t("配置上游接口与密钥后点击「读取可用模型」，直接在下方勾选模型并设置 0.001x ~ 5.00x 倍率即可上架。")}
        </DialogDescription>
      </div>

      <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
            {/* Step 1: 渠道连接信息 */}
            <section className="space-y-3 rounded-2xl border bg-muted/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">{t("1. 上游渠道连接信息")}</span>
                <span className="flex items-center gap-1 text-[12px] text-muted-foreground">
                  <ShieldCheckIcon className="size-3.5 text-success" />
                  {t("密钥使用 AES-256-GCM 加密入库，不会明文返回")}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="space-y-1.5 sm:col-span-5">
                  <Label>{t("渠道类型 *")}</Label>
                  <Select
                    value={tierId || null}
                    onValueChange={handleTierChange}
                  >
                    <SelectTrigger>
                      <SelectValue>
                        {(val: string | null) => {
                          if (!val) {
                            if (!tiersLoaded) return t("加载中…")
                            return tiers.length === 0
                              ? t("平台暂未配置渠道类型")
                              : t("请选择渠道类型")
                          }
                          const vendor = selectedTier?.vendor ?? editingChannel?.tier_vendor
                          const name = selectedTier?.name ?? editingChannel?.tier_name ?? val
                          return (
                            <>
                              {vendor && <ProviderIcon provider={vendor} className="size-3.5 shrink-0" />}
                              <span className="truncate">{vendor ? `${vendor} · ${name}` : name}</span>
                            </>
                          )
                        }}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {keepsInactiveTier && editingChannel?.tier_id && (
                        <SelectItem value={editingChannel.tier_id}>
                          {editingChannel.tier_vendor ? `${editingChannel.tier_vendor} · ` : ""}
                          {t("{{value}}（已停用，可保持不变）", { value: editingChannel.tier_name ?? editingChannel.tier_id })}
                        </SelectItem>
                      )}
                      {tiers.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          <span className="inline-flex items-center gap-1.5">
                            <ProviderIcon provider={t.vendor} className="size-3.5 shrink-0" />
                            <span>
                              {t.vendor} · {t.name}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[12px] text-muted-foreground">
                    {selectedTier?.description
                      ? selectedTier.description
                      : tiersLoaded && tiers.length === 0
                        ? t("请联系平台管理员先配置渠道类型")
                        : editingChannel && tierId === editingChannel.tier_id
                          ? t("当前显示为「{{name}}」", { name: editingChannel.name })
                          : t("保存后按「商户前缀 - 类型」自动命名，同类型多条时自动编号（如「S001 - Pro-1」）")}
                  </p>
                </div>

                <div className="space-y-1.5 sm:col-span-3">
                  <Label>{t("上游协议 *")}</Label>
                  <Select
                    value={effectiveProtocol}
                    onValueChange={handleProtocolChange}
                    disabled={tiersLoaded && availableProtocols.length === 0}
                  >
                    <SelectTrigger>
                      <SelectValue>
                        {(val: ChannelProtocol | null) =>
                          val
                            ? t("{{label}} 协议", { label: PROTOCOL_META[val].label })
                            : !tiersLoaded
                              ? t("加载中…")
                              : t("暂无可用协议")
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {availableProtocols.map((p) => (
                        <SelectItem key={p} value={p}>
                          {t("{{label}} 协议", { label: PROTOCOL_META[p].label })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5 sm:col-span-4">
                  <Label htmlFor="channel-rpm">{t("渠道 RPM 上限（可选）")}</Label>
                  <Input
                    id="channel-rpm"
                    type="number"
                    min={1}
                    placeholder={t("留空表示不限")}
                    value={channelRpmInput}
                    onChange={(e) => setChannelRpmInput(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="space-y-1.5 sm:col-span-6">
                  <Label htmlFor="channel-url">{t("接口地址 Base URL *")}</Label>
                  <Input
                    id="channel-url"
                    placeholder={PROTOCOL_META[effectiveProtocol ?? protocol].defaultBaseUrl}
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    onBlur={() =>
                      setBaseUrl((prev) => completeBaseUrl(effectiveProtocol ?? protocol, prev))
                    }
                    className="h-9 font-mono text-xs"
                  />
                  <p className="text-[12px] text-muted-foreground">
                    {(effectiveProtocol ?? protocol) === "gemini"
                      ? t("没写版本号时自动补上 /v1beta")
                      : t("没写版本号时自动补上 /v1")}
                  </p>
                </div>

                <div className="space-y-1.5 sm:col-span-6">
                  <Label htmlFor="channel-key">
                    {t("上游 API Key")}{" "}{editingChannel ? t("（留空保持原密钥不变）") : "*"}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="channel-key"
                      type="password"
                      autoComplete="off"
                      placeholder={
                        editingChannel
                          ? t("当前：{{api_key_hint}}", { api_key_hint: editingChannel.api_key_hint })
                          : PROTOCOL_META[effectiveProtocol ?? protocol].keyPlaceholder
                      }
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      className="h-9 font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-9 shrink-0"
                      disabled={fetchingModels}
                      onClick={() => void handleDiscoverModels()}
                    >
                      {fetchingModels ? (
                        <Loader2Icon className="size-3.5 animate-spin" />
                      ) : (
                        <RefreshCwIcon className="size-3.5" />
                      )}
                      {fetchingModels ? t("读取中...") : t("读取可用模型")}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="channel-description">{t("渠道描述（可选）")}</Label>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {[...description.trim()].length} / {MAX_CHANNEL_DESCRIPTION_CHARS}
                  </span>
                </div>
                <textarea
                  id="channel-description"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t("简要说明该渠道的上游来源、稳定性或适用场景，将展示在模型广场卡片中")}
                  className="w-full min-w-0 resize-y rounded-xl border border-input bg-background px-3 py-2 text-xs leading-relaxed transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
                />
              </div>
            </section>

            {/* Step 2: 模型列表与倍率设置 */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-foreground">{isImageTier ? t("2. 选择模型并填写每张价格") : t("2. 选择模型并设置倍率")}</span>
                  <Badge variant="outline" className="font-mono">
                    {t("已选 {{selectedCount}} / {{count}}", { selectedCount, count: rows.length })}
                  </Badge>
                  {unmappedCount > 0 && (
                    <Badge variant="destructive">{t("{{count}} 个待选标准模型", { count: unmappedCount })}</Badge>
                  )}
                  <span className="text-[12px] text-muted-foreground">
                    {t("平台抽成 {{percent}} · 实得 {{percent2}}", { percent: formatPercentFromBps(platformFeeBps), percent2: formatPercentFromBps(10_000 - platformFeeBps) })}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {rows.length > 0 && (
                    <>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => toggleAll(true)}
                      >
                        <CheckSquareIcon />
                        {t("全选")}
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => toggleAll(false)}
                      >
                        <SquareIcon />
                        {t("清空")}
                      </Button>
                    </>
                  )}
                  <Button type="button" size="xs" variant="outline" onClick={handleAddManualRow}>
                    <PlusIcon />
                    {t("手动添加一行")}
                  </Button>
                </div>
              </div>

              {showLongContextSurcharge && (
                <div className="flex items-center justify-between gap-4 rounded-xl border bg-muted/30 px-3 py-2.5">
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium text-foreground">{t("长上下文加价（双倍计费）")}</div>
                    <p
                      className={cn(
                        "text-[12px]",
                        longContextSurcharge ? "text-muted-foreground" : "text-warning",
                      )}
                    >
                      {longContextSurcharge
                        ? t("已开启：输入超过模型阈值后，按平台设定的倍数加价，未设置加价的模型不受影响。")
                        : t("已关闭：无论上下文多长都按原价向用户计费，上游若加价，差价由你承担。")}
                    </p>
                  </div>
                  <Switch
                    aria-label={t("长上下文加价")}
                    checked={longContextSurcharge}
                    onCheckedChange={setLongContextSurcharge}
                  />
                </div>
              )}

              {showWebTools && (
                <div className="flex items-center justify-between gap-4 rounded-xl border bg-muted/30 px-3 py-2.5">
                  <div className="space-y-0.5">
                    <div className="text-xs font-medium text-foreground">{t("DeepSeek 搜索和抓取接口")}</div>
                    <p className="text-[12px] text-muted-foreground">
                      {t("开启后可承接单独的搜索和网页抓取请求，按次收费并乘渠道倍率。保存时会向上游发起一次搜索来确认支持，上游可能收费。")}
                    </p>
                  </div>
                  <Switch
                    aria-label={t("DeepSeek 搜索和抓取接口")}
                    checked={webTools}
                    onCheckedChange={setWebTools}
                  />
                </div>
              )}

              {timePricedModels.length > 0 && (
                <div className="space-y-2 rounded-xl border bg-muted/30 px-3 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-medium text-foreground">{t("分时定价")}</div>
                    <div
                      role="group"
                      aria-label={t("分时定价方式")}
                      className="inline-flex items-center rounded-xl border bg-background p-0.5"
                    >
                      {TIME_PRICE_MODES.map((mode) => (
                        <button
                          key={mode.value}
                          type="button"
                          aria-pressed={timePriceMode === mode.value}
                          onClick={() => setTimePriceMode(mode.value)}
                          className={cn(
                            "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                            timePriceMode === mode.value
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p
                    className={cn(
                      "text-[12px]",
                      timePriceMode === "platform" ? "text-muted-foreground" : "text-warning",
                    )}
                  >
                    {TIME_PRICE_MODES.find((mode) => mode.value === timePriceMode)?.description}
                  </p>
                  <p className="text-[12px] text-muted-foreground">
                    {t("仅影响配置了分时规则的模型：")}
                    <span className="font-mono">{timePricedModels.join(LIST_SEPARATOR)}</span>
                  </p>
                </div>
              )}

              {rows.length > 0 && isImageTier && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/30 px-3 py-2">
                  <p className="min-w-0 flex-1 text-[12px] text-muted-foreground">
                    {t("填写用户支付的每张价格（美元），平台按 {{percent}} 抽成；某一档留空表示不支持该尺寸。降价立即生效，涨价会先在模型广场预告，10 分钟后才生效。", { percent: formatPercentFromBps(platformFeeBps) })}
                  </p>
                  {hasPendingImagePrices && !showMultiplier && (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={cancelling || saving}
                      onClick={() => void handleCancelMultiplierChange()}
                    >
                      {cancelling && <Loader2Icon className="animate-spin" />}
                      {t("取消涨价")}
                    </Button>
                  )}
                </div>
              )}

              {rows.length > 0 && showMultiplier && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/30 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12px] font-medium text-muted-foreground">
                      {t("统一用户倍率（自动应用到全部模型）：")}
                    </span>
                    {MULTIPLIER_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={
                          pendingBps !== null && currentBps !== null && preset * 10_000 > currentBps
                        }
                        onClick={() => changeUnifiedMultiplier(preset.toFixed(2))}
                        className="rounded-md border bg-background px-2 py-0.5 font-mono text-[12px] font-medium text-foreground transition-colors hover:border-primary hover:text-primary disabled:pointer-events-none disabled:opacity-50"
                      >
                        {preset.toFixed(2)}x
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Input
                      value={batchMultiplierInput}
                      onChange={(e) => changeUnifiedMultiplier(e.target.value)}
                      aria-invalid={batchPreviewBps === null || raiseBlocked}
                      className="h-7 w-20 rounded-lg px-2 font-mono text-xs"
                      placeholder="1.00"
                    />
                    {batchPreviewBps !== null ? (
                      <span className="font-mono text-[12px] text-success">
                        {t("实得 {{multiplier}}", { multiplier: formatMultiplierFromBps(netMultiplierBps(batchPreviewBps, platformFeeBps)) })}
                      </span>
                    ) : (
                      <span className="text-[12px] text-destructive">{t("须在 0.001 ~ 5.00")}</span>
                    )}
                  </div>
                  {multiplierHint && (
                    <div className="flex w-full flex-wrap items-center gap-2">
                      <p className={cn("min-w-0 flex-1 text-[12px]", multiplierHint.className)}>
                        {multiplierHint.text}
                      </p>
                      {pendingBps !== null && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          disabled={cancelling || saving}
                          onClick={() => void handleCancelMultiplierChange()}
                        >
                          {cancelling && <Loader2Icon className="animate-spin" />}
                          {currentBps !== null && pendingBps < currentBps ? t("取消调价") : t("取消涨价")}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {bannedCount > 0 && (
                <div className="rounded-xl border border-destructive/30 bg-destructive/8 px-3 py-2 text-[12px] text-destructive">
                  {t("该渠道有 {{count}} 个报价已被平台下架，不在此处编辑，保存时会原样保留。", { count: bannedCount })}
                </div>
              )}

              <datalist id="channel-upstream-models">
                {upstreamOptions.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>

              {rows.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={rowQuery}
                    onChange={(e) => setRowQuery(e.target.value)}
                    placeholder={t("搜索上游模型名或标准模型...")}
                    className="h-8 max-w-xs text-xs"
                  />
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ["all", t("全部")],
                        ["selected", t("已勾选")],
                        ["unmapped", t("待选标准模型")],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setRowFilter(key)}
                        className={cn(
                          "rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors",
                          rowFilter === key
                            ? "border-primary bg-primary/10 text-primary"
                            : "bg-background text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[12px] text-muted-foreground">
                    {t("显示 {{count}} / {{count2}}，全选 / 清空只作用于当前显示的行", { count: visibleRows.length, count2: rows.length })}
                  </span>
                </div>
              )}

              {rows.length === 0 ? (
                <div className="rounded-2xl border border-dashed bg-muted/15 px-6 py-10 text-center">
                  <SparklesIcon className="mx-auto size-6 text-primary/70" />
                  <p className="mt-2.5 text-xs font-medium text-foreground">
                    {hasFetched
                      ? t("未读取到可用模型，请检查上游地址或点击右上角「手动添加一行」")
                      : t("填好上游地址与 API Key 后，点击「读取可用模型」")}
                  </p>
                  <p className="mt-1 text-[12px] text-muted-foreground">
                    {t("系统会自动识别该渠道支持的标准模型，在下方直接设置价格即可一键上架。")}
                  </p>
                </div>
              ) : (
                <div className="overflow-hidden rounded-2xl border bg-card">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-muted/40 text-muted-foreground">
                          <th className="w-12 px-3 py-2.5 text-center font-medium">{t("上架")}</th>
                          <th className="px-3 py-2.5 font-medium">{t("标准模型 / 上游模型名")}</th>
                          <th className={cn("px-3 py-2.5 font-medium", isImageTier ? "w-56" : "w-32")}>
                            {isImageTier ? t("用户价（USD / 张）") : t("用户倍率 / 商户实得")}
                          </th>
                          <th className="px-3 py-2.5 font-medium">{isImageTier ? t("用户价 / 预计实得（每张）") : t("用户价 / 预计实得 (1M)")}</th>
                          {!isImageTier && (
                            <th className="w-24 px-3 py-2.5 font-medium">{t("指纹检测")}</th>
                          )}
                          <th className="w-12 px-2 py-2.5 text-right font-medium" />
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {visibleRows.length === 0 && (
                          <tr>
                            <td colSpan={isImageTier ? 5 : 6} className="px-3 py-8 text-center text-muted-foreground">
                              {t("没有符合条件的模型")}
                            </td>
                          </tr>
                        )}
                        {visibleRows.map((row) => {
                          const refModel = baseModelMap.get(row.base_model_id) ?? listingMap.get(row.base_model_id)
                          const refVendor =
                            refModel && "vendor" in refModel ? refModel.vendor : refModel?.base_model_vendor
                          const isImage = isImageModel(row.base_model_id)
                          const currentModel = baseModelMap.get(row.base_model_id)
                          const rowModels =
                            currentModel && !selectableModels.includes(currentModel)
                              ? [currentModel, ...selectableModels]
                              : selectableModels
                          const listing = listingMap.get(row.base_model_id)
                          const imagePrices = isImage ? parseImagePrices(row.image_inputs) : null
                          const parsedBps = parseValidMultiplierBps(row.multiplier_input)
                          const invalidMultiplier = row.selected && parsedBps === null
                          const missingBase = row.selected && !row.base_model_id

                          return (
                            <tr
                              key={row.id}
                              className={cn(
                                "transition-colors",
                                row.selected ? "bg-card" : "bg-muted/20 opacity-60",
                              )}
                            >
                              <td className="px-3 py-2.5 text-center">
                                <Switch
                                  checked={row.selected}
                                  onCheckedChange={(checked) => updateRow(row.id, { selected: checked })}
                                  aria-label={t("上架 {{value}}", { value: row.upstream_model || row.base_model_id })}
                                />
                              </td>

                              <td className="px-3 py-2.5">
                                <div className="flex items-center gap-2">
                                  <ProviderIcon
                                    provider={refVendor ?? effectiveProtocol ?? protocol}
                                    className="size-4"
                                  />
                                  <Select
                                    value={row.base_model_id || null}
                                    onValueChange={(nextId) => {
                                      if (!nextId) return
                                      updateRow(row.id, {
                                        base_model_id: nextId,
                                        upstream_model:
                                          row.source !== "upstream" &&
                                          (!row.upstream_model.trim() || row.upstream_model === row.base_model_id)
                                            ? nextId
                                            : row.upstream_model,
                                      })
                                    }}
                                  >
                                    <SelectTrigger
                                      aria-invalid={missingBase}
                                      className={cn(
                                        "h-7 w-44 rounded-lg px-2 font-mono text-xs",
                                        missingBase && "border-destructive text-destructive",
                                      )}
                                    >
                                      <SelectValue placeholder={t("请选择标准模型")} />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {row.base_model_id && !baseModelMap.has(row.base_model_id) && (
                                        <SelectItem value={row.base_model_id} className="font-mono" disabled>
                                          <span>{t("{{base_model_id}}（已停用）", { base_model_id: row.base_model_id })}</span>
                                        </SelectItem>
                                      )}
                                      {rowModels.map((m) => (
                                        <SelectItem key={m.id} value={m.id} className="font-mono">
                                          <ProviderIcon provider={m.vendor} className="size-3.5" />
                                          <span>{m.id}</span>
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </div>
                                <Input
                                  value={row.upstream_model}
                                  onChange={(e) =>
                                    updateRow(row.id, { upstream_model: e.target.value })
                                  }
                                  placeholder={t("上游真实模型名")}
                                  list="channel-upstream-models"
                                  readOnly={row.source === "upstream"}
                                  title={row.source === "upstream" ? t("从上游读取的模型名") : undefined}
                                  className="mt-1.5 h-7 rounded-lg px-2 font-mono text-[12px] text-muted-foreground"
                                />
                              </td>

                              <td className="px-3 py-2.5">
                                {isImage ? (
                                  <ImagePriceInputs
                                    model={row.base_model_id}
                                    inputs={row.image_inputs}
                                    required={row.selected && imagePrices === null}
                                    onChange={(image_inputs) => updateRow(row.id, { image_inputs })}
                                  />
                                ) : (
                                  <>
                                    <div
                                      className={cn(
                                        "inline-flex h-8 min-w-20 items-center rounded-lg border bg-muted/40 px-2.5 font-mono text-xs font-semibold",
                                        invalidMultiplier && "border-destructive text-destructive",
                                      )}
                                      title={t("用上方「统一用户倍率」修改")}
                                    >
                                      {parsedBps !== null ? formatMultiplierFromBps(parsedBps) : `${row.multiplier_input}x`}
                                    </div>
                                    {invalidMultiplier && (
                                      <div className="mt-1 text-[11px] text-destructive">
                                        {t("须在 0.001 ~ 5.00")}
                                      </div>
                                    )}
                                    {parsedBps !== null && (
                                      <div className="mt-1 font-mono text-[11px] text-success">
                                        {t("实得 {{multiplier}}", { multiplier: formatMultiplierFromBps(netMultiplierBps(parsedBps, platformFeeBps)) })}
                                      </div>
                                    )}
                                  </>
                                )}
                                {listing?.pending_image_prices_micros &&
                                  listing.image_prices_effective_at_ms != null && (
                                    <div className="mt-1.5">
                                      <ImagePriceChangeBadge
                                        model={listing.base_model_id}
                                        from={listing.image_prices_micros ?? null}
                                        to={listing.pending_image_prices_micros}
                                        effectiveAtMs={listing.image_prices_effective_at_ms}
                                      />
                                    </div>
                                  )}
                              </td>

                              <td className="px-3 py-2.5 font-mono text-[12px]">
                                {isImage ? (
                                  imagePrices ? (
                                    <ImageListingPrice
                                      prices={imagePrices}
                                      platformFeeBps={platformFeeBps}
                                    />
                                  ) : (
                                    <span className="text-muted-foreground">—</span>
                                  )
                                ) : refModel && parsedBps !== null ? (
                                  <ListingPrice
                                    inputPriceMicros={refModel.input_price_micros}
                                    outputPriceMicros={refModel.output_price_micros}
                                    multiplierBps={parsedBps}
                                    platformFeeBps={platformFeeBps}
                                    baseModel={baseModelMap.get(row.base_model_id)}
                                    timePriceMode={timePriceMode}
                                  />
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </td>

                              {!isImageTier && (
                                <td className="px-3 py-2.5">
                                  {isImage ? (
                                    <span className="text-muted-foreground">—</span>
                                  ) : (
                                    <Switch
                                      checked={row.fingerprint}
                                      onCheckedChange={(fingerprint) => updateRow(row.id, { fingerprint })}
                                      aria-label={t("检测 {{model}} 的指纹", { model: row.upstream_model || row.base_model_id })}
                                    />
                                  )}
                                </td>
                              )}

                              <td className="px-2 py-2.5 text-right">
                                <Button
                                  type="button"
                                  size="icon-xs"
                                  variant="ghost"
                                  onClick={() => removeRow(row.id)}
                                  aria-label={t("移除 {{base_model_id}}", { base_model_id: row.base_model_id })}
                                >
                                  <Trash2Icon className="text-muted-foreground" />
                                </Button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  {!isImageTier && (
                    <p className="border-t px-3 py-2 text-[12px] text-muted-foreground">
                      {t("指纹检测用来核对上游是不是所选型号，默认开启。上游型号对不上时可以关闭，模型广场会标明商户已关闭；重新开启会再检测一次。")}
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>

          <div className="flex shrink-0 items-center justify-between gap-3 border-t bg-muted/20 px-6 py-3.5">
            <span className="text-[12px] text-muted-foreground">
              {unmappedCount > 0
                ? t("还有 {{count}} 个已勾选模型未选择标准模型", { count: unmappedCount })
                : editingChannel
                ? t("将保存 {{count}} 个模型报价，未勾选的已有报价会被移除", { count: selectedCount })
                : selectedCount > 0
                  ? t("将随渠道保存 {{count}} 个模型报价", { count: selectedCount })
                  : t("请至少勾选 1 个模型并设置价格")}
            </span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
                {t("取消")}
              </Button>
              <Button type="submit" disabled={saving || fetchingModels}>
                {saving && <Loader2Icon className="animate-spin" />}
                {editingChannel ? t("保存更改") : t("保存渠道并上架模型")}
              </Button>
            </div>
          </div>
        </form>
    </>
  )
}
