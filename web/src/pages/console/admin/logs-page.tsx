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
  PercentIcon,
  RotateCcwIcon,
  SearchIcon,
  StoreIcon,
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

import { AdminLogDetailDialog } from "./logs-detail-dialog"
import {
  createInitialAdminLogs,
  formatMicroUsdPrecise,
  formatTimeSec,
  GLOBAL_PROTOCOL_LABELS,
  globalStatusBadgeVariant,
  totalInputTokensGlobal,
  type AdminUsageLogRecord,
  type GlobalUsageProtocol,
} from "./logs-mock"

type TimeRange = "24h" | "7d" | "30d" | "all"
type StatusGroup = "all" | "2xx" | "4xx" | "5xx"

const DAY_MS = 24 * 60 * 60 * 1000

export function AdminLogsPage() {
  const { toast } = useToast()

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [logs, setLogs] = useState<AdminUsageLogRecord[]>(() => createInitialAdminLogs())

  // 联合筛选状态
  const [search, setSearch] = useState("")
  const [timeRange, setTimeRange] = useState<TimeRange>("all")
  const [userFilter, setUserFilter] = useState("all")
  const [merchantFilter, setMerchantFilter] = useState("all")
  const [modelFilter, setModelFilter] = useState("all")
  const [protocolFilter, setProtocolFilter] = useState<"all" | GlobalUsageProtocol>("all")
  const [statusGroup, setStatusGroup] = useState<StatusGroup>("all")

  const [detailLog, setDetailLog] = useState<AdminUsageLogRecord | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const userOptions = useMemo(
    () => Array.from(new Set(logs.map((l) => l.user_email))).sort(),
    [logs],
  )
  const merchantOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const l of logs) {
      if (l.merchant_id) {
        map.set(l.merchant_id, `${l.merchant_name} (${l.merchant_slug})`)
      }
    }
    return Array.from(map.entries())
  }, [logs])
  const modelOptions = useMemo(
    () => Array.from(new Set(logs.map((l) => l.base_model_id))).sort(),
    [logs],
  )

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase()
    const cutoff =
      timeRange === "24h"
        ? nowMs - DAY_MS
        : timeRange === "7d"
          ? nowMs - 7 * DAY_MS
          : timeRange === "30d"
            ? nowMs - 30 * DAY_MS
            : null

    return logs.filter((l) => {
      if (cutoff !== null && l.created_at_ms < cutoff) return false
      if (userFilter !== "all" && l.user_email !== userFilter) return false
      if (merchantFilter !== "all" && l.merchant_id !== merchantFilter) return false
      if (modelFilter !== "all" && l.base_model_id !== modelFilter) return false
      if (protocolFilter !== "all" && l.protocol !== protocolFilter) return false
      if (statusGroup === "2xx" && (l.status_code < 200 || l.status_code >= 300)) return false
      if (statusGroup === "4xx" && (l.status_code < 400 || l.status_code >= 500)) return false
      if (statusGroup === "5xx" && l.status_code < 500) return false
      if (!q) return true
      return (
        l.request_id.toLowerCase().includes(q) ||
        l.user_email.toLowerCase().includes(q) ||
        l.merchant_name.toLowerCase().includes(q) ||
        l.merchant_slug.toLowerCase().includes(q) ||
        l.base_model_id.toLowerCase().includes(q) ||
        l.client_ip.toLowerCase().includes(q) ||
        (l.error_message ?? "").toLowerCase().includes(q)
      )
    })
  }, [
    logs,
    search,
    timeRange,
    userFilter,
    merchantFilter,
    modelFilter,
    protocolFilter,
    statusGroup,
    nowMs,
  ])

  const metrics = useMemo(() => {
    let gmvMicros = 0
    let merchantMicros = 0
    let platformFeeMicros = 0
    let okCount = 0
    let errorCount = 0
    let ttftSum = 0
    let ttftCount = 0
    let latencySum = 0
    let latencyCount = 0

    for (const l of filteredLogs) {
      gmvMicros += l.cost_micros
      merchantMicros += l.merchant_earning_micros
      platformFeeMicros += l.platform_fee_micros
      if (l.status_code >= 200 && l.status_code < 300) okCount += 1
      else if (l.status_code >= 400) errorCount += 1
      if (l.ttft_ms !== null) {
        ttftSum += l.ttft_ms
        ttftCount += 1
      }
      if (l.latency_ms !== null) {
        latencySum += l.latency_ms
        latencyCount += 1
      }
    }

    const total = filteredLogs.length
    const successRate = total > 0 ? (okCount / total) * 100 : null
    const effectiveFeePct = gmvMicros > 0 ? (platformFeeMicros / gmvMicros) * 100 : null
    const balanced = gmvMicros === merchantMicros + platformFeeMicros

    return {
      total,
      okCount,
      errorCount,
      successRate,
      gmvMicros,
      merchantMicros,
      platformFeeMicros,
      effectiveFeePct,
      balanced,
      avgTtftMs: ttftCount > 0 ? ttftSum / ttftCount : null,
      avgLatencyMs: latencyCount > 0 ? latencySum / latencyCount : null,
    }
  }, [filteredLogs])

  async function handleCopyReqId(requestId: string) {
    try {
      await navigator.clipboard.writeText(requestId)
      setCopiedId(requestId)
      toast.success(`已复制 ${requestId}`)
      window.setTimeout(() => setCopiedId((prev) => (prev === requestId ? null : prev)), 1500)
    } catch {
      toast.error("复制失败，请手动选中复制")
    }
  }

  function handleExportCsv() {
    if (filteredLogs.length === 0) {
      toast.error("当前筛选条件下没有可导出的日志")
      return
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
    const esc = (v: string | number | boolean | null) =>
      `"${(v === null ? "" : String(v)).replace(/"/g, '""')}"`
    const rows = filteredLogs.map((l) =>
      [
        l.request_id,
        formatTimeSec(l.created_at_ms),
        l.user_email,
        l.merchant_slug ? `${l.merchant_name}(${l.merchant_slug})` : l.merchant_name,
        l.base_model_id,
        l.protocol,
        l.stream,
        l.prompt_tokens,
        l.cache_read_tokens,
        l.cache_write_5m_tokens,
        l.cache_write_1h_tokens,
        l.completion_tokens,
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
        .map(esc)
        .join(","),
    )
    const csv = `\uFEFF${headers.join(",")}\n${rows.join("\n")}`
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `nexai-global-usage-logs-${filteredLogs.length}.csv`
    link.click()
    URL.revokeObjectURL(url)
    toast.success(`已导出 ${filteredLogs.length} 条全局调用与分账日志 CSV`)
  }

  function handleClearFilters() {
    setSearch("")
    setTimeRange("all")
    setUserFilter("all")
    setMerchantFilter("all")
    setModelFilter("all")
    setProtocolFilter("all")
    setStatusGroup("all")
  }

  function handleResetDemo() {
    const ts = Date.now()
    setNowMs(ts)
    setLogs(createInitialAdminLogs(ts))
    handleClearFilters()
    toast.success("已恢复默认全局调用日志演示数据")
  }

  const hasFilters =
    search.trim() !== "" ||
    timeRange !== "all" ||
    userFilter !== "all" ||
    merchantFilter !== "all" ||
    modelFilter !== "all" ||
    protocolFilter !== "all" ||
    statusGroup !== "all"

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">全局调用日志与分账追踪</h1>
            <Badge variant="default">前端原型</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            按全局唯一 request_id 检索任意网关请求，拆解五类 Token 计费算式并实时核对开发者实付、商户净收益与平台抽成三方分账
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

      {/* 四张三方分账与延迟 KPI 卡 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>开发者实付 GMV</span>
            <CoinsIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(metrics.gmvMicros, metrics.gmvMicros < 10_000 ? 4 : 2)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>共 {metrics.total} 条请求</span>
            <span className="font-mono text-foreground">
              成功率 {metrics.successRate !== null ? `${metrics.successRate.toFixed(1)}%` : "—"}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>商户净收益分成</span>
            <StoreIcon className="size-4 text-success" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-success">
            {formatUsdFromMicros(metrics.merchantMicros, metrics.merchantMicros < 10_000 ? 4 : 2)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>merchant_earning_micros</span>
            <span className="font-mono text-success">实时计入收益钱包</span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>平台抽成收入</span>
            <PercentIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-primary">
            {formatUsdFromMicros(
              metrics.platformFeeMicros,
              metrics.platformFeeMicros < 10_000 ? 4 : 2,
            )}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px]">
            <span className="font-mono text-muted-foreground">
              综合抽成 {metrics.effectiveFeePct !== null ? `${metrics.effectiveFeePct.toFixed(2)}%` : "—"}
            </span>
            <span className={cn("font-medium", metrics.balanced ? "text-success" : "text-destructive")}>
              {metrics.balanced ? "三方恒等 ✓" : "差额告警"}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>全局延迟与异常</span>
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
                onClick={() => setStatusGroup(statusGroup === "5xx" ? "all" : "5xx")}
                className="inline-flex cursor-pointer items-center gap-1 font-medium text-destructive hover:underline"
              >
                <AlertTriangleIcon className="size-3" />
                {metrics.errorCount} 条异常
              </button>
            ) : (
              <span className="text-success">全部正常</span>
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
              placeholder="按 request_id、用户邮箱、商户、模型、IP 或错误信息检索..."
              className="h-9 pl-8 font-mono text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  ["24h", "24 小时"],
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
                  ["2xx", "2xx"],
                  ["4xx", "4xx"],
                  ["5xx", "5xx"],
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
            <select
              aria-label="按调用用户筛选"
              value={userFilter}
              onChange={(e) => setUserFilter(e.target.value)}
              className="h-8 rounded-lg border border-input bg-background px-2.5 font-mono text-xs text-foreground outline-none focus-visible:border-ring"
            >
              <option value="all">全部调用用户</option>
              {userOptions.map((email) => (
                <option key={email} value={email}>
                  {email}
                </option>
              ))}
            </select>

            <select
              aria-label="按承接商户筛选"
              value={merchantFilter}
              onChange={(e) => setMerchantFilter(e.target.value)}
              className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none focus-visible:border-ring"
            >
              <option value="all">全部承接商户</option>
              {merchantOptions.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>

            <select
              aria-label="按标准模型筛选"
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value)}
              className="h-8 rounded-lg border border-input bg-background px-2.5 font-mono text-xs text-foreground outline-none focus-visible:border-ring"
            >
              <option value="all">全部标准模型</option>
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
            <span>命中 {filteredLogs.length} 条</span>
            {hasFilters && (
              <Button size="xs" variant="ghost" onClick={handleClearFilters}>
                清空筛选
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* 全局日志与三方分账表格 */}
      {filteredLogs.length === 0 ? (
        <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
          <ActivityIcon className="mx-auto size-7 text-muted-foreground/60" />
          <div className="mt-3 text-sm font-semibold">没有匹配当前筛选条件的全局调用日志</div>
          <p className="mt-1 text-xs text-muted-foreground">
            可调整用户、商户、模型、协议或状态码筛选条件重新检索。
          </p>
          <Button className="mt-4" size="sm" variant="outline" onClick={handleClearFilters}>
            清空筛选条件
          </Button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">request_id / 时间</th>
                  <th className="px-4 py-3 font-medium">调用用户 / 承接商户</th>
                  <th className="px-4 py-3 font-medium">模型与协议</th>
                  <th className="px-4 py-3 font-medium">五类 Token</th>
                  <th className="px-4 py-3 text-right font-medium">三方分账（实付 = 商户 + 平台）</th>
                  <th className="px-4 py-3 font-medium">状态与延迟</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filteredLogs.map((l) => {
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
                            title="复制 request_id"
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
                        <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                          {formatTimeSec(l.created_at_ms)}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-muted-foreground/80">
                          IP {l.client_ip}
                        </div>
                      </td>

                      {/* 用户与商户 */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="font-mono text-xs font-medium text-foreground">
                          {l.user_email}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <StoreIcon className="size-3 shrink-0" />
                          <span>
                            {l.merchant_name}
                            {l.merchant_slug ? ` (${l.merchant_slug})` : ""}
                          </span>
                          <span className="rounded border bg-background px-1 py-0.2 font-mono text-[10px] text-foreground">
                            {formatMultiplierFromBps(l.multiplier_bps)}
                          </span>
                        </div>
                      </td>

                      {/* 模型与协议 */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <ProviderIcon provider={l.vendor} className="size-3.5 shrink-0" />
                          <span className="font-mono font-semibold text-foreground">
                            {l.base_model_id}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                          <span className="rounded border bg-background px-1.5 py-0.2 text-muted-foreground">
                            {GLOBAL_PROTOCOL_LABELS[l.protocol]}
                          </span>
                          <span className="rounded border bg-background px-1.5 py-0.2 font-mono text-muted-foreground">
                            {l.stream ? "SSE" : "Sync"}
                          </span>
                          {l.long_context && (
                            <span className="rounded bg-warning/15 px-1.5 py-0.2 font-medium text-warning">
                              长上下文
                            </span>
                          )}
                          {l.time_price_label && (
                            <span className="rounded bg-success/12 px-1.5 py-0.2 font-medium text-success">
                              分时
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 五类 Token */}
                      <td className="px-4 py-3.5 align-top whitespace-nowrap">
                        {isError && totalInputTokensGlobal(l) === 0 ? (
                          <span className="text-[11px] text-muted-foreground">无 Token 消耗</span>
                        ) : (
                          <div className="space-y-1 font-mono text-[11px]">
                            <div>
                              入 {formatTokens(l.prompt_tokens)} / 出{" "}
                              {formatTokens(l.completion_tokens)}
                            </div>
                            <div className="flex flex-wrap gap-1 text-[10px]">
                              {l.cache_read_tokens > 0 && (
                                <span className="rounded bg-success/12 px-1.5 py-0.2 text-success">
                                  读 {formatTokens(l.cache_read_tokens)}
                                </span>
                              )}
                              {cacheWrite > 0 && (
                                <span className="rounded bg-muted px-1.5 py-0.2 text-muted-foreground">
                                  写 {formatTokens(cacheWrite)}
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </td>

                      {/* 三方分账 */}
                      <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                        <div className="font-mono text-sm font-semibold text-foreground">
                          {formatMicroUsdPrecise(l.cost_micros)}
                        </div>
                        {!isError && (
                          <div className="mt-0.5 flex items-center justify-end gap-1.5 font-mono text-[10px]">
                            <span className="text-success">
                              商户 {formatMicroUsdPrecise(l.merchant_earning_micros)}
                            </span>
                            <span className="text-muted-foreground">+</span>
                            <span className="text-primary">
                              平台 {formatMicroUsdPrecise(l.platform_fee_micros)}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* 状态与延迟 */}
                      <td className="max-w-[220px] px-4 py-3.5 align-top">
                        <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
                          <Badge variant={globalStatusBadgeVariant(l.status_code)} className="font-mono">
                            {l.status_code}
                          </Badge>
                          <span className="font-mono text-[11px] text-foreground">
                            TTFT {formatDurationMs(l.ttft_ms)}
                          </span>
                          <span className="font-mono text-[10px] text-muted-foreground">
                            总 {formatDurationMs(l.latency_ms)}
                          </span>
                        </div>
                        {l.error_message && (
                          <p
                            title={l.error_message}
                            className="mt-1 truncate text-[11px] text-destructive"
                          >
                            {l.error_message}
                          </p>
                        )}
                      </td>

                      {/* 操作 */}
                      <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                        <Button size="xs" variant="outline" onClick={() => setDetailLog(l)}>
                          <EyeIcon />
                          分账详情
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

      {/* 底部原型提示条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/60 px-4 py-2.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2Icon className="size-3.5 text-primary" />
          当前页面为前端 UI 原型（对应数据库表 <code className="font-mono">usage_logs</code>），点击「分账详情」可展开单笔五类 Token 计费算式与三方分账核对。
        </span>
        <Button size="xs" variant="ghost" onClick={handleResetDemo}>
          <RotateCcwIcon />
          重置示例数据
        </Button>
      </div>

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
