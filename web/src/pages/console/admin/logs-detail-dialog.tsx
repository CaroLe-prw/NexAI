import {
  ActivityIcon,
  AlertTriangleIcon,
  CheckCircle2Icon,
  CheckIcon,
  ClockIcon,
  CoinsIcon,
  CopyIcon,
  GaugeIcon,
  NetworkIcon,
  UserIcon,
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
import type { SplitUsageLog } from "@/lib/merchant-usage"
import { localizeCallError } from "@/lib/server-text"
import {
  estimateOutputTps,
  formatMicroUsdSmart,
  formatTimestampSeconds,
  logPriceText,
  protocolLabel,
  statusBadgeVariant,
  isSearchOnly,
  totalInputTokens,
  usageBreakdown,
} from "@/lib/usage"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

export function AdminLogDetailDialog({
  log,
  open,
  onOpenChange,
}: {
  log: SplitUsageLog | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { toast } = useToast()
  const [copiedReqId, setCopiedReqId] = useState(false)

  if (!log) return null

  const breakdown = usageBreakdown(log)
  const searchOnly = isSearchOnly(log)
  const tps = estimateOutputTps(log)
  const isError = log.status_code >= 400
  const splitBalanced = log.cost_micros === log.merchant_earning_micros + log.platform_fee_micros
  const merchantSharePct =
    log.cost_micros > 0 ? (log.merchant_earning_micros / log.cost_micros) * 100 : 0
  const platformSharePct =
    log.cost_micros > 0 ? (log.platform_fee_micros / log.cost_micros) * 100 : 0

  const platformShareText = log.cost_micros > 0 ? `${platformSharePct.toFixed(2)}%` : "—"

  async function handleCopyReqId(requestId: string) {
    try {
      await navigator.clipboard.writeText(requestId)
      setCopiedReqId(true)
      toast.success(t("已复制 {{requestId}}", { requestId }))
      window.setTimeout(() => setCopiedReqId(false), 1500)
    } catch {
      toast.error(t("复制失败，请手动选中复制"))
    }
  }

  const tokenRows =
    breakdown?.rows ??
    [
      { label: t("未缓存输入"), field: "prompt_tokens", tokens: log.prompt_tokens },
      { label: t("缓存命中读取"), field: "cache_read_tokens", tokens: log.cache_read_tokens },
      { label: t("5 分钟缓存写入"), field: "cache_write_5m_tokens", tokens: log.cache_write_5m_tokens },
      { label: t("1 小时缓存写入"), field: "cache_write_1h_tokens", tokens: log.cache_write_1h_tokens },
      { label: t("模型输出"), field: "completion_tokens", tokens: log.completion_tokens },
    ].map((row) => ({ ...row, unitPriceMicros: null, costMicros: null }))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        {/* 页头 */}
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
              onClick={() => void handleCopyReqId(log.request_id)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-[12px] text-foreground hover:bg-muted"
            >
              <span>{log.request_id}</span>
              {copiedReqId ? (
                <CheckIcon className="size-3 text-success" />
              ) : (
                <CopyIcon className="size-3 text-muted-foreground" />
              )}
            </button>
            <span className="font-mono text-[12px]">{formatTimestampSeconds(log.created_at_ms)}</span>
            <span className="font-mono text-[12px]">{t("日志 #{{id}}", { id: log.id })}</span>
          </DialogDescription>
        </div>

        {/* 内容滚动区 */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {/* 链路参与方 */}
          <div
            className={cn(
              "grid grid-cols-1 gap-2.5",
              log.user_email ? "sm:grid-cols-3" : "sm:grid-cols-2",
            )}
          >
            {log.user_email && (
              <div className="rounded-xl border bg-background px-3 py-2.5">
                <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                  <UserIcon className="size-3" />
                  <span>{t("调用开发者")}</span>
                </div>
                <div className="mt-1 truncate font-mono text-xs font-semibold text-foreground">
                  {log.user_email}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {log.api_key_prefix ? `Key ${log.api_key_prefix}••••` : t("密钥已删除")}
                </div>
              </div>
            )}

            <div className="rounded-xl border bg-background px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <NetworkIcon className="size-3" />
                <span>{log.user_email ? t("承接商户与报价") : t("承接渠道")}</span>
              </div>
              <div className="mt-1 truncate text-xs font-semibold text-foreground">
                {log.user_email ? (log.merchant_name ?? "—") : (log.channel_name ?? t("报价已删除"))}
                {log.merchant_slug ? ` (${log.merchant_slug})` : ""}
              </div>
              <div
                title={log.listing_id ? t("报价 ID {{listing_id}}", { listing_id: log.listing_id }) : undefined}
                className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground"
              >
                {log.user_email
                  ? (log.channel_name ?? t("报价已删除"))
                  : t("倍率 {{multiplier}}", { multiplier: logPriceText(log) })}
              </div>
            </div>

            <div className="rounded-xl border bg-background px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <ActivityIcon className="size-3" />
                <span>{log.user_email ? t("客户端 IP") : t("平台实际抽成")}</span>
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-foreground">
                {log.user_email ? (log.client_ip ?? "—") : platformShareText}
              </div>
              {log.user_email && (
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {t("实际抽成 {{platformShareText}}", { platformShareText })}
                </div>
              )}
            </div>
          </div>

          {isError && log.error_message && (
            <div className="flex items-start gap-2.5 rounded-xl border border-destructive/35 bg-destructive/8 p-3.5 text-xs">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
              <div className="min-w-0 space-y-1">
                <div className="font-semibold text-destructive">{t("请求异常 · 错误信息")}</div>
                <p className="font-mono text-[12px] leading-relaxed break-all text-foreground">
                  {localizeCallError(log.error_message)}
                </p>
              </div>
            </div>
          )}

          {/* 三方分账恒等核对卡片 */}
          <div className="space-y-3 rounded-xl border bg-muted/25 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <CoinsIcon className="size-3.5 text-primary" />
                <span>{t("三方分账核对（cost_micros = 商户净收益 + 平台抽成）")}</span>
              </div>
              <Badge variant={splitBalanced ? "success" : "destructive"} className="text-[11px]">
                {splitBalanced ? <CheckCircle2Icon /> : <AlertTriangleIcon />}
                {splitBalanced ? t("账目恒等无误差") : t("分账差额告警")}
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-xl border bg-background px-3 py-2.5">
                <div className="text-[12px] text-muted-foreground">{t("开发者实付 (cost_micros)")}</div>
                <div className="mt-1 font-mono text-base font-bold text-foreground">
                  {formatMicroUsdSmart(log.cost_micros)}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {formatMicrosExact(log.cost_micros)} micros
                </div>
              </div>

              <div className="rounded-xl border bg-background px-3 py-2.5">
                <div className="text-[12px] text-muted-foreground">
                  {t("商户净收益 ({{value}}%)", { value: merchantSharePct.toFixed(1) })}
                </div>
                <div className="mt-1 font-mono text-base font-bold text-success">
                  {formatMicroUsdSmart(log.merchant_earning_micros)}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {formatMicrosExact(log.merchant_earning_micros)} micros
                </div>
              </div>

              <div className="rounded-xl border bg-background px-3 py-2.5">
                <div className="text-[12px] text-muted-foreground">
                  {t("平台抽成 ({{value}}%)", { value: platformSharePct.toFixed(1) })}
                </div>
                <div className="mt-1 font-mono text-base font-bold text-primary">
                  {formatMicroUsdSmart(log.platform_fee_micros)}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {formatMicrosExact(log.platform_fee_micros)} micros
                </div>
              </div>
            </div>

            {log.cost_micros > 0 && (
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="bg-success transition-all"
                  style={{ width: `${merchantSharePct}%` }}
                />
                <div
                  className="bg-primary transition-all"
                  style={{ width: `${platformSharePct}%` }}
                />
              </div>
            )}
          </div>

          {/* 五类 Token 计费算式 */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-foreground">
                {log.image_count
                  ? log.multiplier_bps === 10_000
                    ? t("张数 × 商户单价")
                    : t("张数 × 单价 × 分时 × 商户倍率")
                  : searchOnly
                    ? t("搜索次数 × 单价 × 商户倍率")
                    : t("五类 Token × 长上下文 × 分时 × 商户倍率")}
              </span>
              <span className="font-mono text-[12px] text-muted-foreground">
                {!log.image_count && !searchOnly && t("总输入 {{tokens}} · 输出 {{tokens2}}", { tokens: formatTokens(totalInputTokens(log)), tokens2: formatTokens(log.completion_tokens) })}
              </span>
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
                      <th className="px-3 py-2 text-right font-medium">{t("折后小计")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {tokenRows.map((r) => (
                      <tr
                        key={r.field}
                        className={cn(r.tokens === 0 && "text-muted-foreground/60")}
                      >
                        <td className="px-3 py-2">
                          <span
                            className={cn(
                              "font-medium",
                              r.field === "cache_read_tokens" ? "text-success" : "text-foreground",
                              r.tokens === 0 && "text-muted-foreground",
                            )}
                          >
                            {r.label}
                          </span>{" "}
                          <code className="font-mono text-[11px] text-muted-foreground">
                            {r.field}
                          </code>
                        </td>
                        <td className="px-3 py-2 text-right font-mono">
                          {r.tokens.toLocaleString("en-US")}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-muted-foreground">
                          {r.unitPriceMicros !== null ? formatUnitPrice(r.unitPriceMicros) : "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-medium">
                          {r.costMicros === null ? "—" : formatMicroUsdSmart(r.costMicros)}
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

            <div className="space-y-2 rounded-xl border bg-background px-3.5 py-2.5 text-[12px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-muted-foreground">{t("生效倍率快照")}</span>
                <div className="flex flex-wrap items-center gap-1.5 font-mono">
                  <span className="rounded border bg-muted/40 px-1.5 py-0.5">
                    {t("商户 {{multiplier}}", { multiplier: logPriceText(log) })}
                  </span>
                  <span className="rounded border bg-muted/40 px-1.5 py-0.5">
                    {t("长上下文")}{" "}
                    {!log.long_context
                      ? t("未触发")
                      : log.long_context_input_bps !== null && log.long_context_output_bps !== null
                        ? t("入 {{multiplier}} / 出 {{multiplier2}}", { multiplier: formatMultiplierFromBps(log.long_context_input_bps), multiplier2: formatMultiplierFromBps(log.long_context_output_bps) })
                        : t("已触发")}
                  </span>
                  <span className="rounded border bg-muted/40 px-1.5 py-0.5">
                    {log.time_price_name ?? t("分时")}{" "}
                    {log.time_input_bps !== null && log.time_output_bps !== null
                      ? t("入 {{multiplier}} / 出 {{multiplier2}}", { multiplier: formatMultiplierFromBps(log.time_input_bps), multiplier2: formatMultiplierFromBps(log.time_output_bps) })
                      : log.time_price_name
                        ? t("已命中")
                        : t("未命中")}
                  </span>
                </div>
              </div>
              {!log.image_count && !searchOnly && breakdown && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-muted-foreground">{t("综合倍数")}</span>
                  <span className="font-mono">
                    {t("输入侧")}{" "}<strong>{breakdown.inputFactor.toFixed(3)}x</strong>{" "}{t("· 输出侧")}{" "}
                    <strong>{breakdown.outputFactor.toFixed(3)}x</strong>
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* 延迟指标 */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border bg-background px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <ClockIcon className="size-3" />
                <span>{t("首字延迟 TTFT")}</span>
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-foreground">
                {formatDurationMs(log.ttft_ms)}
              </div>
            </div>
            <div className="rounded-xl border bg-background px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <ClockIcon className="size-3" />
                <span>{t("总耗时")}</span>
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-foreground">
                {formatDurationMs(log.latency_ms)}
              </div>
            </div>
            <div className="rounded-xl border bg-background px-3 py-2.5">
              <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                <GaugeIcon className="size-3" />
                <span>{t("输出吞吐")}</span>
              </div>
              <div className="mt-1 font-mono text-sm font-bold text-foreground">
                {tps !== null ? `${tps.toFixed(1)} tok/s` : "—"}
              </div>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 justify-end border-t bg-muted/15 px-6 py-3">
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>
            {t("关闭")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
