import { ClockIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { MarketListing, MarketTimePrice } from "@/lib/market"
import { formatWeekdays } from "@/lib/time-prices"

const UNIT_BPS = 10_000

function multiplierText(input: number, output: number) {
  return input === output
    ? `${input / UNIT_BPS}x`
    : `输入 ${input / UNIT_BPS}x / 输出 ${output / UNIT_BPS}x`
}

function kindLabel(input: number, output: number) {
  const low = Math.min(input, output)
  const high = Math.max(input, output)
  if (low >= UNIT_BPS && high > UNIT_BPS) return "高峰价"
  if (high <= UNIT_BPS && low < UNIT_BPS) return "闲时价"
  return "时段价"
}

function currentLabel(listing: MarketListing) {
  const { time_input_bps: input, time_output_bps: output } = listing
  const multiplier = multiplierText(input, output)
  if (listing.time_price_mode === "off_peak") return `全天闲时价 ${multiplier}`
  if (listing.time_price_mode === "peak") return `全天峰价 ${multiplier}`
  if (input === UNIT_BPS && output === UNIT_BPS) return "分时定价"
  return `${kindLabel(input, output)} ${multiplier}`
}

function windowsText(rule: MarketTimePrice) {
  return rule.start_times.map((start, i) => `${start}~${rule.end_times[i]}`).join("、")
}

export function TimePriceBadge({ listing }: { listing: MarketListing }) {
  if (listing.time_prices.length === 0) return null
  const { time_input_bps: input, time_output_bps: output, time_price_mode: mode } = listing
  const followsPlatform = mode === "platform"
  const variant =
    Math.max(input, output) > UNIT_BPS
      ? "warning"
      : followsPlatform && input === UNIT_BPS && output === UNIT_BPS
        ? "outline"
        : "success"
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge
            variant={variant}
            tabIndex={0}
            className="text-[11px]"
          />
        }
      >
        <ClockIcon />
        {currentLabel(listing)}
      </TooltipTrigger>
      <TooltipContent className="max-w-sm space-y-1 text-xs">
        {!followsPlatform && (
          <div>
            该商户全天按{mode === "peak" ? "峰价" : "闲时价"} {multiplierText(input, output)}{" "}
            计费，不随时段变化。平台分时规则：
          </div>
        )}
        {listing.time_prices.map((rule) => (
          <div key={`${rule.name}-${rule.weekdays.join()}-${rule.start_times.join()}`}>
            {rule.name}：{formatWeekdays(rule.weekdays)} {windowsText(rule)}（{rule.timezone}）{" "}
            {multiplierText(rule.input_multiplier_bps, rule.output_multiplier_bps)}
            {followsPlatform && rule.in_effect && " · 生效中"}
          </div>
        ))}
        <div className="text-muted-foreground">其余时间按 1x 计费</div>
      </TooltipContent>
    </Tooltip>
  )
}
