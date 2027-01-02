import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  KeyRoundIcon,
  LayoutGridIcon,
  ListIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useSearchParams } from "react-router"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/ui/pagination"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { CLAUSE_SEPARATOR, LIST_SEPARATOR, localized, t } from "@/lib/i18n"
import { IMAGE_SIZES } from "@/lib/image-prices"
import { localizeReason } from "@/lib/quality-reasons"
import { errorMessage } from "@/lib/api"
import { PROTOCOL_META } from "@/lib/channels"
import { formatDurationMs, formatMultiplierFromBps, formatUnitPrice } from "@/lib/format"
import {
  abnormalChannelsOf,
  lowestImagePriceMicros,
  merchantCode,
  merchantSortPrice,
  merchantsOfVendor,
  vendorCategories,
  getMarket,
  recentMarket,
  svgDataUrl,
  MARKET_WINDOWS,
  RECENT_PELICAN_LIMIT,
  type MarketQualityVerdict,
  type MarketRecentPelican,
  merchantMultiplierRange,
  type MarketHealth,
  type MarketListing,
  type MarketMerchant,
  type MarketSlotState,
  type MarketTimelineSlot,
  type MarketView,
  type MarketWindow,
  MARKET_HEALTH_META,
  MODEL_AVAILABILITY_LABEL,
} from "@/lib/market"
import { compareRecommended } from "@/lib/market-ranking"
import { useReloadAtChange } from "@/lib/use-multiplier-change"
import { usePagedRows } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"

import { ImagePriceChangeBadge, MultiplierChangeBadge } from "../multiplier-change-badge"
import { LongContextBadge } from "./long-context-badge"
import { useMarketGuest } from "./market-guest"
import { MarketMerchantDialog } from "./market-merchant-dialog"
import { FingerprintRow } from "./fingerprint-status"
import { InjectionRow, InjectionValue } from "./injection-row"
import { PelicanLightbox } from "./pelican-lightbox"
import { TimePriceBadge } from "./time-price-badge"
import { VendorTabs } from "./vendor-tabs"

type ViewMode = "grid" | "table"

const DETAILS_KEY = "nexai.market-details"

function savedDetails(): boolean {
  try {
    return localStorage.getItem(DETAILS_KEY) === "1"
  } catch {
    return false
  }
}

function saveDetails(next: boolean) {
  try {
    localStorage.setItem(DETAILS_KEY, next ? "1" : "0")
  } catch {
    return
  }
}
type SortMode = "recommended" | "multiplier" | "success" | "ttft" | "cache" | "tps"

const SORT_LABELS: Record<SortMode, string> = localized(() => ({
  recommended: t("综合推荐"),
  multiplier: t("最低倍率优先"),
  success: t("最高成功率"),
  ttft: t("最低首字延迟"),
  cache: t("最高缓存命中"),
  tps: t("最高输出速度"),
}))

const FOLLOW_UP_DELAY_MS = 3_000
const MAX_FOLLOW_UPS = 2

const SLOT_COLOR: Record<MarketSlotState, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  err: "bg-destructive",
  none: "bg-muted",
}

type TimelineAnchor = { startMs: number; slotMs: number }

function formatSlotTime(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function SlotMark({
  slot,
  index,
  anchor,
  className,
  requestBased,
}: {
  slot: MarketTimelineSlot
  index: number
  anchor: TimelineAnchor
  className: string
  requestBased: boolean
}) {
  const startMs = anchor.startMs + index * anchor.slotMs
  const missing = requestBased ? t("尚无请求样本") : t("暂无探测")
  const rate = slot.total > 0 ? `${((slot.passed / slot.total) * 100).toFixed(1)}%` : missing
  const countsHidden = slot.total === 0 && slot.state !== "none"
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span className={cn("cursor-default", className, SLOT_COLOR[slot.state])} />}
      />
      <TooltipContent className="font-mono">
        {formatSlotTime(startMs)}
        {!countsHidden && ` · ${rate}`}
        {slot.total > 0 && (
          <span className="ml-1.5 text-muted-foreground">
            ({slot.passed}/{slot.total})
          </span>
        )}
        {slot.failed_models.length > 0 && (
          <div className="mt-1 max-w-72 break-words text-destructive">
            {t("失败：{{list}}", { list: slot.failed_models.join(LIST_SEPARATOR) })}
          </div>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

const PELICAN_VERDICT_META: Record<MarketQualityVerdict, { label: string; dotClass: string }> = localized(() => ({
  passed: { label: t("通过"), dotClass: "bg-success" },
  failed: { label: t("未通过"), dotClass: "bg-destructive" },
  error: { label: t("未完成"), dotClass: "bg-muted-foreground/40" },
}))

function PelicanDots({ probes }: { probes: MarketRecentPelican[] }) {
  const emptyCount = Math.max(0, RECENT_PELICAN_LIMIT - probes.length)
  const passed = probes.filter((probe) => probe.verdict === "passed").length
  return (
    <div className="flex shrink-0 flex-col items-center gap-2">
      <div className="grid grid-cols-6 gap-1.5">
        {Array.from({ length: emptyCount }, (_, i) => (
          <span key={`empty-${i}`} className="size-2.5 rounded-full bg-muted" />
        ))}
        {probes.map((probe, i) => {
          const meta = PELICAN_VERDICT_META[probe.verdict]
          return (
            <Tooltip key={`${probe.created_at_ms}-${i}`}>
              <TooltipTrigger
                render={
                  <span className={cn("size-2.5 cursor-default rounded-full", meta.dotClass)} />
                }
              />
              <TooltipContent className="font-mono">
                {formatSlotTime(probe.created_at_ms)} · {meta.label}
                <div className="mt-1 text-muted-foreground">{probe.base_model_id}</div>
                {probe.reasons.length > 0 && (
                  <div className="mt-1 max-w-72 break-words text-destructive">
                    {probe.reasons.map(localizeReason).join(CLAUSE_SEPARATOR)}
                  </div>
                )}
              </TooltipContent>
            </Tooltip>
          )
        })}
      </div>
      <div className="font-mono text-[11px] text-muted-foreground">
        {probes.length > 0 ? t("最近 {{count}} 次 · {{passed}} 通过", { count: probes.length, passed }) : t("暂无绘图检测")}
      </div>
    </div>
  )
}

function candyScore(merchant: MarketMerchant): string {
  const candy = merchant.quality.find((q) => q.kind === "candy")
  const graded = candy ? candy.passed + candy.failed : 0
  return candy && graded > 0 ? `${candy.passed}/${graded}` : "—"
}

function PelicanCell({ merchant }: { merchant: MarketMerchant }) {
  const requireLogin = useMarketGuest()
  const [open, setOpen] = useState(false)
  const latest = merchant.latest_pelican
  const probes = merchant.recent_pelicans
  const passed = probes.filter((probe) => probe.verdict === "passed").length
  return (
    <div className="flex items-center gap-2">
      <PelicanLightbox
        open={open}
        onClose={() => setOpen(false)}
        channelId={merchant.id}
        title={`${merchantCode(merchant)} · ${merchant.channel_label}`}
      />
      {latest && (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={t("查看 {{merchantCode}} {{channel_label}} 的绘图历史", { merchantCode: merchantCode(merchant), channel_label: merchant.channel_label })}
                onClick={() => (requireLogin ? requireLogin(merchant.id) : setOpen(true))}
                className={cn(
                  "size-12 shrink-0 cursor-pointer overflow-hidden rounded-lg border bg-white transition-colors hover:border-primary/50",
                  latest.verdict !== "passed" && "border-destructive/60",
                )}
              >
                <img
                  src={svgDataUrl(latest.svg)}
                  alt={t("{{merchantCode}} 最新绘图检测", { merchantCode: merchantCode(merchant) })}
                  className="size-full object-cover"
                />
              </button>
            }
          />
          <TooltipContent className="text-xs">
            {requireLogin ? t("登录后查看绘图历史") : t("点击查看绘图历史")}{" "}{t("· 最新一次")}{latest.verdict === "passed" ? t("通过") : t("未通过")} ·{" "}
            {formatSlotTime(latest.created_at_ms)} · {latest.base_model_id}
          </TooltipContent>
        </Tooltip>
      )}
      <div className="whitespace-nowrap">
        <div className="font-mono font-semibold text-foreground">
          {probes.length > 0 ? `${passed}/${probes.length}` : "—"}
        </div>
        <div className="text-[11px] text-muted-foreground">
          {probes.length > 0 ? t("通过") : t("暂无绘图")}
        </div>
      </div>
    </div>
  )
}

function lacksRequests(merchant: MarketMerchant): boolean {
  return merchant.request_based && merchant.success_rate_pct === null
}

function windowLabel(window: MarketWindow): string {
  return window.endsWith("d")
    ? t("近 {{count}} 天", { count: Number.parseInt(window, 10) })
    : t("近 {{count}} 小时", { count: Number.parseInt(window, 10) })
}

const MAX_IMAGE_ROWS = 6

function ImagePriceTable({ listings }: { listings: MarketListing[] }) {
  const sizes = IMAGE_SIZES.map((size, index) => ({ size, index })).filter(({ index }) =>
    listings.some((l) => l.image_prices_micros?.[index] != null),
  )
  const hidden = listings.length - MAX_IMAGE_ROWS
  return (
    <div className="overflow-hidden rounded-xl border bg-background/60">
      <table className="w-full table-fixed text-[12px]">
        <thead>
          <tr className="border-b bg-muted/40 text-[11px] text-muted-foreground">
            <th className="px-3 py-1.5 text-left font-medium">{t("模型 / 每张价格")}</th>
            {sizes.map(({ size }) => (
              <th key={size} className="w-14 py-1.5 pr-3 text-right font-mono font-medium">
                {size}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {listings.slice(0, MAX_IMAGE_ROWS).map((listing) => (
            <tr key={listing.id}>
              <td className="py-2 pr-1.5 pl-3">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    title={MODEL_AVAILABILITY_LABEL[String(listing.available)]}
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      listing.available === false
                        ? "bg-destructive"
                        : listing.available
                          ? "bg-success"
                          : "bg-muted-foreground/40",
                    )}
                  />
                  <span className="min-w-0 font-mono text-[11px] leading-4 break-words text-foreground">
                    {listing.base_model_id}
                  </span>
                </span>
              </td>
              {sizes.map(({ size, index }) => {
                const micros = listing.image_prices_micros?.[index] ?? null
                return (
                  <td key={size} className="py-2 pr-3 text-right font-mono">
                    {micros === null ? (
                      <span className="text-muted-foreground/50">—</span>
                    ) : (
                      <span className="font-semibold text-foreground">{formatUnitPrice(micros)}</span>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {hidden > 0 && (
        <div className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">
          {t("另有 {{count}} 个模型，点击下方「模型」查看", { count: hidden })}
        </div>
      )}
    </div>
  )
}

function ImageMetrics({ merchant }: { merchant: MarketMerchant }) {
  const healthMeta = MARKET_HEALTH_META[merchant.health]
  const idle = lacksRequests(merchant)
  return (
    <div className="grid grid-cols-3 divide-x rounded-xl border bg-background/70 py-2 text-center">
      <div className="px-1.5">
        <div className="text-[11px] text-muted-foreground">{t("状态")}</div>
        <div
          className={cn(
            "mt-0.5 inline-flex items-center gap-1 text-xs font-bold",
            healthMeta.textClass,
          )}
        >
          <span className={cn("size-1.5 rounded-full", healthMeta.dotClass)} />
          {idle ? t("暂无请求") : healthMeta.label}
        </div>
      </div>
      <div className="px-1.5">
        <div className="text-[11px] text-muted-foreground">{t("请求成功率")}</div>
        <div className="mt-0.5 font-mono text-xs font-bold text-foreground">
          {formatPct(merchant.success_rate_pct)}
        </div>
      </div>
      <div className="px-1.5">
        <div className="text-[11px] text-muted-foreground">{t("平均耗时")}</div>
        <div className="mt-0.5 font-mono text-xs font-bold text-foreground">
          {formatDurationMs(merchant.avg_total_latency_ms)}
        </div>
      </div>
    </div>
  )
}

function CoreMetrics({ merchant }: { merchant: MarketMerchant }) {
  const healthMeta = MARKET_HEALTH_META[merchant.health]
  return (
    <div className="grid grid-cols-5 divide-x rounded-xl border bg-background/70 py-2 text-center">
      <div className="min-w-0 px-1">
        <div className="text-[11px] text-muted-foreground">{t("状态")}</div>
        <div
          className={cn(
            "mt-0.5 inline-flex items-center gap-1 text-xs font-bold",
            healthMeta.textClass,
          )}
        >
          <span className={cn("size-1.5 rounded-full", healthMeta.dotClass)} />
          {lacksRequests(merchant) ? t("暂无请求") : healthMeta.label}
        </div>
      </div>
      {[
        { label: t("成功率"), value: formatPct(merchant.success_rate_pct) },
        { label: t("缓存命中"), value: formatPct(merchant.cache_hit_pct) },
        { label: t("平均首字"), value: formatDurationMs(merchant.avg_ttft_ms) },
        { label: "TPS", value: formatTps(merchant.tps) },
      ].map(({ label, value }) => (
        <div key={label} className="min-w-0 px-1">
          <div className="text-[11px] text-muted-foreground">{label}</div>
          <div className="mt-0.5 font-mono text-xs font-bold text-foreground">{value}</div>
        </div>
      ))}
    </div>
  )
}

function formatPct(value: number | null, digits = 1): string {
  return value === null ? "—" : `${value.toFixed(digits)}%`
}

function formatTps(value: number | null): string {
  return value === null ? "—" : value.toFixed(1)
}

function ascNullLast(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a - b
}

function descNullLast(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return b - a
}

function getDisplayMultiplierBps(merchant: MarketMerchant, modelFilter: string): number {
  if (modelFilter !== "all") {
    const matched = merchant.listings.find((l) => l.base_model_id === modelFilter)
    if (matched) return matched.multiplier_bps
  }
  return merchantMultiplierRange(merchant).minBps
}

function pricedListings(merchant: MarketMerchant, modelFilter: string) {
  return modelFilter === "all"
    ? merchant.listings
    : merchant.listings.filter((l) => l.base_model_id === modelFilter)
}

function priceHeadline(merchant: MarketMerchant, modelFilter: string): string {
  const listings = pricedListings(merchant, modelFilter)
  if (listings.some((l) => !l.is_image)) {
    return formatMultiplierFromBps(getDisplayMultiplierBps(merchant, modelFilter))
  }
  const lowest = lowestImagePriceMicros(listings)
  return lowest === null ? "—" : t("{{price}}/张起", { price: formatUnitPrice(lowest) })
}

function ImagePriceChanges({ listings }: { listings: MarketListing[] }) {
  return listings.map(
    (listing) =>
      listing.image_price_change && (
        <ImagePriceChangeBadge
          key={listing.id}
          model={listing.base_model_id}
          from={listing.image_prices_micros}
          to={listing.image_price_change.to_prices_micros}
          effectiveAtMs={listing.image_price_change.effective_at_ms}
        />
      ),
  )
}

function formatClockTime(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function MarketPage() {
  const requireLogin = useMarketGuest()
  const isGuest = requireLogin !== null
  const [searchParams, setSearchParams] = useSearchParams()
  const linkedChannel = isGuest ? null : searchParams.get("channel")
  const [viewMode, setViewMode] = useState<ViewMode>("grid")
  const [showDetails, setShowDetails] = useState(savedDetails)
  const [timeWindow, setTimeWindow] = useState<MarketWindow>("2h")
  const [sortMode, setSortMode] = useState<SortMode>("recommended")
  const [vendorFilter, setVendorFilter] = useState("")
  const [modelFilter, setModelFilter] = useState<string>("all")
  const [search, setSearch] = useState("")
  const [activeMerchant, setActiveMerchant] = useState<MarketMerchant | null>(null)
  const [market, setMarket] = useState<MarketView | null>(() => recentMarket("2h", isGuest))
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let followUp: ReturnType<typeof setTimeout> | undefined
    const load = async (followUps: number) => {
      const next = await getMarket(timeWindow, controller.signal, isGuest)
      setMarket(next)
      setLoadError(null)
      if (!next.refreshing || followUps === 0 || controller.signal.aborted) return
      followUp = setTimeout(() => {
        load(followUps - 1).catch(() => undefined)
      }, FOLLOW_UP_DELAY_MS)
    }
    load(MAX_FOLLOW_UPS)
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setLoadError(errorMessage(error, t("加载商户广场失败，请稍后重试")))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => {
      controller.abort()
      clearTimeout(followUp)
    }
  }, [timeWindow, reloadToken, isGuest])

  const allMerchants = useMemo(() => market?.merchants ?? [], [market])
  const categories = useMemo(
    () => vendorCategories(allMerchants, market?.vendor_orders ?? []),
    [allMerchants, market],
  )
  const activeVendor = (categories.find((c) => c.key === vendorFilter) ?? categories[0])?.key ?? ""
  const merchants = useMemo(
    () => merchantsOfVendor(allMerchants, activeVendor),
    [allMerchants, activeVendor],
  )

  const modelOptions = useMemo(() => {
    const options = new Map<
      string,
      { id: string; display_name: string; vendor: string; merchantCount: number }
    >()
    for (const merchant of merchants) {
      const seen = new Set<string>()
      for (const l of merchant.listings) {
        if (seen.has(l.base_model_id)) continue
        seen.add(l.base_model_id)
        const existing = options.get(l.base_model_id)
        if (existing) {
          existing.merchantCount += 1
        } else {
          options.set(l.base_model_id, {
            id: l.base_model_id,
            display_name: l.base_model_name,
            vendor: l.vendor,
            merchantCount: 1,
          })
        }
      }
    }
    return [...options.values()].sort(
      (a, b) => a.vendor.localeCompare(b.vendor) || a.id.localeCompare(b.id),
    )
  }, [merchants])
  const modelNameMap = useMemo(
    () => new Map(modelOptions.map((m) => [m.id, m.display_name])),
    [modelOptions],
  )

  const countHealth = (health: MarketHealth) =>
    merchants.filter((m) => m.health === health).length
  const probed = merchants.filter((m) => m.latest_round_passed !== null)
  const stats = {
    total: merchants.filter((m) => !lacksRequests(m)).length,
    healthy: countHealth("healthy"),
    fluctuating: countHealth("fluctuating"),
    degraded: countHealth("degraded"),
    unknown: countHealth("unknown"),
    abnormal: abnormalChannelsOf(market?.summary, activeVendor),
    totalProbes: probed.length,
    passedProbes: probed.filter((m) => m.latest_round_passed).length,
  }
  const activeLabel = categories.find((c) => c.key === activeVendor)?.label

  const filteredMerchants = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = merchants.filter((m) => {
      if (modelFilter !== "all" && !m.listings.some((l) => l.base_model_id === modelFilter)) {
        return false
      }
      if (!q) return true
      const hitMerchant =
        m.channel_label.toLowerCase().includes(q) ||
        (m.slug ?? "").toLowerCase().includes(q) ||
        (m.description ?? "").toLowerCase().includes(q) ||
        m.tier_badges.some((b) => b.toLowerCase().includes(q))
      const hitListing = m.listings.some(
        (l) =>
          l.base_model_id.toLowerCase().includes(q) || l.base_model_name.toLowerCase().includes(q),
      )
      return hitMerchant || hitListing
    })

    return [...list].sort((a, b) => {
      if (sortMode === "multiplier") {
        return (
          merchantSortPrice(a, modelFilter) - merchantSortPrice(b, modelFilter) ||
          descNullLast(a.success_rate_pct, b.success_rate_pct)
        )
      }
      if (sortMode === "success") {
        return (
          descNullLast(a.success_rate_pct, b.success_rate_pct) ||
          ascNullLast(a.avg_ttft_ms, b.avg_ttft_ms)
        )
      }
      if (sortMode === "ttft") {
        return (
          ascNullLast(a.avg_ttft_ms, b.avg_ttft_ms) ||
          descNullLast(a.success_rate_pct, b.success_rate_pct)
        )
      }
      if (sortMode === "cache") {
        return descNullLast(a.cache_hit_pct, b.cache_hit_pct)
      }
      if (sortMode === "tps") {
        return descNullLast(a.tps, b.tps)
      }
      return compareRecommended(a, b, (m) => merchantSortPrice(m, modelFilter))
    })
  }, [merchants, modelFilter, search, sortMode])
  const merchantPages = usePagedRows(
    filteredMerchants,
    JSON.stringify([search.trim(), vendorFilter, modelFilter, sortMode]),
  )

  const reloadMarket = useCallback(() => setReloadToken((t) => t + 1), [])
  useReloadAtChange(
    allMerchants.flatMap((m) => [
      m.multiplier_change?.effective_at_ms ?? null,
      ...m.listings.map((l) => l.image_price_change?.effective_at_ms ?? null),
    ]),
    reloadMarket,
  )

  function handleRefresh() {
    setLoading(true)
    setLoadError(null)
    setReloadToken((t) => t + 1)
  }

  function handleWindowChange(next: MarketWindow) {
    if (next === timeWindow) return
    setLoading(true)
    setTimeWindow(next)
    const recent = recentMarket(next, isGuest)
    if (recent) setMarket(recent)
  }

  function handleVendorChange(next: string) {
    if (next === activeVendor) return
    setVendorFilter(next)
    setModelFilter("all")
  }

  const shownMerchant = activeMerchant
    ? (allMerchants.find((m) => m.id === activeMerchant.id) ?? activeMerchant)
    : (allMerchants.find((m) => m.id === linkedChannel) ?? null)

  function closeMerchant() {
    setActiveMerchant(null)
    if (!linkedChannel) return
    const next = new URLSearchParams(searchParams)
    next.delete("channel")
    setSearchParams(next, { replace: true })
  }

  function openMerchant(merchant: MarketMerchant) {
    setActiveMerchant(allMerchants.find((m) => m.id === merchant.id) ?? merchant)
  }

  function resetAllFilters() {
    setModelFilter("all")
    setSearch("")
  }

  const anchor: TimelineAnchor = {
    startMs: market?.window_start_ms ?? 0,
    slotMs: (market?.slot_seconds ?? 0) * 1000,
  }

  const healthyPct = stats.total > 0 ? Math.round((stats.healthy / stats.total) * 100) : 0

  return (
    <TooltipProvider>
      <div className="space-y-4">
        {/* 顶部健康状态总览条（对齐参考图顶部） */}
        <div className="flex flex-col gap-3 rounded-2xl border bg-card px-4 py-3 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2.5">
              <div
                className="relative flex size-8 items-center justify-center rounded-full"
                style={{
                  background: `conic-gradient(var(--success) ${healthyPct}%, var(--border) 0)`,
                }}
              >
                <div className="flex size-6 items-center justify-center rounded-full bg-card font-mono text-[11px] font-bold text-foreground">
                  {stats.healthy}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-muted-foreground">{t("当前渠道健康")}</div>
                <div className="font-mono text-sm font-bold text-foreground">
                  {stats.total > 0 ? `${stats.healthy}/${stats.total}` : "—"}
                </div>
              </div>
            </div>

            <div className="h-6 w-px bg-border" />

            <div>
              <div className="text-[12px] text-muted-foreground">{t("最近一轮探测通过")}</div>
              <div className="font-mono text-sm font-bold text-foreground">
                {stats.totalProbes > 0 ? `${stats.passedProbes}/${stats.totalProbes}` : "—"}
              </div>
            </div>

            <Badge variant="outline" className="gap-1.5">
              <SparklesIcon className="size-3 text-primary" />
              {activeLabel ?? t("商户广场与实时比价")}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-success" />
              {t("正常")}{" "}<strong className="font-mono text-foreground">{stats.healthy}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-warning" />
              {t("偶发波动")}{" "}<strong className="font-mono text-foreground">{stats.fluctuating}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-destructive" />
              {t("需要关注")}{" "}<strong className="font-mono text-foreground">{stats.degraded}</strong>
            </span>
            {stats.unknown > 0 && (
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 rounded-full bg-muted-foreground/40" />
                {t("暂无数据")}{" "}<strong className="font-mono text-foreground">{stats.unknown}</strong>
              </span>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <span className="inline-flex cursor-default items-center gap-1.5 text-muted-foreground">
                    <span className="size-2 rounded-full bg-destructive ring-2 ring-destructive/25" />
                    {t("异常线路")}{" "}
                    <strong
                      className={cn(
                        "font-mono",
                        stats.abnormal > 0 ? "text-destructive" : "text-foreground",
                      )}
                    >
                      {stats.abnormal}
                    </strong>
                  </span>
                }
              />
              <TooltipContent className="max-w-64 text-xs">
                {t("探测成功率过低的线路会被自动熔断停用并从广场下架，商户检查后手动重新启用才会恢复")}
              </TooltipContent>
            </Tooltip>
            <span className="font-mono text-[12px] text-muted-foreground">
              {market ? formatClockTime(market.generated_at_ms) : "—"}
            </span>
          </div>
        </div>

        {allMerchants.length > 0 && (
          <VendorTabs
            categories={categories}
            value={activeVendor}
            onValueChange={handleVendorChange}
          />
        )}

        {/* 筛选与视图切换工具栏 */}
        <div className="space-y-3 rounded-2xl border bg-card p-3.5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {/* 时间窗口 */}
              <div className="inline-flex items-center rounded-xl border bg-background p-0.5">
                {MARKET_WINDOWS.map((win) => (
                  <button
                    key={win}
                    type="button"
                    onClick={() => handleWindowChange(win)}
                    className={cn(
                      "rounded-lg px-2.5 py-1 font-mono text-xs font-medium transition-colors",
                      timeWindow === win
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {win}
                  </button>
                ))}
              </div>

              {/* 排序 */}
              <div className="w-36">
                <Select
                  value={sortMode}
                  onValueChange={(next) => {
                    if (next) setSortMode(next)
                  }}
                >
                  <SelectTrigger className="h-8 rounded-xl text-xs">
                    <SelectValue>{(val: SortMode | null) => (val ? SORT_LABELS[val] : t("排序"))}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(SORT_LABELS) as SortMode[]).map((mode) => (
                      <SelectItem key={mode} value={mode}>
                        {SORT_LABELS[mode]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* 按模型筛选 */}
              <div className="w-52">
                <Select
                  value={modelFilter}
                  onValueChange={(next) => {
                    if (next) setModelFilter(next)
                  }}
                >
                  <SelectTrigger className="h-8 rounded-xl text-xs">
                    <SelectValue>
                      {(val: string | null) => {
                        if (!val || val === "all") return t("按模型筛选...")
                        return modelNameMap.get(val) ?? val
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t("全部在售模型")}</SelectItem>
                    {modelOptions.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        <span className="flex min-w-0 items-center gap-1.5">
                          <ProviderIcon provider={m.vendor} className="size-3.5 shrink-0" />
                          <span className="truncate">{m.display_name}</span>
                          <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                            {t("{{merchantCount}}家", { merchantCount: m.merchantCount })}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* 搜索商户 */}
              <div className="relative w-48 sm:w-56">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={isGuest ? t("搜索渠道类型或模型...") : t("搜索商户编号、渠道类型或模型...")}
                  className="h-8 rounded-xl pl-8 text-xs"
                />
              </div>

            </div>

            {/* 右侧刷新 + 横排/竖排切换 */}
            <div className="flex items-center gap-2">
              <label className="flex cursor-pointer items-center gap-2 pr-1 text-xs text-muted-foreground">
                <Switch
                  checked={showDetails}
                  aria-label={t("显示更多指标")}
                  onCheckedChange={(next: boolean) => {
                    setShowDetails(next)
                    saveDetails(next)
                  }}
                />
                {t("更多指标")}
              </label>
              <Button
                size="sm"
                variant="outline"
                className="h-8 rounded-xl"
                onClick={handleRefresh}
                disabled={loading}
              >
                <RefreshCwIcon className={cn(loading && "animate-spin")} />
                {t("刷新")}
              </Button>

              <div className="inline-flex items-center rounded-xl border bg-background p-0.5">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={t("竖排卡片视图")}
                        onClick={() => setViewMode("grid")}
                        className={cn(
                          "flex size-7 items-center justify-center rounded-lg transition-colors",
                          viewMode === "grid"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <LayoutGridIcon className="size-3.5" />
                      </button>
                    }
                  />
                  <TooltipContent>{t("竖排卡片视图")}</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={t("横排列表视图")}
                        onClick={() => setViewMode("table")}
                        className={cn(
                          "flex size-7 items-center justify-center rounded-lg transition-colors",
                          viewMode === "table"
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <ListIcon className="size-3.5" />
                      </button>
                    }
                  />
                  <TooltipContent>{t("横排列表视图")}</TooltipContent>
                </Tooltip>
              </div>
            </div>
          </div>
        </div>

        {requireLogin && (
        <div className="flex flex-col gap-3 rounded-2xl border bg-card px-5 py-3.5 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <ActivityIcon className="size-4" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                <span>{t("智能聚合路由")}</span>
                {modelFilter !== "all" && (
                  <Badge variant="default" className="font-mono text-[12px]">
                    {t("已筛选模型：{{modelFilter}}", { modelFilter })}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {t("一个 API 密钥就能调用全部模型，按价格或延迟自动选择商户，也可以指定商户。")}
              </p>
            </div>
          </div>

          <Button size="sm" className="shrink-0" onClick={() => requireLogin()}>
            <KeyRoundIcon />
            {t("登录后创建 API 密钥")}
          </Button>
        </div>
        )}

        {loadError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
            <span>{loadError}</span>
            <div className="flex gap-2">
              {requireLogin && (
                <Button size="xs" onClick={() => requireLogin()}>
                  {t("登录查看")}
                </Button>
              )}
              <Button size="xs" variant="outline" onClick={handleRefresh}>
                {t("重新加载")}
              </Button>
            </div>
          </div>
        )}

        {loading && !market ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            {t("正在加载商户实时探测数据…")}
          </div>
        ) : market && merchants.length === 0 ? (
          <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
            <SearchIcon className="mx-auto size-7 text-muted-foreground/60" />
            <div className="mt-3 text-sm font-semibold">{t("暂无在售商户")}</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("商户上架模型并通过检测后会出现在这里。")}
            </p>
          </div>
        ) : filteredMerchants.length === 0 ? (
          <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
            <SearchIcon className="mx-auto size-7 text-muted-foreground/60" />
            <div className="mt-3 text-sm font-semibold">{t("没有匹配当前筛选条件的认证商户")}</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("当前只在所选厂商内查找，可尝试清空搜索词，或切换厂商分类与筛选模型。")}
            </p>
            <Button className="mt-4" variant="outline" onClick={resetAllFilters}>
              {t("清空全部筛选")}
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {viewMode === "grid" ? (
              /* 竖排卡片网格视图（参考图 #2 风格） */
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(20rem,(100%-4rem)/5)),1fr))] gap-4">
                {merchantPages.items.map((merchant) => (
                  <MerchantGridCard
                    key={merchant.id}
                    merchant={merchant}
                    modelFilter={modelFilter}
                    timeWindow={timeWindow}
                    anchor={anchor}
                    showDetails={showDetails}
                    onOpenDetail={() => openMerchant(merchant)}
                  />
                ))}
              </div>
            ) : (
              /* 横排列表表格视图（参考图 #1 风格） */
              <MerchantTableView
                merchants={merchantPages.items}
                modelFilter={modelFilter}
                timeWindow={timeWindow}
                anchor={anchor}
                showDetails={showDetails}
                onOpenDetail={openMerchant}
              />
            )}
            <Pagination
              list={merchantPages}
              unit={t("家")}
              className="rounded-2xl border bg-card shadow-2xs"
            />
          </div>
        )}

        <div className="rounded-xl border bg-card/60 px-4 py-2.5 text-[12px] text-muted-foreground">
          {t("成功率、TPS 来自平台每 5 分钟一次的主动探测；首字与总耗时合并探测与真实调用；缓存命中仅统计真实调用。")}
        </div>

        {/* 商户在售模型与调用示例弹窗 */}
        <MarketMerchantDialog
          open={shownMerchant !== null}
          onOpenChange={(open) => {
            if (!open) closeMerchant()
          }}
          merchant={shownMerchant}
          initialModelFilter={modelFilter}
        />
      </div>
    </TooltipProvider>
  )
}

function MerchantGridCard({
  merchant,
  modelFilter,
  timeWindow,
  anchor,
  showDetails,
  onOpenDetail,
}: {
  merchant: MarketMerchant
  modelFilter: string
  timeWindow: MarketWindow
  anchor: TimelineAnchor
  showDetails: boolean
  onOpenDetail: () => void
}) {
  const healthMeta = MARKET_HEALTH_META[merchant.health]
  const { avgBps } = merchantMultiplierRange(merchant)
  const displayBps = getDisplayMultiplierBps(merchant, modelFilter)
  const hasDrawings = merchant.quality_kinds.includes("pelican")
  const listings = pricedListings(merchant, modelFilter)
  const tokenListings = listings.filter((l) => !l.is_image)
  const imageOnly = tokenListings.length === 0
  const requireLogin = useMarketGuest()
  const [lightboxOpen, setLightboxOpen] = useState(false)

  return (
    <div className="flex flex-col justify-between gap-3.5 rounded-2xl border bg-card p-4 shadow-2xs transition-colors hover:border-border/80">
      <PelicanLightbox
        open={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
        channelId={merchant.id}
        title={`${merchantCode(merchant)} · ${merchant.channel_label}`}
      />
      <div className="space-y-3">
        {/* 头部：商户编号 + 倍率 */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-mono text-sm font-bold text-foreground">{merchantCode(merchant)}</span>
              <Badge variant="default" className="shrink-0 text-[11px]">
                {merchant.channel_label}
              </Badge>
            </div>
            <p className="truncate text-[12px] text-muted-foreground">
              {merchant.description || t("该渠道暂未填写描述")}
            </p>
          </div>

          <div className="max-w-[60%] shrink-0 text-right">
            <div className="font-mono text-lg leading-none font-bold text-foreground">
              {priceHeadline(merchant, modelFilter)}
            </div>
            {(modelFilter !== "all" || avgBps !== displayBps) && (
              <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                {modelFilter !== "all"
                  ? t("当前模型报价")
                  : t("均价 {{multiplier}}", { multiplier: formatMultiplierFromBps(avgBps) })}
              </div>
            )}
            <div className="mt-1.5 flex flex-wrap justify-end gap-1 empty:hidden">
              {merchant.multiplier_change && (
                <MultiplierChangeBadge
                  fromBps={displayBps}
                  toBps={merchant.multiplier_change.to_bps}
                  effectiveAtMs={merchant.multiplier_change.effective_at_ms}
                />
              )}
              <ImagePriceChanges listings={pricedListings(merchant, modelFilter)} />
              <TimePriceBadge listings={pricedListings(merchant, modelFilter)} />
              <LongContextBadge listings={pricedListings(merchant, modelFilter)} />
            </div>
          </div>
        </div>

        {imageOnly ? (
          <>
            {showDetails && <ImagePriceTable listings={listings} />}
            <ImageMetrics merchant={merchant} />
          </>
        ) : !showDetails ? (
          <CoreMetrics merchant={merchant} />
        ) : (
          <>
            {/* 状态矩阵区（对齐参考图 #2 左侧徽标 + 24 点阵 + 右侧状态参数） */}
            <div className="flex flex-wrap items-center gap-4 rounded-xl border bg-background/60 p-2.5">
              {hasDrawings && (merchant.latest_pelican ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        onClick={() =>
                          requireLogin ? requireLogin(merchant.id) : setLightboxOpen(true)
                        }
                        className="relative h-[120px] w-28 shrink-0 overflow-hidden rounded-lg border bg-white transition-colors hover:border-primary/50"
                      >
                        <img
                          src={svgDataUrl(merchant.latest_pelican.svg)}
                          alt={t("{{merchantCode}} 最新绘图检测", { merchantCode: merchantCode(merchant) })}
                          className="size-full object-cover"
                        />
                        <span
                          className={cn(
                            "absolute bottom-1.5 left-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium shadow-sm",
                            merchant.latest_pelican.verdict === "passed"
                              ? "bg-card/90 text-foreground"
                              : "bg-destructive/90 text-white",
                          )}
                        >
                          {merchant.latest_pelican.verdict === "passed" ? t("上次成功") : t("上次未通过")}
                        </span>
                      </button>
                    }
                  />
                  <TooltipContent className="text-xs">
                    {requireLogin ? t("登录后查看绘图历史") : t("点击查看绘图历史")}{" "}{t("· 最新 {{slotTime}} · {{base_model_id}}", { slotTime: formatSlotTime(merchant.latest_pelican.created_at_ms), base_model_id: merchant.latest_pelican.base_model_id })}
                  </TooltipContent>
                </Tooltip>
              ) : (
                <div className="flex h-[120px] w-28 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border bg-card">
                  <ProviderIcon provider={merchant.primary_vendor} className="size-7" />
                  <span className="text-[11px] text-muted-foreground">{t("暂无绘图")}</span>
                </div>
              ))}

              {hasDrawings && <PelicanDots probes={merchant.recent_pelicans} />}

              <div className="min-w-32 flex-1 space-y-2.5 text-[12px] whitespace-nowrap">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">{t("状态")}</span>
                  <span className={cn("inline-flex items-center gap-1 font-semibold", healthMeta.textClass)}>
                    <span className={cn("size-1.5 rounded-full", healthMeta.dotClass)} />
                    {lacksRequests(merchant) ? t("尚无请求样本") : healthMeta.label}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">
                    {lacksRequests(merchant)
                      ? t("统计范围")
                      : merchant.request_based
                        ? t("请求成功率")
                        : t("成功率")}
                  </span>
                  <span className="font-mono font-semibold text-foreground">
                    {lacksRequests(merchant)
                      ? windowLabel(timeWindow)
                      : formatPct(merchant.success_rate_pct)}
                  </span>
                </div>
                {merchant.quality_kinds.includes("candy") && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">{t("糖果题")}</span>
                    <span className="font-mono font-semibold text-foreground">
                      {candyScore(merchant)}
                    </span>
                  </div>
                )}
                {tokenListings.length > 0 && (
                  <>
                    <InjectionRow listings={tokenListings} />
                    <FingerprintRow listings={tokenListings} />
                  </>
                )}
              </div>
            </div>

            {/* 四格核心指标条 */}
            <div className="grid grid-cols-4 divide-x rounded-xl border bg-background/70 py-2 text-center">
              <div className="px-1.5">
                <div className="text-[11px] text-muted-foreground">{t("缓存命中")}</div>
                <div className="mt-0.5 font-mono text-xs font-bold text-success">
                  {formatPct(merchant.cache_hit_pct)}
                </div>
              </div>
              <div className="px-1.5">
                <div className="text-[11px] text-muted-foreground">{t("总耗时")}</div>
                <div className="mt-0.5 font-mono text-xs font-bold text-foreground">
                  {formatDurationMs(merchant.avg_total_latency_ms)}
                </div>
              </div>
              <div className="px-1.5">
                <div className="text-[11px] text-muted-foreground">{t("平均首字")}</div>
                <div className="mt-0.5 font-mono text-xs font-bold text-foreground">
                  {formatDurationMs(merchant.avg_ttft_ms)}
                </div>
              </div>
              <div className="px-1.5">
                <div className="text-[11px] text-muted-foreground">TPS</div>
                <div className="mt-0.5 font-mono text-xs font-bold text-foreground">
                  {formatTps(merchant.tps)}
                </div>
              </div>
            </div>
          </>
        )}

        {/* 24 段分时健康条 */}
        <div className="flex items-center gap-2">
          <div className="flex flex-1 items-center gap-0.5">
            {merchant.timeline.map((slot, idx) => (
              <SlotMark
                key={idx}
                slot={slot}
                index={idx}
                anchor={anchor}
                className="h-5 flex-1 rounded-[2px] opacity-90"
                requestBased={merchant.request_based}
              />
            ))}
          </div>
          <span className="shrink-0 font-mono text-[11px] font-medium uppercase text-muted-foreground">
            {timeWindow}
          </span>
        </div>

        <ModelAvailability merchant={merchant} showModels={!imageOnly || !showDetails} />
      </div>

      {/* 底部操作栏 */}
      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <div className="flex items-center gap-1.5">
          <Button size="xs" variant="outline" onClick={onOpenDetail}>
            {t("模型 ({{count}})", { count: merchant.listings.length })}
          </Button>
        </div>

        <Button
          size="xs"
          onClick={() => (requireLogin ? requireLogin(merchant.id) : onOpenDetail())}
        >
          {t("使用此商户")}
        </Button>
      </div>
    </div>
  )
}

function AvailabilityText({ merchant }: { merchant: MarketMerchant }) {
  const failed = merchant.listings.filter((l) => l.available === false).length
  return failed > 0 ? (
    <span className="text-destructive">
      {t("{{failed}} 个模型不可用 / 共 {{count}} 个", { failed, count: merchant.listings.length })}
    </span>
  ) : (
    <>{t("{{count}} 个模型在售", { count: merchant.listings.length })}</>
  )
}

const MAX_MODEL_CHIPS = 8

function ModelAvailability({
  merchant,
  showModels,
}: {
  merchant: MarketMerchant
  showModels: boolean
}) {
  const listings = [...merchant.listings].sort(
    (a, b) => Number(a.available !== false) - Number(b.available !== false),
  )
  const hasFailed = listings.some((l) => l.available === false)
  const hidden = listings.length - MAX_MODEL_CHIPS
  return (
    <div className="space-y-1.5 text-[12px]">
      <div className="flex items-center gap-1.5 text-foreground">
        {hasFailed ? (
          <AlertTriangleIcon className="size-3.5 shrink-0 text-destructive" />
        ) : (
          <CheckCircle2Icon className="size-3.5 shrink-0 text-success" />
        )}
        <span className="truncate">
          <AvailabilityText merchant={merchant} />{" "}{t("· {{value}} 协议", { value: PROTOCOL_META[merchant.protocol]?.label ?? merchant.protocol })}
        </span>
      </div>
      {showModels && (
        <div className="flex flex-wrap gap-1">
          {listings.slice(0, MAX_MODEL_CHIPS).map((l) => (
            <span
              key={l.id}
              title={MODEL_AVAILABILITY_LABEL[String(l.available)]}
              className={cn(
                "rounded-md border px-1.5 py-0.5 font-mono text-[11px]",
                l.available === false
                  ? "border-destructive/35 bg-destructive/10 text-destructive"
                  : l.available
                    ? "border-success/30 bg-success/10 text-success"
                    : "bg-muted/50 text-muted-foreground",
              )}
            >
              {l.base_model_id}
            </span>
          ))}
          {hidden > 0 && (
            <span className="px-1 py-0.5 text-[11px] text-muted-foreground">+{hidden}</span>
          )}
        </div>
      )}
    </div>
  )
}

const SUBGRID = "col-span-full grid grid-cols-subgrid"

function MerchantTableView({
  merchants,
  modelFilter,
  timeWindow,
  anchor,
  showDetails,
  onOpenDetail,
}: {
  merchants: MarketMerchant[]
  modelFilter: string
  timeWindow: MarketWindow
  anchor: TimelineAnchor
  showDetails: boolean
  onOpenDetail: (merchant: MarketMerchant) => void
}) {
  const allImages = merchants.every((m) => m.listings.every((l) => l.is_image))
  const showInjection = showDetails && !allImages
  const showCandy = showDetails && merchants.some((merchant) => merchant.quality_kinds.includes("candy"))
  const showDrawings = showDetails && merchants.some((merchant) => merchant.quality_kinds.includes("pelican"))
  const columnCount =
    8 +
    (allImages ? 0 : 1) +
    (showInjection ? 1 : 0) +
    (showDetails ? 2 : 0) +
    (showCandy ? 1 : 0) +
    (showDrawings ? 1 : 0)
  const requireLogin = useMarketGuest()
  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
      <div className="overflow-x-auto">
        <table
          style={{ gridTemplateColumns: `repeat(${columnCount}, max-content)` }}
          className="grid w-full min-w-max justify-between gap-x-6 text-left text-xs"
        >
          <thead className={SUBGRID}>
            <tr
              className={cn(
                SUBGRID,
                "border-b bg-muted/30 px-4 py-3 text-[12px] font-medium text-muted-foreground",
              )}
            >
              <th>{t("商户与渠道类型")}</th>
              <th>{allImages ? t("价格") : t("倍率")}</th>
              <th>{t("状态")}</th>
              <th className="text-right">{t("成功率")}</th>
              {!allImages && <th className="text-right">{t("缓存命中")}</th>}
              {showDetails && <th className="text-right">{t("总耗时")}</th>}
              <th className="text-right">{t("平均首字")}</th>
              <th className="text-right">TPS</th>
              {showDetails && <th>{t("在售模型")}</th>}
              <th>{t("分时趋势")}</th>
              {showInjection && <th className="text-right">{t("注入")}</th>}
              {showCandy && <th className="text-right">{t("糖果题")}</th>}
              {showDrawings && <th>{t("绘图")}</th>}
              <th className="text-right">{t("操作")}</th>
            </tr>
          </thead>
          <tbody className={cn(SUBGRID, "divide-y")}>
            {merchants.map((merchant) => {
              const healthMeta = MARKET_HEALTH_META[merchant.health]
              const { avgBps } = merchantMultiplierRange(merchant)
              const displayBps = getDisplayMultiplierBps(merchant, modelFilter)

              return (
                <tr
                  key={merchant.id}
                  className={cn(
                    SUBGRID,
                    "items-center px-4 py-3.5 transition-colors hover:bg-muted/20",
                  )}
                >
                  <td>
                    <div className="flex items-center gap-2.5">
                      <ProviderIcon provider={merchant.primary_vendor} className="size-5 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-foreground">{merchantCode(merchant)}</span>
                          <Badge variant="default" className="text-[11px]">
                            {merchant.channel_label}
                          </Badge>
                        </div>
                        <div className="mt-0.5 max-w-[240px] truncate text-[12px] text-muted-foreground">
                          {merchant.description || t("该渠道暂未填写描述")}
                        </div>
                      </div>
                    </div>
                  </td>

                  <td className="font-mono">
                    <div className="font-bold text-foreground">
                      {priceHeadline(merchant, modelFilter)}
                    </div>
                    {(modelFilter !== "all" || avgBps !== displayBps) && (
                      <div className="text-[12px] text-muted-foreground">
                        {modelFilter !== "all"
                          ? t("当前模型")
                          : t("均价 {{multiplier}}", { multiplier: formatMultiplierFromBps(avgBps) })}
                      </div>
                    )}
                    <div className="flex flex-col items-start gap-1">
                      {merchant.multiplier_change && (
                        <MultiplierChangeBadge
                          fromBps={displayBps}
                          toBps={merchant.multiplier_change.to_bps}
                          effectiveAtMs={merchant.multiplier_change.effective_at_ms}
                        />
                      )}
                      <ImagePriceChanges listings={pricedListings(merchant, modelFilter)} />
                      <TimePriceBadge listings={pricedListings(merchant, modelFilter)} />
                      <LongContextBadge listings={pricedListings(merchant, modelFilter)} />
                    </div>
                  </td>

                  <td>
                    <div className={cn("inline-flex items-center gap-1.5 font-semibold", healthMeta.textClass)}>
                      <span className={cn("size-1.5 rounded-full", healthMeta.dotClass)} />
                      {lacksRequests(merchant) ? t("尚无请求样本") : healthMeta.label}
                    </div>
                    <div className="mt-0.5 font-mono text-[12px] text-muted-foreground">
                      {merchant.request_based && merchant.probe_total === 0
                        ? windowLabel(timeWindow)
                        : t("{{probe_passed}}/{{probe_total}} · 近 {{timeWindow}}", { probe_passed: merchant.probe_passed, probe_total: merchant.probe_total, timeWindow })}
                    </div>
                  </td>

                  <td className="text-right font-mono font-semibold text-foreground">
                    {formatPct(merchant.success_rate_pct, 2)}
                  </td>

                  {!allImages && (
                  <td className="text-right font-mono font-semibold text-success">
                    {formatPct(merchant.cache_hit_pct)}
                  </td>)}

                  {showDetails && (
                  <td className="text-right font-mono text-foreground">
                    {formatDurationMs(merchant.avg_total_latency_ms)}
                  </td>)}

                  <td className="text-right font-mono text-foreground">
                    {formatDurationMs(merchant.avg_ttft_ms)}
                  </td>

                  <td className="text-right font-mono text-foreground">
                    {formatTps(merchant.tps)}
                  </td>

                  {showDetails && (
                  <td>
                    <Button size="xs" variant="outline" onClick={() => onOpenDetail(merchant)}>
                      {t("查看模型 ({{count}})", { count: merchant.listings.length })}
                    </Button>
                  </td>)}

                  <td>
                    <div className="w-40 space-y-1">
                      <div className="flex items-center gap-0.5">
                        {merchant.timeline.map((slot, idx) => (
                          <SlotMark
                            key={idx}
                            slot={slot}
                            index={idx}
                            anchor={anchor}
                            className="h-3 flex-1 rounded-[1px]"
                            requestBased={merchant.request_based}
                          />
                        ))}
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        <AvailabilityText merchant={merchant} />
                      </div>
                    </div>
                  </td>

                  {showInjection && (
                  <td className="text-right whitespace-nowrap">
                    {merchant.request_based ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <InjectionValue
                        listings={pricedListings(merchant, modelFilter).filter(
                          (l) => !l.is_image,
                        )}
                      />
                    )}
                  </td>)}

                  {showCandy && (
                    <td className="text-right font-mono font-semibold text-foreground">
                      {merchant.quality_kinds.includes("candy") ? candyScore(merchant) : "—"}
                    </td>
                  )}

                  {showDrawings && (
                    <td>
                      {merchant.quality_kinds.includes("pelican") ? (
                        <PelicanCell merchant={merchant} />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  )}

                  <td className="text-right">
                    <Button
                      size="xs"
                      onClick={() =>
                        requireLogin ? requireLogin(merchant.id) : onOpenDetail(merchant)
                      }
                    >
                      {t("使用此商户")}
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
