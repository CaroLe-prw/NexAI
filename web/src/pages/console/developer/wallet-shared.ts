import { areAmountsHidden, HIDDEN_AMOUNT } from "@/lib/format"
import { localized, t } from "@/lib/i18n"
import type { PaymentMethodOption } from "@/lib/payment-methods"
import type { LedgerEntry, RechargeOrder, RechargeOrderStatus } from "@/lib/wallet"

export type { RechargeOrderStatus }

export type ConsumerLedgerKind =
  | "recharge"
  | "usage"
  | "refund"
  | "adjustment"
  | "referral_transfer"
  | "referral_reversal"
  | "redeem"

export type RechargeOrderRecord = RechargeOrder

export type ConsumerLedgerEntry = LedgerEntry

export const RECHARGE_STATUS_META: Record<
  RechargeOrderStatus,
  {
    label: string
    variant: "warning" | "success" | "destructive" | "secondary" | "outline"
  }
> = localized(() => ({
  pending: { label: t("待支付"), variant: "warning" },
  paid: { label: t("已支付"), variant: "success" },
  failed: { label: t("支付失败"), variant: "destructive" },
  closed: { label: t("已关闭"), variant: "secondary" },
  refunded: { label: t("已退款"), variant: "outline" },
}))

export const CONSUMER_LEDGER_META: Record<
  ConsumerLedgerKind,
  {
    label: string
    variant: "success" | "outline" | "secondary" | "default"
  }
> = localized(() => ({
  recharge: { label: t("在线充值"), variant: "success" },
  usage: { label: t("调用扣费"), variant: "outline" },
  refund: { label: t("订单退款"), variant: "secondary" },
  adjustment: { label: t("平台调账"), variant: "default" },
  referral_transfer: { label: t("返利转入"), variant: "success" },
  referral_reversal: { label: t("返利扣回"), variant: "secondary" },
  redeem: { label: t("兑换码充值"), variant: "success" },
}))

export function ledgerKindMeta(kind: string): {
  label: string
  variant: "success" | "outline" | "secondary" | "default"
} {
  return CONSUMER_LEDGER_META[kind as ConsumerLedgerKind] ?? { label: kind, variant: "outline" }
}

export function calculateRechargeQuote(
  amountMicros: number,
  method: PaymentMethodOption,
): {
  feeMicros: number
  totalUsdMicros: number
  payAmountMicros: number
} {
  const proportionalFee = Math.round((amountMicros * method.fee_bps) / 10_000)
  const feeMicros = proportionalFee + method.fee_fixed_micros
  const totalUsdMicros = amountMicros + feeMicros
  const payAmountMicros = Math.round((totalUsdMicros * method.exchange_rate_micros) / 1_000_000)
  return { feeMicros, totalUsdMicros, payAmountMicros }
}

export function creditedFromPayMicros(payMicros: number, method: PaymentMethodOption): number {
  const totalUsdMicros = Math.floor((payMicros / method.exchange_rate_micros) * 1_000_000)
  let credited = Math.floor(
    ((totalUsdMicros - method.fee_fixed_micros) * 10_000) / (10_000 + method.fee_bps),
  )
  while (credited > 0 && calculateRechargeQuote(credited, method).payAmountMicros > payMicros) {
    credited -= 1
  }
  return Math.max(0, credited)
}

export const PAY_AMOUNT_PRESETS: Record<"CNY" | "USD" | "USDT", readonly string[]> = {
  CNY: ["50", "100", "200", "500", "1000", "2000"],
  USD: ["10", "25", "50", "100", "200", "500"],
  USDT: ["10", "25", "50", "100", "200", "500"],
}

export function formatPresetAmount(value: string, currency: "CNY" | "USD" | "USDT"): string {
  if (currency === "CNY") return `¥${value}`
  if (currency === "USDT") return `${value} USDT`
  return `$${value}`
}

export function formatCurrencyFromMicros(
  micros: number,
  currency: "CNY" | "USD" | "USDT",
  digits = 2,
): string {
  if (areAmountsHidden()) return HIDDEN_AMOUNT
  const value = micros / 1_000_000
  const formatted = value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  if (currency === "CNY") return `¥${formatted}`
  if (currency === "USDT") return `${formatted} USDT`
  return `$${formatted}`
}

export function formatExchangeRate(
  exchangeRateMicros: number,
  currency: "CNY" | "USD" | "USDT",
): string {
  const rate = exchangeRateMicros / 1_000_000
  return `1 USD = ${rate.toFixed(rate % 1 === 0 ? 2 : 4).replace(/0+$/, "").replace(/\.$/, ".00")} ${currency}`
}

export function formatFeeRule(method: PaymentMethodOption): string {
  const parts: string[] = []
  if (method.fee_bps > 0) {
    parts.push(`${(method.fee_bps / 100).toFixed(method.fee_bps % 100 === 0 ? 1 : 2)}%`)
  }
  if (method.fee_fixed_micros > 0) {
    const fixed = (method.fee_fixed_micros / 1_000_000).toFixed(2)
    parts.push(`$${fixed}`)
  }
  return parts.length === 0 ? t("免手续费") : parts.join(" + ")
}

export function formatSignedUsd(micros: number): string {
  if (areAmountsHidden()) return HIDDEN_AMOUNT
  const abs = Math.abs(micros)
  const usd = abs / 1_000_000
  const formatted = usd.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: abs % 10_000 !== 0 ? 4 : 2,
  })
  if (micros > 0) return `+$${formatted}`
  if (micros < 0) return `-$${formatted}`
  return `$${formatted}`
}
