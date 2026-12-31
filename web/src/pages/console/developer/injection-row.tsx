import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { t } from "@/lib/i18n"
import { listingInjection, MIN_INJECTED_TOKENS, type MarketListing } from "@/lib/market"
import { cn } from "@/lib/utils"

function amount(tokens: number | null) {
  if (tokens === null) return t("暂无数据")
  return tokens < MIN_INJECTED_TOKENS ? t("无") : t("约 {{total}}", { total: tokens.toLocaleString("en-US") })
}

function toneClass(tokens: number | null) {
  if (tokens === null) return "text-muted-foreground"
  if (tokens < MIN_INJECTED_TOKENS) return "text-success"
  if (tokens < 1_000) return "text-foreground"
  return tokens <= 3_000 ? "text-warning" : "text-destructive"
}

export function InjectionValue({ listings }: { listings: MarketListing[] }) {
  const values = listings.map(listingInjection).filter((value) => value !== null)
  const highest = values.length > 0 ? Math.max(...values) : null
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            className={cn("cursor-default font-mono font-semibold", toneClass(highest))}
          />
        }
      >
        {highest === null ? "—" : amount(highest)}
      </TooltipTrigger>
      <TooltipContent className="max-w-sm space-y-1 text-xs">
        <div>{t("上游在每次请求中额外加入的提示词 tokens（估算，会计入用量）")}</div>
        {listings.map((listing) => (
          <div key={listing.id}>
            <span className="font-mono">{listing.base_model_id}</span>{t("：探测 {{amount}} · 用户请求 {{amount2}}", { amount: amount(listing.injected_probe), amount2: amount(listing.injected_user) })}
            {listing.injected_user_samples > 0 && t("（{{injected_user_samples}} 次）", { injected_user_samples: listing.injected_user_samples })}
          </div>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}

export function InjectionRow({ listings }: { listings: MarketListing[] }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{t("注入")}</span>
      <InjectionValue listings={listings} />
    </div>
  )
}
