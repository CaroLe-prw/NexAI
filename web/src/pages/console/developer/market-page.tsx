import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  ListIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
  StarIcon,
  TagIcon,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { errorMessage } from "@/lib/api"
import { PROTOCOL_META } from "@/lib/channels"
import { formatDurationMs, formatMultiplierFromBps } from "@/lib/format"
import {
  getMarket,
  MARKET_WINDOWS,
  svgDataUrl,
  merchantMultiplierRange,
  type MarketHealth,
  type MarketMerchant,
  type MarketSlotState,
  type MarketTimelineSlot,
  type MarketView,
  type MarketWindow,
  MARKET_HEALTH_META,
  MODEL_AVAILABILITY_LABEL,
} from "@/lib/market"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { MarketMerchantDialog } from "./market-merchant-dialog"
import { PelicanLightbox } from "./pelican-lightbox"
import { merchantPlaceholderRating } from "./market-mock"

type ViewMode = "grid" | "table"
type SortMode = "recommended" | "multiplier" | "success" | "ttft" | "cache" | "tps"

const SORT_LABELS: Record<SortMode, string> = {
  recommended: "综合推荐",
  multiplier: "最低倍率优先",
  success: "最高成功率",
  ttft: "最低首字延迟",
  cache: "最高缓存命中",
  tps: "最高输出速度",
}

const HEALTH_SCORE: Record<MarketHealth, number> = {
  healthy: 3,
  fluctuating: 2,
  unknown: 1,
  degraded: 0,
}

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
}: {
  slot: MarketTimelineSlot
  index: number
  anchor: TimelineAnchor
  className: string
}) {
  const startMs = anchor.startMs + index * anchor.slotMs
  const rate =
    slot.total > 0 ? `${((slot.passed / slot.total) * 100).toFixed(1)}%` : "暂无探测"
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span className={cn("cursor-default", className, SLOT_COLOR[slot.state])} />}
      />
      <TooltipContent className="font-mono">
        {formatSlotTime(startMs)} · {rate}
        {slot.total > 0 && (
          <span className="ml-1.5 text-muted-foreground">
            ({slot.passed}/{slot.total})
          </span>
        )}
        {slot.failed_models.length > 0 && (
          <div className="mt-1 max-w-72 break-words text-destructive">
            失败：{slot.failed_models.join("、")}
          </div>
        )}
      </TooltipContent>
    </Tooltip>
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

function formatClockTime(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function MarketPage() {
  const { toast } = useToast()

  const [viewMode, setViewMode] = useState<ViewMode>("grid")
  const [timeWindow, setTimeWindow] = useState<MarketWindow>("2h")
  const [sortMode, setSortMode] = useState<SortMode>("recommended")
  const [modelFilter, setModelFilter] = useState<string>("all")
  const [search, setSearch] = useState("")
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [showTagsBar, setShowTagsBar] = useState(false)
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [favoriteIds, setFavoriteIds] = useState<string[]>([])
  const [activeMerchant, setActiveMerchant] = useState<MarketMerchant | null>(null)
  const [market, setMarket] = useState<MarketView | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getMarket(timeWindow, controller.signal)
      .then((next) => {
        setMarket(next)
        setLoadError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setLoadError(errorMessage(error, "加载商户广场失败，请稍后重试"))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [timeWindow, reloadToken])

  const merchants = useMemo(() => market?.merchants ?? [], [market])
  const marketTags = market?.tags ?? []
  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds])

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

  const stats = {
    total: market?.summary.merchant_total ?? 0,
    healthy: market?.summary.healthy ?? 0,
    fluctuating: market?.summary.fluctuating ?? 0,
    degraded: market?.summary.degraded ?? 0,
    unknown: market?.summary.unknown ?? 0,
    abnormal: market?.summary.abnormal_channels ?? 0,
    totalProbes: market?.summary.probe_channels_total ?? 0,
    passedProbes: market?.summary.probe_channels_passed ?? 0,
  }

  const filteredMerchants = useMemo(() => {
    const q = search.trim().toLowerCase()
    const list = merchants.filter((m) => {
      if (onlyFavorites && !favoriteSet.has(m.id)) return false
      if (modelFilter !== "all" && !m.listings.some((l) => l.base_model_id === modelFilter)) {
        return false
      }
      if (selectedTags.length > 0) {
        const merchantTags = new Set(m.listings.flatMap((l) => l.tag_ids))
        if (!selectedTags.every((t) => merchantTags.has(t))) return false
      }
      if (!q) return true
      const hitMerchant =
        m.name.toLowerCase().includes(q) ||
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
          getDisplayMultiplierBps(a, modelFilter) - getDisplayMultiplierBps(b, modelFilter) ||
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
      return (
        HEALTH_SCORE[b.health] - HEALTH_SCORE[a.health] ||
        descNullLast(a.success_rate_pct, b.success_rate_pct) ||
        getDisplayMultiplierBps(a, modelFilter) - getDisplayMultiplierBps(b, modelFilter)
      )
    })
  }, [merchants, onlyFavorites, favoriteSet, modelFilter, selectedTags, search, sortMode])

  function toggleFavorite(merchant: MarketMerchant) {
    const exists = favoriteSet.has(merchant.id)
    setFavoriteIds((prev) =>
      exists ? prev.filter((id) => id !== merchant.id) : [...prev, merchant.id],
    )
    toast.success(exists ? `已取消收藏「${merchant.name}」` : `已收藏「${merchant.name}」`)
  }

  function toggleTag(tagId: string) {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId],
    )
  }

  function handleRefresh() {
    setLoading(true)
    setLoadError(null)
    setReloadToken((t) => t + 1)
  }

  function handleWindowChange(next: MarketWindow) {
    if (next === timeWindow) return
    setLoading(true)
    setTimeWindow(next)
  }

  function resetAllFilters() {
    setModelFilter("all")
    setSearch("")
    setOnlyFavorites(false)
    setSelectedTags([])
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
                <div className="text-[12px] text-muted-foreground">当前渠道健康</div>
                <div className="font-mono text-sm font-bold text-foreground">
                  {stats.healthy}/{stats.total}
                </div>
              </div>
            </div>

            <div className="h-6 w-px bg-border" />

            <div>
              <div className="text-[12px] text-muted-foreground">最近一轮探测通过</div>
              <div className="font-mono text-sm font-bold text-foreground">
                {stats.passedProbes}/{stats.totalProbes}
              </div>
            </div>

            <Badge variant="outline" className="gap-1.5">
              <SparklesIcon className="size-3 text-primary" />
              商户广场与实时比价
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-success" />
              正常 <strong className="font-mono text-foreground">{stats.healthy}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-warning" />
              偶发波动 <strong className="font-mono text-foreground">{stats.fluctuating}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span className="size-2 rounded-full bg-destructive" />
              需要关注 <strong className="font-mono text-foreground">{stats.degraded}</strong>
            </span>
            {stats.unknown > 0 && (
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <span className="size-2 rounded-full bg-muted-foreground/40" />
                暂无数据 <strong className="font-mono text-foreground">{stats.unknown}</strong>
              </span>
            )}
            <Tooltip>
              <TooltipTrigger
                render={
                  <span className="inline-flex cursor-default items-center gap-1.5 text-muted-foreground">
                    <span className="size-2 rounded-full bg-destructive ring-2 ring-destructive/25" />
                    异常线路{" "}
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
                探测成功率过低的线路会被自动熔断停用并从广场下架，商户检查后手动重新启用才会恢复
              </TooltipContent>
            </Tooltip>
            <span className="font-mono text-[12px] text-muted-foreground">
              {market ? formatClockTime(market.generated_at_ms) : "—"}
            </span>
          </div>
        </div>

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
                    <SelectValue>{(val: SortMode | null) => (val ? SORT_LABELS[val] : "排序")}</SelectValue>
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
                        if (!val || val === "all") return "按模型筛选..."
                        return modelNameMap.get(val) ?? val
                      }}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部在售模型</SelectItem>
                    {modelOptions.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        <span className="flex min-w-0 items-center gap-1.5">
                          <ProviderIcon provider={m.vendor} className="size-3.5 shrink-0" />
                          <span className="truncate">{m.display_name}</span>
                          <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                            {m.merchantCount}家
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* 能力标签折叠开关 */}
              <Button
                type="button"
                size="sm"
                variant={selectedTags.length > 0 || showTagsBar ? "secondary" : "outline"}
                onClick={() => setShowTagsBar((v) => !v)}
                className="h-8 rounded-xl text-xs"
              >
                <TagIcon />
                能力筛选{selectedTags.length > 0 ? ` (${selectedTags.length})` : ""}
                <ChevronDownIcon
                  className={cn("size-3.5 transition-transform", showTagsBar && "rotate-180")}
                />
              </Button>

              {/* 搜索商户 */}
              <div className="relative w-48 sm:w-56">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索商户名、slug 或模型..."
                  className="h-8 rounded-xl pl-8 text-xs"
                />
              </div>

              {/* 只看收藏 */}
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border bg-background px-2.5 py-1 text-xs text-muted-foreground">
                <Switch
                  checked={onlyFavorites}
                  onCheckedChange={setOnlyFavorites}
                  aria-label="只看收藏商户"
                />
                <span>只看收藏</span>
              </label>
            </div>

            {/* 右侧刷新 + 横排/竖排切换 */}
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8 rounded-xl"
                onClick={handleRefresh}
                disabled={loading}
              >
                <RefreshCwIcon className={cn(loading && "animate-spin")} />
                刷新
              </Button>

              <div className="inline-flex items-center rounded-xl border bg-background p-0.5">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label="竖排卡片视图"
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
                  <TooltipContent>竖排卡片视图</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label="横排列表视图"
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
                  <TooltipContent>横排列表视图</TooltipContent>
                </Tooltip>
              </div>
            </div>
          </div>

          {/* 展开的能力标签过滤行 */}
          {showTagsBar && (
            <div className="flex flex-wrap items-center gap-1.5 border-t pt-2.5">
              <span className="mr-1 text-[12px] text-muted-foreground">能力标签：</span>
              {marketTags.length === 0 && (
                <span className="text-[12px] text-muted-foreground">在售模型暂未配置能力标签</span>
              )}
              {marketTags.map((tag) => {
                const active = selectedTags.includes(tag.id)
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => toggleTag(tag.id)}
                    className={cn(
                      "rounded-md border px-2 py-0.5 text-[12px] font-medium transition-colors",
                      active
                        ? "border-primary bg-primary/10 text-primary"
                        : "bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {tag.name}
                  </button>
                )
              })}
              {selectedTags.length > 0 && (
                <Button size="xs" variant="ghost" onClick={() => setSelectedTags([])}>
                  清空标签
                </Button>
              )}
            </div>
          )}
        </div>

        {/* 智能路由横幅（对齐参考图「智能分组」栏） */}
        <div className="flex flex-col gap-3 rounded-2xl border bg-card px-5 py-3.5 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <ActivityIcon className="size-4" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                <span>智能聚合路由</span>
                {modelFilter !== "all" && (
                  <Badge variant="default" className="font-mono text-[12px]">
                    已筛选模型：{modelFilter}
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                直接请求标准模型 ID 按价格或延迟自动选路；也可点击任意商户复制{" "}
                <code className="font-mono text-foreground">slug/model</code> 锁定专线直连。
              </p>
            </div>
          </div>

          <Link
            to="/console/keys?mode=smart"
            className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <KeyRoundIcon className="size-3.5" />
            创建 API 密钥
          </Link>
        </div>

        {loadError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
            <span>{loadError}</span>
            <Button size="xs" variant="outline" onClick={handleRefresh}>
              重新加载
            </Button>
          </div>
        )}

        {loading && !market ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            正在加载商户实时探测数据…
          </div>
        ) : market && merchants.length === 0 ? (
          <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
            <SearchIcon className="mx-auto size-7 text-muted-foreground/60" />
            <div className="mt-3 text-sm font-semibold">暂无在售商户</div>
            <p className="mt-1 text-xs text-muted-foreground">
              商户上架模型并通过检测后会出现在这里。
            </p>
          </div>
        ) : filteredMerchants.length === 0 ? (
          <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
            <SearchIcon className="mx-auto size-7 text-muted-foreground/60" />
            <div className="mt-3 text-sm font-semibold">没有匹配当前筛选条件的认证商户</div>
            <p className="mt-1 text-xs text-muted-foreground">
              尝试清空搜索词、取消「只看收藏」或切换筛选模型。
            </p>
            <Button className="mt-4" variant="outline" onClick={resetAllFilters}>
              清空全部筛选
            </Button>
          </div>
        ) : viewMode === "grid" ? (
          /* 竖排卡片网格视图（参考图 #2 风格） */
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 min-[1800px]:grid-cols-4">
            {filteredMerchants.map((merchant) => (
              <MerchantGridCard
                key={merchant.id}
                merchant={merchant}
                modelFilter={modelFilter}
                timeWindow={timeWindow}
                anchor={anchor}
                isFavorite={favoriteSet.has(merchant.id)}
                onToggleFavorite={() => toggleFavorite(merchant)}
                onOpenDetail={() => setActiveMerchant(merchant)}
              />
            ))}
          </div>
        ) : (
          /* 横排列表表格视图（参考图 #1 风格） */
          <MerchantTableView
            merchants={filteredMerchants}
            modelFilter={modelFilter}
            timeWindow={timeWindow}
            anchor={anchor}
            favoriteSet={favoriteSet}
            onToggleFavorite={toggleFavorite}
            onOpenDetail={setActiveMerchant}
          />
        )}

        <div className="rounded-xl border bg-card/60 px-4 py-2.5 text-[12px] text-muted-foreground">
          成功率、TPS 来自平台每 5 分钟一次的主动探测；首字与总耗时合并探测与真实调用；缓存命中仅统计真实调用。评分与收藏暂为演示数据。
        </div>

        {/* 商户在售模型与调用示例弹窗 */}
        <MarketMerchantDialog
          open={activeMerchant !== null}
          onOpenChange={(open) => {
            if (!open) setActiveMerchant(null)
          }}
          merchant={activeMerchant}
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
  isFavorite,
  onToggleFavorite,
  onOpenDetail,
}: {
  merchant: MarketMerchant
  modelFilter: string
  timeWindow: MarketWindow
  anchor: TimelineAnchor
  isFavorite: boolean
  onToggleFavorite: () => void
  onOpenDetail: () => void
}) {
  const healthMeta = MARKET_HEALTH_META[merchant.health]
  const { avgBps } = merchantMultiplierRange(merchant)
  const displayBps = getDisplayMultiplierBps(merchant, modelFilter)
  const placeholder = merchantPlaceholderRating()
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const qualityPassed = merchant.quality_timeline.reduce((s, slot) => s + slot.passed, 0)
  const qualityTotal = merchant.quality_timeline.reduce((s, slot) => s + slot.total, 0)
  const candy = merchant.quality.find((q) => q.kind === "candy")
  const candyGraded = candy ? candy.passed + candy.failed : 0

  return (
    <div className="flex flex-col justify-between gap-3.5 rounded-2xl border bg-card p-4 shadow-2xs transition-colors hover:border-border/80">
      <PelicanLightbox
        open={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
        channelId={merchant.id}
        title={`${merchant.name} · ${merchant.channel_label}`}
      />
      <div className="space-y-3">
        {/* 头部：商户名称 + 倍率 */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={isFavorite ? "取消收藏" : "收藏商户"}
                onClick={onToggleFavorite}
                className="shrink-0 text-muted-foreground transition-colors hover:text-warning"
              >
                <StarIcon
                  className={cn("size-4", isFavorite && "fill-warning text-warning")}
                />
              </button>
              <span className="truncate text-sm font-bold text-foreground">{merchant.name}</span>
              <Badge variant="default" className="shrink-0 text-[11px]">
                {merchant.channel_label}
              </Badge>
              {merchant.slug && (
                <code className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                  {merchant.slug}
                </code>
              )}
            </div>
            <p className="truncate text-[12px] text-muted-foreground">
              {merchant.description || "该渠道暂未填写描述"}
            </p>
          </div>

          <div className="shrink-0 text-right">
            <div className="font-mono text-lg leading-none font-bold text-foreground">
              {formatMultiplierFromBps(displayBps)}
            </div>
            <div className="mt-1 font-mono text-[11px] text-muted-foreground">
              {modelFilter !== "all"
                ? "当前模型报价"
                : `均价 ${formatMultiplierFromBps(avgBps)}`}
            </div>
          </div>
        </div>

        {/* 状态矩阵区（对齐参考图 #2 左侧徽标 + 24 点阵 + 右侧状态参数） */}
        <div className="flex items-center gap-4 rounded-xl border bg-background/60 p-2.5">
          {merchant.latest_pelican ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    className="relative h-[120px] w-28 shrink-0 overflow-hidden rounded-lg border bg-white transition-colors hover:border-primary/50"
                  >
                    <img
                      src={svgDataUrl(merchant.latest_pelican.svg)}
                      alt={`${merchant.name} 最新鹈鹕检测`}
                      className="size-full object-cover"
                      loading="lazy"
                    />
                    <span
                      className={cn(
                        "absolute bottom-1.5 left-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium shadow-sm",
                        merchant.latest_pelican.verdict === "passed"
                          ? "bg-card/90 text-foreground"
                          : "bg-destructive/90 text-white",
                      )}
                    >
                      {merchant.latest_pelican.verdict === "passed" ? "上次成功" : "上次未通过"}
                    </span>
                  </button>
                }
              />
              <TooltipContent className="text-xs">
                点击查看鹈鹕画像历史 · 最新 {formatSlotTime(merchant.latest_pelican.created_at_ms)} ·{" "}
                {merchant.latest_pelican.base_model_id}
              </TooltipContent>
            </Tooltip>
          ) : (
            <div className="flex h-[120px] w-28 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border bg-card">
              <ProviderIcon provider={merchant.primary_vendor} className="size-7" />
              <span className="text-[11px] text-muted-foreground">暂无鹈鹕画像</span>
            </div>
          )}

          <div className="flex shrink-0 flex-col items-center gap-2">
            <div className="grid grid-cols-6 gap-1.5">
              {merchant.quality_timeline.map((slot, idx) => (
                <SlotMark
                  key={idx}
                  slot={slot}
                  index={idx}
                  anchor={anchor}
                  className="size-2.5 rounded-full"
                />
              ))}
            </div>
            <div className="font-mono text-[11px] text-muted-foreground">
              {qualityTotal > 0 ? `${qualityPassed}/${qualityTotal} 质检通过` : "暂无质检"}
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-2.5 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">状态</span>
              <span className={cn("inline-flex items-center gap-1 font-semibold", healthMeta.textClass)}>
                <span className={cn("size-1.5 rounded-full", healthMeta.dotClass)} />
                {healthMeta.label}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">成功率</span>
              <span className="font-mono font-semibold text-foreground">
                {formatPct(merchant.success_rate_pct)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">糖果题</span>
              <span className="font-mono font-semibold text-foreground">
                {candyGraded > 0 ? `${candy?.passed ?? 0}/${candyGraded}` : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">评分</span>
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <StarIcon className="size-3 fill-warning text-warning" />
                <span className="font-mono font-semibold text-foreground">
                  {placeholder.rating.toFixed(1)}
                </span>
                <span>· {placeholder.review_count} 条</span>
              </span>
            </div>
          </div>
        </div>

        {/* 四格核心指标条 */}
        <div className="grid grid-cols-4 divide-x rounded-xl border bg-background/70 py-2 text-center">
          <div className="px-1.5">
            <div className="text-[11px] text-muted-foreground">缓存命中</div>
            <div className="mt-0.5 font-mono text-xs font-bold text-success">
              {formatPct(merchant.cache_hit_pct)}
            </div>
          </div>
          <div className="px-1.5">
            <div className="text-[11px] text-muted-foreground">总耗时</div>
            <div className="mt-0.5 font-mono text-xs font-bold text-foreground">
              {formatDurationMs(merchant.avg_total_latency_ms)}
            </div>
          </div>
          <div className="px-1.5">
            <div className="text-[11px] text-muted-foreground">平均首字</div>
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
              />
            ))}
          </div>
          <span className="shrink-0 font-mono text-[11px] font-medium uppercase text-muted-foreground">
            {timeWindow}
          </span>
        </div>

        <ModelAvailability merchant={merchant} />
      </div>

      {/* 底部操作栏 */}
      <div className="flex items-center justify-between gap-2 border-t pt-3">
        <div className="flex items-center gap-1.5">
          <Button size="xs" variant="outline" onClick={onOpenDetail}>
            模型 ({merchant.listings.length})
          </Button>
          <Button size="xs" variant="outline" onClick={onToggleFavorite}>
            <StarIcon className={cn(isFavorite && "fill-warning text-warning")} />
            {isFavorite ? "已收藏" : "收藏"}
          </Button>
        </div>

        <Button size="xs" onClick={onOpenDetail}>
          使用此商户
        </Button>
      </div>
    </div>
  )
}

function AvailabilityText({ merchant }: { merchant: MarketMerchant }) {
  const failed = merchant.listings.filter((l) => l.available === false).length
  return failed > 0 ? (
    <span className="text-destructive">
      {failed} 个模型不可用 / 共 {merchant.listings.length} 个
    </span>
  ) : (
    <>{merchant.listings.length} 个模型在售</>
  )
}

const MAX_MODEL_CHIPS = 8

function ModelAvailability({ merchant }: { merchant: MarketMerchant }) {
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
          <AvailabilityText merchant={merchant} /> ·{" "}
          {PROTOCOL_META[merchant.protocol]?.label ?? merchant.protocol} 协议
        </span>
      </div>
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
    </div>
  )
}

function MerchantTableView({
  merchants,
  modelFilter,
  timeWindow,
  anchor,
  favoriteSet,
  onToggleFavorite,
  onOpenDetail,
}: {
  merchants: MarketMerchant[]
  modelFilter: string
  timeWindow: MarketWindow
  anchor: TimelineAnchor
  favoriteSet: Set<string>
  onToggleFavorite: (merchant: MarketMerchant) => void
  onOpenDetail: (merchant: MarketMerchant) => void
}) {
  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
      <div className="border-b bg-muted/20 px-4 py-2 text-[12px] text-muted-foreground">
        左右滚动查看全部商户探测指标与操作（当前时间窗：<span className="font-mono">{timeWindow}</span>）
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1120px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b bg-muted/30 text-[12px] font-medium text-muted-foreground">
              <th className="w-10 px-3 py-3 text-center">收藏</th>
              <th className="px-3 py-3">商户与渠道类型</th>
              <th className="px-3 py-3">倍率</th>
              <th className="px-3 py-3">状态与探测</th>
              <th className="px-3 py-3 text-right">探测成功率</th>
              <th className="px-3 py-3 text-right">缓存命中</th>
              <th className="px-3 py-3 text-right">总耗时</th>
              <th className="px-3 py-3 text-right">平均首字</th>
              <th className="px-3 py-3 text-right">TPS</th>
              <th className="px-3 py-3">模型与评分</th>
              <th className="px-3 py-3">分时趋势</th>
              <th className="px-4 py-3 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {merchants.map((merchant) => {
              const healthMeta = MARKET_HEALTH_META[merchant.health]
              const isFavorite = favoriteSet.has(merchant.id)
              const { avgBps } = merchantMultiplierRange(merchant)
              const displayBps = getDisplayMultiplierBps(merchant, modelFilter)
              const placeholder = merchantPlaceholderRating()

              return (
                <tr key={merchant.id} className="transition-colors hover:bg-muted/20">
                  <td className="px-3 py-3.5 text-center">
                    <button
                      type="button"
                      aria-label={isFavorite ? "取消收藏" : "收藏商户"}
                      onClick={() => onToggleFavorite(merchant)}
                      className="text-muted-foreground transition-colors hover:text-warning"
                    >
                      <StarIcon
                        className={cn("size-4", isFavorite && "fill-warning text-warning")}
                      />
                    </button>
                  </td>

                  <td className="px-3 py-3.5">
                    <div className="flex items-center gap-2.5">
                      <ProviderIcon provider={merchant.primary_vendor} className="size-5 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-foreground">{merchant.name}</span>
                          <Badge variant="default" className="text-[11px]">
                            {merchant.channel_label}
                          </Badge>
                          {merchant.slug && (
                            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                              {merchant.slug}
                            </code>
                          )}
                        </div>
                        <div className="mt-0.5 max-w-[240px] truncate text-[12px] text-muted-foreground">
                          {merchant.description || "该渠道暂未填写描述"}
                        </div>
                      </div>
                    </div>
                  </td>

                  <td className="px-3 py-3.5 font-mono">
                    <div className="font-bold text-foreground">
                      {formatMultiplierFromBps(displayBps)}
                    </div>
                    <div className="text-[12px] text-muted-foreground">
                      {modelFilter !== "all"
                        ? "当前模型"
                        : `均价 ${formatMultiplierFromBps(avgBps)}`}
                    </div>
                  </td>

                  <td className="px-3 py-3.5">
                    <div className={cn("inline-flex items-center gap-1.5 font-semibold", healthMeta.textClass)}>
                      <span className={cn("size-1.5 rounded-full", healthMeta.dotClass)} />
                      {healthMeta.label}
                    </div>
                    <div className="mt-0.5 font-mono text-[12px] text-muted-foreground">
                      {merchant.probe_passed}/{merchant.probe_total} · 近 {timeWindow}
                    </div>
                  </td>

                  <td className="px-3 py-3.5 text-right font-mono font-semibold text-foreground">
                    {formatPct(merchant.success_rate_pct, 2)}
                  </td>

                  <td className="px-3 py-3.5 text-right font-mono font-semibold text-success">
                    {formatPct(merchant.cache_hit_pct)}
                  </td>

                  <td className="px-3 py-3.5 text-right font-mono text-foreground">
                    {formatDurationMs(merchant.avg_total_latency_ms)}
                  </td>

                  <td className="px-3 py-3.5 text-right font-mono text-foreground">
                    {formatDurationMs(merchant.avg_ttft_ms)}
                  </td>

                  <td className="px-3 py-3.5 text-right font-mono text-foreground">
                    {formatTps(merchant.tps)}
                  </td>

                  <td className="px-3 py-3.5">
                    <Button size="xs" variant="outline" onClick={() => onOpenDetail(merchant)}>
                      查看模型 ({merchant.listings.length})
                    </Button>
                    <div className="mt-1 flex items-center gap-1 text-[12px] text-muted-foreground">
                      <StarIcon className="size-3 fill-warning text-warning" />
                      <span className="font-mono font-semibold text-foreground">
                        {placeholder.rating.toFixed(1)}
                      </span>
                      <span>· {placeholder.review_count} 条评价</span>
                    </div>
                  </td>

                  <td className="px-3 py-3.5">
                    <div className="w-36 space-y-1">
                      <div className="flex items-center gap-0.5">
                        {merchant.timeline.map((slot, idx) => (
                          <SlotMark
                            key={idx}
                            slot={slot}
                            index={idx}
                            anchor={anchor}
                            className="h-3 flex-1 rounded-[1px]"
                          />
                        ))}
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        <AvailabilityText merchant={merchant} />
                      </div>
                    </div>
                  </td>

                  <td className="px-4 py-3.5 text-right">
                    <Button size="xs" onClick={() => onOpenDetail(merchant)}>
                      使用此商户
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
