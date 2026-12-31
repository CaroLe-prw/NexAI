import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ClockIcon,
  CoinsIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  SparklesIcon,
  StoreIcon,
  TrendingUpIcon,
} from "lucide-react"
import { useEffect, useState } from "react"
import { Link, useNavigate } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  formatMultiplierFromBps,
  formatTimestampMinutes,
  formatTokens,
  formatUnitPrice,
  formatUsdFromMicros,
} from "@/lib/format"
import {
  getAdminOverview,
  percentChange,
  type AdminOverview,
  type OverviewRange,
} from "@/lib/admin-overview"
import { errorMessage } from "@/lib/api"
import { canAdmin } from "@/lib/admin-access"
import { formatMoneyByCurrency } from "@/lib/finance"
import { cn } from "@/lib/utils"
import { useAuth } from "@/providers/auth-context"
import { useToast } from "@/providers/toast-context"

import { useAdminMock } from "./admin-mock-context"

type ChartMetric = "revenue" | "traffic"

const RANGE_META: Record<
  OverviewRange,
  { label: string; compare: string; chartTitle: string; labelEvery: number }
> = {
  today: { label: "今日实时", compare: "较昨日同期", chartTitle: "今日分时", labelEvery: 3 },
  "7d": { label: "近 7 天", compare: "较前 7 天", chartTitle: "近 7 天逐日", labelEvery: 1 },
  "30d": { label: "近 30 天", compare: "较前 30 天", chartTitle: "近 30 天逐日", labelEvery: 5 },
}

function formatDelta(change: number | null): string {
  if (change === null) return "—"
  const sign = change > 0 ? "+" : ""
  return `${sign}${change.toFixed(1)}%`
}

function formatPercent(numerator: number, denominator: number): string {
  if (denominator <= 0) return "—"
  return `${((numerator / denominator) * 100).toFixed(1)}%`
}

const MAX_UNHEALTHY_CHANNELS = 5

export function AdminOverviewPage() {
  const navigate = useNavigate()
  const { toast } = useToast()
  const { user } = useAuth()
  const canModels = canAdmin(user, "models")
  const canMerchants = canAdmin(user, "merchants")
  const canFinance = canAdmin(user, "finance")
  const {
    baseModels,
    refreshBaseModels,
    refreshTimePrices,
    timePrices,
    merchants,
    refreshMerchants,
    refreshChannels,
    refreshListings,
    channels,
    listings,
    withdrawalQueue,
    withdrawalQueueTotal,
    probeChannel,
  } = useAdminMock()

  useEffect(() => {
    const controller = new AbortController()
    void refreshBaseModels(controller.signal)
    void refreshTimePrices(controller.signal)
    if (canMerchants) {
      void refreshMerchants(controller.signal)
      void refreshChannels(controller.signal)
    }
    void refreshListings(controller.signal)
    return () => controller.abort()
  }, [
    canMerchants,
    refreshBaseModels,
    refreshTimePrices,
    refreshMerchants,
    refreshChannels,
    refreshListings,
  ])

  const [range, setRange] = useState<OverviewRange>("today")
  const [chartMetric, setChartMetric] = useState<ChartMetric>("revenue")
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [overviewToken, setOverviewToken] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getAdminOverview(range, controller.signal)
      .then((data) => {
        setOverview(data)
        setOverviewError(null)
        setHoveredIdx(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setOverviewError(errorMessage(error, "运营数据加载失败"))
      })
    return () => controller.abort()
  }, [range, overviewToken])

  const rangeMeta = RANGE_META[range]
  const pendingMerchants = merchants.filter((m) => m.status === "pending")
  const approvedMerchants = merchants.filter((m) => m.status === "approved")
  const unhealthyChannels = channels.filter((c) => c.status === "unhealthy")
  const activeListings = listings.filter((l) => l.status === "active")

  const totals = overview?.totals
  const series = overview?.series ?? []
  const gmvMicros = totals?.gmv_micros ?? 0
  const feeMicros = totals?.fee_micros ?? 0
  const merchantNetMicros = totals?.earning_micros ?? 0
  const totalRequests = totals?.requests ?? 0
  const totalTokens = totals?.tokens ?? 0
  const gmvChange = totals ? percentChange(totals.gmv_micros, totals.prev_gmv_micros) : null
  const feeRateBps = gmvMicros > 0 ? Math.round((feeMicros * 10_000) / gmvMicros) : null
  const cacheHitRate = formatPercent(
    totals?.cache_read_tokens ?? 0,
    (totals?.cache_read_tokens ?? 0) + (totals?.prompt_tokens ?? 0),
  )
  const ledgerBalanced = merchantNetMicros + feeMicros === gmvMicros

  const chartValue = (p: AdminOverview["series"][number]) =>
    chartMetric === "revenue" ? p.gmv_micros : p.requests
  const maxChartVal = Math.max(0, ...series.map(chartValue))
  const activeIdx = hoveredIdx ?? series.length - 1
  const activePoint = series[activeIdx] ?? null

  const modelRanking = baseModels
    .filter((m) => m.is_active)
    .map((model) => {
      const modelListings = activeListings.filter((l) => l.base_model_id === model.id)
      const minMultiplierBps =
        modelListings.length > 0
          ? Math.min(...modelListings.map((l) => l.multiplier_bps))
          : null
      const requests = modelListings.reduce((sum, l) => sum + l.today_requests, 0)
      const ttftSamples = modelListings
        .map((l) => l.avg_ttft_ms)
        .filter((v): v is number => v !== null)
      const avgTtft =
        ttftSamples.length > 0
          ? Math.round(ttftSamples.reduce((sum, v) => sum + v, 0) / ttftSamples.length)
          : null
      const activeTimePrice = timePrices.find(
        (tp) => tp.base_model_id === model.id && tp.is_active,
      )
      return {
        model,
        offerCount: modelListings.length,
        minMultiplierBps,
        requests,
        avgTtft,
        activeTimePrice,
      }
    })
    .sort((a, b) => b.requests - a.requests)

  return (
    <div className="space-y-6">
      {/* 顶部标题与周期切换 */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">平台运营总览</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            网关实时流量、微美元级（micros）计费分账与平台供给审核工作台
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border bg-card p-0.5">
            {(Object.keys(RANGE_META) as OverviewRange[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setRange(key)}
                className={cn(
                  "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                  range === key
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {RANGE_META[key].label}
              </button>
            ))}
          </div>

          {canModels && (
            <Button
              size="sm"
              variant="outline"
              className="bg-card text-xs"
              onClick={() => navigate("/console/admin/models")}
            >
              维护标准模型
            </Button>
          )}
        </div>
      </div>

      {/* 4 张核心 KPI 指标卡片 */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>开发者实付流水 (GMV)</span>
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <TrendingUpIcon className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums">
            {formatUsdFromMicros(gmvMicros)}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs">
            <span
              className={cn(
                "font-medium",
                gmvChange === null
                  ? "text-muted-foreground"
                  : gmvChange >= 0
                    ? "text-success"
                    : "text-destructive",
              )}
            >
              {formatDelta(gmvChange)} {rangeMeta.compare}
            </span>
            <span className="text-muted-foreground">商户分账 {formatUsdFromMicros(merchantNetMicros, 0)}</span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>平台抽成净收入</span>
            <span className="flex size-7 items-center justify-center rounded-lg bg-success/12 text-success">
              <CoinsIcon className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-success tabular-nums">
            {formatUsdFromMicros(feeMicros)}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs">
            <span className="text-muted-foreground">加权实际抽成率</span>
            <span className="font-mono font-medium text-foreground">
              {feeRateBps === null ? "—" : `${(feeRateBps / 100).toFixed(2)}% (${feeRateBps} bps)`}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>网关调用 & Token 吞吐</span>
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <ActivityIcon className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums">
            {totalRequests.toLocaleString("en-US")}
            <span className="ml-1.5 font-sans text-xs font-normal text-muted-foreground">次</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              总吞吐 <strong className="font-mono text-foreground">{formatTokens(totalTokens)}</strong>
            </span>
            <span className={cn(cacheHitRate === "—" ? "text-muted-foreground" : "text-success")}>
              缓存命中 {cacheHitRate}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>在线供给与健康度</span>
            <span
              className={cn(
                "flex size-7 items-center justify-center rounded-lg",
                unhealthyChannels.length > 0
                  ? "bg-destructive/12 text-destructive"
                  : "bg-success/12 text-success",
              )}
            >
              <StoreIcon className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold tracking-tight tabular-nums">
              {activeListings.length}
            </span>
            <span className="text-xs text-muted-foreground">
              个在售报价{canMerchants && ` / ${approvedMerchants.length} 家认证商户`}
            </span>
          </div>
          {canMerchants && (
            <div className="mt-2 flex items-center justify-between text-xs">
              {unhealthyChannels.length > 0 ? (
                <span className="inline-flex items-center gap-1 font-medium text-destructive">
                  <AlertTriangleIcon className="size-3.5" />
                  {unhealthyChannels.length} 条上游渠道自动熔断中
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-medium text-success">
                  <CheckCircle2Icon className="size-3.5" />
                  全部上游渠道健康在线
                </span>
              )}
              <Link to="/console/admin/merchants" className="text-primary hover:underline">
                查看
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* 中部：24h 趋势图 + 待办审核队列 */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* 左侧 7 列：24h 趋势与分账校验 */}
        <div className="flex flex-col justify-between rounded-2xl border bg-card p-5 shadow-2xs lg:col-span-7">
          <div>
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-sm font-semibold">{rangeMeta.chartTitle}网关计费与流量分布</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  移动鼠标查看各时段成交额、平台抽成与请求负载（{overview?.timezone ?? "Asia/Shanghai"}）
                </p>
              </div>

              <div className="inline-flex rounded-lg border bg-background p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setChartMetric("revenue")}
                  className={cn(
                    "rounded-md px-2.5 py-1 font-medium transition-colors",
                    chartMetric === "revenue"
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  流水 & 抽成
                </button>
                <button
                  type="button"
                  onClick={() => setChartMetric("traffic")}
                  className={cn(
                    "rounded-md px-2.5 py-1 font-medium transition-colors",
                    chartMetric === "traffic"
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  请求 & Token
                </button>
              </div>
            </div>

            {/* 当前悬停时段详情读数 */}
            {overviewError && (
              <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-2 text-xs text-destructive">
                <span>{overviewError}</span>
                <Button size="xs" variant="outline" onClick={() => setOverviewToken((n) => n + 1)}>
                  重试
                </Button>
              </div>
            )}

            <div className="mt-4 grid grid-cols-3 gap-3 rounded-xl border bg-muted/40 px-3.5 py-2.5 text-xs">
              <div>
                <div className="text-muted-foreground">时段 ({activePoint?.label ?? "—"})</div>
                <div className="mt-0.5 font-mono text-sm font-semibold">
                  {chartMetric === "revenue"
                    ? formatUsdFromMicros(activePoint?.gmv_micros ?? 0)
                    : `${(activePoint?.requests ?? 0).toLocaleString("en-US")} 次`}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">
                  {chartMetric === "revenue" ? "平台抽成" : "Token 吞吐"}
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-success">
                  {chartMetric === "revenue"
                    ? formatUsdFromMicros(activePoint?.fee_micros ?? 0)
                    : `${formatTokens(activePoint?.tokens ?? 0)} tokens`}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">
                  {chartMetric === "revenue" ? "商户净入账" : "平均单次消耗"}
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold">
                  {chartMetric === "revenue"
                    ? formatUsdFromMicros(activePoint?.earning_micros ?? 0)
                    : activePoint && activePoint.requests > 0
                      ? `${Math.round(activePoint.tokens / activePoint.requests).toLocaleString("en-US")} tok`
                      : "—"}
                </div>
              </div>
            </div>

            <div
              className={cn(
                "mt-5 flex h-48 items-end px-1 pt-4",
                series.length > 12 ? "gap-1" : "gap-2",
              )}
            >
              {series.map((point, idx) => {
                const raw = chartValue(point)
                const heightPct =
                  maxChartVal > 0 && raw > 0 ? Math.max(4, Math.round((raw / maxChartVal) * 100)) : 2
                const isSelected = idx === activeIdx
                const showLabel =
                  idx % rangeMeta.labelEvery === 0 || idx === series.length - 1
                return (
                  <button
                    key={point.start_at_ms}
                    type="button"
                    title={point.label}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onFocus={() => setHoveredIdx(idx)}
                    onClick={() => setHoveredIdx(idx)}
                    className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2 outline-none"
                  >
                    <div className="relative flex w-full flex-1 items-end justify-center">
                      <div
                        style={{ height: `${heightPct}%` }}
                        className={cn(
                          "w-full max-w-8 rounded-t-md transition-all",
                          isSelected
                            ? "bg-primary shadow-sm"
                            : "bg-primary/25 group-hover:bg-primary/55",
                        )}
                      />
                    </div>
                    <span
                      className={cn(
                        "h-4 font-mono text-[11px] whitespace-nowrap",
                        isSelected ? "font-semibold text-primary" : "text-muted-foreground",
                      )}
                    >
                      {showLabel ? (range === "today" ? point.label.slice(0, 2) : point.label) : ""}
                    </span>
                  </button>
                )
              })}
            </div>
            {overview && totalRequests === 0 && (
              <p className="mt-2 text-center text-[12px] text-muted-foreground">
                该时间范围内暂无网关调用记录
              </p>
            )}
          </div>

          {/* 底部账本恒等式状态 */}
          <div
            className={cn(
              "mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs",
              ledgerBalanced
                ? "border-success/25 bg-success/6"
                : "border-destructive/30 bg-destructive/8",
            )}
          >
            {ledgerBalanced ? (
              <span className="flex items-center gap-1.5 font-medium text-success">
                <CheckCircle2Icon className="size-3.5 shrink-0" />
                整数微美元账本对账一致
              </span>
            ) : (
              <span className="flex items-center gap-1.5 font-medium text-destructive">
                <AlertTriangleIcon className="size-3.5 shrink-0" />
                分账不平：差额 {formatUsdFromMicros(gmvMicros - merchantNetMicros - feeMicros)}
              </span>
            )}
            <span className="font-mono text-[12px] text-muted-foreground">
              实付 {formatUsdFromMicros(gmvMicros)} = 商户 {formatUsdFromMicros(merchantNetMicros)} + 抽成{" "}
              {formatUsdFromMicros(feeMicros)}
            </span>
          </div>
        </div>

        {/* 右侧 5 列：待办审核与熔断告警 */}
        <div className="space-y-4 lg:col-span-5">
          {!canMerchants && !canFinance && (
            <div className="rounded-2xl border border-dashed bg-card p-6 text-center text-xs text-muted-foreground">
              商户审核、渠道告警和提现待办需要对应模块的权限
            </div>
          )}
          {/* 1. 待审核入驻商户 */}
          {canMerchants && (
            <div className="rounded-2xl border bg-card p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">待审核商户入驻</h2>
                  <Badge variant={pendingMerchants.length > 0 ? "warning" : "secondary"}>
                    {pendingMerchants.length}
                  </Badge>
                </div>
                <Link
                  to="/console/admin/merchants"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  全部审核
                  <ArrowRightIcon className="size-3" />
                </Link>
              </div>

              {pendingMerchants.length === 0 ? (
                <div className="mt-3 rounded-xl border border-dashed py-6 text-center text-xs text-muted-foreground">
                  暂无待审核的商户申请
                </div>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {pendingMerchants.slice(0, 3).map((m) => (
                    <div
                      key={m.id}
                      className="flex items-start justify-between gap-3 rounded-xl border bg-background p-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-semibold">{m.name}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                            {m.slug || "待分配前缀"}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-1 text-[12px] text-muted-foreground">
                          {m.description}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => navigate("/console/admin/merchants")}
                        >
                          去审核
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 2. 渠道熔断巡检 */}
          {canMerchants && (
            <div className="rounded-2xl border bg-card p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">上游渠道熔断巡检</h2>
                  {unhealthyChannels.length > 0 && (
                    <Badge variant="destructive">{unhealthyChannels.length} 异常</Badge>
                  )}
                </div>
                <Link
                  to="/console/admin/merchants?tab=channels"
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  渠道监控
                </Link>
              </div>

              {unhealthyChannels.length === 0 ? (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-success/25 bg-success/8 px-3 py-2.5 text-xs text-success">
                  <CheckCircle2Icon className="size-4 shrink-0" />
                  <span>当前无熔断告警渠道，网关探针全部正常</span>
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  {unhealthyChannels.slice(0, MAX_UNHEALTHY_CHANNELS).map((ch) => {
                    return (
                      <div
                        key={ch.id}
                        className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-semibold text-destructive">
                            <ShieldAlertIcon className="size-3.5 shrink-0" />
                            <span>{ch.name}</span>
                          </div>
                          <Button
                            size="xs"
                            variant="outline"
                            className="bg-card"
                            onClick={() => {
                              probeChannel(ch.id)
                                .then((saved) => {
                                  if (saved.status === "unhealthy") {
                                    toast.error(saved.last_error ?? "上游仍不可用", `渠道 ${ch.name} 重测失败`)
                                  } else {
                                    toast.success(
                                      `渠道 ${ch.name} 测速正常（${saved.last_latency_ms ?? "—"} ms）`,
                                      "探针重测成功",
                                    )
                                  }
                                })
                                .catch((error: unknown) =>
                                  toast.error(errorMessage(error, "测速失败，请稍后重试"), "测速失败"),
                                )
                            }}
                          >
                            <RefreshCwIcon />
                            重测恢复
                          </Button>
                        </div>
                        <div className="mt-1 text-[12px] text-muted-foreground">
                          商户：{ch.merchant_name} · {ch.last_error ?? "未知错误"}
                        </div>
                      </div>
                    )
                  })}
                  {unhealthyChannels.length > MAX_UNHEALTHY_CHANNELS && (
                    <Link
                      to="/console/admin/merchants?tab=channels"
                      className="block text-center text-xs font-medium text-primary hover:underline"
                    >
                      查看全部 {unhealthyChannels.length} 条
                    </Link>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3. 待处理提现 */}
          {canFinance && (
            <div className="rounded-2xl border bg-card p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">商户提现队列</h2>
                  <Badge variant="outline">{withdrawalQueueTotal} 笔待办</Badge>
                </div>
                <Link
                  to="/console/admin/finance"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  财务审核
                  <ArrowUpRightIcon className="size-3" />
                </Link>
              </div>

              <div className="mt-3 space-y-2">
                {withdrawalQueue.length === 0 && (
                  <div className="rounded-xl border border-dashed bg-background px-3 py-4 text-center text-xs text-muted-foreground">
                    暂无待审核或待打款的提现申请
                  </div>
                )}
                {withdrawalQueue.map((wd) => (
                  <div
                    key={wd.id}
                    className="flex items-center justify-between gap-2 rounded-xl border bg-background px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-medium">
                        {wd.merchant_name}
                        <span className="ml-1.5 text-[12px] text-muted-foreground">
                          · {wd.method_name}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[12px] text-muted-foreground">
                        实打 {formatMoneyByCurrency(wd.payout_amount_micros, wd.payout_currency)} ·{" "}
                        {formatTimestampMinutes(wd.created_at_ms)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-semibold">
                        {formatUsdFromMicros(wd.amount_micros)}
                      </div>
                      <Badge
                        variant={wd.status === "pending" ? "warning" : "default"}
                        className="mt-0.5 text-[11px]"
                      >
                        {wd.status === "pending" ? "待审核" : "待打款"}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 底部：标准模型供给与最低倍率实时看板 */}
      <div className="rounded-2xl border bg-card shadow-2xs">
        <div className="flex flex-col justify-between gap-2 border-b px-5 py-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-sm font-semibold">标准模型市场供给与最低倍率快照</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              实付单价 = 平台基准单价 × 长上下文倍数 × 分时倍数 × 商户倍率
            </p>
          </div>
          {canModels && (
            <Link
              to="/console/admin/models"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              管理全部模型与分时策略
              <ArrowRightIcon className="size-3.5" />
            </Link>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b bg-muted/40 text-muted-foreground">
                <th className="px-5 py-3 font-medium">标准模型</th>
                <th className="px-4 py-3 font-medium">基准输入 / 输出 (/1M)</th>
                <th className="px-4 py-3 font-medium">计费策略</th>
                <th className="px-4 py-3 font-medium">在售商户</th>
                <th className="px-4 py-3 font-medium">全网最低倍率 (折算输入)</th>
                <th className="px-4 py-3 font-medium text-right">今日请求 / 均值 TTFT</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {modelRanking.map(
                ({ model, offerCount, minMultiplierBps, requests, avgTtft, activeTimePrice }) => {
                  const lowestInputMicros =
                    minMultiplierBps !== null
                      ? Math.round((model.input_price_micros * minMultiplierBps) / 10_000)
                      : null
                  return (
                    <tr key={model.id} className="transition-colors hover:bg-muted/30">
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-foreground">{model.display_name}</div>
                        <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[12px] text-muted-foreground">
                          <span>{model.id}</span>
                          <span>·</span>
                          <span>{model.vendor}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono">
                        <span>{formatUnitPrice(model.input_price_micros)}</span>
                        <span className="mx-1 text-muted-foreground">/</span>
                        <span>{formatUnitPrice(model.output_price_micros)}</span>
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {model.cache_read_price_micros !== null && (
                            <Badge variant="outline">
                              缓存读 {formatUnitPrice(model.cache_read_price_micros)}
                            </Badge>
                          )}
                          {model.long_context_enabled && model.long_context_threshold && (
                            <Badge variant="warning">
                              <SparklesIcon />
                              &gt;{formatTokens(model.long_context_threshold)}{" "}
                              {formatMultiplierFromBps(model.long_context_input_multiplier_bps)}
                            </Badge>
                          )}
                          {activeTimePrice && (
                            <Badge variant="success">
                              <ClockIcon />
                              闲时 {formatMultiplierFromBps(activeTimePrice.input_multiplier_bps)}
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono">
                        {offerCount > 0 ? (
                          <span>{offerCount} 家在售</span>
                        ) : (
                          <span className="text-muted-foreground">暂无报价</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        {minMultiplierBps !== null && lowestInputMicros !== null ? (
                          <div className="flex items-center gap-2">
                            <Badge variant="success" className="font-mono">
                              {formatMultiplierFromBps(minMultiplierBps)}
                            </Badge>
                            <span className="font-mono text-muted-foreground">
                              {formatUnitPrice(lowestInputMicros)} / 1M
                            </span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono">
                        <div className="font-medium text-foreground">
                          {requests.toLocaleString("en-US")}
                        </div>
                        <div className="text-[12px] text-muted-foreground">
                          {avgTtft !== null ? `TTFT ${avgTtft}ms` : "—"}
                        </div>
                      </td>
                    </tr>
                  )
                },
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
