import { t } from "@/lib/i18n"
import type { PayCurrency } from "@/lib/payment-methods"

export type SettlementCurrency = PayCurrency

export const METHOD_CODE_PATTERN = /^[a-z][a-z0-9_]{1,31}$/

export function formatCurrencyAmount(
  micros: number,
  currency: SettlementCurrency,
  digits = 2,
): string {
  const val = micros / 1_000_000
  const formatted = val.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  if (currency === "CNY") return `¥${formatted}`
  if (currency === "USDT") return `${formatted} USDT`
  return `$${formatted}`
}

export function formatRateMicros(exchangeRateMicros: number, currency: SettlementCurrency): string {
  const rate = exchangeRateMicros / 1_000_000
  const trimmed = rate.toFixed(4).replace(/0+$/, "").replace(/\.$/, ".00")
  return `1 USD = ${trimmed.includes(".") ? trimmed : `${trimmed}.00`} ${currency}`
}

export function formatFeeSummary(feeBps: number, feeFixedMicros: number): string {
  const parts: string[] = []
  if (feeBps > 0) {
    parts.push(`${(feeBps / 100).toFixed(feeBps % 100 === 0 ? 1 : 2)}%`)
  }
  if (feeFixedMicros > 0) {
    parts.push(`$${(feeFixedMicros / 1_000_000).toFixed(2)}`)
  }
  return parts.length === 0 ? t("免手续费") : parts.join(" + ")
}

export function previewRechargePayMicros(
  amountMicros: number,
  feeBps: number,
  feeFixedMicros: number,
  exchangeRateMicros: number,
): { feeMicros: number; payMicros: number } {
  const feeMicros = Math.round((amountMicros * feeBps) / 10_000) + feeFixedMicros
  const payMicros = Math.round(((amountMicros + feeMicros) * exchangeRateMicros) / 1_000_000)
  return { feeMicros, payMicros }
}

export function previewWithdrawalPayoutMicros(
  amountMicros: number,
  feeBps: number,
  feeFixedMicros: number,
  exchangeRateMicros: number,
): { feeMicros: number; payoutMicros: number } {
  const feeMicros = Math.round((amountMicros * feeBps) / 10_000) + feeFixedMicros
  const netMicros = Math.max(0, amountMicros - feeMicros)
  const payoutMicros = Math.round((netMicros * exchangeRateMicros) / 1_000_000)
  return { feeMicros, payoutMicros }
}
