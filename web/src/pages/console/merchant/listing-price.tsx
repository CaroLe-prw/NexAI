import {
  computeEffectiveAndNetMicros,
  timePriceTiers,
  type BaseModelOption,
  type TimePriceMode,
} from "@/lib/channels"
import { formatUnitPrice } from "@/lib/format"

export function ListingPrice({
  inputPriceMicros,
  outputPriceMicros,
  multiplierBps,
  platformFeeBps,
  baseModel,
  timePriceMode,
}: {
  inputPriceMicros: number
  outputPriceMicros: number
  multiplierBps: number
  platformFeeBps: number
  baseModel: BaseModelOption | undefined
  timePriceMode: TimePriceMode
}) {
  return (
    <div className="space-y-1.5">
      {timePriceTiers(baseModel, timePriceMode).map((tier) => {
        const input = computeEffectiveAndNetMicros(
          inputPriceMicros,
          multiplierBps,
          platformFeeBps,
          tier.inputBps,
        )
        const output = computeEffectiveAndNetMicros(
          outputPriceMicros,
          multiplierBps,
          platformFeeBps,
          tier.outputBps,
        )
        return (
          <div key={tier.label} className="space-y-0.5">
            {tier.label && (
              <div className="font-sans text-[11px] text-muted-foreground">{tier.label}</div>
            )}
            <div className="text-muted-foreground">
              用户 {formatUnitPrice(input.userPriceMicros)} /{" "}
              {formatUnitPrice(output.userPriceMicros)}
            </div>
            <div className="font-medium text-success">
              实得 {formatUnitPrice(input.netEarningMicros)} /{" "}
              {formatUnitPrice(output.netEarningMicros)}
            </div>
          </div>
        )
      })}
    </div>
  )
}
