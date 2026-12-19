export type RechargeOrderStatus = "pending" | "paid" | "failed" | "closed" | "refunded"

export type ConsumerLedgerKind = "recharge" | "usage" | "refund" | "adjustment"

export type PaymentMethodOption = {
  code: string
  name: string
  description: string
  pay_currency: "CNY" | "USD" | "USDT"
  exchange_rate_micros: number
  fee_bps: number
  fee_fixed_micros: number
  min_amount_micros: number | null
  max_amount_micros: number | null
  is_active: boolean
  sort_order: number
  badge?: string
}

export type ConsumerWalletState = {
  id: string
  kind: "consumer"
  balance_micros: number
  frozen_micros: number
  updated_at_ms: number
}

export type RechargeOrderRecord = {
  id: string
  amount_micros: number
  pay_method: string
  pay_method_name: string
  pay_currency: "CNY" | "USD" | "USDT"
  exchange_rate_micros: number
  fee_micros: number
  pay_amount_micros: number
  status: RechargeOrderStatus
  provider_trade_no: string | null
  paid_at_ms: number | null
  created_at_ms: number
}

export type ConsumerLedgerEntry = {
  id: number
  wallet_id: string
  kind: ConsumerLedgerKind
  amount_micros: number
  balance_after_micros: number
  ref_type: string | null
  ref_id: string | null
  memo: string | null
  created_at_ms: number
}

export const RECHARGE_STATUS_META: Record<
  RechargeOrderStatus,
  {
    label: string
    variant: "warning" | "success" | "destructive" | "secondary" | "outline"
  }
> = {
  pending: { label: "待支付", variant: "warning" },
  paid: { label: "已支付", variant: "success" },
  failed: { label: "支付失败", variant: "destructive" },
  closed: { label: "已关闭", variant: "secondary" },
  refunded: { label: "已退款", variant: "outline" },
}

export const CONSUMER_LEDGER_META: Record<
  ConsumerLedgerKind,
  {
    label: string
    variant: "success" | "outline" | "secondary" | "default"
  }
> = {
  recharge: { label: "在线充值", variant: "success" },
  usage: { label: "调用扣费", variant: "outline" },
  refund: { label: "订单退款", variant: "secondary" },
  adjustment: { label: "平台调账", variant: "default" },
}

export const PAYMENT_METHODS: PaymentMethodOption[] = [
  {
    code: "alipay",
    name: "支付宝",
    description: "扫码即时到账，按实时人民币汇率折算，免渠道手续费",
    pay_currency: "CNY",
    exchange_rate_micros: 7_200_000,
    fee_bps: 0,
    fee_fixed_micros: 0,
    min_amount_micros: 5_000_000,
    max_amount_micros: 5_000_000_000,
    is_active: true,
    sort_order: 1,
    badge: "推荐 · 0 手续费",
  },
  {
    code: "wechat",
    name: "微信支付",
    description: "微信扫码快捷支付，实时入账消费钱包",
    pay_currency: "CNY",
    exchange_rate_micros: 7_220_000,
    fee_bps: 60,
    fee_fixed_micros: 0,
    min_amount_micros: 5_000_000,
    max_amount_micros: 2_000_000_000,
    is_active: true,
    sort_order: 2,
  },
  {
    code: "stripe",
    name: "Stripe 国际卡",
    description: "支持 Visa / Mastercard / Apple Pay，美元直接结算",
    pay_currency: "USD",
    exchange_rate_micros: 1_000_000,
    fee_bps: 290,
    fee_fixed_micros: 300_000,
    min_amount_micros: 10_000_000,
    max_amount_micros: 10_000_000_000,
    is_active: true,
    sort_order: 3,
  },
  {
    code: "usdt_trc20",
    name: "USDT (TRC20)",
    description: "链上确认约 1-3 分钟自动入账，1:1 锚定美元",
    pay_currency: "USDT",
    exchange_rate_micros: 1_000_000,
    fee_bps: 0,
    fee_fixed_micros: 1_000_000,
    min_amount_micros: 20_000_000,
    max_amount_micros: 50_000_000_000,
    is_active: true,
    sort_order: 4,
  },
]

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

export function formatCurrencyFromMicros(
  micros: number,
  currency: "CNY" | "USD" | "USDT",
  digits = 2,
): string {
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
  return parts.length === 0 ? "免手续费" : parts.join(" + ")
}

export function formatSignedUsd(micros: number): string {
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

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export function createInitialWalletData(nowMs = Date.now()): {
  wallet: ConsumerWalletState
  orders: RechargeOrderRecord[]
  ledger: ConsumerLedgerEntry[]
} {
  const walletId = "w-consumer-dev-01"
  const wallet: ConsumerWalletState = {
    id: walletId,
    kind: "consumer",
    balance_micros: 142_680_000,
    frozen_micros: 0,
    updated_at_ms: nowMs - 14 * MIN,
  }

  const orders: RechargeOrderRecord[] = [
    {
      id: "ord_20261218_91a4",
      amount_micros: 50_000_000,
      pay_method: "alipay",
      pay_method_name: "支付宝",
      pay_currency: "CNY",
      exchange_rate_micros: 7_200_000,
      fee_micros: 0,
      pay_amount_micros: 360_000_000,
      status: "pending",
      provider_trade_no: null,
      paid_at_ms: null,
      created_at_ms: nowMs - 18 * MIN,
    },
    {
      id: "ord_20261216_74c2",
      amount_micros: 100_000_000,
      pay_method: "alipay",
      pay_method_name: "支付宝",
      pay_currency: "CNY",
      exchange_rate_micros: 7_200_000,
      fee_micros: 0,
      pay_amount_micros: 720_000_000,
      status: "paid",
      provider_trade_no: "2026121622001483920118",
      paid_at_ms: nowMs - 2 * DAY + 2 * MIN,
      created_at_ms: nowMs - 2 * DAY,
    },
    {
      id: "ord_20261211_33e9",
      amount_micros: 50_000_000,
      pay_method: "stripe",
      pay_method_name: "Stripe 国际卡",
      pay_currency: "USD",
      exchange_rate_micros: 1_000_000,
      fee_micros: 1_750_000,
      pay_amount_micros: 51_750_000,
      status: "paid",
      provider_trade_no: "pi_3Qx8KmL9a2b7c1d4",
      paid_at_ms: nowMs - 7 * DAY + 1 * MIN,
      created_at_ms: nowMs - 7 * DAY,
    },
    {
      id: "ord_20261204_12b0",
      amount_micros: 25_000_000,
      pay_method: "wechat",
      pay_method_name: "微信支付",
      pay_currency: "CNY",
      exchange_rate_micros: 7_220_000,
      fee_micros: 150_000,
      pay_amount_micros: 181_583_000,
      status: "closed",
      provider_trade_no: null,
      paid_at_ms: null,
      created_at_ms: nowMs - 14 * DAY,
    },
    {
      id: "ord_20261129_08f5",
      amount_micros: 20_000_000,
      pay_method: "alipay",
      pay_method_name: "支付宝",
      pay_currency: "CNY",
      exchange_rate_micros: 7_180_000,
      fee_micros: 0,
      pay_amount_micros: 143_600_000,
      status: "refunded",
      provider_trade_no: "2026112922001419820042",
      paid_at_ms: nowMs - 19 * DAY + 1 * MIN,
      created_at_ms: nowMs - 19 * DAY,
    },
  ]

  const ledger: ConsumerLedgerEntry[] = [
    {
      id: 20418,
      wallet_id: walletId,
      kind: "usage",
      amount_micros: -1_840_000,
      balance_after_micros: 142_680_000,
      ref_type: "usage_log",
      ref_id: "req_01JFL2M8Q9A1W3",
      memo: "网关调用扣费（claude-sonnet-4-5 · 缓存命中 86%）",
      created_at_ms: nowMs - 14 * MIN,
    },
    {
      id: 20417,
      wallet_id: walletId,
      kind: "usage",
      amount_micros: -5_480_000,
      balance_after_micros: 144_520_000,
      ref_type: "usage_log",
      ref_id: "req_01JFL0V1K4N8P6",
      memo: "网关调用扣费（claude-opus-4-6 · 长上下文）",
      created_at_ms: nowMs - 4 * HOUR,
    },
    {
      id: 20416,
      wallet_id: walletId,
      kind: "recharge",
      amount_micros: 100_000_000,
      balance_after_micros: 150_000_000,
      ref_type: "recharge_order",
      ref_id: "ord_20261216_74c2",
      memo: "支付宝在线充值到账（实付 ¥720.00 CNY，汇率 7.20）",
      created_at_ms: nowMs - 2 * DAY + 2 * MIN,
    },
    {
      id: 20415,
      wallet_id: walletId,
      kind: "adjustment",
      amount_micros: 5_000_000,
      balance_after_micros: 50_000_000,
      ref_type: "admin_adjustment",
      ref_id: "ADJ-20261214-008",
      memo: "上游波动超时请求补偿返还",
      created_at_ms: nowMs - 4 * DAY,
    },
    {
      id: 20414,
      wallet_id: walletId,
      kind: "usage",
      amount_micros: -12_350_000,
      balance_after_micros: 45_000_000,
      ref_type: "usage_log",
      ref_id: "req_01JF9X8P0T2D5B",
      memo: "批量代码审查任务调用扣费（gpt-5.2）",
      created_at_ms: nowMs - 5 * DAY,
    },
    {
      id: 20413,
      wallet_id: walletId,
      kind: "recharge",
      amount_micros: 50_000_000,
      balance_after_micros: 57_350_000,
      ref_type: "recharge_order",
      ref_id: "ord_20261211_33e9",
      memo: "Stripe 国际卡充值到账（实付 $51.75 USD，含手续费 $1.75）",
      created_at_ms: nowMs - 7 * DAY + 1 * MIN,
    },
    {
      id: 20412,
      wallet_id: walletId,
      kind: "refund",
      amount_micros: -20_000_000,
      balance_after_micros: 7_350_000,
      ref_type: "recharge_order",
      ref_id: "ord_20261129_08f5",
      memo: "重复下单申请原路退款核销",
      created_at_ms: nowMs - 18 * DAY,
    },
  ]

  return { wallet, orders, ledger }
}
