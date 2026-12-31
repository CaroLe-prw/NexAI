import { formatUnitPrice, microsToUsdInput, usdInputToMicros } from "./format"

export const IMAGE_SIZES = ["1K", "2K", "4K", "8K"] as const

export type ImagePrices = (number | null)[]

const MAX_IMAGE_PRICE_MICROS = 1_000_000_000

export function imagePriceEntries(prices: ImagePrices): { size: string; micros: number }[] {
  return IMAGE_SIZES.flatMap((size, index) => {
    const micros = prices[index]
    return micros === null || micros === undefined ? [] : [{ size, micros }]
  })
}

export function imagePricesText(prices: ImagePrices): string {
  return imagePriceEntries(prices)
    .map(({ size, micros }) => `${size} ${formatUnitPrice(micros)}`)
    .join(" · ")
}

export function imagePriceInputs(prices: ImagePrices | null | undefined): string[] {
  return IMAGE_SIZES.map((_, index) => microsToUsdInput(prices?.[index] ?? null))
}

export function parseImagePrice(input: string): number | null {
  const micros = usdInputToMicros(input)
  return micros !== null && micros > 0 && micros <= MAX_IMAGE_PRICE_MICROS ? micros : null
}

export function parseImagePrices(inputs: string[]): ImagePrices | null {
  const prices = inputs.map(parseImagePrice)
  const invalid = inputs.some((input, index) => input.trim() !== "" && prices[index] === null)
  return invalid || prices.every((price) => price === null) ? null : prices
}
