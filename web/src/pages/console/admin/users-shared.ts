import { areAmountsHidden, HIDDEN_AMOUNT } from "@/lib/format"
import type { LedgerGroup } from "@/lib/admin-users"
import type { LedgerKind } from "@/lib/wallet"

export const LEDGER_GROUP_OPTIONS: readonly (readonly ["all" | LedgerGroup, string])[] = [
  ["all", "全部类型"],
  ["adjustment", "人工调账"],
  ["recharge", "充值"],
  ["usage", "调用扣费"],
  ["earning", "商户分账"],
  ["subsidy", "检测补贴"],
  ["referral", "邀请返利"],
  ["refund", "原路退款"],
  ["withdraw", "提现相关"],
]

export function ledgerKindMeta(kind: string) {
  return LEDGER_KIND_META[kind as LedgerKind] ?? { label: kind, variant: "outline" as const }
}

export const LEDGER_KIND_META: Record<
  LedgerKind,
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
  probe_subsidy: { label: "检测补贴", variant: "success" },
  referral_transfer: { label: "返利转入", variant: "success" },
  referral_reversal: { label: "返利扣回", variant: "warning" },
}

export const ADJUSTMENT_MEMO_PRESETS = [
  "客诉补偿：上游异常导致的超时请求费用退还",
  "线下对公转账充值补录，财务已核销银行回单",
  "新商户冷启动激励 / 平台活动测试额度发放",
  "异常计费差额核减，已与用户邮箱确认",
]

export function formatSignedUsdFromMicros(micros: number): string {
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

export function generateAdjustmentRefId(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, "0")
  const datePart = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`
  const rand = crypto.getRandomValues(new Uint32Array(1))[0].toString(36).toUpperCase()
  return `ADJ-${datePart}-${rand}`
}
