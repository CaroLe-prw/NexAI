import {
  ArrowDownIcon,
  ArrowUpIcon,
  CalendarClockIcon,
  CheckIcon,
  ChevronDownIcon,
  CoinsIcon,
  Loader2Icon,
  PlusIcon,
  SearchIcon,
  ShieldBanIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"
import { useMemo, useState, type FormEvent } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DateSelect } from "@/components/ui/date-select"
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
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import {
  formatDurationMs,
  formatMultiplierFromBps,
  formatUnitPrice,
  microsToUsdInput,
  usdInputToMicros,
} from "@/lib/format"
import { LIST_SEPARATOR, localized, t } from "@/lib/i18n"
import { parseImagePrice } from "@/lib/image-prices"
import { compareRecommended } from "@/lib/market-ranking"
import { cn } from "@/lib/utils"

import {
  createDefaultRouting,
  fromDateInputValueEndOfDay,
  parseIpRulesInput,
  SMART_PRESETS,
  toDateInputValue,
  type ApiKeyDraft,
  type ApiKeyRecord,
  type KeyRoutingMode,
  type MerchantBinding,
  type MerchantDispatchStrategy,
  type SelectableModelOption,
  type SmartRoutingPreset,
} from "./api-keys-shared"
import {
  IMAGE_CATEGORY_KEY,
  lowestImagePriceMicros,
  merchantCode,
  merchantMultiplierRange,
  merchantSections,
  merchantSortPrice,
  merchantsOfVendor,
  vendorCategories,
  type MarketMerchant,
  type MarketSlotState,
  type MarketVendorOrder,
  MARKET_HEALTH_META,
} from "@/lib/market"
import { CategoryIcon } from "./vendor-tabs"

type LimitMode = "unlimited" | "limited"
type ModelScopeMode = "all" | "whitelist"
type ExpiryPreset = "never" | "7d" | "30d" | "90d" | "custom"
type MerchantSort = "recommended" | "multiplier" | "success" | "ttft" | "cache"

const LIMIT_PRESETS_USD = ["10", "25", "50", "100", "500"] as const
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_IP_RULES = 100

const MERCHANT_SORT_LABELS: Record<MerchantSort, string> = localized(() => ({
  recommended: t("综合推荐"),
  multiplier: t("最低倍率"),
  success: t("最高成功率"),
  ttft: t("最低首字"),
  cache: t("最高缓存"),
}))

const SLOT_COLOR: Record<MarketSlotState, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  err: "bg-destructive",
  none: "bg-muted",
}

function placeholderChannel(id: string): MarketMerchant {
  return {
    id,
    merchant_id: "",
    channel_label: "",
    protocol: "openai",
    slug: null,
    description: t("该线路已停用、熔断或下架，网关不会路由到它，建议移除"),
    primary_vendor: "",
    tier_badges: [],
    health: "unknown",
    success_rate_pct: null,
    cache_hit_pct: null,
    avg_total_latency_ms: null,
    avg_ttft_ms: null,
    tps: null,
    probe_passed: 0,
    probe_total: 0,
    recent_success_pct: null,
    latest_round_passed: null,
    latest_pelican: null,
    multiplier_change: null,
    timeline: [],
    recent_pelicans: [],
    quality: [],
    quality_kinds: [],
    request_based: false,
    listings: [],
  }
}

function hasUsageLimits(key: ApiKeyRecord): boolean {
  return (
    key.expires_at_ms !== null ||
    key.monthly_limit_micros !== null ||
    (key.allowed_models?.length ?? 0) > 0 ||
    key.ip_whitelist.length > 0 ||
    key.ip_blacklist.length > 0
  )
}

function channelTitle(m: MarketMerchant): string {
  if (!m.merchant_id) return t("线路暂不可用")
  return m.channel_label ? `${merchantCode(m)} · ${m.channel_label}` : merchantCode(m)
}

function lowestPriceText(m: MarketMerchant): string {
  if (m.listings.some((l) => !l.is_image)) {
    return formatMultiplierFromBps(merchantMultiplierRange(m).minBps)
  }
  const lowest = lowestImagePriceMicros(m.listings)
  return lowest === null ? "—" : formatUnitPrice(lowest)
}

function pct(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)}%`
}

function descNull(a: number | null, b: number | null): number {
  return (b ?? -Infinity) - (a ?? -Infinity)
}

function ascNull(a: number | null, b: number | null): number {
  return (a ?? Infinity) - (b ?? Infinity)
}

function computeExpiryFromPreset(
  preset: Exclude<ExpiryPreset, "never" | "custom">,
  baseMs: number,
): number {
  const days = preset === "7d" ? 7 : preset === "30d" ? 30 : 90
  const target = new Date(baseMs + days * DAY_MS)
  target.setHours(23, 59, 59, 999)
  return target.getTime()
}

function parseOptionalNumber(val: string): number | null {
  const trimmed = val.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  return Number.isFinite(num) ? num : null
}

function formatNumInput(val: number | null): string {
  return val === null ? "" : String(val)
}

export function ApiKeyFormDialog({
  open,
  onOpenChange,
  editingKey,
  expandLimits = false,
  initialMode = "merchants",
  initialMerchantId,
  models,
  channels,
  vendorOrders,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingKey: ApiKeyRecord | null
  expandLimits?: boolean
  initialMode?: KeyRoutingMode
  initialMerchantId?: string | null
  models: SelectableModelOption[]
  channels: MarketMerchant[]
  vendorOrders: MarketVendorOrder[]
  onSubmit: (draft: ApiKeyDraft) => Promise<void> | void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] max-w-3xl flex-col gap-0 overflow-hidden p-0">
        {open && (
          <ApiKeyFormBody
            key={`${editingKey?.id ?? "new"}-${initialMode}-${initialMerchantId ?? ""}`}
            editingKey={editingKey}
            expandLimits={expandLimits}
            initialMode={initialMode}
            initialMerchantId={initialMerchantId}
            models={models}
            channels={channels}
            vendorOrders={vendorOrders}
            onClose={() => onOpenChange(false)}
            onSubmit={onSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function ApiKeyFormBody({
  editingKey,
  expandLimits = false,
  initialMode,
  initialMerchantId,
  models,
  channels,
  vendorOrders,
  onClose,
  onSubmit,
}: {
  editingKey: ApiKeyRecord | null
  expandLimits?: boolean
  initialMode: KeyRoutingMode
  initialMerchantId?: string | null
  models: SelectableModelOption[]
  channels: MarketMerchant[]
  vendorOrders: MarketVendorOrder[]
  onClose: () => void
  onSubmit: (draft: ApiKeyDraft) => Promise<void> | void
}) {
  const isEditing = editingKey !== null
  const [openedAtMs] = useState(() => Date.now())

  const [initialChannelIds] = useState<string[]>(() => {
    if (!initialMerchantId) return []
    const byChannel = channels.filter((m) => m.id === initialMerchantId)
    if (byChannel.length > 0) return byChannel.map((m) => m.id)
    return channels.filter((m) => m.merchant_id === initialMerchantId).map((m) => m.id)
  })

  const baseRouting = useMemo(() => {
    if (editingKey) return editingKey.routing
    if (initialChannelIds.length > 0) {
      return createDefaultRouting("merchants", initialChannelIds)
    }
    return createDefaultRouting(initialMode, [])
  }, [editingKey, initialMode, initialChannelIds])

  const initialMerchantObj =
    initialChannelIds.length > 0
      ? (channels.find((m) => m.id === initialChannelIds[0]) ?? null)
      : null

  const [routingMode, setRoutingMode] = useState<KeyRoutingMode>(baseRouting.mode)
  const [name, setName] = useState(() =>
    editingKey ? editingKey.name : initialMerchantObj ? t("{{merchantCode}} 专用 Key", { merchantCode: merchantCode(initialMerchantObj) }) : "",
  )

  // 商户广场模式状态
  const [vendorTab, setVendorTab] = useState<string>("all")
  const [merchantSearch, setMerchantSearch] = useState("")
  const [merchantSort, setMerchantSort] = useState<MerchantSort>("recommended")
  const [boundMerchantsList, setBoundMerchantsList] = useState<MerchantBinding[]>(
    () => baseRouting.merchants.bindings,
  )
  const [dispatchStrategy, setDispatchStrategy] = useState<MerchantDispatchStrategy>(
    () => baseRouting.merchants.dispatch_strategy,
  )
  const [maxAcceptableMult, setMaxAcceptableMult] = useState(() =>
    formatNumInput(baseRouting.merchants.max_acceptable_multiplier),
  )
  const [autoFallback, setAutoFallback] = useState(() => baseRouting.merchants.auto_fallback)
  const [fallbackMinMult, setFallbackMinMult] = useState(() =>
    formatNumInput(baseRouting.merchants.fallback_min_multiplier),
  )

  const [maxImagePrice, setMaxImagePrice] = useState(() =>
    microsToUsdInput(baseRouting.max_image_price_micros),
  )

  // 智能路由模式状态
  const [smartPreset, setSmartPreset] = useState<SmartRoutingPreset>(
    () => baseRouting.smart.preset,
  )
  const [minMult, setMinMult] = useState(() => formatNumInput(baseRouting.smart.min_multiplier))
  const [maxMult, setMaxMult] = useState(() => formatNumInput(baseRouting.smart.max_multiplier))
  const [minCachePct, setMinCachePct] = useState(() =>
    formatNumInput(baseRouting.smart.min_cache_hit_pct),
  )
  const [minSuccessPct, setMinSuccessPct] = useState(() =>
    formatNumInput(baseRouting.smart.min_success_rate_pct),
  )
  const [maxTtftSec, setMaxTtftSec] = useState(() => formatNumInput(baseRouting.smart.max_ttft_s))
  const [sessionCacheMargin, setSessionCacheMargin] = useState(() =>
    formatNumInput(baseRouting.smart.session_cache_margin_pct),
  )
  const [sessionSuccessMargin, setSessionSuccessMargin] = useState(() =>
    formatNumInput(baseRouting.smart.session_success_margin_pct),
  )

  // 额度、模型白名单、过期时间（折叠高级设置）
  const [limitsOpen, setLimitsOpen] = useState(
    () => expandLimits || (editingKey !== null && hasUsageLimits(editingKey)),
  )
  const [limitMode, setLimitMode] = useState<LimitMode>(() =>
    editingKey && editingKey.monthly_limit_micros !== null ? "limited" : "unlimited",
  )
  const [limitUsd, setLimitUsd] = useState(() =>
    editingKey && editingKey.monthly_limit_micros !== null
      ? microsToUsdInput(editingKey.monthly_limit_micros)
      : "50",
  )
  const [modelScope, setModelScope] = useState<ModelScopeMode>(() =>
    editingKey && editingKey.allowed_models && editingKey.allowed_models.length > 0
      ? "whitelist"
      : "all",
  )
  const [selectedModels, setSelectedModels] = useState<string[]>(
    () => editingKey?.allowed_models ?? [],
  )
  const [modelSearch, setModelSearch] = useState("")
  const [customModelId, setCustomModelId] = useState("")
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>(() =>
    editingKey && editingKey.expires_at_ms !== null ? "custom" : "never",
  )
  const [customDate, setCustomDate] = useState(() =>
    editingKey && editingKey.expires_at_ms !== null
      ? toDateInputValue(editingKey.expires_at_ms)
      : toDateInputValue(openedAtMs + 30 * DAY_MS),
  )
  const [ipWhitelistText, setIpWhitelistText] = useState(
    () => editingKey?.ip_whitelist.join("\n") ?? "",
  )
  const [ipBlacklistText, setIpBlacklistText] = useState(
    () => editingKey?.ip_blacklist.join("\n") ?? "",
  )

  const [allowBalanceQuery, setAllowBalanceQuery] = useState(
    () => editingKey?.allow_balance_query ?? true,
  )
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const todayDateStr = toDateInputValue(openedAtMs)
  const merchantById = useMemo(() => new Map(channels.map((m) => [m.id, m])), [channels])
  const boundSet = useMemo(
    () => new Set(boundMerchantsList.map((b) => b.channel_id)),
    [boundMerchantsList],
  )

  const categories = useMemo(() => vendorCategories(channels, vendorOrders), [channels, vendorOrders])

  const filteredMerchants = useMemo(() => {
    const q = merchantSearch.trim().toLowerCase()
    const inCategory = vendorTab === "all" ? channels : merchantsOfVendor(channels, vendorTab)
    const list = inCategory.filter((m) => {
      if (!q) return true
      return (
        m.channel_label.toLowerCase().includes(q) ||
        (m.slug ?? "").toLowerCase().includes(q) ||
        (m.description ?? "").toLowerCase().includes(q) ||
        m.listings.some((l) => l.base_model_id.toLowerCase().includes(q))
      )
    })

    return [...list].sort((a, b) => {
      if (merchantSort === "multiplier") {
        return merchantSortPrice(a) - merchantSortPrice(b)
      }
      if (merchantSort === "success") {
        return descNull(a.success_rate_pct, b.success_rate_pct)
      }
      if (merchantSort === "ttft") {
        return ascNull(a.avg_ttft_ms, b.avg_ttft_ms)
      }
      if (merchantSort === "cache") {
        return descNull(a.cache_hit_pct, b.cache_hit_pct)
      }
      return compareRecommended(a, b, (m) => merchantSortPrice(m))
    })
  }, [channels, vendorTab, merchantSearch, merchantSort])

  const merchantGroups = useMemo(
    () =>
      merchantSections(
        filteredMerchants,
        categories.filter((c) => vendorTab === "all" || c.key === vendorTab),
      ),
    [filteredMerchants, categories, vendorTab],
  )

  const boundMerchants = useMemo(
    () =>
      boundMerchantsList
        .map((binding) => ({
          merchant: merchantById.get(binding.channel_id) ?? placeholderChannel(binding.channel_id),
          weight: binding.weight,
        })),
    [boundMerchantsList, merchantById],
  )

  const maxAcceptable = parseOptionalNumber(maxAcceptableMult)
  const maxAcceptableBps = maxAcceptable === null ? null : Math.round(maxAcceptable * 10_000)

  const allSelectableModels = useMemo(() => {
    const known = new Map<string, SelectableModelOption>()
    for (const m of models) known.set(m.id, m)
    for (const id of selectedModels) {
      if (!known.has(id)) {
        known.set(id, { id, display_name: id, vendor: "Custom" })
      }
    }
    return Array.from(known.values())
  }, [models, selectedModels])

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase()
    if (!q) return allSelectableModels
    return allSelectableModels.filter(
      (m) =>
        m.id.toLowerCase().includes(q) ||
        m.display_name.toLowerCase().includes(q) ||
        m.vendor.toLowerCase().includes(q),
    )
  }, [allSelectableModels, modelSearch])

  const selectedModelSet = useMemo(() => new Set(selectedModels), [selectedModels])
  const parsedIpWhitelist = useMemo(() => parseIpRulesInput(ipWhitelistText), [ipWhitelistText])
  const parsedIpBlacklist = useMemo(() => parseIpRulesInput(ipBlacklistText), [ipBlacklistText])

  function toggleBoundMerchant(id: string) {
    setBoundMerchantsList((prev) =>
      prev.some((b) => b.channel_id === id)
        ? prev.filter((b) => b.channel_id !== id)
        : [...prev, { channel_id: id, weight: 1 }],
    )
    setError(null)
  }

  function updateBoundMerchantWeight(id: string, raw: string) {
    const parsed = Number.parseInt(raw, 10)
    const nextWeight = Number.isFinite(parsed) && parsed > 0 ? Math.min(1000, parsed) : 1
    setBoundMerchantsList((prev) =>
      prev.map((b) => (b.channel_id === id ? { ...b, weight: nextWeight } : b)),
    )
  }

  function moveBoundMerchant(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= boundMerchantsList.length) return
    setBoundMerchantsList((prev) => {
      const next = [...prev]
      const temp = next[index]
      next[index] = next[target]
      next[target] = temp
      return next
    })
  }

  function applySmartPreset(preset: Exclude<SmartRoutingPreset, "custom">) {
    const cfg = SMART_PRESETS[preset].config
    setSmartPreset(preset)
    setMinMult(formatNumInput(cfg.min_multiplier))
    setMaxMult(formatNumInput(cfg.max_multiplier))
    setMinCachePct(formatNumInput(cfg.min_cache_hit_pct))
    setMinSuccessPct(formatNumInput(cfg.min_success_rate_pct))
    setMaxTtftSec(formatNumInput(cfg.max_ttft_s))
    setSessionCacheMargin(formatNumInput(cfg.session_cache_margin_pct))
    setSessionSuccessMargin(formatNumInput(cfg.session_success_margin_pct))
    setError(null)
  }

  function toggleModel(id: string) {
    setSelectedModels((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
    setError(null)
  }

  function handleAddCustomModel() {
    const trimmed = customModelId.trim()
    if (!trimmed) return
    if (!selectedModels.includes(trimmed)) {
      setSelectedModels((prev) => [...prev, trimmed])
    }
    setCustomModelId("")
    setError(null)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    const trimmedName = name.trim()
    if (!trimmedName) {
      setError(t("请输入 Key 名称，方便后续在列表中辨认。"))
      return
    }
    if (trimmedName.length > 64) {
      setError(t("Key 名称请控制在 64 个字符以内。"))
      return
    }

    if (routingMode === "merchants" && boundMerchantsList.length === 0 && !autoFallback) {
      setError(t("请至少在「可选来源」中勾选 1 家商户，或开启「自动兜底」。"))
      return
    }

    const maxImagePriceMicros = maxImagePrice.trim() ? parseImagePrice(maxImagePrice) : null
    if (maxImagePrice.trim() && maxImagePriceMicros === null) {
      setError(t("生图每张最高价须大于 $0 且不超过 $1000，留空表示不限。"))
      return
    }

    const parsedMinMult = parseOptionalNumber(minMult)
    const parsedMaxMult = parseOptionalNumber(maxMult)
    if (
      routingMode === "smart" &&
      parsedMinMult !== null &&
      parsedMaxMult !== null &&
      parsedMinMult > parsedMaxMult
    ) {
      setError(t("智能路由的倍率下限不能高于倍率上限。"))
      return
    }

    let monthlyLimitMicros: number | null = null
    if (limitMode === "limited") {
      const parsed = usdInputToMicros(limitUsd)
      if (parsed === null || parsed <= 0) {
        setLimitsOpen(true)
        setError(t("月度消费上限必须大于 $0。"))
        return
      }
      monthlyLimitMicros = parsed
    }

    let allowedModels: string[] | null = null
    if (modelScope === "whitelist") {
      if (selectedModels.length === 0) {
        setLimitsOpen(true)
        setError(t("模型白名单为空，请至少选择 1 个模型或切换为「全部开放模型」。"))
        return
      }
      allowedModels = selectedModels
    }

    let expiresAtMs: number | null = null
    if (expiryPreset === "7d" || expiryPreset === "30d" || expiryPreset === "90d") {
      expiresAtMs = computeExpiryFromPreset(expiryPreset, openedAtMs)
    } else if (expiryPreset === "custom") {
      const parsedDate = fromDateInputValueEndOfDay(customDate)
      if (parsedDate === null) {
        setLimitsOpen(true)
        setError(t("请选择有效的过期日期。"))
        return
      }
      expiresAtMs = parsedDate
    }

    if (parsedIpWhitelist.invalid.length > 0) {
      setLimitsOpen(true)
      setError(t("IP 白名单包含无效地址或网段：{{value}}", { value: parsedIpWhitelist.invalid[0] }))
      return
    }
    if (parsedIpWhitelist.entries.length > MAX_IP_RULES) {
      setLimitsOpen(true)
      setError(t("IP 白名单最多支持 {{MAX_IP_RULES}} 条规则。", { MAX_IP_RULES }))
      return
    }
    if (parsedIpBlacklist.invalid.length > 0) {
      setLimitsOpen(true)
      setError(t("IP 黑名单包含无效地址或网段：{{value}}", { value: parsedIpBlacklist.invalid[0] }))
      return
    }
    if (parsedIpBlacklist.entries.length > MAX_IP_RULES) {
      setLimitsOpen(true)
      setError(t("IP 黑名单最多支持 {{MAX_IP_RULES}} 条规则。", { MAX_IP_RULES }))
      return
    }
    const whitelistLower = new Set(parsedIpWhitelist.entries.map((item) => item.toLowerCase()))
    const conflictingIp = parsedIpBlacklist.entries.find((item) =>
      whitelistLower.has(item.toLowerCase()),
    )
    if (conflictingIp) {
      setLimitsOpen(true)
      setError(t("同一 IP 或网段不能同时出现在白名单和黑名单中：{{conflictingIp}}", { conflictingIp }))
      return
    }

    const parsedMaxAcceptable = parseOptionalNumber(maxAcceptableMult)
    const parsedFallbackMin = autoFallback ? parseOptionalNumber(fallbackMinMult) : null
    const fallbackMinConflict =
      parsedMaxAcceptable !== null &&
      parsedFallbackMin !== null &&
      parsedFallbackMin > parsedMaxAcceptable
    if (routingMode === "merchants" && fallbackMinConflict) {
      setError(t("自动兜底的最低倍率不能高于最高可接受倍率。"))
      return
    }

    setSaving(true)
    try {
      await onSubmit({
        name: trimmedName,
        monthly_limit_micros: monthlyLimitMicros,
        allowed_models: allowedModels,
        ip_whitelist: parsedIpWhitelist.entries,
        ip_blacklist: parsedIpBlacklist.entries,
        allow_balance_query: allowBalanceQuery,
        routing: {
          mode: routingMode,
          smart: {
            preset: smartPreset,
            min_multiplier: parsedMinMult,
            max_multiplier: parsedMaxMult,
            min_cache_hit_pct: parseOptionalNumber(minCachePct),
            min_success_rate_pct: parseOptionalNumber(minSuccessPct),
            max_ttft_s: parseOptionalNumber(maxTtftSec),
            session_cache_margin_pct: parseOptionalNumber(sessionCacheMargin),
            session_success_margin_pct: parseOptionalNumber(sessionSuccessMargin),
          },
          merchants: {
            bindings: boundMerchantsList,
            dispatch_strategy: dispatchStrategy,
            max_acceptable_multiplier: parsedMaxAcceptable,
            auto_fallback: autoFallback,
            fallback_min_multiplier: fallbackMinConflict ? null : parsedFallbackMin,
          },
          max_image_price_micros: maxImagePriceMicros,
        },
        expires_at_ms: expiresAtMs,
      })
    } finally {
      setSaving(false)
    }
  }

  // 计算会话余量提示
  const effectiveCacheFloor = Math.max(
    0,
    (parseOptionalNumber(minCachePct) ?? 85) - (parseOptionalNumber(sessionCacheMargin) ?? 20),
  )
  const effectiveSuccessFloor = Math.max(
    0,
    (parseOptionalNumber(minSuccessPct) ?? 98) - (parseOptionalNumber(sessionSuccessMargin) ?? 5),
  )

  const expirySummaryText =
    expiryPreset === "never"
      ? t("永不")
      : expiryPreset === "7d"
        ? t("7天后")
        : expiryPreset === "30d"
          ? t("30天后")
          : expiryPreset === "90d"
            ? t("90天后")
            : customDate || t("自定义")
  const limitSummaryText = limitMode === "unlimited" ? t("无限制") : t("${{value}}/月", { value: limitUsd || "0" })
  const modelSummaryText = modelScope === "all" ? t("全部") : t("白名单 {{count}} 个", { count: selectedModels.length })
  const ipSummaryText =
    parsedIpWhitelist.entries.length === 0 && parsedIpBlacklist.entries.length === 0
      ? t("不限")
      : parsedIpWhitelist.entries.length > 0 && parsedIpBlacklist.entries.length > 0
        ? t("白 {{count}} · 黑 {{count2}}", { count: parsedIpWhitelist.entries.length, count2: parsedIpBlacklist.entries.length })
        : parsedIpWhitelist.entries.length > 0
          ? t("白名单 {{count}}", { count: parsedIpWhitelist.entries.length })
          : t("黑名单 {{count}}", { count: parsedIpBlacklist.entries.length })

  return (
    <>
      {/* 顶部标题 + 模式切换（参考图 #1 & #2） */}
      <div className="shrink-0 space-y-3 border-b px-6 py-4 pr-12">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <DialogTitle>{isEditing ? t("编辑 API 密钥") : t("创建 API 密钥")}</DialogTitle>
            <DialogDescription className="mt-0.5">
              {routingMode === "smart"
                ? t("创建后，平台将根据您设置的条件区间自动路由至优质商户。")
                : t("直接勾选并编排商户广场中的优质算力来源，支持会话优先与自动兜底。")}
            </DialogDescription>
          </div>

          <div className="inline-flex rounded-xl border bg-muted/40 p-1 text-xs">
            {(
              [
                ["smart", t("智能路由")],
                ["merchants", t("商户广场")],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setRoutingMode(mode)
                  setError(null)
                }}
                className={cn(
                  "rounded-lg px-3 py-1.5 font-medium transition-colors",
                  routingMode === mode
                    ? "bg-foreground text-background shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* 基本信息行：名称 + 资金来源 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="space-y-1.5 sm:col-span-8">
              <Label htmlFor="api-key-name">
                {t("密钥名称")}{" "}<span className="text-destructive">*</span>
              </Label>
              <Input
                id="api-key-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  setError(null)
                }}
                placeholder={t("例如：生产环境主力 Key / Claude Code CLI")}
                maxLength={64}
                autoFocus
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1.5 sm:col-span-4">
              <Label>{t("资金来源")}</Label>
              <div className="flex h-9 items-center justify-between rounded-xl border bg-muted/30 px-3 text-xs text-foreground">
                <span>{t("个人消费钱包余额")}</span>
                <Badge variant="outline" className="font-mono text-[11px]">
                  {t("个人余额")}
                </Badge>
              </div>
            </div>
          </div>

          {routingMode === "merchants" ? (
            /* ================= 模式 A：商户广场选源（参考图 #1） ================= */
            <div className="space-y-4">
              {/* 可选来源 */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">{t("可选来源（商户列表）")}</span>
                  <span className="font-mono text-[12px] text-muted-foreground">
                    {t("全部商户 {{count}} 个 · 已选 {{count2}} 个", { count: filteredMerchants.length, count2: boundMerchantsList.length })}
                  </span>
                </div>

                <div
                  role="group"
                  aria-label={t("按模型分类筛选")}
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {[
                    { key: "all", vendor: t("全部"), total: channels.length },
                    ...categories,
                  ].map((category) => (
                    <button
                      key={category.key}
                      type="button"
                      aria-pressed={vendorTab === category.key}
                      onClick={() => setVendorTab(category.key)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                        vendorTab === category.key
                          ? "border-primary bg-primary/10 text-primary"
                          : "bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {category.key !== "all" && (
                        <CategoryIcon category={category} className="size-3.5 shrink-0" />
                      )}
                      <span>{category.vendor}</span>
                      <span className="font-mono text-[11px] opacity-75">{category.total}</span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative flex-1">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={merchantSearch}
                      onChange={(e) => setMerchantSearch(e.target.value)}
                      placeholder={t("搜索商户编号、渠道类型或支持模型...")}
                      className="h-8 pl-8 text-xs"
                    />
                  </div>

                  <div className="w-32">
                    <Select
                      value={merchantSort}
                      onValueChange={(next) => {
                        if (next) setMerchantSort(next)
                      }}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue>
                          {(v: MerchantSort | null) => (v ? MERCHANT_SORT_LABELS[v] : t("排序"))}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {(Object.keys(MERCHANT_SORT_LABELS) as MerchantSort[]).map((k) => (
                          <SelectItem key={k} value={k}>
                            {MERCHANT_SORT_LABELS[k]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {/* 商户选择列表 */}
                <div className="max-h-60 overflow-y-auto rounded-xl border bg-background">
                  <div className="grid grid-cols-[minmax(0,1fr)_58px_58px_62px_54px_46px] items-center gap-2 border-b bg-muted/30 px-3 py-2 text-[11px] font-medium text-muted-foreground">
                    <span>{t("商户 / 支持模型")}</span>
                    <span className="text-right">{vendorTab === IMAGE_CATEGORY_KEY ? t("每张起") : t("倍率")}</span>
                    <span className="text-right">{t("成功率")}</span>
                    <span className="text-right">{t("平均首字")}</span>
                    <span className="text-right">{t("缓存率")}</span>
                    <span className="text-right">TPS</span>
                  </div>

                  {filteredMerchants.length === 0 ? (
                    <div className="py-6 text-center text-xs text-muted-foreground">
                      {t("没有匹配的认证商户，请调整搜索条件或厂商过滤。")}
                    </div>
                  ) : (
                    <div className="divide-y">
                      {merchantGroups.map((group) => (
                        <div key={group.key} className="divide-y">
                          {vendorTab === "all" && (
                            <div className="flex items-center gap-1.5 bg-muted/40 px-3 py-1.5 text-[12px] font-semibold text-foreground">
                              <CategoryIcon category={group} className="size-3.5 shrink-0" />
                              <span>{group.vendor}</span>
                              <span className="font-mono text-[11px] font-normal text-muted-foreground">
                                {group.merchants.length}
                              </span>
                            </div>
                          )}
                          {group.merchants.map((m) => {
                            const checked = boundSet.has(m.id)
                            const modelPreview = m.listings
                              .slice(0, 3)
                              .map((l) => l.base_model_id)
                              .join(" · ")
                            const extraModels = m.listings.length - 3

                            return (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => toggleBoundMerchant(m.id)}
                                className={cn(
                                  "grid w-full grid-cols-[minmax(0,1fr)_58px_58px_62px_54px_46px] items-center gap-2 px-3 py-2.5 text-left text-xs transition-colors",
                                  checked ? "bg-primary/6" : "hover:bg-muted/40",
                                )}
                              >
                                <div className="flex min-w-0 items-start gap-2.5">
                                  <span
                                    className={cn(
                                      "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
                                      checked
                                        ? "border-primary bg-primary text-primary-foreground"
                                        : "border-border bg-card",
                                    )}
                                  >
                                    {checked && <CheckIcon className="size-3" />}
                                  </span>
                                  <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-1.5">
                                      <ProviderIcon provider={m.primary_vendor} className="size-3.5 shrink-0" />
                                      <span className="truncate font-semibold text-foreground">
                                        {channelTitle(m)}
                                      </span>
                                      <span
                                        className={cn(
                                          "size-1.5 shrink-0 rounded-full",
                                          m.health === "healthy"
                                            ? "bg-success"
                                            : m.health === "unknown"
                                              ? "bg-muted-foreground/40"
                                              : "bg-warning",
                                        )}
                                      />
                                    </div>
                                    <div className="truncate text-[12px] text-muted-foreground">
                                      {m.description || t("该商户暂未填写介绍")}
                                    </div>
                                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                                      {modelPreview}
                                      {extraModels > 0 ? ` +${extraModels}` : ""}
                                    </div>
                                  </div>
                                </div>

                                <span className="text-right font-mono font-bold text-foreground">
                                  {lowestPriceText(m)}
                                </span>
                                <span className="text-right font-mono text-[12px] text-foreground">
                                  {pct(m.success_rate_pct)}
                                </span>
                                <span className="text-right font-mono text-[12px] text-muted-foreground">
                                  {formatDurationMs(m.avg_ttft_ms)}
                                </span>
                                <span className="text-right font-mono text-[12px] text-success">
                                  {pct(m.cache_hit_pct)}
                                </span>
                                <span className="text-right font-mono text-[12px] text-muted-foreground">
                                  {m.tps === null ? "—" : m.tps.toFixed(1)}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* 绑定来源（优先级队列 + 调度方式） */}
              <div className="space-y-3 rounded-xl border bg-muted/20 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-foreground">{t("绑定来源")}</span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[12px] text-muted-foreground">{t("最高可接受倍率")}</span>
                      <Input
                        type="number"
                        min="0.01"
                        max="5"
                        step="0.01"
                        value={maxAcceptableMult}
                        onChange={(e) => setMaxAcceptableMult(e.target.value)}
                        placeholder="1.00"
                        className="h-7 w-20 font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="inline-flex rounded-lg border bg-background p-0.5 text-[12px]">
                    {(
                      [
                        ["session_first", t("会话优先")],
                        ["load_balance", t("负载均衡")],
                      ] as const
                    ).map(([strategy, label]) => (
                      <button
                        key={strategy}
                        type="button"
                        onClick={() => setDispatchStrategy(strategy)}
                        className={cn(
                          "rounded-md px-2.5 py-1 font-medium transition-colors",
                          dispatchStrategy === strategy
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {boundMerchants.length === 0 ? (
                  <div className="rounded-lg border border-dashed bg-background/70 px-3 py-4 text-center text-xs text-muted-foreground">
                    {t("尚未绑定任何商户，请在上方勾选商户（或开启下方「自动兜底」）。")}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {boundMerchants.map(({ merchant: m, weight }, idx) => {
                      const tokenListings = m.listings.filter((l) => !l.is_image)
                      const { minBps, maxBps } = merchantMultiplierRange(m)
                      const healthMeta = MARKET_HEALTH_META[m.health]
                      const overCapCount =
                        maxAcceptableBps === null
                          ? 0
                          : tokenListings.filter((l) => l.multiplier_bps > maxAcceptableBps).length
                      const allOverCap = overCapCount > 0 && overCapCount === m.listings.length
                      return (
                        <div
                          key={m.id}
                          className={cn(
                            "flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-background px-3 py-2 text-xs",
                            allOverCap && "border-warning/50 bg-warning/5",
                          )}
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <span className="w-4 shrink-0 text-center font-mono text-[12px] font-bold text-muted-foreground">
                              {idx + 1}
                            </span>
                            <Badge variant="outline" className="shrink-0 text-[11px]">
                              {t("商户广场")}
                            </Badge>
                            <span
                              className={cn(
                                "truncate font-semibold",
                                merchantById.has(m.id) ? "text-foreground" : "text-destructive",
                              )}
                            >
                              {channelTitle(m)}
                            </span>
                            {m.listings.length > 0 && (
                              <span
                                className={cn(
                                  "shrink-0 font-mono text-[12px]",
                                  allOverCap ? "text-warning" : "text-foreground",
                                )}
                              >
                                {lowestPriceText(m)}
                                {maxBps > minBps ? `~${formatMultiplierFromBps(maxBps)}` : ""}
                              </span>
                            )}
                            <span
                              title={t("近期探测成功 {{probe_passed}} 次，共 {{probe_total}} 次", { probe_passed: m.probe_passed, probe_total: m.probe_total })}
                              className={cn(
                                "hidden shrink-0 items-center gap-1 text-[11px] sm:inline-flex",
                                healthMeta.textClass,
                              )}
                            >
                              <span className={cn("size-1.5 rounded-full", healthMeta.dotClass)} />
                              {healthMeta.label} {m.probe_passed}/{m.probe_total}
                            </span>
                            <div className="hidden items-center gap-0.5 md:flex">
                              {m.timeline.slice(-12).map((slot, i) => (
                                <span
                                  key={i}
                                  className={cn("h-3 w-1 rounded-[1px]", SLOT_COLOR[slot.state])}
                                />
                              ))}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {dispatchStrategy === "load_balance" && (
                              <label className="flex items-center gap-1.5 pr-1 text-[12px] text-muted-foreground">
                                <span>{t("权重")}</span>
                                <Input
                                  type="number"
                                  min={1}
                                  max={1000}
                                  step={1}
                                  value={weight}
                                  onChange={(e) => updateBoundMerchantWeight(m.id, e.target.value)}
                                  aria-label={t("{{channelTitle}} 路由权重", { channelTitle: channelTitle(m) })}
                                  className="h-7 w-14 rounded-lg px-1.5 text-center font-mono text-xs text-foreground"
                                />
                              </label>
                            )}
                            <button
                              type="button"
                              aria-label={t("上移优先级")}
                              disabled={idx === 0}
                              onClick={() => moveBoundMerchant(idx, -1)}
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                            >
                              <ArrowUpIcon className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={t("下移优先级")}
                              disabled={idx === boundMerchants.length - 1}
                              onClick={() => moveBoundMerchant(idx, 1)}
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30"
                            >
                              <ArrowDownIcon className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={t("移除该商户")}
                              onClick={() => toggleBoundMerchant(m.id)}
                              className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            >
                              <XIcon className="size-3.5" />
                            </button>
                          </div>

                          {overCapCount > 0 && (
                            <p className="w-full pl-6.5 text-[12px] text-warning">
                              {allOverCap
                                ? t("倍率高于最高可接受倍率，网关不会使用该线路，请调高上限或移除")
                                : t("有 {{overCapCount}} 个模型的倍率高于最高可接受倍率，调用这些模型时不会使用该线路", { overCapCount })}
                            </p>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                <TooltipProvider>
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background/80 px-3 py-2 text-xs">
                    <label className="flex cursor-pointer items-center gap-2.5">
                      <Switch
                        checked={autoFallback}
                        onCheckedChange={setAutoFallback}
                        aria-label={t("开启自动兜底")}
                      />
                      <span>
                        <span className="font-medium text-foreground">{t("自动兜底")}</span>
                        <span className="ml-2 text-[12px] text-muted-foreground">
                          {t("你选的来源都用不了时，改用没选过的商户")}
                        </span>
                      </span>
                    </label>

                    {autoFallback && (
                      <div className="flex items-center gap-2">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <span className="cursor-help border-b border-dotted border-muted-foreground/60 text-[12px] text-muted-foreground">
                                {t("最低倍率")}
                              </span>
                            }
                          />
                          <TooltipContent className="max-w-xs">
                            {t("限制自动兜底时的最低倍率下限，避免回落到过低倍率的异常渠道；留空表示不限。")}
                          </TooltipContent>
                        </Tooltip>
                        <Input
                          type="number"
                          min="0.01"
                          max="5"
                          step="0.01"
                          value={fallbackMinMult}
                          onChange={(e) => {
                            setFallbackMinMult(e.target.value)
                            setError(null)
                          }}
                          placeholder={t("不限")}
                          aria-label={t("自动兜底最低倍率")}
                          className="h-7 w-20 rounded-lg text-center font-mono text-xs"
                        />
                      </div>
                    )}
                  </div>
                </TooltipProvider>
              </div>
            </div>
          ) : (
            /* ================= 模式 B：智能路由分组（参考图 #2） ================= */
            <div className="space-y-4">
              {/* 策略预设 */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs font-medium text-muted-foreground">{t("策略预设：")}</span>
                {(Object.keys(SMART_PRESETS) as Array<Exclude<SmartRoutingPreset, "custom">>).map(
                  (presetKey) => (
                    <button
                      key={presetKey}
                      type="button"
                      onClick={() => applySmartPreset(presetKey)}
                      className={cn(
                        "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                        smartPreset === presetKey
                          ? "border-primary bg-primary/10 text-primary"
                          : "bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {SMART_PRESETS[presetKey].label}
                    </button>
                  ),
                )}
                {smartPreset === "custom" && (
                  <Badge variant="outline" className="text-[12px]">
                    {t("自定义区间")}
                  </Badge>
                )}
              </div>

              {/* 区间条件网格 */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border bg-muted/20 p-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">{t("倍率下限 (×)")}</Label>
                  <Input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={minMult}
                    onChange={(e) => {
                      setMinMult(e.target.value)
                      setSmartPreset("custom")
                      setError(null)
                    }}
                    placeholder="0.5"
                    className="h-9 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">{t("倍率上限 (×)")}</Label>
                  <Input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={maxMult}
                    onChange={(e) => {
                      setMaxMult(e.target.value)
                      setSmartPreset("custom")
                      setError(null)
                    }}
                    placeholder="1.0"
                    className="h-9 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">{t("缓存命中率下限 (%)")}</Label>
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={minCachePct}
                    onChange={(e) => {
                      setMinCachePct(e.target.value)
                      setSmartPreset("custom")
                    }}
                    placeholder="85"
                    className="h-9 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs">{t("成功率下限 (%)")}</Label>
                  <Input
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    value={minSuccessPct}
                    onChange={(e) => {
                      setMinSuccessPct(e.target.value)
                      setSmartPreset("custom")
                    }}
                    placeholder="98"
                    className="h-9 font-mono text-xs"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2 sm:max-w-[calc(50%-0.375rem)]">
                  <Label className="text-xs">{t("首字耗时上限 (秒)")}</Label>
                  <Input
                    type="number"
                    min="0.05"
                    step="0.05"
                    value={maxTtftSec}
                    onChange={(e) => {
                      setMaxTtftSec(e.target.value)
                      setSmartPreset("custom")
                    }}
                    placeholder={t("无限制")}
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>

              {/* 已有会话的余量 */}
              <div className="space-y-3 rounded-xl border bg-muted/20 p-4">
                <div className="text-xs font-semibold text-foreground">{t("已有会话的余量")}</div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label className="text-xs">{t("缓存命中率可再低 (百分点)")}</Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      value={sessionCacheMargin}
                      onChange={(e) => {
                        setSessionCacheMargin(e.target.value)
                        setSmartPreset("custom")
                      }}
                      placeholder={t("默认 20")}
                      className="h-9 font-mono text-xs"
                    />
                    <p className="text-[12px] text-muted-foreground">
                      {t("老会话在低于 {{effectiveCacheFloor}}% 时才换商户", { effectiveCacheFloor })}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">{t("成功率可再低 (百分点)")}</Label>
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      value={sessionSuccessMargin}
                      onChange={(e) => {
                        setSessionSuccessMargin(e.target.value)
                        setSmartPreset("custom")
                      }}
                      placeholder={t("默认 5")}
                      className="h-9 font-mono text-xs"
                    />
                    <p className="text-[12px] text-muted-foreground">
                      {t("老会话在低于 {{effectiveSuccessFloor}}% 时才换商户", { effectiveSuccessFloor })}
                    </p>
                  </div>
                </div>

                <div className="space-y-1 text-[12px] leading-relaxed text-muted-foreground">
                  <p>
                    {t("商户略低于筛选条件时不接新会话，但已有粘性会话会保留，具体容差由这里的余量决定。")}
                  </p>
                  <p>
                    {t("余量太小会导致商户轻微波动就切换路由，丢失上游前缀缓存并使首字延迟变慢；余量太大则会让老会话长期停留在性能欠佳的商户上。")}
                  </p>
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border bg-background/80 px-3 py-2 text-xs">
                <Switch
                  checked={autoFallback}
                  onCheckedChange={setAutoFallback}
                  aria-label={t("开启自动兜底")}
                />
                <span>
                  <span className="font-medium text-foreground">{t("自动兜底")}</span>
                  <span className="ml-2 text-[12px] text-muted-foreground">
                    {t("符合条件的商户都用不了时，放宽缓存命中率、成功率和首字耗时要求，倍率范围仍然生效")}
                  </span>
                </span>
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/20 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <Label htmlFor="api-key-image-cap" className="text-xs">
                {t("生图每张最高价 (USD)")}
              </Label>
              <p className="text-[12px] text-muted-foreground">
                {t("生图模型按张计价，不受倍率限制；超过此价格的商户不会被选用。未指定尺寸时按商户最贵的一档判断。")}
              </p>
            </div>
            <Input
              id="api-key-image-cap"
              inputMode="decimal"
              value={maxImagePrice}
              onChange={(e) => {
                setMaxImagePrice(e.target.value)
                setError(null)
              }}
              placeholder={t("不限")}
              className="h-8 w-28 font-mono text-xs"
            />
          </div>

          {/* 折叠高级限制条：过期 / 额度 / 模型白名单 */}
          <div
            className={cn(
              "overflow-hidden rounded-xl border bg-background transition-colors",
              limitsOpen ? "border-primary/35" : "hover:border-primary/40",
            )}
          >
            <button
              type="button"
              aria-expanded={limitsOpen}
              onClick={() => setLimitsOpen((v) => !v)}
              className="group flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left text-xs transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <strong className="font-semibold text-foreground">{t("使用限制")}</strong>
                <span>
                  <span className="text-muted-foreground">{t("过期")}</span>{" "}
                  <strong className="font-medium text-foreground">{expirySummaryText}</strong>
                </span>
                <span>
                  <span className="text-muted-foreground">{t("额度")}</span>{" "}
                  <strong className="font-mono font-medium text-foreground">
                    {limitSummaryText}
                  </strong>
                </span>
                <span>
                  <span className="text-muted-foreground">{t("模型")}</span>{" "}
                  <strong className="font-medium text-foreground">{modelSummaryText}</strong>
                </span>
                <span>
                  <span className="text-muted-foreground">IP</span>{" "}
                  <strong className="font-medium text-foreground">{ipSummaryText}</strong>
                </span>
              </div>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                  limitsOpen
                    ? "border-border bg-muted text-foreground group-hover:bg-muted/80"
                    : "border-primary/30 bg-primary/10 text-primary group-hover:border-primary/50 group-hover:bg-primary/15",
                )}
              >
                <SlidersHorizontalIcon className="size-3.5" />
                <span>{limitsOpen ? t("收起设置") : t("修改设置")}</span>
                <ChevronDownIcon
                  className={cn("size-3.5 transition-transform", limitsOpen && "rotate-180")}
                />
              </span>
            </button>

            {limitsOpen && (
              <div className="space-y-4 border-t bg-muted/15 p-4">
                {/* 月度消费上限 */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <CoinsIcon className="size-3.5 text-primary" />
                      {t("月度消费上限")}
                    </span>
                    <div className="inline-flex rounded-lg border bg-background p-0.5 text-[12px]">
                      {(
                        [
                          ["unlimited", t("不限额度")],
                          ["limited", t("设置上限")],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setLimitMode(mode)}
                          className={cn(
                            "rounded-md px-2 py-0.5 font-medium transition-colors",
                            limitMode === mode
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {limitMode === "limited" && (
                    <div className="flex flex-wrap items-center gap-2">
                      {LIMIT_PRESETS_USD.map((usd) => (
                        <button
                          key={usd}
                          type="button"
                          onClick={() => setLimitUsd(usd)}
                          className={cn(
                            "rounded-lg border px-2 py-0.5 font-mono text-xs transition-colors",
                            limitUsd === usd
                              ? "border-primary bg-primary/10 text-primary"
                              : "bg-background text-muted-foreground",
                          )}
                        >
                          ${usd}
                        </button>
                      ))}
                      <div className="relative w-32">
                        <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 font-mono text-xs text-muted-foreground">
                          $
                        </span>
                        <Input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={limitUsd}
                          onChange={(e) => setLimitUsd(e.target.value)}
                          className="h-7 pl-6 font-mono text-xs"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* 模型白名单 */}
                <div className="space-y-2 border-t pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <ShieldCheckIcon className="size-3.5 text-primary" />
                      {t("允许调用的模型白名单")}
                    </span>
                    <div className="inline-flex rounded-lg border bg-background p-0.5 text-[12px]">
                      {(
                        [
                          ["all", t("全部模型")],
                          ["whitelist", t("指定白名单")],
                        ] as const
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setModelScope(mode)}
                          className={cn(
                            "rounded-md px-2 py-0.5 font-medium transition-colors",
                            modelScope === mode
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {modelScope === "whitelist" && (
                    <div className="space-y-2">
                      <Input
                        value={modelSearch}
                        onChange={(e) => setModelSearch(e.target.value)}
                        placeholder={t("搜索标准模型 ID...")}
                        className="h-8 text-xs"
                      />
                      <div className="grid max-h-36 grid-cols-1 gap-1 overflow-y-auto rounded-lg border bg-background p-1.5 sm:grid-cols-2">
                        {filteredModels.map((m) => {
                          const checked = selectedModelSet.has(m.id)
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => toggleModel(m.id)}
                              className={cn(
                                "flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors",
                                checked ? "bg-primary/10 text-foreground" : "hover:bg-muted/50",
                              )}
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                <ProviderIcon provider={m.vendor} className="size-3.5 shrink-0" />
                                <span className="truncate font-mono text-[12px]">{m.id}</span>
                              </span>
                              {checked && <CheckIcon className="size-3.5 shrink-0 text-primary" />}
                            </button>
                          )
                        })}
                      </div>
                      <div className="flex items-center gap-2">
                        <Input
                          value={customModelId}
                          onChange={(e) => setCustomModelId(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault()
                              handleAddCustomModel()
                            }
                          }}
                          placeholder={t("输入其他标准模型 ID 回车添加")}
                          className="h-7 font-mono text-xs"
                        />
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={handleAddCustomModel}
                          disabled={!customModelId.trim()}
                        >
                          <PlusIcon />
                          {t("添加")}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                {/* 过期时间 */}
                <div className="space-y-2 border-t pt-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <CalendarClockIcon className="size-3.5 text-primary" />
                    <span>{t("过期时间")}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        ["never", t("永不过期")],
                        ["7d", t("7 天后")],
                        ["30d", t("30 天后")],
                        ["90d", t("90 天后")],
                        ["custom", t("自定义")],
                      ] as const
                    ).map(([preset, label]) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setExpiryPreset(preset)}
                        className={cn(
                          "rounded-lg border px-2 py-0.5 text-xs font-medium transition-colors",
                          expiryPreset === preset
                            ? "border-primary bg-primary/10 text-primary"
                            : "bg-background text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                    {expiryPreset === "custom" && (
                      <DateSelect
                        aria-label={t("过期日期")}
                        value={customDate}
                        min={todayDateStr}
                        onValueChange={setCustomDate}
                        className="h-7 w-36"
                      />
                    )}
                  </div>
                </div>

                {/* IP 访问控制（白名单 / 黑名单） */}
                <div className="space-y-2.5 border-t pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <ShieldCheckIcon className="size-3.5 text-primary" />
                      {t("IP 访问控制")}
                    </span>
                    <span className="text-[12px] text-muted-foreground">
                      {t("支持 IPv4 / IPv6 与 CIDR 网段，换行或逗号分隔；黑名单优先于白名单")}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label
                          htmlFor="api-key-ip-whitelist"
                          className="flex items-center gap-1 text-xs font-medium text-foreground"
                        >
                          <ShieldCheckIcon className="size-3.5 text-success" />
                          {t("IP 白名单")}
                        </Label>
                        <span className="font-mono text-[12px] text-muted-foreground">
                          {parsedIpWhitelist.entries.length > 0
                            ? t("{{count}} 条", { count: parsedIpWhitelist.entries.length })
                            : t("不限制")}
                        </span>
                      </div>
                      <textarea
                        id="api-key-ip-whitelist"
                        rows={3}
                        value={ipWhitelistText}
                        onChange={(e) => {
                          setIpWhitelistText(e.target.value)
                          setError(null)
                        }}
                        aria-invalid={parsedIpWhitelist.invalid.length > 0}
                        placeholder={t("留空不限来源，每行一个 IP 或 CIDR\n203.0.113.10\n10.0.0.0/8")}
                        className="w-full min-w-0 resize-y rounded-xl border border-input bg-background px-3 py-2 font-mono text-xs leading-relaxed transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 aria-invalid:border-destructive"
                      />
                      {parsedIpWhitelist.invalid.length > 0 ? (
                        <p className="text-[12px] text-destructive">
                          {t("无效格式：{{list}}", { list: parsedIpWhitelist.invalid.slice(0, 3).join(LIST_SEPARATOR) })}
                          {parsedIpWhitelist.invalid.length > 3 ? t(" 等") : ""}
                        </p>
                      ) : (
                        <p className="text-[12px] text-muted-foreground">
                          {t("填写后仅允许匹配的 IP 或网段调用此密钥。")}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label
                          htmlFor="api-key-ip-blacklist"
                          className="flex items-center gap-1 text-xs font-medium text-foreground"
                        >
                          <ShieldBanIcon className="size-3.5 text-destructive" />
                          {t("IP 黑名单")}
                        </Label>
                        <span className="font-mono text-[12px] text-muted-foreground">
                          {parsedIpBlacklist.entries.length > 0
                            ? t("{{count}} 条", { count: parsedIpBlacklist.entries.length })
                            : t("未配置")}
                        </span>
                      </div>
                      <textarea
                        id="api-key-ip-blacklist"
                        rows={3}
                        value={ipBlacklistText}
                        onChange={(e) => {
                          setIpBlacklistText(e.target.value)
                          setError(null)
                        }}
                        aria-invalid={parsedIpBlacklist.invalid.length > 0}
                        placeholder={t("每行一个需拦截的 IP 或 CIDR\n198.51.100.7\n192.0.2.0/24")}
                        className="w-full min-w-0 resize-y rounded-xl border border-input bg-background px-3 py-2 font-mono text-xs leading-relaxed transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 aria-invalid:border-destructive"
                      />
                      {parsedIpBlacklist.invalid.length > 0 ? (
                        <p className="text-[12px] text-destructive">
                          {t("无效格式：{{list}}", { list: parsedIpBlacklist.invalid.slice(0, 3).join(LIST_SEPARATOR) })}
                          {parsedIpBlacklist.invalid.length > 3 ? t(" 等") : ""}
                        </p>
                      ) : (
                        <p className="text-[12px] text-muted-foreground">
                          {t("命中的 IP 将被直接拒绝，可配合白名单网段排除单个 IP。")}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 允许查询余额开关 */}
          <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border bg-background px-4 py-3">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-foreground">
                {t("允许通过 API Key 查询余额")}
              </div>
              <p className="text-[12px] text-muted-foreground">
                {t("关闭后，持有此密钥的人无法在客户端查询余额及消费金额，模型调用仍正常使用。")}
              </p>
            </div>
            <Switch
              checked={allowBalanceQuery}
              onCheckedChange={setAllowBalanceQuery}
              aria-label={t("允许通过 API Key 查询余额")}
            />
          </label>

          {error && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive">
              {error}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t bg-muted/15 px-6 py-3.5">
          <Button type="button" variant="outline" onClick={onClose}>
            {t("取消")}
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? <Loader2Icon className="animate-spin" /> : !isEditing && <SparklesIcon />}
            {isEditing ? t("保存修改") : t("创建 API 密钥")}
          </Button>
        </div>
      </form>
    </>
  )
}
