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
import { localized, t } from "@/lib/i18n"
import { localizeCheckError } from "@/lib/server-text"
import { cn } from "@/lib/utils"
import { useAuth } from "@/providers/auth-context"
import { useToast } from "@/providers/toast-context"

import { useAdminMock } from "./admin-mock-context"

type ChartMetric = "revenue" | "traffic"

const RANGE_META: Record<
  OverviewRange,
  { label: string; compare: string; chartTitle: string; labelEvery: number }
> = localized(() => ({
  today: { label: t("今日实时"), compare: t("较昨日同期"), chartTitle: t("今日分时"), labelEvery: 3 },
  "7d": { label: t("近 7 天"), compare: t("较前 7 天"), chartTitle: t("近 7 天逐日"), labelEvery: 1 },
  "30d": { label: t("近 30 天"), compare: t("较前 30 天"), chartTitle: t("近 30 天逐日"), labelEvery: 5 },
}))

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
        setOverviewError(errorMessage(error, t("运营数据加载失败")))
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
      const imagePrices = modelListings
        .flatMap((l) => l.image_prices_micros ?? [])
        .filter((price) => price !== null)
      const minImageMicros = imagePrices.length > 0 ? Math.min(...imagePrices) : null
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
        minImageMicros,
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
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("平台运营总览")}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("网关实时流量、微美元级（micros）计费分账与平台供给审核工作台")}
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
              {t("维护标准模型")}
            </Button>
          )}
        </div>
      </div>

      {/* 4 张核心 KPI 指标卡片 */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("开发者实付流水 (GMV)")}</span>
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
            <span className="text-muted-foreground">{t("商户分账 {{amount}}", { amount: formatUsdFromMicros(merchantNetMicros, 0) })}</span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("平台抽成净收入")}</span>
            <span className="flex size-7 items-center justify-center rounded-lg bg-success/12 text-success">
              <CoinsIcon className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight text-success tabular-nums">
            {formatUsdFromMicros(feeMicros)}
          </div>
          <div className="mt-2 flex items-center justify-between text-xs">
            <span className="text-muted-foreground">{t("加权实际抽成率")}</span>
            <span className="font-mono font-medium text-foreground">
              {feeRateBps === null ? "—" : `${(feeRateBps / 100).toFixed(2)}% (${feeRateBps} bps)`}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("网关调用 & Token 吞吐")}</span>
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <ActivityIcon className="size-3.5" />
            </span>
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight tabular-nums">
            {totalRequests.toLocaleString("en-US")}
            <span className="ml-1.5 font-sans text-xs font-normal text-muted-foreground">{t("次")}</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs">
            <span className="text-muted-foreground">
              {t("总吞吐")}{" "}<strong className="font-mono text-foreground">{formatTokens(totalTokens)}</strong>
            </span>
            <span className={cn(cacheHitRate === "—" ? "text-muted-foreground" : "text-success")}>
              {t("缓存命中 {{cacheHitRate}}", { cacheHitRate })}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("在线供给与健康度")}</span>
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
              {t("个在售报价")}{canMerchants && t(" / {{count}} 家认证商户", { count: approvedMerchants.length })}
            </span>
          </div>
          {canMerchants && (
            <div className="mt-2 flex items-center justify-between text-xs">
              {unhealthyChannels.length > 0 ? (
                <span className="inline-flex items-center gap-1 font-medium text-destructive">
                  <AlertTriangleIcon className="size-3.5" />
                  {t("{{count}} 条上游渠道自动熔断中", { count: unhealthyChannels.length })}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 font-medium text-success">
                  <CheckCircle2Icon className="size-3.5" />
                  {t("全部上游渠道健康在线")}
                </span>
              )}
              <Link to="/console/admin/merchants" className="text-primary hover:underline">
                {t("查看")}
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
                <h2 className="text-sm font-semibold">{t("{{chartTitle}}网关计费与流量分布", { chartTitle: rangeMeta.chartTitle })}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t("移动鼠标查看各时段成交额、平台抽成与请求负载（{{value}}）", { value: overview?.timezone ?? "Asia/Shanghai" })}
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
                  {t("流水 & 抽成")}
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
                  {t("请求 & Token")}
                </button>
              </div>
            </div>

            {/* 当前悬停时段详情读数 */}
            {overviewError && (
              <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-2 text-xs text-destructive">
                <span>{overviewError}</span>
                <Button size="xs" variant="outline" onClick={() => setOverviewToken((n) => n + 1)}>
                  {t("重试")}
                </Button>
              </div>
            )}

            <div className="mt-4 grid grid-cols-3 gap-3 rounded-xl border bg-muted/40 px-3.5 py-2.5 text-xs">
              <div>
                <div className="text-muted-foreground">{t("时段 ({{value}})", { value: activePoint?.label ?? "—" })}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold">
                  {chartMetric === "revenue"
                    ? formatUsdFromMicros(activePoint?.gmv_micros ?? 0)
                    : t("{{total}} 次", { total: (activePoint?.requests ?? 0).toLocaleString("en-US") })}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">
                  {chartMetric === "revenue" ? t("平台抽成") : t("Token 吞吐")}
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-success">
                  {chartMetric === "revenue"
                    ? formatUsdFromMicros(activePoint?.fee_micros ?? 0)
                    : `${formatTokens(activePoint?.tokens ?? 0)} tokens`}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">
                  {chartMetric === "revenue" ? t("商户净入账") : t("平均单次消耗")}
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
                {t("该时间范围内暂无网关调用记录")}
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
                {t("整数微美元账本对账一致")}
              </span>
            ) : (
              <span className="flex items-center gap-1.5 font-medium text-destructive">
                <AlertTriangleIcon className="size-3.5 shrink-0" />
                {t("分账不平：差额 {{amount}}", { amount: formatUsdFromMicros(gmvMicros - merchantNetMicros - feeMicros) })}
              </span>
            )}
            <span className="font-mono text-[12px] text-muted-foreground">
              {t("实付 {{amount}} = 商户 {{amount2}} + 抽成 {{amount3}}", { amount: formatUsdFromMicros(gmvMicros), amount2: formatUsdFromMicros(merchantNetMicros), amount3: formatUsdFromMicros(feeMicros) })}
            </span>
          </div>
        </div>

        {/* 右侧 5 列：待办审核与熔断告警 */}
        <div className="space-y-4 lg:col-span-5">
          {!canMerchants && !canFinance && (
            <div className="rounded-2xl border border-dashed bg-card p-6 text-center text-xs text-muted-foreground">
              {t("商户审核、渠道告警和提现待办需要对应模块的权限")}
            </div>
          )}
          {/* 1. 待审核入驻商户 */}
          {canMerchants && (
            <div className="rounded-2xl border bg-card p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">{t("待审核商户入驻")}</h2>
                  <Badge variant={pendingMerchants.length > 0 ? "warning" : "secondary"}>
                    {pendingMerchants.length}
                  </Badge>
                </div>
                <Link
                  to="/console/admin/merchants"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  {t("全部审核")}
                  <ArrowRightIcon className="size-3" />
                </Link>
              </div>

              {pendingMerchants.length === 0 ? (
                <div className="mt-3 rounded-xl border border-dashed py-6 text-center text-xs text-muted-foreground">
                  {t("暂无待审核的商户申请")}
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
                            {m.slug || t("待分配前缀")}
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
                          {t("去审核")}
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
                  <h2 className="text-sm font-semibold">{t("上游渠道熔断巡检")}</h2>
                  {unhealthyChannels.length > 0 && (
                    <Badge variant="destructive">{t("{{count}} 异常", { count: unhealthyChannels.length })}</Badge>
                  )}
                </div>
                <Link
                  to="/console/admin/merchants?tab=channels"
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  {t("渠道监控")}
                </Link>
              </div>

              {unhealthyChannels.length === 0 ? (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-success/25 bg-success/8 px-3 py-2.5 text-xs text-success">
                  <CheckCircle2Icon className="size-4 shrink-0" />
                  <span>{t("当前无熔断告警渠道，网关探针全部正常")}</span>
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
                                    toast.error(localizeCheckError(saved.last_error ?? t("上游仍不可用")), t("渠道 {{name}} 重测失败", { name: ch.name }))
                                  } else {
                                    toast.success(
                                      t("渠道 {{name}} 测速正常（{{value}} ms）", { name: ch.name, value: saved.last_latency_ms ?? "—" }),
                                      t("探针重测成功"),
                                    )
                                  }
                                })
                                .catch((error: unknown) =>
                                  toast.error(errorMessage(error, t("测速失败，请稍后重试")), t("测速失败")),
                                )
                            }}
                          >
                            <RefreshCwIcon />
                            {t("重测恢复")}
                          </Button>
                        </div>
                        <div className="mt-1 text-[12px] text-muted-foreground">
                          {t("商户：{{merchant_name}} · {{value}}", { merchant_name: ch.merchant_name, value: localizeCheckError(ch.last_error ?? t("未知错误")) })}
                        </div>
                      </div>
                    )
                  })}
                  {unhealthyChannels.length > MAX_UNHEALTHY_CHANNELS && (
                    <Link
                      to="/console/admin/merchants?tab=channels"
                      className="block text-center text-xs font-medium text-primary hover:underline"
                    >
                      {t("查看全部 {{count}} 条", { count: unhealthyChannels.length })}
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
                  <h2 className="text-sm font-semibold">{t("商户提现队列")}</h2>
                  <Badge variant="outline">{t("{{withdrawalQueueTotal}} 笔待办", { withdrawalQueueTotal })}</Badge>
                </div>
                <Link
                  to="/console/admin/finance"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  {t("财务审核")}
                  <ArrowUpRightIcon className="size-3" />
                </Link>
              </div>

              <div className="mt-3 space-y-2">
                {withdrawalQueue.length === 0 && (
                  <div className="rounded-xl border border-dashed bg-background px-3 py-4 text-center text-xs text-muted-foreground">
                    {t("暂无待审核或待打款的提现申请")}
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
                        {t("实打 {{moneyByCurrency}} · {{time}}", { moneyByCurrency: formatMoneyByCurrency(wd.payout_amount_micros, wd.payout_currency), time: formatTimestampMinutes(wd.created_at_ms) })}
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
                        {wd.status === "pending" ? t("待审核") : t("待打款")}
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
            <h2 className="text-sm font-semibold">{t("标准模型市场供给与最低倍率快照")}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("实付单价 = 平台基准单价 × 长上下文倍数 × 分时倍数 × 商户倍率")}
            </p>
          </div>
          {canModels && (
            <Link
              to="/console/admin/models"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              {t("管理全部模型与分时策略")}
              <ArrowRightIcon className="size-3.5" />
            </Link>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b bg-muted/40 text-muted-foreground">
                <th className="px-5 py-3 font-medium">{t("标准模型")}</th>
                <th className="px-4 py-3 font-medium">{t("基准输入 / 输出 (/1M)")}</th>
                <th className="px-4 py-3 font-medium">{t("计费策略")}</th>
                <th className="px-4 py-3 font-medium">{t("在售商户")}</th>
                <th className="px-4 py-3 font-medium">{t("全网最低倍率 (折算输入)")}</th>
                <th className="px-4 py-3 font-medium text-right">{t("今日请求 / 均值 TTFT")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {modelRanking.map(
                ({ model, offerCount, minMultiplierBps, minImageMicros, requests, avgTtft, activeTimePrice }) => {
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
                        {model.is_image ? (
                          t("商户定价（每张）")
                        ) : (
                          <>
                            <span>{formatUnitPrice(model.input_price_micros)}</span>
                            <span className="mx-1 text-muted-foreground">/</span>
                            <span>{formatUnitPrice(model.output_price_micros)}</span>
                          </>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1">
                          {model.cache_read_price_micros !== null && (
                            <Badge variant="outline">
                              {t("缓存读 {{unitPrice}}", { unitPrice: formatUnitPrice(model.cache_read_price_micros) })}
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
                              {t("闲时 {{multiplier}}", { multiplier: formatMultiplierFromBps(activeTimePrice.input_multiplier_bps) })}
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono">
                        {offerCount > 0 ? (
                          <span>{t("{{offerCount}} 家在售", { offerCount })}</span>
                        ) : (
                          <span className="text-muted-foreground">{t("暂无报价")}</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        {minMultiplierBps !== null && lowestInputMicros !== null ? (
                          <div className="flex items-center gap-2">
                            <Badge variant="success" className="font-mono">
                              {model.is_image
                                ? minImageMicros === null
                                  ? "—"
                                  : t("{{price}}/张起", { price: formatUnitPrice(minImageMicros) })
                                : formatMultiplierFromBps(minMultiplierBps)}
                            </Badge>
                            {!model.is_image && (
                              <span className="font-mono text-muted-foreground">
                                {formatUnitPrice(lowestInputMicros)} / 1M
                              </span>
                            )}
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
