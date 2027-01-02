import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckIcon,
  ClockIcon,
  CoinsIcon,
  CopyIcon,
  GaugeIcon,
  KeyRoundIcon,
  NetworkIcon,
  SparklesIcon,
} from "lucide-react"
import { useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { ImageBill } from "@/components/image-usage"
import { SearchBill } from "@/components/search-usage"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import {
  formatDurationMs,
  formatMultiplierFromBps,
  formatTokens,
  formatUnitPrice,
  formatMicrosExact,
} from "@/lib/format"
import { t } from "@/lib/i18n"
import { localizeCallError } from "@/lib/server-text"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import {
  cacheHitRatePct,
  estimateOutputTps,
  formatMicroUsdSmart,
  formatTimestampSeconds,
  logPriceText,
  protocolLabel,
  statusBadgeVariant,
  isSearchOnly,
  totalInputTokens,
  totalTokens,
  usageBreakdown,
  type UsageLog,
} from "@/lib/usage"

export function UsageLogDetailDialog({
  log,
  open,
  onOpenChange,
}: {
  log: UsageLog | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { toast } = useToast()
  const [copiedReqId, setCopiedReqId] = useState(false)

  if (!log) return null

  const breakdown = usageBreakdown(log)
  const searchOnly = isSearchOnly(log)
  const savedMicros = log.cache_saved_micros ?? 0
  const hitPct = cacheHitRatePct(log)
  const tps = estimateOutputTps(log)
  const isError = log.status_code >= 400

  async function handleCopyRequestId(requestId: string) {
    try {
      await navigator.clipboard.writeText(requestId)
      setCopiedReqId(true)
      toast.success(t("已复制请求 ID {{requestId}}", { requestId }))
      window.setTimeout(() => setCopiedReqId(false), 1600)
    } catch {
      toast.error(t("复制失败，请手动选中复制"))
    }
  }

  const tokenRows = breakdown?.rows ?? [
    { label: t("未缓存输入"), field: "prompt_tokens", tokens: log.prompt_tokens },
    { label: t("缓存命中读取"), field: "cache_read_tokens", tokens: log.cache_read_tokens },
    { label: t("5 分钟缓存写入"), field: "cache_write_5m_tokens", tokens: log.cache_write_5m_tokens },
    { label: t("1 小时缓存写入"), field: "cache_write_1h_tokens", tokens: log.cache_write_1h_tokens },
    { label: t("模型输出"), field: "completion_tokens", tokens: log.completion_tokens },
  ].map((row) => ({ ...row, unitPriceMicros: null, costMicros: null }))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        {/* 顶部标题 */}
        <div className="shrink-0 space-y-2 border-b px-6 py-4 pr-12">
          <div className="flex flex-wrap items-center gap-2">
            <ProviderIcon provider={log.vendor ?? ""} className="size-4.5 shrink-0" />
            <DialogTitle className="font-mono text-base">{log.base_model_id}</DialogTitle>
            <Badge variant={statusBadgeVariant(log.status_code)} className="font-mono">
              HTTP {log.status_code}
            </Badge>
            <Badge variant="outline" className="text-[12px]">
              {protocolLabel(log.protocol)} · {log.stream ? t("SSE 流式") : t("同步")}
            </Badge>
          </div>
          <DialogDescription className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyRequestId(log.request_id)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-[12px] text-foreground transition-colors hover:bg-muted"
            >
              <span>{log.request_id}</span>
              {copiedReqId ? (
                <CheckIcon className="size-3 text-success" />
              ) : (
                <CopyIcon className="size-3 text-muted-foreground" />
              )}
            </button>
            <span className="font-mono text-[12px]">{formatTimestampSeconds(log.created_at_ms)}</span>
          </DialogDescription>
        </div>

        {/* 内容滚动区 */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {/* 元信息概览 */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border bg-background px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <KeyRoundIcon className="size-3" />
                <span>{t("调用密钥")}</span>
              </div>
              <div className="mt-1 truncate text-xs font-semibold text-foreground">
                {log.api_key_name ?? t("已删除的密钥")}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                {log.api_key_prefix ? `${log.api_key_prefix}••••` : "—"}
              </div>
            </div>

            <div className="rounded-xl border bg-background px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <NetworkIcon className="size-3" />
                <span>{t("承接商户与线路")}</span>
              </div>
              <div className="mt-1 truncate text-xs font-semibold text-foreground">
                {log.merchant_slug ?? "—"}
              </div>
              <div className="mt-0.5 text-[11px] text-muted-foreground">
                {log.channel_name ?? "—"}
              </div>
            </div>

            <div className="rounded-xl border bg-background px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <ActivityIcon className="size-3" />
                <span>{t("来源客户端 IP")}</span>
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-foreground">
                {log.client_ip ?? "—"}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                {t("日志 ID #{{id}}", { id: log.id })}
              </div>
            </div>
          </div>

          {/* 报错诊断卡片 */}
          {isError && log.error_message && (
            <div className="flex items-start gap-2.5 rounded-xl border border-destructive/35 bg-destructive/8 p-3.5 text-xs">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div className="min-w-0 space-y-1">
                <div className="font-semibold text-destructive">{t("请求未成功 · 报错详情")}</div>
                <p className="font-mono text-[12px] leading-relaxed break-all text-foreground">
                  {localizeCallError(log.error_message)}
                </p>
                <p className="text-[12px] text-muted-foreground">
                  {t("本次失败请求实付 {{microUsdSmart}}，可携带", { microUsdSmart: formatMicroUsdSmart(log.cost_micros) })}{" "}
                  <code className="font-mono text-foreground">{log.request_id}</code>{" "}{t("联系技术支持排查。")}
                </p>
              </div>
            </div>
          )}

          {/* 响应延迟指标 */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border bg-muted/25 px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <ClockIcon className="size-3" />
                <span>{t("首字延迟 TTFT")}</span>
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-foreground">
                {formatDurationMs(log.ttft_ms)}
              </div>
            </div>
            <div className="rounded-xl border bg-muted/25 px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <ClockIcon className="size-3" />
                <span>{t("请求总耗时")}</span>
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-foreground">
                {formatDurationMs(log.latency_ms)}
              </div>
            </div>
            <div className="rounded-xl border bg-muted/25 px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <GaugeIcon className="size-3" />
                <span>{t("输出吞吐")}</span>
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-foreground">
                {tps !== null ? `${tps.toFixed(1)} tok/s` : "—"}
              </div>
            </div>
          </div>

          {/* 五类 Token 计费明细 */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <CoinsIcon className="size-3.5 text-primary" />
                <span>{log.image_count
                    ? t("图片计费明细")
                    : searchOnly
                      ? t("搜索计费明细")
                      : t("五类 Token 明细与计费拆解")}</span>
              </div>
              {!log.image_count && !searchOnly && (
                <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {t("总输入 {{tokens}}", { tokens: formatTokens(totalInputTokens(log)) })}
                  </Badge>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {t("总计 {{tokens}}", { tokens: formatTokens(totalTokens(log)) })}
                  </Badge>
                  {hitPct !== null && hitPct > 0 && (
                    <Badge variant="success" className="font-mono text-[11px]">
                      {t("缓存命中 {{value}}%", { value: hitPct.toFixed(1) })}
                    </Badge>
                  )}
                </div>
              )}
            </div>

            {log.image_count ? (
              <ImageBill log={log} />
            ) : searchOnly ? null : (
              <div className="overflow-x-auto rounded-xl border bg-background">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">{t("Token 类别")}</th>
                      <th className="px-3 py-2 text-right font-medium">{t("数量")}</th>
                      <th className="px-3 py-2 text-right font-medium">{t("基准单价 (/1M)")}</th>
                      <th className="px-3 py-2 text-right font-medium">{t("折后实付")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {tokenRows.map((row) => (
                      <tr
                        key={row.field}
                        className={cn(row.tokens === 0 && "text-muted-foreground/60")}
                      >
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                "font-medium",
                                row.field === "cache_read_tokens" && row.tokens > 0
                                  ? "text-success"
                                  : "text-foreground",
                                row.tokens === 0 && "text-muted-foreground",
                              )}
                            >
                              {row.label}
                            </span>
                            <code className="font-mono text-[11px] text-muted-foreground">
                              {row.field}
                            </code>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono">
                          {row.tokens.toLocaleString("en-US")}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-muted-foreground">
                          {row.unitPriceMicros !== null ? formatUnitPrice(row.unitPriceMicros) : "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-medium">
                          {row.costMicros === null
                            ? "—"
                            : row.tokens > 0
                              ? formatMicroUsdSmart(row.costMicros)
                              : "$0.00"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <SearchBill log={log} />
            {!log.image_count && !breakdown && (
              <p className="text-[12px] text-muted-foreground">
                {t("该记录没有保存计费单价快照，仅展示 Token 数量与最终实付金额。")}
              </p>
            )}

            {/* 倍率快照与最终实付算式 */}
            <div className="space-y-2 rounded-xl border bg-muted/25 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted-foreground">{t("生效倍率快照")}</span>
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[12px]">
                  <span className="rounded-md border bg-background px-2 py-0.5">
                    {t("商户 {{multiplier}}", { multiplier: logPriceText(log) })}
                  </span>
                  <span
                    className={cn(
                      "rounded-md border px-2 py-0.5",
                      log.long_context
                        ? "border-warning/40 bg-warning/10 text-warning"
                        : "bg-background text-muted-foreground",
                    )}
                  >
                    {t("长上下文")}{" "}
                    {log.long_context && log.long_context_input_bps !== null
                      ? t("入 {{multiplier}} / 出 {{multiplier2}}", { multiplier: formatMultiplierFromBps(log.long_context_input_bps), multiplier2: formatMultiplierFromBps(log.long_context_output_bps ?? 10_000) })
                      : log.long_context
                        ? t("已触发")
                        : t("未触发")}
                  </span>
                  <span
                    className={cn(
                      "rounded-md border px-2 py-0.5",
                      log.time_price_name
                        ? "border-success/40 bg-success/10 text-success"
                        : "bg-background text-muted-foreground",
                    )}
                  >
                    {log.time_price_name
                      ? `${log.time_price_name}${
                          log.time_input_bps !== null
                            ? t(" 入 {{multiplier}} / 出 {{multiplier2}}", { multiplier: formatMultiplierFromBps(log.time_input_bps), multiplier2: formatMultiplierFromBps(log.time_output_bps ?? 10_000) })
                            : ""
                        }`
                      : t("分时 未命中")}
                  </span>
                </div>
              </div>
              {!log.image_count && !searchOnly && breakdown && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="text-muted-foreground">{t("综合倍数")}</span>
                  <span className="font-mono">
                    {t("输入侧")}{" "}<strong>{breakdown.inputFactor.toFixed(3)}x</strong>{" "}{t("· 输出侧")}{" "}
                    <strong>{breakdown.outputFactor.toFixed(3)}x</strong>
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground">{t("本次实付金额（cost_micros）")}</span>
                  {savedMicros > 0 && !isError && (
                    <Badge variant="success" className="font-mono text-[11px]">
                      <SparklesIcon />
                      {t("缓存节省 {{microUsdSmart}}", { microUsdSmart: formatMicroUsdSmart(savedMicros) })}
                    </Badge>
                  )}
                </div>
                <div className="text-right">
                  <div className="font-mono text-base font-bold text-foreground">
                    {formatMicroUsdSmart(log.cost_micros)}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {formatMicrosExact(log.cost_micros)} micros
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end border-t bg-muted/15 px-6 py-3">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("关闭")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
