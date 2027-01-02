import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
} from "lucide-react"
import { useEffect, useState } from "react"
import { Link, useNavigate } from "react-router"

import { StatStrip } from "@/components/stat-strip"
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

function optionalPrice(micros: number | null): string {
  return micros === null ? "—" : formatUnitPrice(micros)
}

function scaledPrice(micros: number, multiplierBps: number): string {
  return formatUnitPrice(Math.round((micros * multiplierBps) / 10_000))
}

const MAX_UNHEALTHY_CHANNELS = 5
const MAX_TOP_MODELS = 10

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
    merchantsError,
    refreshMerchants,
    refreshChannels,
    refreshListings,
    channels,
    channelsError,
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
      return {
        model,
        offerCount: modelListings.length,
        minMultiplierBps,
        minImageMicros,
        requests,
        timePrice: timePrices.find((tp) => tp.base_model_id === model.id && tp.is_active),
      }
    })
    .sort((a, b) => b.requests - a.requests)
  const topModels = modelRanking.slice(0, MAX_TOP_MODELS)

  const todos = [
    ...(canMerchants
      ? [
          {
            label: t("待审核商户"),
            count: pendingMerchants.length,
            to: "/console/admin/merchants",
            failed: merchantsError !== null,
          },
          {
            label: t("异常线路"),
            count: unhealthyChannels.length,
            to: "/console/admin/merchants?tab=channels",
            failed: channelsError !== null,
          },
        ]
      : []),
    ...(canFinance
      ? [
          {
            label: t("待处理提现"),
            count: withdrawalQueueTotal,
            to: "/console/admin/finance",
            failed: false,
          },
        ]
      : []),
  ]

  return (
    <div className="space-y-6">
      {/* 顶部标题与周期切换 */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("运营总览")}</h1>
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

        </div>
      </div>

      {(canMerchants || canFinance) && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {todos.map(({ label, count, to, failed }) => (
            <Link
              key={label}
              to={to}
              className={cn(
                "flex items-center justify-between rounded-2xl border bg-card px-4 py-3 shadow-2xs transition-colors hover:bg-muted/30",
                count > 0 && "border-warning/40 bg-warning/8 hover:bg-warning/12",
              )}
            >
              <span className="text-xs font-medium text-foreground">{label}</span>
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 font-mono text-lg font-bold",
                  count > 0 ? "text-warning" : "text-muted-foreground",
                )}
              >
                {failed ? "—" : count}
                <ArrowRightIcon className="size-3.5" />
              </span>
            </Link>
          ))}
        </div>
      )}

      {todos.some((todo) => todo.count > 0) && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {pendingMerchants.length > 0 && (
            <div className="rounded-2xl border bg-card p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">{t("待审核商户")}</h2>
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
            </div>
          )}

          {unhealthyChannels.length > 0 && (
            <div className="rounded-2xl border bg-card p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">{t("异常线路")}</h2>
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
            </div>
          )}

          {canFinance && withdrawalQueueTotal > 0 && (
            <div className="rounded-2xl border bg-card p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">{t("待处理提现")}</h2>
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
      )}

      <StatStrip
        items={[
          {
            label: t("用户消费"),
            value: formatUsdFromMicros(gmvMicros),
            note: `${formatDelta(gmvChange)} ${rangeMeta.compare}`,
          },
          {
            label: t("平台抽成"),
            value: formatUsdFromMicros(feeMicros),
            note: ledgerBalanced
              ? t("占消费 {{rate}}", {
                  rate: feeRateBps === null ? "—" : `${(feeRateBps / 100).toFixed(2)}%`,
                })
              : t("分账不平：差额 {{amount}}", {
                  amount: formatUsdFromMicros(gmvMicros - merchantNetMicros - feeMicros),
                }),
            alert: !ledgerBalanced,
          },
          {
            label: t("商户收益"),
            value: formatUsdFromMicros(merchantNetMicros),
            note: canMerchants
              ? t("{{merchants}} 家商户 · {{listings}} 个报价", {
                  merchants: approvedMerchants.length,
                  listings: activeListings.length,
                })
              : t("{{listings}} 个报价", { listings: activeListings.length }),
          },
          {
            label: t("调用次数"),
            value: totalRequests.toLocaleString("en-US"),
            note: t("{{tokens}} Token · 缓存命中 {{rate}}", {
              tokens: formatTokens(totalTokens),
              rate: cacheHitRate,
            }),
          },
        ]}
      />

      {/* 中部：24h 趋势图 + 待办审核队列 */}
        {/* 左侧 7 列：24h 趋势与分账校验 */}
        <div className="flex flex-col justify-between rounded-2xl border bg-card p-5 shadow-2xs">
          <div>
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-sm font-semibold">{rangeMeta.chartTitle}</h2>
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
                  {t("金额")}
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
                  {t("调用量")}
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
                {t("这段时间还没有调用")}
              </p>
            )}
          </div>

        </div>

      {/* 底部：标准模型供给与最低倍率实时看板 */}
      <div className="rounded-2xl border bg-card shadow-2xs">
        <div className="flex flex-col justify-between gap-2 border-b px-5 py-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-sm font-semibold">{t("模型供给")}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("今日调用最多的 {{count}} 个模型", { count: topModels.length })}
            </p>
          </div>
          {canModels && (
            <Link
              to="/console/admin/models"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              {t("管理全部模型")}
              <ArrowRightIcon className="size-3.5" />
            </Link>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b bg-muted/40 text-muted-foreground">
                <th className="px-5 py-3 font-medium">{t("模型")}</th>
                <th className="px-4 py-3 font-medium">{t("输入 / 输出 (/1M)")}</th>
                <th className="px-4 py-3 font-medium">{t("缓存读 / 写 (/1M)")}</th>
                <th className="px-4 py-3 font-medium">{t("长上下文 (/1M)")}</th>
                <th className="px-4 py-3 font-medium">{t("在售商户")}</th>
                <th className="px-4 py-3 font-medium">{t("最低价")}</th>
                <th className="px-5 py-3 text-right font-medium">{t("今日请求")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {topModels.map(
                ({ model, offerCount, minMultiplierBps, minImageMicros, requests, timePrice }) => {
                  const lowestInputMicros =
                    minMultiplierBps !== null
                      ? Math.round((model.input_price_micros * minMultiplierBps) / 10_000)
                      : null
                  return (
                    <tr key={model.id} className="transition-colors hover:bg-muted/30">
                      <td className="px-5 py-3.5">
                        <div className="font-medium text-foreground">{model.display_name}</div>
                        <div className="mt-0.5 font-mono text-[12px] text-muted-foreground">
                          {model.id}
                        </div>
                      </td>
                      <td className="px-4 py-3.5 font-mono whitespace-nowrap">
                        {model.is_image ? (
                          <span className="text-muted-foreground">{t("商户定价（每张）")}</span>
                        ) : (
                          <>
                            {formatUnitPrice(model.input_price_micros)}
                            <span className="mx-1 text-muted-foreground">/</span>
                            {formatUnitPrice(model.output_price_micros)}
                          </>
                        )}
                        {timePrice && (
                          <div className="mt-0.5 text-[12px] text-success">
                            {t("分时 {{multiplier}}", {
                              multiplier: formatMultiplierFromBps(timePrice.input_multiplier_bps),
                            })}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-mono whitespace-nowrap">
                        {optionalPrice(model.cache_read_price_micros)}
                        <span className="mx-1 text-muted-foreground">/</span>
                        {optionalPrice(model.cache_write_5m_price_micros)}
                        {model.cache_write_1h_price_micros !== null && (
                          <div className="mt-0.5 text-[12px] text-muted-foreground">
                            {t("1 小时写 {{price}}", {
                              price: formatUnitPrice(model.cache_write_1h_price_micros),
                            })}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-mono whitespace-nowrap">
                        {model.long_context_enabled && model.long_context_threshold ? (
                          <>
                            {scaledPrice(
                              model.input_price_micros,
                              model.long_context_input_multiplier_bps,
                            )}
                            <span className="mx-1 text-muted-foreground">/</span>
                            {scaledPrice(
                              model.output_price_micros,
                              model.long_context_output_multiplier_bps,
                            )}
                            <div className="mt-0.5 text-[12px] text-muted-foreground">
                              {t("超过 {{tokens}} 起", {
                                tokens: formatTokens(model.long_context_threshold),
                              })}
                            </div>
                          </>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-mono whitespace-nowrap">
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
                      <td className="px-5 py-3.5 text-right font-mono font-medium text-foreground">
                        {requests.toLocaleString("en-US")}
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
