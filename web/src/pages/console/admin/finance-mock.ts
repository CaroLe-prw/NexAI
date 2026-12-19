export type WithdrawalStatus = "pending" | "approved" | "rejected" | "paid"
export type RechargeOrderStatus = "pending" | "paid" | "failed" | "closed" | "refunded"
export type CurrencyCode = "CNY" | "USD" | "USDT"

export type AdminWithdrawalRecord = {
  id: string
  merchant_id: string
  merchant_name: string
  merchant_slug: string
  owner_email: string
  amount_micros: number
  method: string
  method_name: string
  account_info: Record<string, string>
  account_labels: Record<string, string>
  fee_micros: number
  payout_currency: CurrencyCode
  exchange_rate_micros: number
  payout_amount_micros: number
  status: WithdrawalStatus
  reviewed_by: string | null
  reviewed_at_ms: number | null
  reject_reason: string | null
  paid_at_ms: number | null
  created_at_ms: number
}

export type AdminRechargeOrderRecord = {
  id: string
  user_id: string
  user_email: string
  amount_micros: number
  pay_method: string
  pay_method_name: string
  pay_currency: CurrencyCode
  exchange_rate_micros: number
  fee_micros: number
  pay_amount_micros: number
  status: RechargeOrderStatus
  provider_trade_no: string | null
  paid_at_ms: number | null
  created_at_ms: number
}

export const WITHDRAWAL_STATUS_META: Record<
  WithdrawalStatus,
  {
    label: string
    variant: "warning" | "default" | "destructive" | "success"
  }
> = {
  pending: { label: "待审核", variant: "warning" },
  approved: { label: "待打款", variant: "default" },
  paid: { label: "已打款", variant: "success" },
  rejected: { label: "已驳回", variant: "destructive" },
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
  failed: { label: "失败", variant: "destructive" },
  closed: { label: "已关闭", variant: "secondary" },
  refunded: { label: "已退款", variant: "outline" },
}

export const WITHDRAWAL_REJECT_PRESETS = [
  "收款账户信息核验不通过，请核对钱包地址 / 银行账号后重新提交。",
  "近期上游渠道存在客诉争议订单，需待结算对账完成后再发起提现。",
  "收款主体与认证商户资料不一致，请更换为本人或认证企业账户。",
]

export function formatMoneyByCurrency(
  micros: number,
  currency: CurrencyCode,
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

export function formatRateSnapshot(exchangeRateMicros: number, currency: CurrencyCode): string {
  const rate = exchangeRateMicros / 1_000_000
  const clean = rate.toFixed(4).replace(/0+$/, "").replace(/\.$/, ".00")
  const normalized = clean.includes(".") ? clean : `${clean}.00`
  return `1 USD = ${normalized} ${currency}`
}

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export function createInitialFinanceData(nowMs = Date.now()): {
  withdrawals: AdminWithdrawalRecord[]
  recharges: AdminRechargeOrderRecord[]
} {
  const withdrawals: AdminWithdrawalRecord[] = [
    {
      id: "wd_20261218_009",
      merchant_id: "m-001",
      merchant_name: "Aurora 算力节点",
      merchant_slug: "S001",
      owner_email: "lin.chen@aurora-ai.dev",
      amount_micros: 800_000_000,
      method: "usdt_trc20",
      method_name: "USDT (TRC20)",
      account_info: {
        address: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
        network: "TRC20",
      },
      account_labels: {
        address: "收款钱包地址",
        network: "链网络",
      },
      fee_micros: 5_000_000,
      payout_currency: "USDT",
      exchange_rate_micros: 998_000,
      payout_amount_micros: 793_410_000,
      status: "pending",
      reviewed_by: null,
      reviewed_at_ms: null,
      reject_reason: null,
      paid_at_ms: null,
      created_at_ms: nowMs - 3 * HOUR,
    },
    {
      id: "wd_20261218_008",
      merchant_id: "m-002",
      merchant_name: "Vertex 官方直连",
      merchant_slug: "S002",
      owner_email: "ops@vertex-cloud.net",
      amount_micros: 1_200_000_000,
      method: "bank_cn",
      method_name: "对公银行转账 (CNY)",
      account_info: {
        company_name: "北京微泰克云计算科技有限公司",
        bank_name: "招商银行北京海淀支行",
        account_no: "1109 3847 2210 801",
      },
      account_labels: {
        company_name: "收款企业户名",
        bank_name: "开户行",
        account_no: "对公账号",
      },
      fee_micros: 12_000_000,
      payout_currency: "CNY",
      exchange_rate_micros: 7_180_000,
      payout_amount_micros: 8_529_840_000,
      status: "approved",
      reviewed_by: "admin@nexai.io",
      reviewed_at_ms: nowMs - 5 * HOUR,
      reject_reason: null,
      paid_at_ms: null,
      created_at_ms: nowMs - 8 * HOUR,
    },
    {
      id: "wd_20261217_005",
      merchant_id: "m-003",
      merchant_name: "Nimbus Cloud",
      merchant_slug: "S004",
      owner_email: "finance@nimbus.cloud",
      amount_micros: 350_000_000,
      method: "alipay",
      method_name: "支付宝企业收款",
      account_info: {
        alipay_account: "pay@nimbus.cloud",
        real_name: "上海宁布斯信息科技",
      },
      account_labels: {
        alipay_account: "支付宝账号",
        real_name: "认证户名",
      },
      fee_micros: 3_500_000,
      payout_currency: "CNY",
      exchange_rate_micros: 7_180_000,
      payout_amount_micros: 2_487_870_000,
      status: "pending",
      reviewed_by: null,
      reviewed_at_ms: null,
      reject_reason: null,
      paid_at_ms: null,
      created_at_ms: nowMs - 14 * HOUR,
    },
    {
      id: "wd_20261216_002",
      merchant_id: "m-002",
      merchant_name: "Vertex 官方直连",
      merchant_slug: "S002",
      owner_email: "ops@vertex-cloud.net",
      amount_micros: 500_000_000,
      method: "bank_cn",
      method_name: "对公银行转账 (CNY)",
      account_info: {
        company_name: "北京微泰克云计算科技有限公司",
        bank_name: "招商银行北京海淀支行",
        account_no: "1109 3847 2210 801",
      },
      account_labels: {
        company_name: "收款企业户名",
        bank_name: "开户行",
        account_no: "对公账号",
      },
      fee_micros: 5_000_000,
      payout_currency: "CNY",
      exchange_rate_micros: 7_200_000,
      payout_amount_micros: 3_564_000_000,
      status: "paid",
      reviewed_by: "audit@nexai.io",
      reviewed_at_ms: nowMs - 2 * DAY - 3 * HOUR,
      reject_reason: null,
      paid_at_ms: nowMs - 2 * DAY,
      created_at_ms: nowMs - 2 * DAY - 6 * HOUR,
    },
    {
      id: "wd_20261214_001",
      merchant_id: "m-003",
      merchant_name: "Nimbus Cloud",
      merchant_slug: "S004",
      owner_email: "finance@nimbus.cloud",
      amount_micros: 200_000_000,
      method: "usdt_trc20",
      method_name: "USDT (TRC20)",
      account_info: {
        address: "TXinvalidAddr8819201",
        network: "TRC20",
      },
      account_labels: {
        address: "收款钱包地址",
        network: "链网络",
      },
      fee_micros: 2_000_000,
      payout_currency: "USDT",
      exchange_rate_micros: 998_000,
      payout_amount_micros: 197_604_000,
      status: "rejected",
      reviewed_by: "admin@nexai.io",
      reviewed_at_ms: nowMs - 4 * DAY,
      reject_reason: "收款账户信息核验不通过，TRC20 钱包地址长度异常，已解冻退回收益钱包。",
      paid_at_ms: null,
      created_at_ms: nowMs - 4 * DAY - 2 * HOUR,
    },
  ]

  const recharges: AdminRechargeOrderRecord[] = [
    {
      id: "ord_20261218_91a4",
      user_id: "u-002",
      user_email: "lin.chen@aurora-ai.dev",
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
      id: "ord_20261217_80b1",
      user_id: "u-005",
      user_email: "mia.wu@deepflow.io",
      amount_micros: 500_000_000,
      pay_method: "stripe",
      pay_method_name: "Stripe 国际卡",
      pay_currency: "USD",
      exchange_rate_micros: 1_000_000,
      fee_micros: 14_800_000,
      pay_amount_micros: 514_800_000,
      status: "paid",
      provider_trade_no: "pi_3Qy4NmK2c9x8a0f1",
      paid_at_ms: nowMs - 11 * HOUR,
      created_at_ms: nowMs - 11 * HOUR - 2 * MIN,
    },
    {
      id: "ord_20261216_74c2",
      user_id: "u-002",
      user_email: "lin.chen@aurora-ai.dev",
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
      id: "ord_20261215_55d7",
      user_id: "u-004",
      user_email: "kai.zhang@indiecraft.app",
      amount_micros: 30_000_000,
      pay_method: "wechat",
      pay_method_name: "微信支付",
      pay_currency: "CNY",
      exchange_rate_micros: 7_220_000,
      fee_micros: 180_000,
      pay_amount_micros: 217_899_600,
      status: "failed",
      provider_trade_no: "wx_4200002491202612158821",
      paid_at_ms: null,
      created_at_ms: nowMs - 3 * DAY,
    },
    {
      id: "ord_20261211_33e9",
      user_id: "u-004",
      user_email: "kai.zhang@indiecraft.app",
      amount_micros: 50_000_000,
      pay_method: "stripe",
      pay_method_name: "Stripe 国际卡",
      pay_currency: "USD",
      exchange_rate_micros: 1_000_000,
      fee_micros: 1_750_000,
      pay_amount_micros: 51_750_000,
      status: "refunded",
      provider_trade_no: "pi_3Qx8KmL9a2b7c1d4",
      paid_at_ms: nowMs - 7 * DAY + 1 * MIN,
      created_at_ms: nowMs - 7 * DAY,
    },
  ]

  return { withdrawals, recharges }
}
