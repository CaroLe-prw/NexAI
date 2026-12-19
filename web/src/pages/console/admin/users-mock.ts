export type UserRole = "user" | "admin"
export type UserStatus = "active" | "disabled"
export type OAuthProvider = "github" | "google"
export type WalletKind = "consumer" | "merchant"

export type LedgerEntryKind =
  | "recharge"
  | "usage"
  | "earning"
  | "withdraw_freeze"
  | "withdraw_release"
  | "withdraw_paid"
  | "refund"
  | "adjustment"

export type AdminWalletRecord = {
  id: string
  user_id: string
  kind: WalletKind
  balance_micros: number
  frozen_micros: number
  updated_at_ms: number
}

export type AdminUserRecord = {
  id: string
  email: string
  display_name: string | null
  role: UserRole
  status: UserStatus
  email_verified_at_ms: number | null
  last_login_at_ms: number | null
  created_at_ms: number
  oauth_providers: OAuthProvider[]
  active_sessions: number
  merchant_name: string | null
  merchant_slug: string | null
  consumer_wallet: AdminWalletRecord
  merchant_wallet: AdminWalletRecord | null
}

export type AdminLedgerEntry = {
  id: number
  wallet_id: string
  user_id: string
  user_email: string
  wallet_kind: WalletKind
  kind: LedgerEntryKind
  amount_micros: number
  balance_after_micros: number
  ref_type: string | null
  ref_id: string | null
  memo: string | null
  created_at_ms: number
}

export const LEDGER_KIND_META: Record<
  LedgerEntryKind,
  {
    label: string
    variant: "default" | "secondary" | "outline" | "success" | "warning" | "destructive"
  }
> = {
  recharge: { label: "在线充值", variant: "success" },
  usage: { label: "调用扣费", variant: "outline" },
  earning: { label: "商户分账", variant: "success" },
  withdraw_freeze: { label: "提现冻结", variant: "warning" },
  withdraw_release: { label: "提现解冻", variant: "secondary" },
  withdraw_paid: { label: "提现打款", variant: "default" },
  refund: { label: "原路退款", variant: "secondary" },
  adjustment: { label: "人工调账", variant: "default" },
}

export const ADJUSTMENT_MEMO_PRESETS = [
  "客诉补偿：上游异常导致的超时请求费用退还",
  "线下对公转账充值补录，财务已核销银行回单",
  "新商户冷启动激励 / 平台活动测试额度发放",
  "异常计费差额核减，已与用户邮箱确认",
]

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export function createInitialAdminUsers(nowMs = Date.now()): {
  users: AdminUserRecord[]
  ledger: AdminLedgerEntry[]
} {
  const users: AdminUserRecord[] = [
    {
      id: "u-0194a8b1-7c21-7000-8000-000000000001",
      email: "admin@nexai.io",
      display_name: "平台超级管理员",
      role: "admin",
      status: "active",
      email_verified_at_ms: nowMs - 60 * DAY,
      last_login_at_ms: nowMs - 8 * MIN,
      created_at_ms: nowMs - 60 * DAY,
      oauth_providers: ["github"],
      active_sessions: 2,
      merchant_name: null,
      merchant_slug: null,
      consumer_wallet: {
        id: "w-c-001",
        user_id: "u-0194a8b1-7c21-7000-8000-000000000001",
        kind: "consumer",
        balance_micros: 120_500_000,
        frozen_micros: 0,
        updated_at_ms: nowMs - 2 * HOUR,
      },
      merchant_wallet: null,
    },
    {
      id: "u-0194a8b1-7c21-7000-8000-000000000002",
      email: "lin.chen@aurora-ai.dev",
      display_name: "林晨 · Aurora Studio",
      role: "user",
      status: "active",
      email_verified_at_ms: nowMs - 38 * DAY,
      last_login_at_ms: nowMs - 24 * MIN,
      created_at_ms: nowMs - 38 * DAY,
      oauth_providers: ["github", "google"],
      active_sessions: 3,
      merchant_name: "Aurora 算力节点",
      merchant_slug: "S001",
      consumer_wallet: {
        id: "w-c-002",
        user_id: "u-0194a8b1-7c21-7000-8000-000000000002",
        kind: "consumer",
        balance_micros: 486_240_000,
        frozen_micros: 0,
        updated_at_ms: nowMs - 18 * MIN,
      },
      merchant_wallet: {
        id: "w-m-002",
        user_id: "u-0194a8b1-7c21-7000-8000-000000000002",
        kind: "merchant",
        balance_micros: 2_845_600_000,
        frozen_micros: 800_000_000,
        updated_at_ms: nowMs - 12 * MIN,
      },
    },
    {
      id: "u-0194a8b1-7c21-7000-8000-000000000003",
      email: "ops@vertex-cloud.net",
      display_name: "Vertex 算力团队",
      role: "user",
      status: "active",
      email_verified_at_ms: nowMs - 29 * DAY,
      last_login_at_ms: nowMs - 3 * HOUR,
      created_at_ms: nowMs - 29 * DAY,
      oauth_providers: [],
      active_sessions: 1,
      merchant_name: "Vertex 官方直连",
      merchant_slug: "S002",
      consumer_wallet: {
        id: "w-c-003",
        user_id: "u-0194a8b1-7c21-7000-8000-000000000003",
        kind: "consumer",
        balance_micros: 35_000_000,
        frozen_micros: 0,
        updated_at_ms: nowMs - 2 * DAY,
      },
      merchant_wallet: {
        id: "w-m-003",
        user_id: "u-0194a8b1-7c21-7000-8000-000000000003",
        kind: "merchant",
        balance_micros: 1_190_320_000,
        frozen_micros: 0,
        updated_at_ms: nowMs - 40 * MIN,
      },
    },
    {
      id: "u-0194a8b1-7c21-7000-8000-000000000004",
      email: "kai.zhang@indiecraft.app",
      display_name: "张凯",
      role: "user",
      status: "active",
      email_verified_at_ms: nowMs - 14 * DAY,
      last_login_at_ms: nowMs - 45 * MIN,
      created_at_ms: nowMs - 14 * DAY,
      oauth_providers: ["google"],
      active_sessions: 2,
      merchant_name: null,
      merchant_slug: null,
      consumer_wallet: {
        id: "w-c-004",
        user_id: "u-0194a8b1-7c21-7000-8000-000000000004",
        kind: "consumer",
        balance_micros: -1_420_000,
        frozen_micros: 0,
        updated_at_ms: nowMs - 11 * MIN,
      },
      merchant_wallet: null,
    },
    {
      id: "u-0194a8b1-7c21-7000-8000-000000000005",
      email: "mia.wu@deepflow.io",
      display_name: "吴米娅",
      role: "user",
      status: "active",
      email_verified_at_ms: nowMs - 9 * DAY,
      last_login_at_ms: nowMs - 5 * HOUR,
      created_at_ms: nowMs - 9 * DAY,
      oauth_providers: ["github"],
      active_sessions: 1,
      merchant_name: null,
      merchant_slug: null,
      consumer_wallet: {
        id: "w-c-005",
        user_id: "u-0194a8b1-7c21-7000-8000-000000000005",
        kind: "consumer",
        balance_micros: 1_250_800_000,
        frozen_micros: 0,
        updated_at_ms: nowMs - 5 * HOUR,
      },
      merchant_wallet: null,
    },
    {
      id: "u-0194a8b1-7c21-7000-8000-000000000006",
      email: "abuse.bot99@temp-mail.xyz",
      display_name: "异常批量脚本账号",
      role: "user",
      status: "disabled",
      email_verified_at_ms: null,
      last_login_at_ms: nowMs - 3 * DAY,
      created_at_ms: nowMs - 4 * DAY,
      oauth_providers: [],
      active_sessions: 0,
      merchant_name: null,
      merchant_slug: null,
      consumer_wallet: {
        id: "w-c-006",
        user_id: "u-0194a8b1-7c21-7000-8000-000000000006",
        kind: "consumer",
        balance_micros: 18_500_000,
        frozen_micros: 0,
        updated_at_ms: nowMs - 3 * DAY,
      },
      merchant_wallet: null,
    },
    {
      id: "u-0194a8b1-7c21-7000-8000-000000000007",
      email: "audit@nexai.io",
      display_name: "财务复核专员",
      role: "admin",
      status: "active",
      email_verified_at_ms: nowMs - 50 * DAY,
      last_login_at_ms: nowMs - 1 * DAY,
      created_at_ms: nowMs - 50 * DAY,
      oauth_providers: [],
      active_sessions: 1,
      merchant_name: null,
      merchant_slug: null,
      consumer_wallet: {
        id: "w-c-007",
        user_id: "u-0194a8b1-7c21-7000-8000-000000000007",
        kind: "consumer",
        balance_micros: 0,
        frozen_micros: 0,
        updated_at_ms: nowMs - 50 * DAY,
      },
      merchant_wallet: null,
    },
  ]

  const ledger: AdminLedgerEntry[] = [
    {
      id: 10048,
      wallet_id: "w-c-004",
      user_id: "u-0194a8b1-7c21-7000-8000-000000000004",
      user_email: "kai.zhang@indiecraft.app",
      wallet_kind: "consumer",
      kind: "usage",
      amount_micros: -3_920_000,
      balance_after_micros: -1_420_000,
      ref_type: "usage_log",
      ref_id: "req_01JFK9X2A8M7Q1",
      memo: "流式请求长上下文结算（claude-opus-4-6）",
      created_at_ms: nowMs - 11 * MIN,
    },
    {
      id: 10047,
      wallet_id: "w-m-002",
      user_id: "u-0194a8b1-7c21-7000-8000-000000000002",
      user_email: "lin.chen@aurora-ai.dev",
      wallet_kind: "merchant",
      kind: "earning",
      amount_micros: 45_600_000,
      balance_after_micros: 2_845_600_000,
      ref_type: "usage_log",
      ref_id: "req_01JFK9W0Z3C2P8",
      memo: "网关分账入账（已扣平台抽成 5.0%）",
      created_at_ms: nowMs - 12 * MIN,
    },
    {
      id: 10046,
      wallet_id: "w-c-002",
      user_id: "u-0194a8b1-7c21-7000-8000-000000000002",
      user_email: "lin.chen@aurora-ai.dev",
      wallet_kind: "consumer",
      kind: "usage",
      amount_micros: -13_760_000,
      balance_after_micros: 486_240_000,
      ref_type: "usage_log",
      ref_id: "req_01JFK9T4D9N5K2",
      memo: "批量评测任务扣费",
      created_at_ms: nowMs - 18 * MIN,
    },
    {
      id: 10045,
      wallet_id: "w-m-002",
      user_id: "u-0194a8b1-7c21-7000-8000-000000000002",
      user_email: "lin.chen@aurora-ai.dev",
      wallet_kind: "merchant",
      kind: "withdraw_freeze",
      amount_micros: -800_000_000,
      balance_after_micros: 2_800_000_000,
      ref_type: "withdrawal",
      ref_id: "wd_20261218_009",
      memo: "商户提现申请冻结（USDT-TRC20 审核中）",
      created_at_ms: nowMs - 3 * HOUR,
    },
    {
      id: 10044,
      wallet_id: "w-c-005",
      user_id: "u-0194a8b1-7c21-7000-8000-000000000005",
      user_email: "mia.wu@deepflow.io",
      wallet_kind: "consumer",
      kind: "adjustment",
      amount_micros: 250_000_000,
      balance_after_micros: 1_250_800_000,
      ref_type: "admin_adjustment",
      ref_id: "ADJ-20261218-004",
      memo: "线下对公转账充值补录，财务已核销银行回单 #CN20261218A",
      created_at_ms: nowMs - 5 * HOUR,
    },
    {
      id: 10043,
      wallet_id: "w-c-002",
      user_id: "u-0194a8b1-7c21-7000-8000-000000000002",
      user_email: "lin.chen@aurora-ai.dev",
      wallet_kind: "consumer",
      kind: "recharge",
      amount_micros: 500_000_000,
      balance_after_micros: 500_000_000,
      ref_type: "recharge_order",
      ref_id: "rc_stripe_9f82a10c",
      memo: "Stripe 在线充值到账",
      created_at_ms: nowMs - 1 * DAY,
    },
    {
      id: 10042,
      wallet_id: "w-c-001",
      user_id: "u-0194a8b1-7c21-7000-8000-000000000001",
      user_email: "admin@nexai.io",
      wallet_kind: "consumer",
      kind: "adjustment",
      amount_micros: 100_000_000,
      balance_after_micros: 120_500_000,
      ref_type: "admin_adjustment",
      ref_id: "ADJ-20261217-001",
      memo: "平台内部压测与质量探测专用额度",
      created_at_ms: nowMs - 2 * DAY,
    },
    {
      id: 10041,
      wallet_id: "w-m-003",
      user_id: "u-0194a8b1-7c21-7000-8000-000000000003",
      user_email: "ops@vertex-cloud.net",
      wallet_kind: "merchant",
      kind: "withdraw_paid",
      amount_micros: -500_000_000,
      balance_after_micros: 1_190_320_000,
      ref_type: "withdrawal",
      ref_id: "wd_20261216_002",
      memo: "对公银行打款核销完成",
      created_at_ms: nowMs - 2 * DAY,
    },
    {
      id: 10040,
      wallet_id: "w-c-006",
      user_id: "u-0194a8b1-7c21-7000-8000-000000000006",
      user_email: "abuse.bot99@temp-mail.xyz",
      wallet_kind: "consumer",
      kind: "adjustment",
      amount_micros: -50_000_000,
      balance_after_micros: 18_500_000,
      ref_type: "admin_adjustment",
      ref_id: "ADJ-20261215-012",
      memo: "风控核减违规套利赠金并封禁账号",
      created_at_ms: nowMs - 3 * DAY,
    },
  ]

  return { users, ledger }
}

export function formatSignedUsdFromMicros(micros: number): string {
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

export function generateAdjustmentRefId(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, "0")
  const datePart = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
  const rand = Math.floor(100 + Math.random() * 900)
  return `ADJ-${datePart}-${rand}`
}
