import {
  ArrowRightIcon,
  BanknoteIcon,
  CheckCircle2Icon,
  CheckIcon,
  ClockIcon,
  CopyIcon,
  CreditCardIcon,
  EyeIcon,
  RotateCcwIcon,
  SearchIcon,
  ShieldAlertIcon,
  StoreIcon,
  XCircleIcon,
} from "lucide-react"
import { useMemo, useState, type FormEvent } from "react"
import { useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatTimestampMinutes, formatUsdFromMicros } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import {
  createInitialFinanceData,
  formatMoneyByCurrency,
  formatRateSnapshot,
  RECHARGE_STATUS_META,
  WITHDRAWAL_REJECT_PRESETS,
  WITHDRAWAL_STATUS_META,
  type AdminRechargeOrderRecord,
  type AdminWithdrawalRecord,
  type RechargeOrderStatus,
  type WithdrawalStatus,
} from "./finance-mock"

type FinanceTab = "withdrawals" | "recharges"

export function AdminFinancePage() {
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const initial = useMemo(() => createInitialFinanceData(), [])
  const [withdrawals, setWithdrawals] = useState<AdminWithdrawalRecord[]>(() => initial.withdrawals)
  const [recharges, setRecharges] = useState<AdminRechargeOrderRecord[]>(() => initial.recharges)

  const rawTab = searchParams.get("tab")
  const tab: FinanceTab = rawTab === "recharges" ? "recharges" : "withdrawals"

  function switchTab(next: FinanceTab) {
    setSearchParams(next === "withdrawals" ? {} : { tab: next }, { replace: true })
  }

  // 筛选状态
  const [wdSearch, setWdSearch] = useState("")
  const [wdStatus, setWdStatus] = useState<"all" | WithdrawalStatus>("all")
  const [rcSearch, setRcSearch] = useState("")
  const [rcStatus, setRcStatus] = useState<"all" | RechargeOrderStatus>("all")

  // 弹窗与交互状态
  const [copiedText, setCopiedText] = useState<string | null>(null)
  const [detailWithdrawal, setDetailWithdrawal] = useState<AdminWithdrawalRecord | null>(null)
  const [approveTarget, setApproveTarget] = useState<AdminWithdrawalRecord | null>(null)
  const [paidTarget, setPaidTarget] = useState<AdminWithdrawalRecord | null>(null)
  const [rejectTarget, setRejectTarget] = useState<AdminWithdrawalRecord | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [refundTarget, setRefundTarget] = useState<AdminRechargeOrderRecord | null>(null)

  const stats = useMemo(() => {
    let pendingCount = 0
    let pendingMicros = 0
    let approvedCount = 0
    let approvedMicros = 0
    let paidCount = 0
    let paidMicros = 0
    let wdFeeMicros = 0

    for (const w of withdrawals) {
      if (w.status === "pending") {
        pendingCount += 1
        pendingMicros += w.amount_micros
      } else if (w.status === "approved") {
        approvedCount += 1
        approvedMicros += w.amount_micros
      } else if (w.status === "paid") {
        paidCount += 1
        paidMicros += w.amount_micros
        wdFeeMicros += w.fee_micros
      }
    }

    let rcPaidCount = 0
    let rcPaidMicros = 0
    let rcPendingCount = 0
    let rcRefundedCount = 0
    for (const r of recharges) {
      if (r.status === "paid") {
        rcPaidCount += 1
        rcPaidMicros += r.amount_micros
      } else if (r.status === "pending") {
        rcPendingCount += 1
      } else if (r.status === "refunded") {
        rcRefundedCount += 1
      }
    }

    return {
      pendingCount,
      pendingMicros,
      approvedCount,
      approvedMicros,
      paidCount,
      paidMicros,
      wdFeeMicros,
      rcPaidCount,
      rcPaidMicros,
      rcPendingCount,
      rcRefundedCount,
    }
  }, [withdrawals, recharges])

  const filteredWithdrawals = useMemo(() => {
    const q = wdSearch.trim().toLowerCase()
    return withdrawals.filter((w) => {
      if (wdStatus !== "all" && w.status !== wdStatus) return false
      if (!q) return true
      const acctValues = Object.values(w.account_info).join(" ").toLowerCase()
      return (
        w.id.toLowerCase().includes(q) ||
        w.merchant_name.toLowerCase().includes(q) ||
        w.merchant_slug.toLowerCase().includes(q) ||
        w.owner_email.toLowerCase().includes(q) ||
        w.method_name.toLowerCase().includes(q) ||
        acctValues.includes(q)
      )
    })
  }, [withdrawals, wdSearch, wdStatus])

  const filteredRecharges = useMemo(() => {
    const q = rcSearch.trim().toLowerCase()
    return recharges.filter((r) => {
      if (rcStatus !== "all" && r.status !== rcStatus) return false
      if (!q) return true
      return (
        r.id.toLowerCase().includes(q) ||
        r.user_email.toLowerCase().includes(q) ||
        r.pay_method_name.toLowerCase().includes(q) ||
        (r.provider_trade_no ?? "").toLowerCase().includes(q)
      )
    })
  }, [recharges, rcSearch, rcStatus])

  async function handleCopy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedText(text)
      toast.success(`已复制${label}：${text}`)
      window.setTimeout(() => setCopiedText((prev) => (prev === text ? null : prev)), 1500)
    } catch {
      toast.error("复制失败，请手动选中复制")
    }
  }

  function handleConfirmApprove() {
    if (!approveTarget) return
    const target = approveTarget
    const now = Date.now()
    setWithdrawals((prev) =>
      prev.map((w) =>
        w.id === target.id
          ? { ...w, status: "approved", reviewed_by: "admin@nexai.io", reviewed_at_ms: now }
          : w,
      ),
    )
    setApproveTarget(null)
    toast.success(
      `提现申请 ${target.id} 已审核通过并进入待打款队列（应打款 ${formatMoneyByCurrency(target.payout_amount_micros, target.payout_currency)}）`,
      "审核通过",
    )
  }

  function handleConfirmPaid() {
    if (!paidTarget) return
    const target = paidTarget
    const now = Date.now()
    setWithdrawals((prev) =>
      prev.map((w) => (w.id === target.id ? { ...w, status: "paid", paid_at_ms: now } : w)),
    )
    setPaidTarget(null)
    toast.success(
      `已确认打款并核销冻结金额 ${formatUsdFromMicros(target.amount_micros)}，已写入 withdraw_paid 账本流水`,
      "打款核销完成",
    )
  }

  function handleRejectSubmit(e: FormEvent) {
    e.preventDefault()
    if (!rejectTarget) return
    const clean = rejectReason.trim()
    if (clean.length < 4) {
      toast.error("请填写至少 4 个字的驳回原因，便于商户核实整改", "原因过短")
      return
    }
    const target = rejectTarget
    const now = Date.now()
    setWithdrawals((prev) =>
      prev.map((w) =>
        w.id === target.id
          ? {
              ...w,
              status: "rejected",
              reviewed_by: "admin@nexai.io",
              reviewed_at_ms: now,
              reject_reason: clean,
            }
          : w,
      ),
    )
    setRejectTarget(null)
    setRejectReason("")
    toast.success(
      `已驳回 ${target.id}，冻结金额 ${formatUsdFromMicros(target.amount_micros)} 已自动解冻退回商户收益钱包（withdraw_release）`,
      "已驳回并解冻",
    )
  }

  function handleConfirmRefund() {
    if (!refundTarget) return
    const target = refundTarget
    setRecharges((prev) =>
      prev.map((r) => (r.id === target.id ? { ...r, status: "refunded" } : r)),
    )
    setRefundTarget(null)
    toast.success(
      `订单 ${target.id} 已标记退款并同步扣减用户消费钱包 ${formatUsdFromMicros(target.amount_micros)}`,
      "已处理退款",
    )
  }

  function handleResetDemo() {
    const fresh = createInitialFinanceData()
    setWithdrawals(fresh.withdrawals)
    setRecharges(fresh.recharges)
    setWdSearch("")
    setWdStatus("all")
    setRcSearch("")
    setRcStatus("all")
    toast.success("已恢复默认财务与提现演示数据")
  }

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">财务与提现审核</h1>
            <Badge variant="default">前端原型</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            处理商户收益提现工作流（冻结 → 审核通过 → 确认打款核销 / 驳回解冻），按渠道交易号检索核对全平台用户充值订单
          </p>
        </div>

        <Button size="sm" variant="outline" onClick={handleResetDemo}>
          <RotateCcwIcon />
          重置示例数据
        </Button>
      </div>

      {/* 四张 KPI 卡片 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>待审核提现申请</span>
            <ClockIcon className="size-4 text-warning" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">
              {stats.pendingCount}
            </span>
            <span className="text-xs text-muted-foreground">笔待审批</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">冻结总额</span>
            <span className="font-mono font-semibold text-warning">
              {formatUsdFromMicros(stats.pendingMicros)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>待打款队列</span>
            <BanknoteIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">
              {stats.approvedCount}
            </span>
            <span className="text-xs text-muted-foreground">笔已审待付</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">待核销总额</span>
            <span className="font-mono font-semibold text-primary">
              {formatUsdFromMicros(stats.approvedMicros)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>累计已打款提现</span>
            <CheckCircle2Icon className="size-4 text-success" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(stats.paidMicros)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>已完成 {stats.paidCount} 笔</span>
            <span className="font-mono">提现费 {formatUsdFromMicros(stats.wdFeeMicros)}</span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>用户在线充值入账</span>
            <CreditCardIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-success">
            {formatUsdFromMicros(stats.rcPaidMicros)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>成功 {stats.rcPaidCount} 笔</span>
            <span>
              待付 {stats.rcPendingCount} · 退款 {stats.rcRefundedCount}
            </span>
          </div>
        </div>
      </div>

      {/* 子标签页 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => switchTab("withdrawals")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "withdrawals"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <BanknoteIcon className="size-3.5" />
            <span>商户提现审核</span>
            {stats.pendingCount + stats.approvedCount > 0 && (
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                  tab === "withdrawals"
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-warning/15 text-warning",
                )}
              >
                {stats.pendingCount} 待审 / {stats.approvedCount} 待打款
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => switchTab("recharges")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "recharges"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <CreditCardIcon className="size-3.5" />
            <span>用户充值订单对账</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                tab === "recharges" ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {recharges.length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
          <span className="rounded-md border bg-card px-2 py-0.5">withdrawals</span>
          <span className="rounded-md border bg-card px-2 py-0.5">recharge_orders</span>
          <span className="rounded-md border bg-card px-2 py-0.5">ledger_entries</span>
        </div>
      </div>

      {tab === "withdrawals" ? (
        <div className="space-y-4">
          {/* 提现筛选栏 */}
          <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 lg:max-w-sm">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={wdSearch}
                onChange={(e) => setWdSearch(e.target.value)}
                placeholder="搜索提现单号、商户名称、前缀或收款账户..."
                className="h-9 pl-8 text-xs"
              />
            </div>

            <div className="inline-flex flex-wrap rounded-xl border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  ["all", "全部状态"],
                  ["pending", "待审核"],
                  ["approved", "待打款"],
                  ["paid", "已打款"],
                  ["rejected", "已驳回"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setWdStatus(key)}
                  className={cn(
                    "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                    wdStatus === key
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* 提现卡片列表 */}
          {filteredWithdrawals.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
              <BanknoteIcon className="mx-auto size-7 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-semibold">没有匹配的商户提现申请</div>
              <p className="mt-1 text-xs text-muted-foreground">
                尝试切换状态标签或清空搜索关键词。
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredWithdrawals.map((w) => {
                const meta = WITHDRAWAL_STATUS_META[w.status]
                const netUsdMicros = w.amount_micros - w.fee_micros

                return (
                  <div
                    key={w.id}
                    className="rounded-2xl border bg-card p-4 shadow-2xs transition-colors sm:p-5"
                  >
                    {/* 顶部单号、商户、状态与操作 */}
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-foreground">{w.id}</span>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          <Badge variant="outline">
                            <StoreIcon />
                            {w.merchant_name} ({w.merchant_slug})
                          </Badge>
                          <Badge variant="secondary" className="text-[11px]">
                            {w.method_name}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                          <span className="font-mono">{w.owner_email}</span>
                          <span>申请于 {formatTimestampMinutes(w.created_at_ms)}</span>
                          {w.reviewed_by && w.reviewed_at_ms && (
                            <span>
                              审核：{w.reviewed_by}（{formatTimestampMinutes(w.reviewed_at_ms)}）
                            </span>
                          )}
                          {w.paid_at_ms && (
                            <span className="text-success">
                              打款完成：{formatTimestampMinutes(w.paid_at_ms)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setDetailWithdrawal(w)}
                        >
                          <EyeIcon />
                          核对详情
                        </Button>

                        {w.status === "pending" && (
                          <>
                            <Button size="xs" onClick={() => setApproveTarget(w)}>
                              <CheckCircle2Icon />
                              审核通过
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => {
                                setRejectTarget(w)
                                setRejectReason("")
                              }}
                            >
                              <XCircleIcon />
                              驳回解冻
                            </Button>
                          </>
                        )}

                        {w.status === "approved" && (
                          <>
                            <Button size="xs" onClick={() => setPaidTarget(w)}>
                              <BanknoteIcon />
                              确认已打款
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => {
                                setRejectTarget(w)
                                setRejectReason("")
                              }}
                            >
                              <XCircleIcon />
                              驳回解冻
                            </Button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* 金额核算 + 动态收款账户快照 */}
                    <div className="mt-4 grid grid-cols-1 gap-3 border-t pt-3.5 lg:grid-cols-12">
                      {/* 左侧 6 列：快照金额与汇率算式 */}
                      <div className="grid grid-cols-2 gap-2.5 rounded-xl border bg-background/70 p-3 sm:grid-cols-4 lg:col-span-6">
                        <div>
                          <div className="text-[11px] text-muted-foreground">申请冻结 (USD)</div>
                          <div className="mt-0.5 font-mono text-sm font-semibold text-foreground">
                            {formatUsdFromMicros(w.amount_micros)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted-foreground">提现手续费</div>
                          <div className="mt-0.5 font-mono text-sm font-medium text-muted-foreground">
                            -{formatUsdFromMicros(w.fee_micros)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted-foreground">扣费后净额</div>
                          <div className="mt-0.5 font-mono text-sm font-medium text-foreground">
                            {formatUsdFromMicros(netUsdMicros)}
                          </div>
                          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                            {formatRateSnapshot(w.exchange_rate_micros, w.payout_currency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-muted-foreground">
                            实际应打款 ({w.payout_currency})
                          </div>
                          <div className="mt-0.5 font-mono text-sm font-bold text-primary">
                            {formatMoneyByCurrency(w.payout_amount_micros, w.payout_currency)}
                          </div>
                        </div>
                      </div>

                      {/* 右侧 6 列：动态 account_info 收款信息 */}
                      <div className="rounded-xl border bg-background/70 p-3 lg:col-span-6">
                        <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                          <span>动态收款账户快照（account_info）</span>
                          <span className="font-mono">{w.method}</span>
                        </div>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {Object.entries(w.account_info).map(([key, value]) => (
                            <div
                              key={key}
                              className="flex items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="text-[10px] text-muted-foreground">
                                  {w.account_labels[key] ?? key}
                                </div>
                                <div className="truncate font-mono text-[11px] font-medium text-foreground">
                                  {value}
                                </div>
                              </div>
                              <button
                                type="button"
                                title="复制"
                                onClick={() =>
                                  void handleCopy(value, w.account_labels[key] ?? key)
                                }
                                className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                              >
                                {copiedText === value ? (
                                  <CheckIcon className="size-3 text-success" />
                                ) : (
                                  <CopyIcon className="size-3" />
                                )}
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>

                    {w.reject_reason && (
                      <div className="mt-3 flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">
                        <ShieldAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span>驳回原因：{w.reject_reason}</span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* 充值订单检索栏 */}
          <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 lg:max-w-md">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={rcSearch}
                onChange={(e) => setRcSearch(e.target.value)}
                placeholder="按渠道交易号 provider_trade_no、订单号或用户邮箱检索..."
                className="h-9 pl-8 font-mono text-xs"
              />
            </div>

            <div className="inline-flex flex-wrap rounded-xl border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  ["all", "全部状态"],
                  ["pending", "待支付"],
                  ["paid", "已支付"],
                  ["refunded", "已退款"],
                  ["failed", "失败"],
                  ["closed", "已关闭"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setRcStatus(key)}
                  className={cn(
                    "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                    rcStatus === key
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* 充值订单表格 */}
          {filteredRecharges.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
              <CreditCardIcon className="mx-auto size-7 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-semibold">没有匹配的用户充值订单</div>
              <p className="mt-1 text-xs text-muted-foreground">
                尝试输入渠道交易号或切换订单状态重新检索。
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">订单号 / 下单时间</th>
                      <th className="px-4 py-3 font-medium">充值用户</th>
                      <th className="px-4 py-3 font-medium">渠道与汇率快照</th>
                      <th className="px-4 py-3 text-right font-medium">到账 / 手续费</th>
                      <th className="px-4 py-3 text-right font-medium">用户实付</th>
                      <th className="px-4 py-3 font-medium">渠道交易号 (provider_trade_no)</th>
                      <th className="px-4 py-3 font-medium">状态</th>
                      <th className="px-4 py-3 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredRecharges.map((r) => {
                      const meta = RECHARGE_STATUS_META[r.status]
                      return (
                        <tr key={r.id} className="transition-colors hover:bg-muted/25">
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <div className="font-mono font-semibold text-foreground">{r.id}</div>
                            <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                              {formatTimestampMinutes(r.created_at_ms)}
                            </div>
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap font-mono text-foreground">
                            {r.user_email}
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <div className="font-medium text-foreground">{r.pay_method_name}</div>
                            <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                              {formatRateSnapshot(r.exchange_rate_micros, r.pay_currency)}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right align-top whitespace-nowrap">
                            <div className="font-mono font-semibold text-foreground">
                              {formatUsdFromMicros(r.amount_micros)}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                              费 {formatUsdFromMicros(r.fee_micros)}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right align-top font-mono font-semibold whitespace-nowrap text-foreground">
                            {formatMoneyByCurrency(r.pay_amount_micros, r.pay_currency)}
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            {r.provider_trade_no ? (
                              <button
                                type="button"
                                onClick={() => void handleCopy(r.provider_trade_no!, "渠道交易号")}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-[11px] text-foreground hover:bg-muted"
                              >
                                <span>{r.provider_trade_no}</span>
                                {copiedText === r.provider_trade_no ? (
                                  <CheckIcon className="size-3 text-success" />
                                ) : (
                                  <CopyIcon className="size-3 text-muted-foreground" />
                                )}
                              </button>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <Badge variant={meta.variant}>{meta.label}</Badge>
                            {r.paid_at_ms && (
                              <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                                {formatTimestampMinutes(r.paid_at_ms)}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right align-top whitespace-nowrap">
                            {r.status === "paid" ? (
                              <Button
                                size="xs"
                                variant="outline"
                                className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => setRefundTarget(r)}
                              >
                                标记退款
                              </Button>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">—</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 底部原型提示条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/60 px-4 py-2.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2Icon className="size-3.5 text-primary" />
          当前页面为前端 UI 原型（对应数据库表 <code className="font-mono">withdrawals</code> /{" "}
          <code className="font-mono">recharge_orders</code> /{" "}
          <code className="font-mono">ledger_entries</code>），审核、打款与退款状态流转在本地模拟生效。
        </span>
        <Button size="xs" variant="ghost" onClick={handleResetDemo}>
          <RotateCcwIcon />
          重置示例数据
        </Button>
      </div>

      {/* 提现核对详情弹窗 */}
      <Dialog
        open={detailWithdrawal !== null}
        onOpenChange={(open) => {
          if (!open) setDetailWithdrawal(null)
        }}
      >
        <DialogContent className="max-w-lg space-y-4">
          {detailWithdrawal && (
            <>
              <div className="space-y-1 pr-6">
                <div className="flex items-center gap-2">
                  <DialogTitle className="font-mono text-base">{detailWithdrawal.id}</DialogTitle>
                  <Badge variant={WITHDRAWAL_STATUS_META[detailWithdrawal.status].variant}>
                    {WITHDRAWAL_STATUS_META[detailWithdrawal.status].label}
                  </Badge>
                </div>
                <DialogDescription>
                  {detailWithdrawal.merchant_name} ({detailWithdrawal.merchant_slug}) ·{" "}
                  {detailWithdrawal.owner_email}
                </DialogDescription>
              </div>

              {/* 状态工作流进度 */}
              <div className="flex items-center justify-between rounded-xl border bg-muted/30 px-3.5 py-2.5 text-[11px]">
                <span className="font-medium text-foreground">1. 申请冻结</span>
                <ArrowRightIcon className="size-3 text-muted-foreground" />
                <span
                  className={cn(
                    detailWithdrawal.status === "pending"
                      ? "font-semibold text-warning"
                      : detailWithdrawal.status === "rejected"
                        ? "font-semibold text-destructive"
                        : "font-medium text-success",
                  )}
                >
                  2. {detailWithdrawal.status === "rejected" ? "已驳回解冻" : "审核通过"}
                </span>
                <ArrowRightIcon className="size-3 text-muted-foreground" />
                <span
                  className={cn(
                    detailWithdrawal.status === "paid"
                      ? "font-semibold text-success"
                      : detailWithdrawal.status === "approved"
                        ? "font-semibold text-primary"
                        : "text-muted-foreground",
                  )}
                >
                  3. 打款核销
                </span>
              </div>

              <div className="space-y-1.5 rounded-xl border bg-background px-3.5 py-3 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">申请冻结总额</span>
                  <span className="font-mono font-semibold">
                    {formatUsdFromMicros(detailWithdrawal.amount_micros)} USD
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">提现手续费</span>
                  <span className="font-mono">
                    -{formatUsdFromMicros(detailWithdrawal.fee_micros)} USD
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">汇率快照</span>
                  <span className="font-mono">
                    {formatRateSnapshot(
                      detailWithdrawal.exchange_rate_micros,
                      detailWithdrawal.payout_currency,
                    )}
                  </span>
                </div>
                <div className="flex justify-between border-t pt-1.5">
                  <span className="font-semibold text-foreground">实际应打款金额</span>
                  <span className="font-mono text-sm font-bold text-primary">
                    {formatMoneyByCurrency(
                      detailWithdrawal.payout_amount_micros,
                      detailWithdrawal.payout_currency,
                    )}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5 rounded-xl border bg-background px-3.5 py-3 text-xs">
                <div className="font-semibold text-foreground">
                  收款账户信息（{detailWithdrawal.method_name}）
                </div>
                {Object.entries(detailWithdrawal.account_info).map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-muted-foreground">
                      {detailWithdrawal.account_labels[k] ?? k}
                    </span>
                    <span className="font-mono font-medium text-foreground">{v}</span>
                  </div>
                ))}
              </div>

              <div className="flex justify-end">
                <Button size="sm" variant="outline" onClick={() => setDetailWithdrawal(null)}>
                  关闭
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* 驳回提现弹窗 */}
      <Dialog
        open={rejectTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null)
        }}
      >
        <DialogContent className="max-w-md space-y-4">
          {rejectTarget && (
            <form onSubmit={handleRejectSubmit} className="space-y-4">
              <div className="space-y-1 pr-6">
                <DialogTitle>驳回提现并自动解冻余额</DialogTitle>
                <DialogDescription>
                  单号 <span className="font-mono text-foreground">{rejectTarget.id}</span> · 冻结{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {formatUsdFromMicros(rejectTarget.amount_micros)}
                  </span>{" "}
                  将原路解冻退回「{rejectTarget.merchant_name}」收益钱包。
                </DialogDescription>
              </div>

              <div className="space-y-2">
                <Label htmlFor="wd-reject-reason">
                  驳回原因 <span className="text-destructive">*</span>
                </Label>
                <textarea
                  id="wd-reject-reason"
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="请说明驳回原因，商户在提现记录中可见"
                  className="w-full min-w-0 resize-y rounded-xl border border-input bg-background px-3 py-2 text-xs leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
                />
                <div className="flex flex-wrap gap-1.5">
                  {WITHDRAWAL_REJECT_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRejectReason(preset)}
                      className="cursor-pointer rounded-md border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      {preset.slice(0, 18)}…
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setRejectTarget(null)}>
                  取消
                </Button>
                <Button type="submit" size="sm" variant="destructive">
                  确认驳回并解冻
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* 审核通过二次确认 */}
      <ConfirmDialog
        open={approveTarget !== null}
        onOpenChange={(open) => {
          if (!open) setApproveTarget(null)
        }}
        title="审核通过并转入待打款队列？"
        description={
          approveTarget
            ? `确认审核通过「${approveTarget.merchant_name}」的提现申请 ${approveTarget.id}？审核通过后进入待打款状态，应打款 ${formatMoneyByCurrency(approveTarget.payout_amount_micros, approveTarget.payout_currency)}。`
            : ""
        }
        confirmLabel="确认审核通过"
        onConfirm={handleConfirmApprove}
      />

      {/* 确认已打款二次确认 */}
      <ConfirmDialog
        open={paidTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPaidTarget(null)
        }}
        title="确认已完成线下/链上打款并核销冻结余额？"
        description={
          paidTarget
            ? `请确认已向「${paidTarget.merchant_name}」实际打款 ${formatMoneyByCurrency(paidTarget.payout_amount_micros, paidTarget.payout_currency)}（${paidTarget.method_name}）。确认后将核销冻结余额 ${formatUsdFromMicros(paidTarget.amount_micros)} 并写入 withdraw_paid 账本流水。`
            : ""
        }
        confirmLabel="确认已打款并核销"
        onConfirm={handleConfirmPaid}
      />

      {/* 标记充值退款二次确认 */}
      <ConfirmDialog
        open={refundTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRefundTarget(null)
        }}
        title="确认将该充值订单标记为已退款？"
        description={
          refundTarget
            ? `标记订单 ${refundTarget.id}（${refundTarget.user_email}）退款后，将同步记录 refund 账本流水并从其消费钱包扣减 ${formatUsdFromMicros(refundTarget.amount_micros)}。`
            : ""
        }
        confirmLabel="确认标记退款"
        tone="destructive"
        onConfirm={handleConfirmRefund}
      />
    </div>
  )
}
