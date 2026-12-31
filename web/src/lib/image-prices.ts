import { formatUnitPrice, usdInputToMicros } from "./format"

export const IMAGE_SIZES = ["1K", "2K", "4K", "8K"] as const

export type ImagePrices = (number | null)[]

const UNIT_BPS = 10_000

export function scaledImagePrices(
  prices: ImagePrices,
  factorBps = UNIT_BPS,
): { size: string; micros: number }[] {
  return IMAGE_SIZES.flatMap((size, index) => {
    const price = prices[index]
    return price === null || price === undefined
      ? []
      : [{ size, micros: Math.round((price * factorBps) / UNIT_BPS) }]
  })
}

export function imagePricesText(prices: ImagePrices, factorBps = UNIT_BPS): string {
  return scaledImagePrices(prices, factorBps)
    .map(({ size, micros }) => `${size} ${formatUnitPrice(micros)}`)
    .join(" · ")
}

export function parseImagePrices(inputs: string[]): ImagePrices | null {
  const prices = inputs.map((input) => (input.trim() ? usdInputToMicros(input) : null))
  const invalid = inputs.some((input, index) => input.trim() !== "" && prices[index] === null)
  return invalid || prices.every((price) => price === null) ? null : prices
}
