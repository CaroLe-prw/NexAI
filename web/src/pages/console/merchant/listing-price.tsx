import {
  computeEffectiveAndNetMicros,
  timePriceTiers,
  type BaseModelOption,
  type TimePriceMode,
} from "@/lib/channels"
import { formatUnitPrice } from "@/lib/format"
import { t } from "@/lib/i18n"
import { scaledImagePrices, type ImagePrices } from "@/lib/image-prices"

export function ListingPrice({
  inputPriceMicros,
  outputPriceMicros,
  multiplierBps,
  platformFeeBps,
  baseModel,
  timePriceMode,
  imagePrices,
}: {
  inputPriceMicros: number
  outputPriceMicros: number
  multiplierBps: number
  platformFeeBps: number
  baseModel: BaseModelOption | undefined
  timePriceMode: TimePriceMode
  imagePrices?: ImagePrices | null
}) {
  if (imagePrices) {
    return (
      <div className="space-y-1.5">
        {timePriceTiers(baseModel, timePriceMode).map((tier) => (
          <div key={tier.label} className="space-y-0.5">
            {tier.label && (
              <div className="font-sans text-[11px] text-muted-foreground">{tier.label}</div>
            )}
            {scaledImagePrices(imagePrices).map(({ size, micros }) => {
              const price = computeEffectiveAndNetMicros(
                micros,
                multiplierBps,
                platformFeeBps,
                tier.outputBps,
              )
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
        ))}
      </div>
    )
  }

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
