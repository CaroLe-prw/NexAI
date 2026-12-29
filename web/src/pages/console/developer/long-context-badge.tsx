import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { longContextSurcharge, type MarketListing } from "@/lib/market"

export function LongContextBadge({ listings }: { listings: MarketListing[] }) {
  const surcharge = longContextSurcharge(listings)
  if (!surcharge) return null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge variant="warning" tabIndex={0} aria-label={surcharge.detail} className="text-[11px]" />
        }
      >
        {surcharge.label}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs">{surcharge.detail}</TooltipContent>
    </Tooltip>
  )
}
