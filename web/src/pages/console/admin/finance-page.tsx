import {
  ArrowRightIcon,
  BanknoteIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  CreditCardIcon,
  EyeIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  ShieldAlertIcon,
  StoreIcon,
  XCircleIcon,
} from "lucide-react"
import { useCallback, useEffect, useState, type FormEvent } from "react"
import { useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorMessage } from "@/lib/api"
import {
  approveWithdrawal,
  formatMoneyByCurrency,
  formatRateSnapshot,
  getFinanceStats,
  listAdminRechargeOrders,
  listAdminWithdrawals,
  payWithdrawal,
  RECHARGE_STATUS_META,
  refundRechargeOrder,
  rejectWithdrawal,
  WITHDRAWAL_STATUS_META,
  type AdminRechargeOrder,
  type AdminRechargeStatus,
  type FinanceStats,
  type Withdrawal,
  type WithdrawalStatus,
} from "@/lib/finance"
import { formatTimestampMinutes, formatUsdFromMicros } from "@/lib/format"
import { isAbortError, useDebounced, usePagedList } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { useAdminMock } from "./admin-mock-context"

type FinanceTab = "withdrawals" | "recharges"

const MIN_REASON_CHARS = 4

const WITHDRAWAL_REJECT_PRESETS = [
  "收款账户信息核验不通过，请核对钱包地址 / 银行账号后重新提交。",
  "近期上游渠道存在客诉争议订单，需待结算对账完成后再发起提现。",
  "收款主体与认证商户资料不一致，请更换为本人或认证企业账户。",
]

const REFUND_REASON_PRESETS = [
  "用户申请退款，已在支付网关原路退回。",
  "重复支付，已在支付网关退回多付款项。",
]

const textareaClass =
  "w-full min-w-0 resize-y rounded-xl border border-input bg-background px-3 py-2 text-xs leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"

function merchantLabel(w: Withdrawal) {
  return w.merchant_slug ? `${w.merchant_name} (${w.merchant_slug})` : w.merchant_name
}

export function AdminFinancePage() {
  const { toast } = useToast()
  const { refreshWithdrawalQueue } = useAdminMock()
  const [searchParams, setSearchParams] = useSearchParams()

  const rawTab = searchParams.get("tab")
  const tab: FinanceTab = rawTab === "recharges" ? "recharges" : "withdrawals"

  function switchTab(next: FinanceTab) {
    setSearchParams(next === "withdrawals" ? {} : { tab: next }, {
      replace: true,
    })
  }

  const [stats, setStats] = useState<FinanceStats | null>(null)
  const [statsToken, setStatsToken] = useState(0)

  const [wdSearch, setWdSearch] = useState("")
  const [wdStatus, setWdStatus] = useState<"all" | WithdrawalStatus>("all")
  const [rcSearch, setRcSearch] = useState("")
  const [rcStatus, setRcStatus] = useState<"all" | AdminRechargeStatus>("all")
  const wdQuery = useDebounced(wdSearch, 300)
  const rcQuery = useDebounced(rcSearch, 300)

  const loadWithdrawals = useCallback(
    (cursor: string | null, signal?: AbortSignal) =>
      listAdminWithdrawals({ status: wdStatus, q: wdQuery, cursor }, signal),
    [wdStatus, wdQuery],
  )
  const loadRecharges = useCallback(
    (cursor: string | null, signal?: AbortSignal) =>
      listAdminRechargeOrders({ status: rcStatus, q: rcQuery, cursor }, signal),
    [rcStatus, rcQuery],
  )
  const withdrawals = usePagedList(loadWithdrawals, true, "提现申请加载失败")
  const recharges = usePagedList(loadRecharges, true, "充值订单加载失败")

  const [copiedText, setCopiedText] = useState<string | null>(null)
  const [detailWithdrawal, setDetailWithdrawal] = useState<Withdrawal | null>(null)
  const [approveTarget, setApproveTarget] = useState<Withdrawal | null>(null)
  const [paidTarget, setPaidTarget] = useState<Withdrawal | null>(null)
  const [payoutRef, setPayoutRef] = useState("")
  const [rejectTarget, setRejectTarget] = useState<Withdrawal | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [refundTarget, setRefundTarget] = useState<AdminRechargeOrder | null>(null)
  const [refundReason, setRefundReason] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    getFinanceStats(controller.signal)
      .then(setStats)
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        toast.error(errorMessage(error), "财务统计加载失败")
      })
    return () => controller.abort()
  }, [statsToken, toast])

  function afterWithdrawalChange(updated: Withdrawal) {
    withdrawals.replaceItem(updated)
    setDetailWithdrawal((prev) => (prev?.id === updated.id ? updated : prev))
    setStatsToken((n) => n + 1)
    void refreshWithdrawalQueue()
  }

  function refreshAll() {
    withdrawals.reload()
    recharges.reload()
    setStatsToken((n) => n + 1)
    void refreshWithdrawalQueue()
  }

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

  async function handleConfirmApprove() {
    if (!approveTarget) return
    const target = approveTarget
    setBusyId(target.id)
    try {
      const updated = await approveWithdrawal(target.id)
      afterWithdrawalChange(updated)
      toast.success(
        `已进入待打款队列，应打款 ${formatMoneyByCurrency(updated.payout_amount_micros, updated.payout_currency)}`,
        "审核通过",
      )
    } catch (error) {
      toast.error(errorMessage(error), "审核失败")
      withdrawals.reload()
    } finally {
      setBusyId(null)
    }
  }

  async function handlePaidSubmit(e: FormEvent) {
    e.preventDefault()
    if (!paidTarget || busyId) return
    const target = paidTarget
    setBusyId(target.id)
    try {
      const updated = await payWithdrawal(target.id, payoutRef)
      afterWithdrawalChange(updated)
      setPaidTarget(null)
      setPayoutRef("")
      toast.success(`已核销冻结金额 ${formatUsdFromMicros(updated.amount_micros)}`, "打款核销完成")
    } catch (error) {
      toast.error(errorMessage(error), "确认打款失败")
      withdrawals.reload()
    } finally {
      setBusyId(null)
    }
  }

  async function handleRejectSubmit(e: FormEvent) {
    e.preventDefault()
    if (!rejectTarget || busyId) return
    const clean = rejectReason.trim()
    if ([...clean].length < MIN_REASON_CHARS) {
      toast.error("请填写至少 4 个字的驳回原因，便于商户核实整改", "原因过短")
      return
    }
    const target = rejectTarget
    setBusyId(target.id)
    try {
      const updated = await rejectWithdrawal(target.id, clean)
      afterWithdrawalChange(updated)
      setRejectTarget(null)
      setRejectReason("")
      toast.success(
        `冻结金额 ${formatUsdFromMicros(updated.amount_micros)} 已退回「${updated.merchant_name}」可提现余额`,
        "已驳回并解冻",
      )
    } catch (error) {
      toast.error(errorMessage(error), "驳回失败")
      withdrawals.reload()
    } finally {
      setBusyId(null)
    }
  }

  async function handleRefundSubmit(e: FormEvent) {
    e.preventDefault()
    if (!refundTarget || busyId) return
    const clean = refundReason.trim()
    if ([...clean].length < MIN_REASON_CHARS) {
      toast.error("请填写至少 4 个字的退款原因", "原因过短")
      return
    }
    const target = refundTarget
    setBusyId(target.id)
    try {
      const updated = await refundRechargeOrder(target.id, clean)
      recharges.replaceItem(updated)
      setStatsToken((n) => n + 1)
      setRefundTarget(null)
      setRefundReason("")
      toast.success(
        `已从 ${updated.user_email} 的消费钱包扣减 ${formatUsdFromMicros(updated.amount_micros)}`,
        "已标记退款",
      )
    } catch (error) {
      toast.error(errorMessage(error), "标记退款失败")
      recharges.reload()
    } finally {
      setBusyId(null)
    }
  }

  async function handleLoadMore(list: { loadMore: () => Promise<void> }, label: string) {
    try {
      await list.loadMore()
    } catch (error) {
      toast.error(errorMessage(error), `加载更多${label}失败`)
    }
  }

  const pendingCount = stats?.pending_count ?? 0
  const approvedCount = stats?.approved_count ?? 0

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">财务与提现审核</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            处理商户收益提现工作流（冻结 → 审核通过 → 确认打款核销 /
            驳回解冻），按渠道交易号检索核对全平台用户充值订单
          </p>
        </div>

        <Button size="sm" variant="outline" onClick={refreshAll}>
          <RefreshCwIcon />
          刷新
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>待审核提现申请</span>
            <ClockIcon className="size-4 text-warning" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">{pendingCount}</span>
            <span className="text-xs text-muted-foreground">笔待审批</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px]">
            <span className="text-muted-foreground">冻结总额</span>
            <span className="font-mono font-semibold text-warning">
              {formatUsdFromMicros(stats?.pending_micros ?? 0)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>待打款队列</span>
            <BanknoteIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">{approvedCount}</span>
            <span className="text-xs text-muted-foreground">笔已审待付</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px]">
            <span className="text-muted-foreground">待核销总额</span>
            <span className="font-mono font-semibold text-primary">
              {formatUsdFromMicros(stats?.approved_micros ?? 0)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>累计已打款提现</span>
            <CheckCircle2Icon className="size-4 text-success" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(stats?.paid_micros ?? 0)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] text-muted-foreground">
            <span>已完成 {stats?.paid_count ?? 0} 笔</span>
            <span className="font-mono">
              提现费 {formatUsdFromMicros(stats?.paid_fee_micros ?? 0)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>用户在线充值入账</span>
            <CreditCardIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-success">
            {formatUsdFromMicros(stats?.recharge_paid_micros ?? 0)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] text-muted-foreground">
            <span>成功 {stats?.recharge_paid_count ?? 0} 笔</span>
            <span>
              待付 {stats?.recharge_pending_count ?? 0} · 退款 {stats?.recharge_refunded_count ?? 0}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-b pb-3">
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
          {pendingCount + approvedCount > 0 && (
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                tab === "withdrawals"
                  ? "bg-primary-foreground/20 text-primary-foreground"
                  : "bg-warning/15 text-warning",
              )}
            >
              {pendingCount} 待审 / {approvedCount} 待打款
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
              "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
              tab === "recharges" ? "bg-primary-foreground/20" : "bg-muted",
            )}
          >
            {recharges.total}
          </span>
        </button>
      </div>

      {tab === "withdrawals" ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 lg:max-w-sm">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={wdSearch}
                onChange={(e) => setWdSearch(e.target.value)}
                placeholder="搜索提现单号、商户名称、前缀、邮箱或收款账户..."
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

          {withdrawals.loading && withdrawals.items.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-xs text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" />
              正在加载提现申请...
            </div>
          ) : withdrawals.error && withdrawals.items.length === 0 ? (
            <div className="rounded-2xl border border-destructive/30 bg-card p-10 text-center">
              <div className="text-sm font-semibold text-destructive">{withdrawals.error}</div>
              <Button size="xs" variant="outline" className="mt-3" onClick={withdrawals.reload}>
                <RefreshCwIcon />
                重试
              </Button>
            </div>
          ) : withdrawals.items.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
              <BanknoteIcon className="mx-auto size-7 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-semibold">没有匹配的商户提现申请</div>
              <p className="mt-1 text-xs text-muted-foreground">
                尝试切换状态标签或清空搜索关键词。
              </p>
            </div>
          ) : (
            <div className={cn("space-y-3", withdrawals.loading && "opacity-60")}>
              {withdrawals.items.map((w) => {
                const meta = WITHDRAWAL_STATUS_META[w.status]
                const netUsdMicros = w.amount_micros - w.fee_micros
                const busy = busyId === w.id

                return (
                  <div
                    key={w.id}
                    className="rounded-2xl border bg-card p-4 shadow-2xs transition-colors sm:p-5"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-foreground">
                            {w.id}
                          </span>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          <Badge variant="outline">
                            <StoreIcon />
                            {merchantLabel(w)}
                          </Badge>
                          <Badge variant="secondary" className="text-[12px]">
                            {w.method_name}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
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
                              {w.paid_by ? ` · ${w.paid_by}` : ""}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <Button size="xs" variant="outline" onClick={() => setDetailWithdrawal(w)}>
                          <EyeIcon />
                          核对详情
                        </Button>

                        {w.status === "pending" && (
                          <Button size="xs" disabled={busy} onClick={() => setApproveTarget(w)}>
                            {busy ? <Loader2Icon className="animate-spin" /> : <CheckCircle2Icon />}
                            审核通过
                          </Button>
                        )}

                        {w.status === "approved" && (
                          <Button
                            size="xs"
                            disabled={busy}
                            onClick={() => {
                              setPaidTarget(w)
                              setPayoutRef("")
                            }}
                          >
                            {busy ? <Loader2Icon className="animate-spin" /> : <BanknoteIcon />}
                            确认已打款
                          </Button>
                        )}

                        {(w.status === "pending" || w.status === "approved") && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={busy}
                            className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => {
                              setRejectTarget(w)
                              setRejectReason("")
                            }}
                          >
                            <XCircleIcon />
                            驳回解冻
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-1 gap-3 border-t pt-3.5 lg:grid-cols-12">
                      <div className="grid grid-cols-2 gap-2.5 rounded-xl border bg-background/70 p-3 sm:grid-cols-4 lg:col-span-6">
                        <div>
                          <div className="text-[12px] text-muted-foreground">申请冻结 (USD)</div>
                          <div className="mt-0.5 font-mono text-sm font-semibold text-foreground">
                            {formatUsdFromMicros(w.amount_micros)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[12px] text-muted-foreground">提现手续费</div>
                          <div className="mt-0.5 font-mono text-sm font-medium text-muted-foreground">
                            -{formatUsdFromMicros(w.fee_micros)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[12px] text-muted-foreground">扣费后净额</div>
                          <div className="mt-0.5 font-mono text-sm font-medium text-foreground">
                            {formatUsdFromMicros(netUsdMicros)}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                            {formatRateSnapshot(w.exchange_rate_micros, w.payout_currency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[12px] text-muted-foreground">
                            实际应打款 ({w.payout_currency})
                          </div>
                          <div className="mt-0.5 font-mono text-sm font-bold text-primary">
                            {formatMoneyByCurrency(w.payout_amount_micros, w.payout_currency)}
                          </div>
                        </div>
                      </div>

                      <div className="rounded-xl border bg-background/70 p-3 lg:col-span-6">
                        <div className="mb-1.5 flex items-center justify-between text-[12px] text-muted-foreground">
                          <span>收款账户</span>
                          <span className="font-mono">{w.method}</span>
                        </div>
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {w.account_info.map((entry) => (
                            <div
                              key={entry.key}
                              className="flex items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="text-[11px] text-muted-foreground">
                                  {entry.label}
                                </div>
                                <div className="truncate font-mono text-[12px] font-medium text-foreground">
                                  {entry.value}
                                </div>
                              </div>
                              <button
                                type="button"
                                title="复制"
                                onClick={() => void handleCopy(entry.value, entry.label)}
                                className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                              >
                                {copiedText === entry.value ? (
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

                    {w.payout_ref && (
                      <div className="mt-3 flex items-center gap-2 rounded-xl border bg-success/8 px-3 py-2 text-xs text-success">
                        <CheckCircle2Icon className="size-3.5 shrink-0" />
                        <span className="min-w-0 truncate">
                          打款流水号：
                          <span className="font-mono">{w.payout_ref}</span>
                        </span>
                        <button
                          type="button"
                          title="复制"
                          onClick={() => void handleCopy(w.payout_ref!, "打款流水号")}
                          className="ml-auto inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-success/15"
                        >
                          {copiedText === w.payout_ref ? (
                            <CheckIcon className="size-3" />
                          ) : (
                            <CopyIcon className="size-3" />
                          )}
                        </button>
                      </div>
                    )}

                    {w.reject_reason && (
                      <div className="mt-3 flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">
                        <ShieldAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span>驳回原因：{w.reject_reason}</span>
                      </div>
                    )}
                  </div>
                )
              })}

              <div className="flex items-center justify-between gap-2 px-1 text-[12px] text-muted-foreground">
                <span>
                  已显示 {withdrawals.items.length} / {withdrawals.total} 笔
                </span>
                {withdrawals.hasMore && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={withdrawals.moreLoading}
                    onClick={() => void handleLoadMore(withdrawals, "提现申请")}
                  >
                    {withdrawals.moreLoading ? (
                      <Loader2Icon className="animate-spin" />
                    ) : (
                      <ChevronDownIcon />
                    )}
                    加载更多
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 lg:max-w-md">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={rcSearch}
                onChange={(e) => setRcSearch(e.target.value)}
                placeholder="按渠道交易号、订单号、用户邮箱或支付方式检索..."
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

          {recharges.loading && recharges.items.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-xs text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" />
              正在加载充值订单...
            </div>
          ) : recharges.error && recharges.items.length === 0 ? (
            <div className="rounded-2xl border border-destructive/30 bg-card p-10 text-center">
              <div className="text-sm font-semibold text-destructive">{recharges.error}</div>
              <Button size="xs" variant="outline" className="mt-3" onClick={recharges.reload}>
                <RefreshCwIcon />
                重试
              </Button>
            </div>
          ) : recharges.items.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
              <CreditCardIcon className="mx-auto size-7 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-semibold">没有匹配的用户充值订单</div>
              <p className="mt-1 text-xs text-muted-foreground">
                尝试输入渠道交易号或切换订单状态重新检索。
              </p>
            </div>
          ) : (
            <div
              className={cn(
                "overflow-hidden rounded-2xl border bg-card shadow-2xs",
                recharges.loading && "opacity-60",
              )}
            >
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">订单号 / 下单时间</th>
                      <th className="px-4 py-3 font-medium">充值用户</th>
                      <th className="px-4 py-3 font-medium">渠道与汇率快照</th>
                      <th className="px-4 py-3 text-right font-medium">到账 / 手续费</th>
                      <th className="px-4 py-3 text-right font-medium">用户实付</th>
                      <th className="px-4 py-3 font-medium">渠道交易号</th>
                      <th className="px-4 py-3 font-medium">状态</th>
                      <th className="px-4 py-3 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {recharges.items.map((r) => {
                      const meta = RECHARGE_STATUS_META[r.status]
                      return (
                        <tr key={r.id} className="transition-colors hover:bg-muted/25">
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <div className="font-mono font-semibold text-foreground">{r.id}</div>
                            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                              {formatTimestampMinutes(r.created_at_ms)}
                            </div>
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap font-mono text-foreground">
                            {r.user_email}
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <div className="font-medium text-foreground">{r.pay_method_name}</div>
                            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                              {formatRateSnapshot(r.exchange_rate_micros, r.pay_currency)}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right align-top whitespace-nowrap">
                            <div className="font-mono font-semibold text-foreground">
                              {formatUsdFromMicros(r.amount_micros)}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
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
                                className="inline-flex cursor-pointer items-center gap-1 rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-[12px] text-foreground hover:bg-muted"
                              >
                                <span>{r.provider_trade_no}</span>
                                {copiedText === r.provider_trade_no ? (
                                  <CheckIcon className="size-3 text-success" />
                                ) : (
                                  <CopyIcon className="size-3 text-muted-foreground" />
                                )}
                              </button>
                            ) : (
                              <span className="text-[12px] text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top">
                            <div className="flex flex-wrap items-center gap-1">
                              <Badge variant={meta.variant}>{meta.label}</Badge>
                              {r.expired && <Badge variant="secondary">已过期</Badge>}
                            </div>
                            {r.paid_at_ms && (
                              <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                                {formatTimestampMinutes(r.paid_at_ms)}
                              </div>
                            )}
                            {r.status === "refunded" && r.refund_reason && (
                              <div
                                className="mt-1 max-w-56 truncate text-[11px] text-muted-foreground"
                                title={r.refund_reason}
                              >
                                {r.refunded_by ? `${r.refunded_by}：` : ""}
                                {r.refund_reason}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right align-top whitespace-nowrap">
                            {r.status === "paid" ? (
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={busyId === r.id}
                                className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => {
                                  setRefundTarget(r)
                                  setRefundReason("")
                                }}
                              >
                                标记退款
                              </Button>
                            ) : (
                              <span className="text-[12px] text-muted-foreground">—</span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between gap-2 border-t px-4 py-2.5 text-[12px] text-muted-foreground">
                <span>
                  已显示 {recharges.items.length} / {recharges.total} 笔订单
                </span>
                {recharges.hasMore && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={recharges.moreLoading}
                    onClick={() => void handleLoadMore(recharges, "充值订单")}
                  >
                    {recharges.moreLoading ? (
                      <Loader2Icon className="animate-spin" />
                    ) : (
                      <ChevronDownIcon />
                    )}
                    加载更多
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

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
                  {merchantLabel(detailWithdrawal)} · {detailWithdrawal.owner_email}
                </DialogDescription>
              </div>

              <div className="flex items-center justify-between rounded-xl border bg-muted/30 px-3.5 py-2.5 text-[12px]">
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
                {detailWithdrawal.account_info.map((entry) => (
                  <div
                    key={entry.key}
                    className="flex items-center justify-between gap-2 text-[12px]"
                  >
                    <span className="shrink-0 text-muted-foreground">{entry.label}</span>
                    <span className="font-mono font-medium break-all text-foreground">
                      {entry.value}
                    </span>
                  </div>
                ))}
              </div>

              {(detailWithdrawal.reviewed_by ||
                detailWithdrawal.paid_by ||
                detailWithdrawal.payout_ref) && (
                <div className="space-y-1.5 rounded-xl border bg-background px-3.5 py-3 text-[12px]">
                  {detailWithdrawal.reviewed_by && (
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">审核人</span>
                      <span className="font-mono">
                        {detailWithdrawal.reviewed_by}（
                        {formatTimestampMinutes(detailWithdrawal.reviewed_at_ms)}）
                      </span>
                    </div>
                  )}
                  {detailWithdrawal.paid_by && (
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">打款确认人</span>
                      <span className="font-mono">
                        {detailWithdrawal.paid_by}（
                        {formatTimestampMinutes(detailWithdrawal.paid_at_ms)}）
                      </span>
                    </div>
                  )}
                  {detailWithdrawal.payout_ref && (
                    <div className="flex justify-between gap-2">
                      <span className="shrink-0 text-muted-foreground">打款流水号</span>
                      <span className="font-mono break-all">{detailWithdrawal.payout_ref}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <Button size="sm" variant="outline" onClick={() => setDetailWithdrawal(null)}>
                  关闭
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={rejectTarget !== null}
        onOpenChange={(open) => {
          if (!open && !busyId) setRejectTarget(null)
        }}
      >
        <DialogContent className="max-w-md space-y-4">
          {rejectTarget && (
            <form noValidate onSubmit={handleRejectSubmit} className="space-y-4">
              <div className="space-y-1 pr-6">
                <DialogTitle>驳回提现并自动解冻余额</DialogTitle>
                <DialogDescription>
                  单号 <span className="font-mono text-foreground">{rejectTarget.id}</span> · 冻结{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {formatUsdFromMicros(rejectTarget.amount_micros)}
                  </span>{" "}
                  将解冻退回「{rejectTarget.merchant_name}」可提现余额。
                </DialogDescription>
              </div>

              <div className="space-y-2">
                <Label htmlFor="wd-reject-reason">
                  驳回原因 <span className="text-destructive">*</span>
                </Label>
                <textarea
                  id="wd-reject-reason"
                  rows={3}
                  maxLength={200}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="请说明驳回原因（4-200 字），商户在提现记录中可见"
                  className={textareaClass}
                />
                <div className="flex flex-wrap gap-1.5">
                  {WITHDRAWAL_REJECT_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRejectReason(preset)}
                      className="cursor-pointer rounded-md border bg-muted/40 px-2 py-0.5 text-[12px] text-muted-foreground hover:text-foreground"
                    >
                      {preset.slice(0, 18)}…
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busyId !== null}
                  onClick={() => setRejectTarget(null)}
                >
                  取消
                </Button>
                <Button type="submit" size="sm" variant="destructive" disabled={busyId !== null}>
                  {busyId === rejectTarget.id && <Loader2Icon className="animate-spin" />}
                  确认驳回并解冻
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={paidTarget !== null}
        onOpenChange={(open) => {
          if (!open && !busyId) setPaidTarget(null)
        }}
      >
        <DialogContent className="max-w-md space-y-4">
          {paidTarget && (
            <form noValidate onSubmit={handlePaidSubmit} className="space-y-4">
              <div className="space-y-1 pr-6">
                <DialogTitle>确认已完成打款并核销冻结余额？</DialogTitle>
                <DialogDescription className="leading-relaxed">
                  请确认已向「{paidTarget.merchant_name}」实际打款{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {formatMoneyByCurrency(
                      paidTarget.payout_amount_micros,
                      paidTarget.payout_currency,
                    )}
                  </span>
                  （{paidTarget.method_name}）。确认后将核销冻结余额{" "}
                  {formatUsdFromMicros(paidTarget.amount_micros)}
                  ，此操作不可撤销。
                </DialogDescription>
              </div>

              <div className="space-y-2">
                <Label htmlFor="wd-payout-ref">打款流水号 / 交易哈希（选填）</Label>
                <Input
                  id="wd-payout-ref"
                  value={payoutRef}
                  maxLength={128}
                  onChange={(e) => setPayoutRef(e.target.value)}
                  placeholder="银行回单号、支付宝流水号或链上交易哈希"
                  className="font-mono text-xs"
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busyId !== null}
                  onClick={() => setPaidTarget(null)}
                >
                  取消
                </Button>
                <Button type="submit" size="sm" disabled={busyId !== null}>
                  {busyId === paidTarget.id && <Loader2Icon className="animate-spin" />}
                  确认已打款并核销
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={refundTarget !== null}
        onOpenChange={(open) => {
          if (!open && !busyId) setRefundTarget(null)
        }}
      >
        <DialogContent className="max-w-md space-y-4">
          {refundTarget && (
            <form noValidate onSubmit={handleRefundSubmit} className="space-y-4">
              <div className="space-y-1 pr-6">
                <DialogTitle>将该充值订单标记为已退款？</DialogTitle>
                <DialogDescription className="leading-relaxed">
                  订单 <span className="font-mono text-foreground">{refundTarget.id}</span>（
                  {refundTarget.user_email}）标记退款后，将从其消费钱包扣减{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {formatUsdFromMicros(refundTarget.amount_micros)}
                  </span>
                  （余额不足会扣成负数）并记录退款流水。此操作不会调用支付网关退款，请先在网关侧完成实际退款。
                </DialogDescription>
              </div>

              <div className="space-y-2">
                <Label htmlFor="rc-refund-reason">
                  退款原因 <span className="text-destructive">*</span>
                </Label>
                <textarea
                  id="rc-refund-reason"
                  rows={3}
                  maxLength={200}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="请说明退款原因（4-200 字），会记录在资金流水中"
                  className={textareaClass}
                />
                <div className="flex flex-wrap gap-1.5">
                  {REFUND_REASON_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setRefundReason(preset)}
                      className="cursor-pointer rounded-md border bg-muted/40 px-2 py-0.5 text-[12px] text-muted-foreground hover:text-foreground"
                    >
                      {preset.slice(0, 18)}…
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busyId !== null}
                  onClick={() => setRefundTarget(null)}
                >
                  取消
                </Button>
                <Button type="submit" size="sm" variant="destructive" disabled={busyId !== null}>
                  {busyId === refundTarget.id && <Loader2Icon className="animate-spin" />}
                  确认标记退款
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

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
        onConfirm={() => void handleConfirmApprove()}
      />
    </div>
  )
}
