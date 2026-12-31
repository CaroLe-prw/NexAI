import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckIcon,
  ClockIcon,
  CoinsIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  Loader2Icon,
  PercentIcon,
  RefreshCwIcon,
  SearchIcon,
  StoreIcon,
  UserIcon,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { ImageUsageText } from "@/components/image-usage"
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
import {
  getAdminUsageSummary,
  listAdminUsageLogs,
  type AdminUsageLog,
  type AdminUsageQuery,
  type AdminUsageStatus,
  type AdminUsageSummary,
} from "@/lib/admin-usage"
import { errorMessage } from "@/lib/api"
import { listBaseModels } from "@/lib/base-models"
import { csvCell } from "@/lib/csv"
import {
  formatDurationMs,
  formatMultiplierFromBps,
  formatTokens,
  formatUsdFromMicros,
} from "@/lib/format"
import { canAdmin } from "@/lib/admin-access"
import { t } from "@/lib/i18n"
import { listMerchants } from "@/lib/merchants"
import { localizeCallError } from "@/lib/server-text"
import { listAdminChannels } from "@/lib/supervision"
import {
  configuredProtocols,
  PROTOCOLS,
  formatMicroUsdSmart,
  formatTimestampSeconds,
  protocolLabel,
  statusBadgeVariant,
  totalInputTokens,
  type UsageProtocol,
  type UsageRange,
} from "@/lib/usage"
import { isAbortError, useDebounced, usePagedList, type PageRequest } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useAuth } from "@/providers/auth-context"
import { useToast } from "@/providers/toast-context"

import { AdminLogDetailDialog } from "./logs-detail-dialog"

const EXPORT_PAGE_SIZE = 100
const EXPORT_MAX_ROWS = 5000

export function AdminLogsPage() {
  const { toast } = useToast()
  const canReadChannels = canAdmin(useAuth().user, "merchants")

  const [search, setSearch] = useState("")
  const [userEmail, setUserEmail] = useState("")
  const [timeRange, setTimeRange] = useState<UsageRange>("all")
  const [merchantFilter, setMerchantFilter] = useState("all")
  const [modelFilter, setModelFilter] = useState("all")
  const [protocolFilter, setProtocolFilter] = useState<"all" | UsageProtocol>("all")
  const [statusGroup, setStatusGroup] = useState<AdminUsageStatus>("all")
  const debouncedSearch = useDebounced(search, 300)
  const debouncedEmail = useDebounced(userEmail, 400)

  const [detailLog, setDetailLog] = useState<AdminUsageLog | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [merchantOptions, setMerchantOptions] = useState<[string, string][]>([])
  const [modelOptions, setModelOptions] = useState<string[]>([])
  const [protocolOptions, setProtocolOptions] = useState<UsageProtocol[]>([])
  const [summary, setSummary] = useState<AdminUsageSummary | null>(null)
  const [exporting, setExporting] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)

  const query = useMemo<AdminUsageQuery>(
    () => ({
      range: timeRange,
      status: statusGroup,
      user_email: debouncedEmail,
      merchant_id: merchantFilter,
      model: modelFilter,
      protocol: protocolFilter,
      q: debouncedSearch,
    }),
    [
      timeRange,
      statusGroup,
      debouncedEmail,
      merchantFilter,
      modelFilter,
      protocolFilter,
      debouncedSearch,
    ],
  )

  const loadLogs = useCallback(
    (request: PageRequest, signal?: AbortSignal) =>
      listAdminUsageLogs({ ...query, ...request }, signal),
    [query],
  )
  const logs = usePagedList(loadLogs, true, t("全局调用日志加载失败"))

  useEffect(() => {
    const controller = new AbortController()
    getAdminUsageSummary(query, controller.signal)
      .then(setSummary)
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        setSummary(null)
        toast.error(errorMessage(error), t("统计数据加载失败"))
      })
    return () => controller.abort()
  }, [query, refreshToken, toast])

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      listMerchants(controller.signal),
      listBaseModels(controller.signal),
      canReadChannels ? listAdminChannels(controller.signal) : null,
    ])
      .then(([merchants, models, channels]) => {
        setMerchantOptions(
          (merchants?.items ?? [])
            .filter((m) => m.status === "approved" || m.status === "suspended")
            .map((m) => [m.id, m.slug ? `${m.name} (${m.slug})` : m.name]),
        )
        setModelOptions((models?.items ?? []).map((m) => m.id).sort())
        setProtocolOptions(
          channels
            ? configuredProtocols((channels.items ?? []).map((c) => c.protocol))
            : [...PROTOCOLS],
        )
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        toast.error(errorMessage(error), t("筛选项加载失败"))
      })
    return () => controller.abort()
  }, [toast, canReadChannels])

  const gmvMicros = summary?.cost_micros ?? 0
  const merchantMicros = summary?.merchant_earning_micros ?? 0
  const platformFeeMicros = summary?.platform_fee_micros ?? 0
  const metrics = {
    total: summary?.total ?? 0,
    errorCount: summary?.error_count ?? 0,
    successRate: summary && summary.total > 0 ? (summary.ok_count / summary.total) * 100 : null,
    gmvMicros,
    merchantMicros,
    platformFeeMicros,
    merchantSharePct: gmvMicros > 0 ? (merchantMicros / gmvMicros) * 100 : null,
    effectiveFeePct: gmvMicros > 0 ? (platformFeeMicros / gmvMicros) * 100 : null,
    unbalancedCount: summary?.unbalanced_count ?? 0,
    avgTtftMs: summary?.avg_ttft_ms ?? null,
    avgLatencyMs: summary?.avg_latency_ms ?? null,
  }

  async function handleCopyReqId(requestId: string) {
    try {
      await navigator.clipboard.writeText(requestId)
      setCopiedId(requestId)
      toast.success(t("已复制 {{requestId}}", { requestId }))
      window.setTimeout(() => setCopiedId((prev) => (prev === requestId ? null : prev)), 1500)
    } catch {
      toast.error(t("复制失败，请手动选中复制"))
    }
  }

  async function fetchAllForExport(): Promise<AdminUsageLog[]> {
    const rows: AdminUsageLog[] = []
    let cursor: string | null = null
    do {
      const page = await listAdminUsageLogs({ ...query, cursor, limit: EXPORT_PAGE_SIZE })
      rows.push(...page.items)
      cursor = page.next_cursor
    } while (cursor && rows.length < EXPORT_MAX_ROWS)
    return rows.slice(0, EXPORT_MAX_ROWS)
  }

  async function handleExportCsv() {
    if (exporting) return
    if (logs.total === 0) {
      toast.error(t("当前筛选条件下没有可导出的日志"))
      return
    }
    setExporting(true)
    let exportRows: AdminUsageLog[]
    try {
      exportRows = await fetchAllForExport()
    } catch (error) {
      toast.error(errorMessage(error), t("导出失败"))
      return
    } finally {
      setExporting(false)
    }
    const headers = [
      "request_id",
      "created_at",
      "user_email",
      "merchant",
      "base_model_id",
      "protocol",
      "stream",
      "prompt_tokens",
      "cache_read_tokens",
      "cache_write_5m_tokens",
      "cache_write_1h_tokens",
      "completion_tokens",
      "image_count",
      "image_size",
      "multiplier",
      "cost_micros",
      "merchant_earning_micros",
      "platform_fee_micros",
      "status_code",
      "ttft_ms",
      "latency_ms",
      "client_ip",
      "error_message",
    ]
    const rows = exportRows.map((l) =>
      [
        l.request_id,
        formatTimestampSeconds(l.created_at_ms),
        l.user_email,
        l.merchant_slug ? `${l.merchant_name ?? ""}(${l.merchant_slug})` : l.merchant_name,
        l.base_model_id,
        l.protocol,
        l.stream,
        l.prompt_tokens,
        l.cache_read_tokens,
        l.cache_write_5m_tokens,
        l.cache_write_1h_tokens,
        l.completion_tokens,
        l.image_count,
        l.image_size,
        formatMultiplierFromBps(l.multiplier_bps),
        l.cost_micros,
        l.merchant_earning_micros,
        l.platform_fee_micros,
        l.status_code,
        l.ttft_ms,
        l.latency_ms,
        l.client_ip,
        l.error_message,
      ]
        .map(csvCell)
        .join(","),
    )
    const csv = `\uFEFF${headers.join(",")}\n${rows.join("\n")}`
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `gollm-global-usage-logs-${exportRows.length}.csv`
    link.click()
    URL.revokeObjectURL(url)
    toast.success(
      logs.total > exportRows.length
        ? t("已导出最近 {{count}} 条（共 {{total}} 条，单次最多导出 {{EXPORT_MAX_ROWS}} 条）", { count: exportRows.length, total: logs.total, EXPORT_MAX_ROWS })
        : t("已导出 {{count}} 条全局调用与分账日志 CSV", { count: exportRows.length }),
    )
  }

  function handleClearFilters() {
    setSearch("")
    setTimeRange("all")
    setUserEmail("")
    setMerchantFilter("all")
    setModelFilter("all")
    setProtocolFilter("all")
    setStatusGroup("all")
  }

  function handleRefresh() {
    logs.reload()
    setRefreshToken((n) => n + 1)
  }

  const hasFilters =
    search.trim() !== "" ||
    timeRange !== "all" ||
    userEmail.trim() !== "" ||
    merchantFilter !== "all" ||
    modelFilter !== "all" ||
    protocolFilter !== "all" ||
    statusGroup !== "all"

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("全局调用日志与分账追踪")}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("按全局唯一 request_id 检索任意网关请求，拆解五类 Token 计费算式并实时核对开发者实付、商户净收益与平台抽成三方分账")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={exporting}
            onClick={() => void handleExportCsv()}
          >
            {exporting ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
            {t("导出 CSV")}
          </Button>
          <Button size="sm" variant="outline" onClick={handleRefresh}>
            <RefreshCwIcon />
            {t("刷新")}
          </Button>
        </div>
      </div>

      {/* 四张三方分账与延迟 KPI 卡 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("开发者实付 GMV")}</span>
            <CoinsIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(metrics.gmvMicros, metrics.gmvMicros < 10_000 ? 4 : 2)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] text-muted-foreground">
            <span>{t("共 {{total}} 条请求", { total: metrics.total })}</span>
            <span className="font-mono text-foreground">
              {t("成功率")}{" "}{metrics.successRate !== null ? `${metrics.successRate.toFixed(1)}%` : "—"}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("商户净收益分成")}</span>
            <StoreIcon className="size-4 text-success" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-success">
            {formatUsdFromMicros(metrics.merchantMicros, metrics.merchantMicros < 10_000 ? 4 : 2)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] text-muted-foreground">
            <span>{t("占实付比例")}</span>
            <span className="font-mono text-success">
              {metrics.merchantSharePct !== null ? `${metrics.merchantSharePct.toFixed(2)}%` : "—"}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("平台抽成收入")}</span>
            <PercentIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-primary">
            {formatUsdFromMicros(
              metrics.platformFeeMicros,
              metrics.platformFeeMicros < 10_000 ? 4 : 2,
            )}
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px]">
            <span className="font-mono text-muted-foreground">
              {t("综合抽成")}{" "}{metrics.effectiveFeePct !== null ? `${metrics.effectiveFeePct.toFixed(2)}%` : "—"}
            </span>
            <span
              className={cn(
                "font-medium",
                metrics.unbalancedCount === 0 ? "text-success" : "text-destructive",
              )}
            >
              {metrics.total === 0
                ? "—"
                : metrics.unbalancedCount === 0
                  ? t("三方恒等 ✓")
                  : t("{{unbalancedCount}} 条分账不平", { unbalancedCount: metrics.unbalancedCount })}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("全局延迟与异常")}</span>
            <ClockIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">
              {formatDurationMs(metrics.avgTtftMs)}
            </span>
            <span className="text-xs text-muted-foreground">TTFT</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px]">
            <span className="font-mono text-muted-foreground">
              {t("总耗时 {{durationMs}}", { durationMs: formatDurationMs(metrics.avgLatencyMs) })}
            </span>
            {metrics.errorCount > 0 ? (
              <button
                type="button"
                onClick={() => setStatusGroup(statusGroup === "error" ? "all" : "error")}
                className="inline-flex cursor-pointer items-center gap-1 font-medium text-destructive hover:underline"
              >
                <AlertTriangleIcon className="size-3" />
                {t("{{errorCount}} 条异常", { errorCount: metrics.errorCount })}
              </button>
            ) : (
              <span className="text-success">{t("全部正常")}</span>
            )}
          </div>
        </div>
      </div>

      {/* 多维联合检索栏 */}
      <div className="space-y-3 rounded-2xl border bg-card p-3.5 shadow-2xs">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1 lg:max-w-md">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("按 request_id、用户邮箱、商户、模型、IP 或错误信息检索...")}
              className="h-9 pl-8 font-mono text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  ["24h", t("24 小时")],
                  ["7d", t("近 7 天")],
                  ["30d", t("近 30 天")],
                  ["all", t("全部")],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTimeRange(key)}
                  className={cn(
                    "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                    timeRange === key
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  ["all", t("全部状态")],
                  ["2xx", "2xx"],
                  ["4xx", "4xx"],
                  ["5xx", "5xx"],
                  ["error", t("全部异常")],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusGroup(key)}
                  className={cn(
                    "cursor-pointer rounded-lg px-2.5 py-1 font-mono text-xs font-medium transition-colors",
                    statusGroup === key
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <UserIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                aria-label={t("按调用用户邮箱精确筛选")}
                value={userEmail}
                maxLength={254}
                onChange={(e) => setUserEmail(e.target.value)}
                placeholder={t("调用用户完整邮箱")}
                className="h-8 w-56 rounded-lg pl-7 font-mono text-xs"
              />
            </div>

            <Select
              value={merchantFilter}
              onValueChange={(next) => {
                if (next) setMerchantFilter(next)
              }}
            >
              <SelectTrigger
                aria-label={t("按承接商户筛选")}
                className="h-8 w-auto min-w-32 rounded-lg px-2.5 text-xs"
              >
                <SelectValue>
                  {(val: string | null) =>
                    val === "all" || !val
                      ? t("全部承接商户")
                      : (merchantOptions.find(([id]) => id === val)?.[1] ?? val)
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("全部承接商户")}</SelectItem>
                {merchantOptions.map(([id, label]) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={modelFilter}
              onValueChange={(next) => {
                if (next) setModelFilter(next)
              }}
            >
              <SelectTrigger
                aria-label={t("按标准模型筛选")}
                className="h-8 w-auto min-w-32 rounded-lg px-2.5 font-mono text-xs"
              >
                <SelectValue>
                  {(val: string | null) => (val === "all" || !val ? t("全部标准模型") : val)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("全部标准模型")}</SelectItem>
                {modelOptions.map((id) => (
                  <SelectItem key={id} value={id} className="font-mono">
                    {id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {protocolOptions.length > 0 && (
              <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
                {(["all", ...protocolOptions] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setProtocolFilter(key)}
                    className={cn(
                      "cursor-pointer rounded-lg px-2 py-0.5 text-[12px] font-medium transition-colors",
                      protocolFilter === key
                        ? "bg-card text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {key === "all" ? t("全部协议") : protocolLabel(key)}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
            <span>{t("命中 {{total}} 条", { total: logs.total })}</span>
            {hasFilters && (
              <Button size="xs" variant="ghost" onClick={handleClearFilters}>
                {t("清空筛选")}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* 全局日志与三方分账表格 */}
      {logs.error && logs.items.length > 0 && !logs.loading && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-2.5 text-xs text-destructive">
          <span>{t("{{error}}，下方仍是上一次的查询结果", { error: logs.error })}</span>
          <Button size="xs" variant="outline" onClick={handleRefresh}>
            {t("重试")}
          </Button>
        </div>
      )}
      {logs.loading && logs.items.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-xs text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
          {t("正在加载全局调用日志...")}
        </div>
      ) : logs.error && logs.items.length === 0 ? (
        <div className="rounded-2xl border border-destructive/30 bg-card p-10 text-center">
          <div className="text-sm font-semibold text-destructive">{logs.error}</div>
          <Button size="xs" variant="outline" className="mt-3" onClick={handleRefresh}>
            <RefreshCwIcon />
            {t("重试")}
          </Button>
        </div>
      ) : logs.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
          <ActivityIcon className="mx-auto size-7 text-muted-foreground/60" />
          <div className="mt-3 text-sm font-semibold">
            {hasFilters ? t("没有匹配当前筛选条件的全局调用日志") : t("暂无调用日志")}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {hasFilters
              ? t("可调整用户、商户、模型、协议或状态码筛选条件重新检索，用户邮箱需填写完整。")
              : t("网关产生调用后，每次请求的 Token 消耗与三方分账会显示在这里。")}
          </p>
          {hasFilters && (
            <Button className="mt-4" size="sm" variant="outline" onClick={handleClearFilters}>
              {t("清空筛选条件")}
            </Button>
          )}
        </div>
      ) : (
        <div
          className={cn(
            "overflow-hidden rounded-2xl border bg-card shadow-2xs",
            logs.loading && "opacity-60",
          )}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">{t("request_id / 时间")}</th>
                  <th className="px-4 py-3 font-medium">{t("调用用户 / 承接商户")}</th>
                  <th className="px-4 py-3 font-medium">{t("模型与协议")}</th>
                  <th className="px-4 py-3 font-medium">{t("五类 Token")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("三方分账（实付 = 商户 + 平台）")}</th>
                  <th className="px-4 py-3 font-medium">{t("状态与延迟")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("操作")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {logs.items.map((l) => {
                  const isError = l.status_code >= 400
                  const cacheWrite = l.cache_write_5m_tokens + l.cache_write_1h_tokens

                  return (
                    <tr
                      key={l.id}
                      className={cn(
                        "transition-colors hover:bg-muted/25",
                        isError && "bg-destructive/[0.025]",
                      )}
                    >
                      {/* request_id */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setDetailLog(l)}
                            className="cursor-pointer font-mono font-semibold text-foreground hover:text-primary hover:underline"
                          >
                            {l.request_id}
                          </button>
                          <button
                            type="button"
                            title={t("复制 request_id")}
                            onClick={() => void handleCopyReqId(l.request_id)}
                            className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            {copiedId === l.request_id ? (
                              <CheckIcon className="size-3 text-success" />
                            ) : (
                              <CopyIcon className="size-3" />
                            )}
                          </button>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {formatTimestampSeconds(l.created_at_ms)}
                        </div>
                        {l.client_ip && (
                          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground/80">
                            IP {l.client_ip}
                          </div>
                        )}
                      </td>

                      {/* 用户与商户 */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="font-mono text-xs font-medium text-foreground">
                          {l.user_email}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[12px] text-muted-foreground">
                          <StoreIcon className="size-3 shrink-0" />
                          <span>
                            {l.merchant_name ?? "—"}
                            {l.merchant_slug ? ` (${l.merchant_slug})` : ""}
                          </span>
                          <span className="rounded border bg-background px-1 py-0.2 font-mono text-[11px] text-foreground">
                            {formatMultiplierFromBps(l.multiplier_bps)}
                          </span>
                        </div>
                      </td>

                      {/* 模型与协议 */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <ProviderIcon provider={l.vendor ?? ""} className="size-3.5 shrink-0" />
                          <span className="font-mono font-semibold text-foreground">
                            {l.base_model_id}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px]">
                          <span className="rounded border bg-background px-1.5 py-0.2 text-muted-foreground">
                            {protocolLabel(l.protocol)}
                          </span>
                          <span className="rounded border bg-background px-1.5 py-0.2 font-mono text-muted-foreground">
                            {l.stream ? "SSE" : "Sync"}
                          </span>
                          {l.long_context && (
                            <span className="rounded bg-warning/15 px-1.5 py-0.2 font-medium text-warning">
                              {t("长上下文")}
                            </span>
                          )}
                          {l.time_price_name && (
                            <span className="rounded bg-success/12 px-1.5 py-0.2 font-medium text-success">
                              {t("分时")}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 五类 Token */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        {l.image_count ? (
                          <ImageUsageText log={l} />
                        ) : isError && totalInputTokens(l) === 0 ? (
                          <span className="text-[12px] text-muted-foreground">{t("无 Token 消耗")}</span>
                        ) : (
                          <div className="space-y-1 font-mono text-[12px]">
                            <div>
                              {t("入 {{tokens}} / 出 {{tokens2}}", { tokens: formatTokens(l.prompt_tokens), tokens2: formatTokens(l.completion_tokens) })}
                            </div>
                            <div className="flex flex-wrap gap-1 text-[11px]">
                              {l.cache_read_tokens > 0 && (
                                <span className="rounded bg-success/12 px-1.5 py-0.2 text-success">
                                  {t("读 {{tokens}}", { tokens: formatTokens(l.cache_read_tokens) })}
                                </span>
                              )}
                              {cacheWrite > 0 && (
                                <span className="rounded bg-muted px-1.5 py-0.2 text-muted-foreground">
                                  {t("写 {{tokens}}", { tokens: formatTokens(cacheWrite) })}
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* 三方分账 */}
                      <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                        <div className="font-mono text-sm font-semibold text-foreground">
                          {formatMicroUsdSmart(l.cost_micros)}
                        </div>
                        {!isError && (
                          <div className="mt-0.5 flex items-center justify-end gap-1.5 font-mono text-[11px]">
                            <span className="text-success">
                              {t("商户 {{microUsdSmart}}", { microUsdSmart: formatMicroUsdSmart(l.merchant_earning_micros) })}
                            </span>
                            <span className="text-muted-foreground">+</span>
                            <span className="text-primary">
                              {t("平台 {{microUsdSmart}}", { microUsdSmart: formatMicroUsdSmart(l.platform_fee_micros) })}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* 状态与延迟 */}
                      <td className="max-w-[220px] px-4 py-3.5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
                          <Badge variant={statusBadgeVariant(l.status_code)} className="font-mono">
                            {l.status_code}
                          </Badge>
                          <span className="font-mono text-[12px] text-foreground">
                            TTFT {formatDurationMs(l.ttft_ms)}
                          </span>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {t("总 {{durationMs}}", { durationMs: formatDurationMs(l.latency_ms) })}
                          </span>
                        </div>
                        {l.error_message && (
                          <p
                            title={localizeCallError(l.error_message)}
                            className="mt-1 truncate text-[12px] text-destructive"
                          >
                            {localizeCallError(l.error_message)}
                          </p>
                        )}
                      </td>

                      {/* 操作 */}
                      <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                        <Button size="xs" variant="outline" onClick={() => setDetailLog(l)}>
                          <EyeIcon />
                          {t("分账详情")}
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pagination list={logs} />
        </div>
      )}

      <AdminLogDetailDialog
        log={detailLog}
        open={detailLog !== null}
        onOpenChange={(open) => {
          if (!open) setDetailLog(null)
        }}
      />
    </div>
  )
}
