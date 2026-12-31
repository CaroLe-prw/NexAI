import { ClockIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { LIST_SEPARATOR, t } from "@/lib/i18n"
import { formatUnitPrice } from "@/lib/format"
import { imagePricesText } from "@/lib/image-prices"
import { effectivePriceMicros, type MarketListing, type MarketTimePrice } from "@/lib/market"
import { formatWeekdays } from "@/lib/time-prices"

const UNIT_BPS = 10_000

function multiplierText(input: number, output: number) {
  return input === output
    ? `${input / UNIT_BPS}x`
    : t("输入 {{value}}x / 输出 {{value2}}x", { value: input / UNIT_BPS, value2: output / UNIT_BPS })
}

function kindLabel(input: number, output: number) {
  const low = Math.min(input, output)
  const high = Math.max(input, output)
  if (low >= UNIT_BPS && high > UNIT_BPS) return t("高峰价")
  if (high <= UNIT_BPS && low < UNIT_BPS) return t("闲时价")
  return t("时段价")
}

function currentLabel(listing: MarketListing) {
  const { time_input_bps: input, time_output_bps: output } = listing
  const multiplier = multiplierText(input, output)
  if (listing.time_price_mode === "off_peak") return t("全天闲时价 {{multiplier}}", { multiplier })
  if (listing.time_price_mode === "peak") return t("全天峰价 {{multiplier}}", { multiplier })
  if (input === UNIT_BPS && output === UNIT_BPS) return t("分时定价")
  return `${kindLabel(input, output)} ${multiplier}`
}

function windowsText(rule: MarketTimePrice) {
  return rule.start_times.map((start, i) => `${start}~${rule.end_times[i]}`).join(LIST_SEPARATOR)
}

function badgeVariant(listing: MarketListing) {
  const { time_input_bps: input, time_output_bps: output, time_price_mode: mode } = listing
  if (Math.max(input, output) > UNIT_BPS) return "warning"
  return mode === "platform" && input === UNIT_BPS && output === UNIT_BPS ? "outline" : "success"
}

function ListingTimePrice({ listing }: { listing: MarketListing }) {
  const { multiplier_bps: multiplier, time_input_bps: input, time_output_bps: output } = listing
  const followsPlatform = listing.time_price_mode === "platform"
  return (
    <div className="space-y-1">
      <div>
        <span className="font-mono">{listing.base_model_id}</span>{" "}{t("当前实付")}{" "}
        <span className="font-mono">
          {listing.image_prices_micros
            ? imagePricesText(listing.image_prices_micros, (multiplier * output) / UNIT_BPS)
            : `${formatUnitPrice(effectivePriceMicros(listing.input_price_micros, multiplier, input))} / ${formatUnitPrice(effectivePriceMicros(listing.output_price_micros, multiplier, output))}`}
        </span>
        {listing.image_prices_micros ? t("（每张图片）") : t("（输入 / 输出，每 1M Tokens）")}
      </div>
      {!followsPlatform && (
        <div>
          {t("该商户全天按")}{listing.time_price_mode === "peak" ? t("峰价") : t("闲时价")}{" "}{t("{{multiplierText}} 计费，不随时段变化。平台分时规则：", { multiplierText: multiplierText(input, output) })}
        </div>
      )}
      {listing.time_prices.map((rule) => (
        <div key={`${rule.name}-${rule.weekdays.join()}-${rule.start_times.join()}`}>
          {rule.name}
          {t("：")}
          {formatWeekdays(rule.weekdays)} {windowsText(rule)}
          {t("（{{source}}）", { source: rule.timezone })}{" "}
          {multiplierText(rule.input_multiplier_bps, rule.output_multiplier_bps)}
          {followsPlatform && rule.in_effect && t(" · 生效中")}
        </div>
      ))}
      <div className="text-muted-foreground">
        {followsPlatform ? t("其余时间按 1x 计费") : t("平台规则在其余时间为 1x")}
      </div>
    </div>
  )
}

export function TimePriceBadge({ listings }: { listings: MarketListing[] }) {
  const groups = new Map<string, MarketListing[]>()
  for (const listing of listings) {
    if (listing.time_prices.length === 0) continue
    const label = currentLabel(listing)
    groups.set(label, [...(groups.get(label) ?? []), listing])
  }
  return [...groups].map(([label, group]) => (
    <Tooltip key={label}>
      <TooltipTrigger
        render={<Badge variant={badgeVariant(group[0])} tabIndex={0} className="text-[11px]" />}
      >
        <ClockIcon />
        {label}
      </TooltipTrigger>
      <TooltipContent className="max-w-sm space-y-2 text-xs">
        {group.map((listing) => (
          <ListingTimePrice key={listing.id} listing={listing} />
        ))}
      </TooltipContent>
    </Tooltip>
  ))
}
