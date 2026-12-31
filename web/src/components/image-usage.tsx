import { t } from "@/lib/i18n"
import { formatUnitPrice } from "@/lib/format"
import { formatMicroUsdSmart, type UsageLog } from "@/lib/usage"

type ImageLog = Pick<
  UsageLog,
  "image_count" | "image_size" | "image_price_micros" | "cost_micros"
>

export function ImageUsageText({ log }: { log: ImageLog }) {
  return (
    <div className="space-y-1 font-mono text-[12px]">
      <div className="text-foreground">{t("{{count}} 张图片", { count: log.image_count ?? 0 })}</div>
      <div className="text-[11px] text-muted-foreground">{log.image_size?.toUpperCase()}</div>
    </div>
  )
}

export function ImageBill({ log }: { log: ImageLog }) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-background">
      <table className="w-full text-left text-xs">
        <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">{t("图片尺寸")}</th>
            <th className="px-3 py-2 text-right font-medium">{t("张数")}</th>
            <th className="px-3 py-2 text-right font-medium">{t("基准单价 (/张)")}</th>
            <th className="px-3 py-2 text-right font-medium">{t("折后实付")}</th>
          </tr>
        </thead>
        <tbody>
          <tr className="font-mono">
            <td className="px-3 py-2 font-medium text-foreground">
              {log.image_size?.toUpperCase() ?? "—"}
            </td>
            <td className="px-3 py-2 text-right">{log.image_count}</td>
            <td className="px-3 py-2 text-right text-muted-foreground">
              {log.image_price_micros === null ? "—" : formatUnitPrice(log.image_price_micros)}
            </td>
            <td className="px-3 py-2 text-right font-medium">
              {formatMicroUsdSmart(log.cost_micros)}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}
