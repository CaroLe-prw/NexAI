import type { MarketHealth, MarketMerchant } from "./market"

type RankedMerchant = Pick<
  MarketMerchant,
  "health" | "success_rate_pct" | "probe_total" | "avg_ttft_ms"
>

const HEALTH_SCORE: Record<MarketHealth, number> = {
  healthy: 3,
  fluctuating: 2,
  unknown: 1,
  degraded: 0,
}
const TOP_TIER_PCT = 99
const MIDDLE_TIER_PCT = 95
const MIN_PROBES_FOR_TOP_TIER = 20

function successTier(merchant: RankedMerchant): number {
  const rate = merchant.success_rate_pct
  if (rate === null) return 0
  if (rate >= TOP_TIER_PCT && merchant.probe_total >= MIN_PROBES_FOR_TOP_TIER) return 3
  if (rate >= MIDDLE_TIER_PCT) return 2
  return 1
}

export function compareRecommended<T extends RankedMerchant>(
  a: T,
  b: T,
  multiplierBps: (merchant: T) => number,
): number {
  return (
    HEALTH_SCORE[b.health] - HEALTH_SCORE[a.health] ||
    successTier(b) - successTier(a) ||
    multiplierBps(a) - multiplierBps(b) ||
    (a.avg_ttft_ms ?? Number.MAX_SAFE_INTEGER) - (b.avg_ttft_ms ?? Number.MAX_SAFE_INTEGER)
  )
}
