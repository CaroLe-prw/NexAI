import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  CheckIcon,
  ClockIcon,
  CoinsIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  RotateCcwIcon,
  SearchIcon,
  SparklesIcon,
} from "lucide-react"
import { useMemo, useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  formatDurationMs,
  formatMultiplierFromBps,
  formatTokens,
  formatUsdFromMicros,
} from "@/lib/format"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { UsageLogDetailDialog } from "./usage-detail-dialog"
import {
  cacheHitRatePct,
  calculateLogBreakdown,
  createInitialUsageLogs,
  formatMicroUsdSmart,
  formatTimestampSeconds,
  PROTOCOL_LABELS,
  statusBadgeVariant,
  totalInputTokens,
  type UsageLogRecord,
  type UsageProtocol,
} from "./usage-mock"

type TimeRangeFilter = "today" | "7d" | "30d" | "all"
type StatusFilter = "all" | "ok" | "error"

const DAY_MS = 24 * 60 * 60 * 1000

export function UsagePage() {
  const { toast } = useToast()

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [logs, setLogs] = useState<UsageLogRecord[]>(() => createInitialUsageLogs())

  // 筛选条件
  const [search, setSearch] = useState("")
  const [timeRange, setTimeRange] = useState<TimeRangeFilter>("all")
  const [apiKeyFilter, setApiKeyFilter] = useState<string>("all")
  const [modelFilter, setModelFilter] = useState<string>("all")
  const [protocolFilter, setProtocolFilter] = useState<"all" | UsageProtocol>("all")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")

  // 交互状态
  const [detailLog, setDetailLog] = useState<UsageLogRecord | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const apiKeyOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const log of logs) map.set(log.api_key_id, log.api_key_name)
    return Array.from(map.entries())
  }, [logs])

  const modelOptions = useMemo(() => {
    return Array.from(new Set(logs.map((l) => l.base_model_id))).sort()
  }, [logs])

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase()
    const cutoff =
      timeRange === "today"
        ? nowMs - DAY_MS
        : timeRange === "7d"
          ? nowMs - 7 * DAY_MS
          : timeRange === "30d"
            ? nowMs - 30 * DAY_MS
            : null

    return logs.filter((log) => {
      if (cutoff !== null && log.created_at_ms < cutoff) return false
      if (apiKeyFilter !== "all" && log.api_key_id !== apiKeyFilter) return false
      if (modelFilter !== "all" && log.base_model_id !== modelFilter) return false
      if (protocolFilter !== "all" && log.protocol !== protocolFilter) return false
      if (statusFilter === "ok" && (log.status_code < 200 || log.status_code >= 300)) return false
      if (statusFilter === "error" && log.status_code < 400) return false
      if (!q) return true
      return (
        log.request_id.toLowerCase().includes(q) ||
        log.base_model_id.toLowerCase().includes(q) ||
        log.api_key_name.toLowerCase().includes(q) ||
        log.merchant_name.toLowerCase().includes(q) ||
        log.merchant_slug.toLowerCase().includes(q) ||
        log.client_ip.toLowerCase().includes(q) ||
        (log.error_message ?? "").toLowerCase().includes(q)
      )
    })
  }, [logs, search, timeRange, apiKeyFilter, modelFilter, protocolFilter, statusFilter, nowMs])

  // 随筛选结果实时联动的 KPI 统计
  const metrics = useMemo(() => {
    let totalCostMicros = 0
    let totalSavedMicros = 0
    let totalIn = 0
    let totalOut = 0
    let totalCacheRead = 0
    let okCount = 0
    let errorCount = 0
    let ttftSum = 0
    let ttftCount = 0
    let latencySum = 0
    let latencyCount = 0

    for (const log of filteredLogs) {
      totalCostMicros += log.cost_micros
      const isOk = log.status_code >= 200 && log.status_code < 300
      if (isOk) {
        okCount += 1
        totalSavedMicros += calculateLogBreakdown(log).cacheSavedMicros
      } else if (log.status_code >= 400) {
        errorCount += 1
      }
      totalIn += totalInputTokens(log)
      totalOut += log.completion_tokens
      totalCacheRead += log.cache_read_tokens
      if (log.ttft_ms !== null) {
        ttftSum += log.ttft_ms
        ttftCount += 1
      }
      if (log.latency_ms !== null) {
        latencySum += log.latency_ms
        latencyCount += 1
      }
    }

    const total = filteredLogs.length
    const successRatePct = total > 0 ? (okCount / total) * 100 : null
    const cacheRatePct = totalIn > 0 ? (totalCacheRead / totalIn) * 100 : null
    const avgTtftMs = ttftCount > 0 ? ttftSum / ttftCount : null
    const avgLatencyMs = latencyCount > 0 ? latencySum / latencyCount : null

    return {
      total,
      okCount,
      errorCount,
      successRatePct,
      totalCostMicros,
      totalSavedMicros,
      totalIn,
      totalOut,
      totalCacheRead,
      cacheRatePct,
      avgTtftMs,
      avgLatencyMs,
    }
  }, [filteredLogs])

  async function handleCopyRequestId(requestId: string) {
    try {
      await navigator.clipboard.writeText(requestId)
      setCopiedId(requestId)
      toast.success(`已复制请求 ID ${requestId}`)
      window.setTimeout(() => setCopiedId((prev) => (prev === requestId ? null : prev)), 1500)
    } catch {
      toast.error("复制失败，请手动选中复制")
    }
  }

  function handleExportCsv() {
    if (filteredLogs.length === 0) {
      toast.error("当前筛选条件下没有可导出的调用记录")
      return
    }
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
      "cost_micros",
      "status_code",
      "ttft_ms",
      "latency_ms",
      "client_ip",
      "error_message",
    ]
    const escape = (value: string | number | boolean | null) => {
      const str = value === null ? "" : String(value)
      return `"${str.replace(/"/g, '""')}"`
    }
    const rows = filteredLogs.map((l) =>
      [
        l.request_id,
        formatTimestampSeconds(l.created_at_ms),
        l.api_key_name,
        l.base_model_id,
        l.protocol,
        l.stream,
        l.merchant_name,
        formatMultiplierFromBps(l.multiplier_bps),
        l.prompt_tokens,
        l.cache_read_tokens,
        l.cache_write_5m_tokens,
        l.cache_write_1h_tokens,
        l.completion_tokens,
        l.cost_micros,
        l.status_code,
        l.ttft_ms,
        l.latency_ms,
        l.client_ip,
        l.error_message,
      ]
        .map(escape)
        .join(","),
    )
    const csv = `\uFEFF${headers.join(",")}\n${rows.join("\n")}`
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `nexai-usage-logs-${filteredLogs.length}.csv`
    link.click()
    URL.revokeObjectURL(url)
    toast.success(`已导出当前筛选的 ${filteredLogs.length} 条调用明细 CSV`)
  }

  function handleResetFilters() {
    setSearch("")
    setTimeRange("all")
    setApiKeyFilter("all")
    setModelFilter("all")
    setProtocolFilter("all")
    setStatusFilter("all")
  }

  function handleResetDemo() {
    const ts = Date.now()
    setNowMs(ts)
    setLogs(createInitialUsageLogs(ts))
    handleResetFilters()
    toast.success("已恢复默认调用明细演示数据")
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
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">我的调用明细</h1>
            <Badge variant="default">前端原型</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            按 API Key、模型与时间范围查阅个人调用日志，核对五类 Token 消耗、缓存命中节省金额、命中倍率快照与响应延迟
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={handleExportCsv}>
            <DownloadIcon />
            导出 CSV
          </Button>
          <Button size="sm" variant="outline" onClick={handleResetDemo}>
            <RotateCcwIcon />
            重置示例
          </Button>
        </div>
      </div>

      {/* 四张联动统计卡片 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>区间实付消费</span>
            <CoinsIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(metrics.totalCostMicros, metrics.totalCostMicros < 10_000 ? 4 : 2)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>共 {metrics.total} 次调用</span>
            <span className="font-mono text-foreground">
              成功率 {metrics.successRatePct !== null ? `${metrics.successRatePct.toFixed(1)}%` : "—"}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>缓存命中节省</span>
            <SparklesIcon className="size-4 text-success" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-success">
            {formatUsdFromMicros(metrics.totalSavedMicros, metrics.totalSavedMicros < 10_000 ? 4 : 2)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>缓存读 {formatTokens(metrics.totalCacheRead)}</span>
            <span className="font-mono text-success">
              命中率 {metrics.cacheRatePct !== null ? `${metrics.cacheRatePct.toFixed(1)}%` : "—"}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Token 总消耗</span>
            <ActivityIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatTokens(metrics.totalIn + metrics.totalOut)}
          </div>
          <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-muted-foreground">
            <span>输入 {formatTokens(metrics.totalIn)}</span>
            <span>输出 {formatTokens(metrics.totalOut)}</span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>平均响应延迟</span>
            <ClockIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">
              {formatDurationMs(metrics.avgTtftMs)}
            </span>
            <span className="text-xs text-muted-foreground">TTFT</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px]">
            <span className="font-mono text-muted-foreground">
              总耗时 {formatDurationMs(metrics.avgLatencyMs)}
            </span>
            {metrics.errorCount > 0 ? (
              <button
                type="button"
                onClick={() => setStatusFilter(statusFilter === "error" ? "all" : "error")}
                className="inline-flex cursor-pointer items-center gap-1 font-medium text-destructive hover:underline"
              >
                <AlertTriangleIcon className="size-3" />
                {metrics.errorCount} 条异常
              </button>
            ) : (
              <span className="text-success">无异常请求</span>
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
              placeholder="按 request_id、模型、密钥名、商户、IP 或报错关键词检索..."
              className="h-9 pl-8 font-mono text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  ["today", "24 小时"],
                  ["7d", "近 7 天"],
                  ["30d", "近 30 天"],
                  ["all", "全部"],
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
                  ["all", "全部状态"],
                  ["ok", "成功 2xx"],
                  ["error", "异常"],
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
            <select
              aria-label="按 API Key 筛选"
              value={apiKeyFilter}
              onChange={(e) => setApiKeyFilter(e.target.value)}
              className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none focus-visible:border-ring"
            >
              <option value="all">全部 API Key</option>
              {apiKeyOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>

            <select
              aria-label="按模型筛选"
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value)}
              className="h-8 rounded-lg border border-input bg-background px-2.5 font-mono text-xs text-foreground outline-none focus-visible:border-ring"
            >
              <option value="all">全部模型</option>
              {modelOptions.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>

            <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  ["all", "全部协议"],
                  ["anthropic", "Anthropic"],
                  ["openai", "OpenAI"],
                  ["gemini", "Gemini"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setProtocolFilter(key)}
                  className={cn(
                    "cursor-pointer rounded-lg px-2 py-0.5 text-[11px] font-medium transition-colors",
                    protocolFilter === key
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <span>共匹配 {filteredLogs.length} 条记录</span>
            {hasActiveFilters && (
              <Button size="xs" variant="ghost" onClick={handleResetFilters}>
                清空筛选
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* 调用明细列表 */}
      {filteredLogs.length === 0 ? (
        <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
          <ActivityIcon className="mx-auto size-7 text-muted-foreground/60" />
          <div className="mt-3 text-sm font-semibold">没有匹配当前筛选条件的调用日志</div>
          <p className="mt-1 text-xs text-muted-foreground">
            尝试放宽时间范围、切换模型/密钥筛选，或清空搜索关键词。
          </p>
          <Button className="mt-4" size="sm" variant="outline" onClick={handleResetFilters}>
            清空筛选条件
          </Button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">请求 ID / 时间</th>
                  <th className="px-4 py-3 font-medium">模型与密钥</th>
                  <th className="px-4 py-3 font-medium">五类 Token 消耗</th>
                  <th className="px-4 py-3 text-right font-medium">倍率与实付</th>
                  <th className="px-4 py-3 font-medium">状态与延迟</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredLogs.map((log) => {
                  const isError = log.status_code >= 400
                  const hitPct = cacheHitRatePct(log)
                  const breakdown = calculateLogBreakdown(log)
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
                            title="复制 request_id"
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
                        <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                          {formatTimestampSeconds(log.created_at_ms)}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-muted-foreground/80">
                          IP {log.client_ip}
                        </div>
                      </td>

                      {/* 模型与密钥 */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <ProviderIcon provider={log.vendor} className="size-3.5 shrink-0" />
                          <span className="font-mono font-semibold text-foreground">
                            {log.base_model_id}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <span className="rounded border bg-background px-1.5 py-0.2 text-[10px] text-muted-foreground">
                            {PROTOCOL_LABELS[log.protocol]}
                          </span>
                          <span className="rounded border bg-background px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground">
                            {log.stream ? "SSE" : "Sync"}
                          </span>
                          <span className="truncate text-[11px] text-muted-foreground">
                            {log.api_key_name}
                          </span>
                        </div>
                      </td>

                      {/* 五类 Token 消耗 */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        {isError && totalInputTokens(log) === 0 ? (
                          <span className="text-[11px] text-muted-foreground">未产生 Token 消耗</span>
                        ) : (
                          <div className="space-y-1 font-mono text-[11px]">
                            <div className="flex items-center gap-2 text-foreground">
                              <span>入 {formatTokens(log.prompt_tokens)}</span>
                              <span className="text-muted-foreground">/</span>
                              <span>出 {formatTokens(log.completion_tokens)}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                              {log.cache_read_tokens > 0 && (
                                <span className="rounded bg-success/12 px-1.5 py-0.2 font-medium text-success">
                                  缓存读 {formatTokens(log.cache_read_tokens)}
                                  {hitPct !== null ? ` (${hitPct.toFixed(0)}%)` : ""}
                                </span>
                              )}
                              {cacheWriteTotal > 0 && (
                                <span className="rounded bg-muted px-1.5 py-0.2 text-muted-foreground">
                                  缓存写{" "}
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
                        <div className="mt-0.5 flex flex-wrap items-center justify-end gap-1 text-[10px]">
                          <span className="text-muted-foreground">
                            {log.merchant_slug || log.merchant_name}
                          </span>
                          <span className="rounded border bg-background px-1 py-0.2 font-mono text-foreground">
                            {formatMultiplierFromBps(log.multiplier_bps)}
                          </span>
                          {log.long_context && (
                            <span className="rounded bg-warning/15 px-1 py-0.2 font-medium text-warning">
                              长上下文
                            </span>
                          )}
                          {log.time_price_label && (
                            <span className="rounded bg-success/12 px-1 py-0.2 font-medium text-success">
                              分时
                            </span>
                          )}
                        </div>
                        {breakdown.cacheSavedMicros > 0 && !isError && (
                          <div className="mt-0.5 font-mono text-[10px] text-success">
                            省 {formatMicroUsdSmart(breakdown.cacheSavedMicros)}
                          </div>
                        )}
                      </td>

                      {/* 状态与延迟 */}
                      <td className="max-w-[230px] px-4 py-3.5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
                          <Badge variant={statusBadgeVariant(log.status_code)} className="font-mono">
                            {log.status_code}
                          </Badge>
                          <span className="font-mono text-[11px] text-foreground">
                            TTFT {formatDurationMs(log.ttft_ms)}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            总 {formatDurationMs(log.latency_ms)}
                          </span>
                        </div>
                        {log.error_message && (
                          <p
                            title={log.error_message}
                            className="mt-1 truncate text-[11px] text-destructive"
                          >
                            {log.error_message}
                          </p>
                        )}
                      </td>

                      {/* 操作 */}
                      <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                        <Button size="xs" variant="outline" onClick={() => setDetailLog(log)}>
                          <EyeIcon />
                          详情
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 底部原型说明条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/60 px-4 py-2.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2Icon className="size-3.5 text-primary" />
          当前页面为前端 UI 原型（对应数据库表 <code className="font-mono">usage_logs</code>），点击任意记录「详情」可展开五类 Token 计费算式与报错信息。
        </span>
        <Button size="xs" variant="ghost" onClick={handleResetDemo}>
          <RotateCcwIcon />
          重置示例数据
        </Button>
      </div>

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
