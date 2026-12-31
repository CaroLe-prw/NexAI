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
  RefreshCwIcon,
  SearchIcon,
  SparklesIcon,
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
  formatDurationMs,
  formatMultiplierFromBps,
  formatTokens,
  formatUsdFromMicros,
} from "@/lib/format"
import { errorMessage } from "@/lib/api"
import { listApiKeys, listModelOptions } from "@/lib/api-keys"
import { csvCell } from "@/lib/csv"
import { t } from "@/lib/i18n"
import { localizeCallError } from "@/lib/server-text"
import {
  cacheHitRatePct,
  formatMicroUsdSmart,
  formatTimestampSeconds,
  getUsageSummary,
  listUsageLogs,
  listUsageProtocols,
  protocolLabel,
  statusBadgeVariant,
  totalInputTokens,
  type UsageLog,
  type UsageProtocol,
  type UsageQuery,
  type UsageRange,
  type UsageStatusFilter,
  type UsageSummary,
} from "@/lib/usage"
import { isAbortError, useDebounced, usePagedList, type PageRequest } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { UsageLogDetailDialog } from "./usage-detail-dialog"

const EXPORT_PAGE_SIZE = 100
const EXPORT_MAX_ROWS = 5000

export function UsagePage() {
  const { toast } = useToast()

  const [search, setSearch] = useState("")
  const [timeRange, setTimeRange] = useState<UsageRange>("all")
  const [apiKeyFilter, setApiKeyFilter] = useState<string>("all")
  const [modelFilter, setModelFilter] = useState<string>("all")
  const [protocolFilter, setProtocolFilter] = useState<"all" | UsageProtocol>("all")
  const [statusFilter, setStatusFilter] = useState<UsageStatusFilter>("all")
  const debouncedSearch = useDebounced(search, 300)

  const [detailLog, setDetailLog] = useState<UsageLog | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [apiKeyOptions, setApiKeyOptions] = useState<[string, string][]>([])
  const [modelOptions, setModelOptions] = useState<string[]>([])
  const [protocolOptions, setProtocolOptions] = useState<UsageProtocol[]>([])
  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const [exporting, setExporting] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)

  const query = useMemo<UsageQuery>(
    () => ({
      range: timeRange,
      status: statusFilter,
      api_key_id: apiKeyFilter,
      model: modelFilter,
      protocol: protocolFilter,
      q: debouncedSearch,
    }),
    [timeRange, statusFilter, apiKeyFilter, modelFilter, protocolFilter, debouncedSearch],
  )

  const loadLogs = useCallback(
    (request: PageRequest, signal?: AbortSignal) =>
      listUsageLogs({ ...query, ...request }, signal),
    [query],
  )
  const logs = usePagedList(loadLogs, true, t("调用明细加载失败"))

  useEffect(() => {
    const controller = new AbortController()
    getUsageSummary(query, controller.signal)
      .then(setSummary)
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        setSummary(null)
      })
    return () => controller.abort()
  }, [query, refreshToken])

  useEffect(() => {
    const controller = new AbortController()
    listApiKeys(controller.signal)
      .then((keys) => {
        setApiKeyOptions(keys.map((k) => [k.id, k.name]))
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        toast.error(errorMessage(error), t("API Key 筛选项加载失败"))
      })
    listModelOptions(controller.signal)
      .then((models) => {
        setModelOptions(models.map((m) => m.id).sort())
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        toast.error(errorMessage(error), t("模型筛选项加载失败"))
      })
    return () => controller.abort()
  }, [toast])

  useEffect(() => {
    const controller = new AbortController()
    listUsageProtocols(controller.signal)
      .then(setProtocolOptions)
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        toast.error(errorMessage(error), t("协议筛选项加载失败"))
      })
    return () => controller.abort()
  }, [toast])

  const metrics = {
    total: summary?.total ?? 0,
    errorCount: summary?.error_count ?? 0,
    successRatePct:
      summary && summary.total > 0 ? (summary.ok_count / summary.total) * 100 : null,
    totalCostMicros: summary?.cost_micros ?? 0,
    totalSavedMicros: summary?.cache_saved_micros ?? 0,
    totalIn: summary?.input_tokens ?? 0,
    totalOut: summary?.output_tokens ?? 0,
    totalCacheRead: summary?.cache_read_tokens ?? 0,
    cacheRatePct:
      summary && summary.input_tokens > 0
        ? (summary.cache_read_tokens / summary.input_tokens) * 100
        : null,
    avgTtftMs: summary?.avg_ttft_ms ?? null,
    avgLatencyMs: summary?.avg_latency_ms ?? null,
  }

  async function handleCopyRequestId(requestId: string) {
    try {
      await navigator.clipboard.writeText(requestId)
      setCopiedId(requestId)
      toast.success(t("已复制请求 ID {{requestId}}", { requestId }))
      window.setTimeout(() => setCopiedId((prev) => (prev === requestId ? null : prev)), 1500)
    } catch {
      toast.error(t("复制失败，请手动选中复制"))
    }
  }

  async function fetchAllForExport(): Promise<UsageLog[]> {
    const base = query
    const rows: UsageLog[] = []
    let cursor: string | null = null
    do {
      const page = await listUsageLogs({ ...base, cursor, limit: EXPORT_PAGE_SIZE })
      rows.push(...page.items)
      cursor = page.next_cursor
    } while (cursor && rows.length < EXPORT_MAX_ROWS)
    return rows.slice(0, EXPORT_MAX_ROWS)
  }

  async function handleExportCsv() {
    if (exporting) return
    if (logs.total === 0) {
      toast.error(t("当前筛选条件下没有可导出的调用记录"))
      return
    }
    setExporting(true)
    let exportRows: UsageLog[]
    try {
      exportRows = await fetchAllForExport()
    } catch (error) {
      toast.error(errorMessage(error), t("导出失败"))
      setExporting(false)
      return
    }
    setExporting(false)
    const headers = [
      "request_id",
      "created_at",
      "api_key_name",
      "base_model_id",
      "protocol",
      "stream",
      "merchant",
      "multiplier",
      "prompt_tokens",
      "cache_read_tokens",
      "cache_write_5m_tokens",
      "cache_write_1h_tokens",
      "completion_tokens",
      "image_count",
      "image_size",
      "cost_micros",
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
        l.api_key_name,
        l.base_model_id,
        l.protocol,
        l.stream,
        l.merchant_slug,
        formatMultiplierFromBps(l.multiplier_bps),
        l.prompt_tokens,
        l.cache_read_tokens,
        l.cache_write_5m_tokens,
        l.cache_write_1h_tokens,
        l.completion_tokens,
        l.image_count,
        l.image_size,
        l.cost_micros,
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
    link.download = `gollm-usage-logs-${exportRows.length}.csv`
    link.click()
    URL.revokeObjectURL(url)
    toast.success(
      logs.total > exportRows.length
        ? t("已导出最近 {{count}} 条（共 {{total}} 条，单次最多导出 {{EXPORT_MAX_ROWS}} 条）", { count: exportRows.length, total: logs.total, EXPORT_MAX_ROWS })
        : t("已导出当前筛选的 {{count}} 条调用明细 CSV", { count: exportRows.length }),
    )
  }

  function handleRefresh() {
    logs.reload()
    setRefreshToken((n) => n + 1)
  }

  function handleResetFilters() {
    setSearch("")
    setTimeRange("all")
    setApiKeyFilter("all")
    setModelFilter("all")
    setProtocolFilter("all")
    setStatusFilter("all")
  }

  const hasActiveFilters =
    search.trim() !== "" ||
    timeRange !== "all" ||
    apiKeyFilter !== "all" ||
    modelFilter !== "all" ||
    protocolFilter !== "all" ||
    statusFilter !== "all"

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("我的调用明细")}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("按 API Key、模型与时间范围查阅个人调用日志，核对五类 Token 消耗、缓存命中节省金额、命中倍率快照与响应延迟")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={exporting} onClick={() => void handleExportCsv()}>
            {exporting ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
            {t("导出 CSV")}
          </Button>
          <Button size="sm" variant="outline" onClick={handleRefresh}>
            <RefreshCwIcon />
            {t("刷新")}
          </Button>
        </div>
      </div>

      {/* 四张联动统计卡片 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("区间实付消费")}</span>
            <CoinsIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(metrics.totalCostMicros, metrics.totalCostMicros < 10_000 ? 4 : 2)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] text-muted-foreground">
            <span>{t("共 {{total}} 次调用", { total: metrics.total })}</span>
            <span className="font-mono text-foreground">
              {t("成功率")}{" "}{metrics.successRatePct !== null ? `${metrics.successRatePct.toFixed(1)}%` : "—"}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("缓存命中节省")}</span>
            <SparklesIcon className="size-4 text-success" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-success">
            {formatUsdFromMicros(metrics.totalSavedMicros, metrics.totalSavedMicros < 10_000 ? 4 : 2)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] text-muted-foreground">
            <span>{t("缓存读 {{tokens}}", { tokens: formatTokens(metrics.totalCacheRead) })}</span>
            <span className="font-mono text-success">
              {t("命中率")}{" "}{metrics.cacheRatePct !== null ? `${metrics.cacheRatePct.toFixed(1)}%` : "—"}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("Token 总消耗")}</span>
            <ActivityIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatTokens(metrics.totalIn + metrics.totalOut)}
          </div>
          <div className="mt-2 flex items-center justify-between font-mono text-[12px] text-muted-foreground">
            <span>{t("输入 {{tokens}}", { tokens: formatTokens(metrics.totalIn) })}</span>
            <span>{t("输出 {{tokens}}", { tokens: formatTokens(metrics.totalOut) })}</span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("平均响应延迟")}</span>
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
                onClick={() => setStatusFilter(statusFilter === "error" ? "all" : "error")}
                className="inline-flex cursor-pointer items-center gap-1 font-medium text-destructive hover:underline"
              >
                <AlertTriangleIcon className="size-3" />
                {t("{{errorCount}} 条异常", { errorCount: metrics.errorCount })}
              </button>
            ) : (
              <span className="text-success">{t("无异常请求")}</span>
            )}
          </div>
        </div>
      </div>

      {/* 筛选工具栏 */}
      <div className="space-y-3 rounded-2xl border bg-card p-3.5 shadow-2xs">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1 lg:max-w-md">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("按 request_id、模型、密钥名、商户、IP 或报错关键词检索...")}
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
                  ["ok", t("成功 2xx")],
                  ["error", t("异常")],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={cn(
                    "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                    statusFilter === key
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
            <Select
              value={apiKeyFilter}
              onValueChange={(next) => {
                if (next) setApiKeyFilter(next)
              }}
            >
              <SelectTrigger
                aria-label={t("按 API Key 筛选")}
                className="h-8 w-auto min-w-32 rounded-lg px-2.5 text-xs"
              >
                <SelectValue>
                  {(val: string | null) =>
                    val === "all" || !val
                      ? t("全部 API Key")
                      : (apiKeyOptions.find(([id]) => id === val)?.[1] ?? val)
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("全部 API Key")}</SelectItem>
                {apiKeyOptions.map(([id, name]) => (
                  <SelectItem key={id} value={id}>
                    {name}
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
                aria-label={t("按模型筛选")}
                className="h-8 w-auto min-w-32 rounded-lg px-2.5 font-mono text-xs"
              >
                <SelectValue>
                  {(val: string | null) => (val === "all" || !val ? t("全部模型") : val)}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("全部模型")}</SelectItem>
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
            <span>{t("共匹配 {{total}} 条记录", { total: logs.total })}</span>
            {hasActiveFilters && (
              <Button size="xs" variant="ghost" onClick={handleResetFilters}>
                {t("清空筛选")}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* 调用明细列表 */}
      {logs.loading && logs.items.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-xs text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
          {t("正在加载调用明细...")}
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
            {hasActiveFilters ? t("没有匹配当前筛选条件的调用日志") : t("暂无调用记录")}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {hasActiveFilters
              ? t("尝试放宽时间范围、切换模型/密钥筛选，或清空搜索关键词。")
              : t("使用 API Key 调用网关后，每次请求的 Token 消耗与扣费会显示在这里。")}
          </p>
          {hasActiveFilters && (
            <Button className="mt-4" size="sm" variant="outline" onClick={handleResetFilters}>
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
                  <th className="px-4 py-3 font-medium">{t("请求 ID / 时间")}</th>
                  <th className="px-4 py-3 font-medium">{t("模型与密钥")}</th>
                  <th className="px-4 py-3 font-medium">{t("五类 Token 消耗")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("倍率与实付")}</th>
                  <th className="px-4 py-3 font-medium">{t("状态与延迟")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("操作")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {logs.items.map((log) => {
                  const isError = log.status_code >= 400
                  const hitPct = cacheHitRatePct(log)
                  const savedMicros = log.cache_saved_micros ?? 0
                  const cacheWriteTotal = log.cache_write_5m_tokens + log.cache_write_1h_tokens

                  return (
                    <tr
                      key={log.id}
                      className={cn(
                        "transition-colors hover:bg-muted/25",
                        isError && "bg-destructive/[0.025]",
                      )}
                    >
                      {/* 请求 ID / 时间 */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setDetailLog(log)}
                            className="cursor-pointer font-mono font-semibold text-foreground hover:text-primary hover:underline"
                          >
                            {log.request_id}
                          </button>
                          <button
                            type="button"
                            title={t("复制 request_id")}
                            onClick={() => void handleCopyRequestId(log.request_id)}
                            className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            {copiedId === log.request_id ? (
                              <CheckIcon className="size-3 text-success" />
                            ) : (
                              <CopyIcon className="size-3" />
                            )}
                          </button>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {formatTimestampSeconds(log.created_at_ms)}
                        </div>
                        {log.client_ip && (
                          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground/80">
                            IP {log.client_ip}
                          </div>
                        )}
                      </td>

                      {/* 模型与密钥 */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <ProviderIcon provider={log.vendor ?? ""} className="size-3.5 shrink-0" />
                          <span className="font-mono font-semibold text-foreground">
                            {log.base_model_id}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className="rounded border bg-background px-1.5 py-0.2 text-[11px] text-muted-foreground">
                            {protocolLabel(log.protocol)}
                          </span>
                          <span className="rounded border bg-background px-1.5 py-0.2 font-mono text-[11px] text-muted-foreground">
                            {log.stream ? "SSE" : "Sync"}
                          </span>
                          <span className="truncate text-[12px] text-muted-foreground">
                            {log.api_key_name ?? t("已删除的密钥")}
                          </span>
                        </div>
                      </td>

                      {/* 五类 Token 消耗 */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        {log.image_count ? (
                          <ImageUsageText log={log} />
                        ) : isError && totalInputTokens(log) === 0 ? (
                          <span className="text-[12px] text-muted-foreground">{t("未产生 Token 消耗")}</span>
                        ) : (
                          <div className="space-y-1 font-mono text-[12px]">
                            <div className="flex items-center gap-2 text-foreground">
                              <span>{t("入 {{tokens}}", { tokens: formatTokens(log.prompt_tokens) })}</span>
                              <span className="text-muted-foreground">/</span>
                              <span>{t("出 {{tokens}}", { tokens: formatTokens(log.completion_tokens) })}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              {log.cache_read_tokens > 0 && (
                                <span className="rounded bg-success/12 px-1.5 py-0.2 font-medium text-success">
                                  {t("缓存读 {{tokens}}", { tokens: formatTokens(log.cache_read_tokens) })}
                                  {hitPct !== null ? ` (${hitPct.toFixed(0)}%)` : ""}
                                </span>
                              )}
                              {cacheWriteTotal > 0 && (
                                <span className="rounded bg-muted px-1.5 py-0.2 text-muted-foreground">
                                  {t("缓存写")}{" "}
                                  {log.cache_write_5m_tokens > 0
                                    ? `5m:${formatTokens(log.cache_write_5m_tokens)}`
                                    : ""}
                                  {log.cache_write_5m_tokens > 0 && log.cache_write_1h_tokens > 0
                                    ? " "
                                    : ""}
                                  {log.cache_write_1h_tokens > 0
                                    ? `1h:${formatTokens(log.cache_write_1h_tokens)}`
                                    : ""}
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* 商户倍率与实付 */}
                      <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                        <div className="font-mono text-sm font-semibold text-foreground">
                          {formatMicroUsdSmart(log.cost_micros)}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center justify-end gap-1 text-[11px]">
                          <span className="text-muted-foreground">
                            {log.merchant_slug || "—"}
                          </span>
                          <span className="rounded border bg-background px-1 py-0.2 font-mono text-foreground">
                            {formatMultiplierFromBps(log.multiplier_bps)}
                          </span>
                          {log.long_context && (
                            <span className="rounded bg-warning/15 px-1 py-0.2 font-medium text-warning">
                              {t("长上下文")}
                            </span>
                          )}
                          {log.time_price_name && (
                            <span className="rounded bg-success/12 px-1 py-0.2 font-medium text-success">
                              {t("分时")}
                            </span>
                          )}
                        </div>
                        {savedMicros > 0 && !isError && (
                          <div className="mt-0.5 font-mono text-[11px] text-success">
                            {t("省 {{microUsdSmart}}", { microUsdSmart: formatMicroUsdSmart(savedMicros) })}
                          </div>
                        )}
                      </td>

                      {/* 状态与延迟 */}
                      <td className="max-w-[230px] px-4 py-3.5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
                          <Badge variant={statusBadgeVariant(log.status_code)} className="font-mono">
                            {log.status_code}
                          </Badge>
                          <span className="font-mono text-[12px] text-foreground">
                            TTFT {formatDurationMs(log.ttft_ms)}
                          </span>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {t("总 {{durationMs}}", { durationMs: formatDurationMs(log.latency_ms) })}
                          </span>
                        </div>
                        {log.error_message && (
                          <p
                            title={localizeCallError(log.error_message)}
                            className="mt-1 truncate text-[12px] text-destructive"
                          >
                            {localizeCallError(log.error_message)}
                          </p>
                        )}
                      </td>

                      {/* 操作 */}
                      <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                        <Button size="xs" variant="outline" onClick={() => setDetailLog(log)}>
                          <EyeIcon />
                          {t("详情")}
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

      {/* 单笔调用详情弹窗 */}
      <UsageLogDetailDialog
        log={detailLog}
        open={detailLog !== null}
        onOpenChange={(open) => {
          if (!open) setDetailLog(null)
        }}
      />
    </div>
  )
}
