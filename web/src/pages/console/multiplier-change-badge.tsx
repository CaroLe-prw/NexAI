import { TrendingDownIcon, TrendingUpIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { t } from "@/lib/i18n"
import { formatMultiplierFromBps } from "@/lib/format"
import { imagePricesText, type ImagePrices } from "@/lib/image-prices"
import { useMinutesUntil } from "@/lib/use-multiplier-change"

function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}

export function MultiplierChangeBadge({
  fromBps,
  toBps,
  effectiveAtMs,
}: {
  fromBps: number
  toBps: number
  effectiveAtMs: number
}) {
  const minutes = useMinutesUntil(effectiveAtMs)
  const raised = toBps > fromBps
  const target = formatMultiplierFromBps(toBps)
  const time = clockTime(effectiveAtMs)
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge variant={raised ? "warning" : "success"} tabIndex={0} className="text-[11px]" />
        }
      >
        {raised ? <TrendingUpIcon /> : <TrendingDownIcon />}
        {minutes > 0 ? t("{{minutes}} 分钟后调为 {{target}}", { minutes, target }) : t("即将调为 {{target}}", { target })}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs">
        {t("当前按 {{multiplier}} 计费，{{time}} 起的新请求按 {{target}} 计费", { multiplier: formatMultiplierFromBps(fromBps), time, target })}
      </TooltipContent>
    </Tooltip>
  )
}

export function ImagePriceChangeBadge({
  model,
  from,
  to,
  effectiveAtMs,
}: {
  model: string
  from: ImagePrices | null
  to: ImagePrices
  effectiveAtMs: number
}) {
  const minutes = useMinutesUntil(effectiveAtMs)
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Badge variant="warning" tabIndex={0} className="text-[11px]" />}
      >
        <TrendingUpIcon />
        {minutes > 0 ? t("{{minutes}} 分钟后涨价", { minutes }) : t("即将涨价")}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs space-y-1 text-xs">
        <div className="font-mono">{model}</div>
        <div>{t("当前每张 {{prices}}", { prices: from ? imagePricesText(from) : "—" })}</div>
        <div>
          {t("{{time}} 起每张 {{prices}}", { time: clockTime(effectiveAtMs), prices: imagePricesText(to) })}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}
