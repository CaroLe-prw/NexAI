import { formatMultiplierFromBps, formatUnitPrice } from "@/lib/format"
import { t } from "@/lib/i18n"
import { formatMicroUsdSmart, searchCostMicros, type UsageLog } from "@/lib/usage"

type SearchLog = Pick<
  UsageLog,
  "search_count" | "search_price_micros" | "search_kind" | "multiplier_bps"
>

export function SearchBadge({ log }: { log: Pick<UsageLog, "search_count" | "search_kind"> }) {
  if (!log.search_count) return null
  return (
    <span className="rounded bg-primary/10 px-1.5 py-0.2 text-[11px] text-primary">
      {log.search_kind === "fetch"
        ? t("抓取 {{count}} 次", { count: log.search_count })
        : t("搜索 {{count}} 次", { count: log.search_count })}
    </span>
  )
}

export function SearchBill({ log }: { log: SearchLog }) {
  if (!log.search_count) return null
  return (
    <div className="overflow-x-auto rounded-xl border bg-background">
      <table className="w-full text-left text-xs">
        <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">{t("按次计费")}</th>
            <th className="px-3 py-2 text-right font-medium">{t("次数")}</th>
            <th className="px-3 py-2 text-right font-medium">{t("基准单价 (/次)")}</th>
            <th className="px-3 py-2 text-right font-medium">{t("商户倍率")}</th>
            <th className="px-3 py-2 text-right font-medium">{t("折后实付")}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="font-mono">
            <td className="px-3 py-2 font-sans font-medium text-foreground">
              {log.search_kind === "fetch" ? t("网页抓取") : t("联网搜索")}
            </td>
            <td className="px-3 py-2 text-right">{log.search_count.toLocaleString("en-US")}</td>
            <td className="px-3 py-2 text-right text-muted-foreground">
              {formatUnitPrice(log.search_price_micros ?? 0)}
            </td>
            <td className="px-3 py-2 text-right text-muted-foreground">
              {formatMultiplierFromBps(log.multiplier_bps)}
            </td>
            <td className="px-3 py-2 text-right font-medium">
              {formatMicroUsdSmart(searchCostMicros(log))}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}
