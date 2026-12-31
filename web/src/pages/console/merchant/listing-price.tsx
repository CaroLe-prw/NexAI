import {
  computeEffectiveAndNetMicros,
  timePriceTiers,
  type BaseModelOption,
  type TimePriceMode,
} from "@/lib/channels"
import { formatUnitPrice } from "@/lib/format"
import { t } from "@/lib/i18n"
import { imagePriceEntries, type ImagePrices } from "@/lib/image-prices"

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
              {t("用户 {{unitPrice}} / {{unitPrice2}}", { unitPrice: formatUnitPrice(input.userPriceMicros), unitPrice2: formatUnitPrice(output.userPriceMicros) })}
            </div>
            <div className="font-medium text-success">
              {t("实得 {{unitPrice}} / {{unitPrice2}}", { unitPrice: formatUnitPrice(input.netEarningMicros), unitPrice2: formatUnitPrice(output.netEarningMicros) })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function ImageListingPrice({
  prices,
  platformFeeBps,
}: {
  prices: ImagePrices
  platformFeeBps: number
}) {
  return (
    <div className="space-y-0.5">
      {imagePriceEntries(prices).map(({ size, micros }) => {
        const price = computeEffectiveAndNetMicros(micros, 10_000, platformFeeBps)
        return (
          <div key={size}>
            <span className="text-muted-foreground">
              {size} {t("用户 {{price}}/张", { price: formatUnitPrice(price.userPriceMicros) })}
            </span>{" "}
            <span className="font-medium text-success">
              {t("实得 {{price}}", { price: formatUnitPrice(price.netEarningMicros) })}
            </span>
          </div>
        )
      })}
    </div>
  )
}
