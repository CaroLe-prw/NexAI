export type SettlementCurrency = "CNY" | "USD" | "USDT"

export type AccountFieldDef = {
  key: string
  label: string
  placeholder?: string
  required: boolean
}

export type PaymentMethodConfig = {
  code: string
  name: string
  description: string
  pay_currency: SettlementCurrency
  exchange_rate_micros: number
  fee_bps: number
  fee_fixed_micros: number
  min_amount_micros: number | null
  max_amount_micros: number | null
  is_active: boolean
  sort_order: number
  updated_at_ms: number
}

export type WithdrawalMethodConfig = {
  code: string
  name: string
  description: string
  account_fields: AccountFieldDef[]
  payout_currency: SettlementCurrency
  exchange_rate_micros: number
  fee_bps: number
  fee_fixed_micros: number
  min_amount_micros: number | null
  max_amount_micros: number | null
  is_active: boolean
  sort_order: number
  updated_at_ms: number
}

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
  return parts.length === 0 ? "免手续费" : parts.join(" + ")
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

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

export function createInitialPaymentConfigs(nowMs = Date.now()): {
  paymentMethods: PaymentMethodConfig[]
  withdrawalMethods: WithdrawalMethodConfig[]
} {
  const paymentMethods: PaymentMethodConfig[] = [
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
      sort_order: 10,
      updated_at_ms: nowMs - 6 * HOUR,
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
      sort_order: 20,
      updated_at_ms: nowMs - 2 * DAY,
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
      sort_order: 30,
      updated_at_ms: nowMs - 5 * DAY,
    },
    {
      code: "usdt_trc20",
      name: "USDT (TRC20)",
      description: "链上确认约 1-3 分钟自动入账，固定 $1 链上归集费",
      pay_currency: "USDT",
      exchange_rate_micros: 1_000_000,
      fee_bps: 0,
      fee_fixed_micros: 1_000_000,
      min_amount_micros: 20_000_000,
      max_amount_micros: 50_000_000_000,
      is_active: false,
      sort_order: 40,
      updated_at_ms: nowMs - 9 * DAY,
    },
  ]

  const withdrawalMethods: WithdrawalMethodConfig[] = [
    {
      code: "usdt_trc20",
      name: "USDT (TRC20)",
      description: "链上直付，审核通过后 2 小时内打款，支持大额高频提现",
      account_fields: [
        {
          key: "address",
          label: "TRC20 钱包地址",
          placeholder: "以 T 开头的 34 位波场地址",
          required: true,
        },
        {
          key: "memo",
          label: "备注标签",
          placeholder: "选填，如交易所备忘",
          required: false,
        },
      ],
      payout_currency: "USDT",
      exchange_rate_micros: 998_000,
      fee_bps: 50,
      fee_fixed_micros: 1_000_000,
      min_amount_micros: 50_000_000,
      max_amount_micros: 50_000_000_000,
      is_active: true,
      sort_order: 10,
      updated_at_ms: nowMs - 1 * DAY,
    },
    {
      code: "bank_cn",
      name: "对公银行转账 (CNY)",
      description: "支持国内企业对公账户结算，工作日 T+1 到账，可开具结算单",
      account_fields: [
        {
          key: "company_name",
          label: "收款企业户名",
          placeholder: "须与认证商户营业执照一致",
          required: true,
        },
        {
          key: "bank_name",
          label: "开户行名称",
          placeholder: "如：招商银行北京海淀支行",
          required: true,
        },
        {
          key: "account_no",
          label: "对公银行账号",
          placeholder: "请输入完整银行卡号或对公账号",
          required: true,
        },
      ],
      payout_currency: "CNY",
      exchange_rate_micros: 7_180_000,
      fee_bps: 100,
      fee_fixed_micros: 0,
      min_amount_micros: 200_000_000,
      max_amount_micros: 20_000_000_000,
      is_active: true,
      sort_order: 20,
      updated_at_ms: nowMs - 3 * DAY,
    },
    {
      code: "alipay",
      name: "支付宝企业收款",
      description: "小额快速结算，审核后当日打款至认证支付宝账号",
      account_fields: [
        {
          key: "alipay_account",
          label: "支付宝账号",
          placeholder: "手机号或邮箱",
          required: true,
        },
        {
          key: "real_name",
          label: "实名 / 企业户名",
          placeholder: "用于打款前姓名核验",
          required: true,
        },
      ],
      payout_currency: "CNY",
      exchange_rate_micros: 7_180_000,
      fee_bps: 100,
      fee_fixed_micros: 0,
      min_amount_micros: 50_000_000,
      max_amount_micros: 5_000_000_000,
      is_active: true,
      sort_order: 30,
      updated_at_ms: nowMs - 4 * DAY,
    },
  ]

  return { paymentMethods, withdrawalMethods }
}
