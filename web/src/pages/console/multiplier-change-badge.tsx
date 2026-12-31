import { TrendingDownIcon, TrendingUpIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatMultiplierFromBps } from "@/lib/format"
import { useMinutesUntil } from "@/lib/use-multiplier-change"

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
  const time = new Date(effectiveAtMs).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge variant={raised ? "warning" : "success"} tabIndex={0} className="text-[11px]" />
        }
      >
        {raised ? <TrendingUpIcon /> : <TrendingDownIcon />}
        {minutes > 0 ? `${minutes} 分钟后调为 ${target}` : `即将调为 ${target}`}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs">
        当前按 {formatMultiplierFromBps(fromBps)} 计费，{time} 起的新请求按 {target} 计费
      </TooltipContent>
    </Tooltip>
  )
}
