import { areAmountsHidden, HIDDEN_AMOUNT } from "@/lib/format"
import type { LedgerGroup } from "@/lib/admin-users"
import { localized, t } from "@/lib/i18n"
import type { LedgerKind } from "@/lib/wallet"

export const LEDGER_GROUP_OPTIONS: readonly (readonly ["all" | LedgerGroup, string])[] = localized(() => [
  ["all", t("全部类型")],
  ["adjustment", t("人工调账")],
  ["recharge", t("充值")],
  ["usage", t("调用扣费")],
  ["earning", t("商户分账")],
  ["subsidy", t("检测补贴")],
  ["referral", t("邀请返利")],
  ["refund", t("原路退款")],
  ["withdraw", t("提现相关")],
])

export function ledgerKindMeta(kind: string) {
  return LEDGER_KIND_META[kind as LedgerKind] ?? { label: kind, variant: "outline" as const }
}

export const LEDGER_KIND_META: Record<
  LedgerKind,
  {
    label: string
    variant: "default" | "secondary" | "outline" | "success" | "warning" | "destructive"
  }
> = localized(() => ({
  recharge: { label: t("在线充值"), variant: "success" },
  usage: { label: t("调用扣费"), variant: "outline" },
  earning: { label: t("商户分账"), variant: "success" },
  withdraw_freeze: { label: t("提现冻结"), variant: "warning" },
  withdraw_release: { label: t("提现解冻"), variant: "secondary" },
  withdraw_paid: { label: t("提现打款"), variant: "default" },
  refund: { label: t("原路退款"), variant: "secondary" },
  adjustment: { label: t("人工调账"), variant: "default" },
  probe_subsidy: { label: t("检测补贴"), variant: "success" },
  referral_transfer: { label: t("返利转入"), variant: "success" },
  referral_reversal: { label: t("返利扣回"), variant: "warning" },
  redeem: { label: t("兑换码充值"), variant: "success" },
}))

export const ADJUSTMENT_MEMO_PRESETS = localized(() => [
  t("客诉补偿：上游异常导致的超时请求费用退还"),
  t("线下对公转账充值补录，财务已核销银行回单"),
  t("新商户冷启动激励 / 平台活动测试额度发放"),
  t("异常计费差额核减，已与用户邮箱确认"),
])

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
