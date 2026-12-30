import { ClockIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { currentTimePrice, type MarketListing, type MarketTimePrice } from "@/lib/market"
import { formatWeekdays } from "@/lib/time-prices"

const UNIT_BPS = 10_000

function multiplierText({ input_multiplier_bps: input, output_multiplier_bps: output }: MarketTimePrice) {
  return input === output
    ? `${input / UNIT_BPS}x`
    : `输入 ${input / UNIT_BPS}x / 输出 ${output / UNIT_BPS}x`
}

function currentLabel(rule: MarketTimePrice) {
  const { input_multiplier_bps: input, output_multiplier_bps: output } = rule
  const low = Math.min(input, output)
  const high = Math.max(input, output)
  const kind =
    low >= UNIT_BPS && high > UNIT_BPS
      ? "高峰价"
      : high <= UNIT_BPS && low < UNIT_BPS
        ? "闲时价"
        : "时段价"
  return `${kind} ${multiplierText(rule)}`
}

function windowsText(rule: MarketTimePrice) {
  return rule.start_times.map((start, i) => `${start}~${rule.end_times[i]}`).join("、")
}

export function TimePriceBadge({ listing }: { listing: MarketListing }) {
  if (listing.time_prices.length === 0) return null
  const current = currentTimePrice(listing)
  const isDiscount =
    current !== null &&
    Math.max(current.input_multiplier_bps, current.output_multiplier_bps) <= UNIT_BPS
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge
            variant={current === null ? "outline" : isDiscount ? "success" : "warning"}
            tabIndex={0}
            className="text-[11px]"
          />
        }
      >
        <ClockIcon />
        {current ? currentLabel(current) : "分时定价"}
      </TooltipTrigger>
      <TooltipContent className="max-w-sm space-y-1 text-xs">
        {listing.time_prices.map((rule) => (
          <div key={`${rule.name}-${rule.weekdays.join()}-${rule.start_times.join()}`}>
            {rule.name}：{formatWeekdays(rule.weekdays)} {windowsText(rule)}（{rule.timezone}）{" "}
            {multiplierText(rule)}
            {rule.in_effect && " · 生效中"}
          </div>
        ))}
        <div className="text-muted-foreground">其余时间按 1x 计费</div>
      </TooltipContent>
    </Tooltip>
  )
}
