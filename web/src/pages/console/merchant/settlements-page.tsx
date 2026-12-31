import {
  BanknoteIcon,
  CheckCircle2Icon,
  ClockIcon,
  Loader2Icon,
  LockIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  TrendingUpIcon,
  WalletIcon,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Pagination } from "@/components/ui/pagination"
import { errorMessage } from "@/lib/api"
import {
  createWithdrawal,
  formatMoneyByCurrency,
  formatRateSnapshot,
  getMerchantWallet,
  listMerchantWithdrawals,
  listWithdrawalMethodOptions,
  quoteWithdrawal,
  WITHDRAWAL_STATUS_META,
  type MerchantWallet,
  type WithdrawalMethodOption,
  type WithdrawalStatus,
} from "@/lib/finance"
import {
  formatPercentFromBps,
  formatTimestampMinutes,
  formatUsdFromMicros,
  usdInputToMicros,
} from "@/lib/format"
import { t } from "@/lib/i18n"
import { isAbortError, usePagedList, type PageRequest } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { SubsidyList } from "./subsidy-list"

const CENT_MICROS = 10_000

function feeLabel(method: WithdrawalMethodOption) {
  const parts: string[] = []
  if (method.fee_bps > 0) parts.push(formatPercentFromBps(method.fee_bps))
  if (method.fee_fixed_micros > 0) parts.push(formatUsdFromMicros(method.fee_fixed_micros))
  return parts.length ? parts.join(" + ") : t("免手续费")
}

function limitLabel(method: WithdrawalMethodOption) {
  const min = method.min_amount_micros
  const max = method.max_amount_micros
  if (min && max) return `${formatUsdFromMicros(min)} - ${formatUsdFromMicros(max)}`
  if (min) return t("最低 {{amount}}", { amount: formatUsdFromMicros(min) })
  if (max) return t("最高 {{amount}}", { amount: formatUsdFromMicros(max) })
  return t("不限额")
}

export function MerchantSettlementsPage() {
  const { toast } = useToast()
  const [wallet, setWallet] = useState<MerchantWallet | null>(null)
  const [walletError, setWalletError] = useState<string | null>(null)
  const [walletToken, setWalletToken] = useState(0)
  const [methods, setMethods] = useState<WithdrawalMethodOption[]>([])
  const [statusFilter, setStatusFilter] = useState<"all" | WithdrawalStatus>("all")
  const [applyOpen, setApplyOpen] = useState(false)

  const loadWithdrawals = useCallback(
    (request: PageRequest, signal?: AbortSignal) =>
      listMerchantWithdrawals({ status: statusFilter, ...request }, signal),
    [statusFilter],
  )
  const withdrawals = usePagedList(loadWithdrawals, true, t("提现记录加载失败"))

  useEffect(() => {
    const controller = new AbortController()
    getMerchantWallet(controller.signal)
      .then((data) => {
        setWallet(data)
        setWalletError(null)
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        setWalletError(errorMessage(error, t("钱包加载失败")))
      })
    return () => controller.abort()
  }, [walletToken])

  useEffect(() => {
    const controller = new AbortController()
    listWithdrawalMethodOptions(controller.signal)
      .then(setMethods)
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        toast.error(errorMessage(error), t("提现方式加载失败"))
      })
    return () => controller.abort()
  }, [toast])

  function refreshAll() {
    setWalletToken((n) => n + 1)
    withdrawals.reload()
  }

  const canApply = Boolean(wallet?.writable) && methods.length > 0

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("收益与提现")}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("查看商户收益钱包余额与冻结金额，选择平台提供的提现方式发起提现，审核通过并打款后到账")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={refreshAll}>
            <RefreshCwIcon />
            {t("刷新")}
          </Button>
          <Button size="sm" disabled={!canApply} onClick={() => setApplyOpen(true)}>
            <PlusIcon />
            {t("申请提现")}
          </Button>
        </div>
      </div>

      {walletError && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-2.5 text-xs text-destructive">
          <span>{walletError}</span>
          <Button size="xs" variant="outline" onClick={() => setWalletToken((n) => n + 1)}>
            {t("重试")}
          </Button>
        </div>
      )}

      {wallet && !wallet.writable && (
        <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-2.5 text-xs text-destructive">
          <ShieldAlertIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>{t("商户当前处于封禁状态，暂不能发起新的提现申请；已提交的申请仍会继续处理。")}</span>
        </div>
      )}

      {wallet?.writable && methods.length === 0 && (
        <div className="rounded-xl border bg-card px-4 py-2.5 text-xs text-muted-foreground">
          {t("平台暂未开放任何提现方式，请稍后再试或联系管理员。")}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("可提现余额")}</span>
            <WalletIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(wallet?.balance_micros ?? 0)}
          </div>
          <div className="mt-2 text-[12px] text-muted-foreground">{t("可直接发起提现的金额")}</div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("提现冻结中")}</span>
            <LockIcon className="size-4 text-warning" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-warning">
            {formatUsdFromMicros(wallet?.frozen_micros ?? 0)}
          </div>
          <div className="mt-2 text-[12px] text-muted-foreground">
            {t("{{value}} 笔提现处理中", { value: wallet?.in_progress_count ?? 0 })}
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("累计收益入账")}</span>
            <TrendingUpIcon className="size-4 text-success" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-success">
            {formatUsdFromMicros(wallet?.earning_total_micros ?? 0)}
          </div>
          <div className="mt-2 text-[12px] text-muted-foreground">
            {t("渠道调用分账累计，另有检测补贴 {{amount}}", { amount: formatUsdFromMicros(wallet?.subsidy_total_micros ?? 0) })}
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("累计已提现")}</span>
            <CheckCircle2Icon className="size-4 text-success" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(wallet?.withdrawn_total_micros ?? 0)}
          </div>
          <div className="mt-2 text-[12px] text-muted-foreground">
            {t("已打款完成的提现总额（含手续费）")}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border bg-card shadow-2xs">
        <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">{t("提现记录")}</h2>
            <Badge variant="outline">{withdrawals.total}</Badge>
          </div>
          <div className="inline-flex flex-wrap rounded-xl border bg-muted/40 p-0.5 text-xs">
            {(
              [
                ["all", t("全部")],
                ["pending", t("待审核")],
                ["approved", t("待打款")],
                ["paid", t("已打款")],
                ["rejected", t("已驳回")],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={cn(
                  "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                  statusFilter === key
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
          <div className="flex items-center justify-center gap-2 p-10 text-xs text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            {t("正在加载提现记录...")}
          </div>
        ) : withdrawals.error && withdrawals.items.length === 0 ? (
          <div className="p-10 text-center">
            <div className="text-sm font-semibold text-destructive">{withdrawals.error}</div>
            <Button size="xs" variant="outline" className="mt-3" onClick={withdrawals.reload}>
              {t("重试")}
            </Button>
          </div>
        ) : withdrawals.items.length === 0 ? (
          <div className="p-10 text-center">
            <BanknoteIcon className="mx-auto size-7 text-muted-foreground/60" />
            <div className="mt-3 text-sm font-semibold">{t("暂无提现记录")}</div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("收益到账后可点击右上角「申请提现」发起提现。")}
            </p>
          </div>
        ) : (
          <div className={cn(withdrawals.loading && "opacity-60")}>
            <div className="divide-y">
              {withdrawals.items.map((w) => {
                const meta = WITHDRAWAL_STATUS_META[w.status]
                return (
                  <div key={w.id} className="space-y-2 px-4 py-3.5">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[13px] font-semibold">{w.id}</span>
                          <Badge variant={meta.variant}>{meta.label}</Badge>
                          <Badge variant="secondary" className="text-[12px]">
                            {w.method_name}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
                          <span>{t("申请于 {{time}}", { time: formatTimestampMinutes(w.created_at_ms) })}</span>
                          {w.reviewed_at_ms && w.status !== "rejected" && (
                            <span>{t("审核通过 {{time}}", { time: formatTimestampMinutes(w.reviewed_at_ms) })}</span>
                          )}
                          {w.paid_at_ms && (
                            <span className="text-success">
                              {t("打款完成 {{time}}", { time: formatTimestampMinutes(w.paid_at_ms) })}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
                          {w.account_info.map((entry) => (
                            <span key={entry.key} className="min-w-0 break-all">
                              {t("{{label}}：", { label: entry.label })}
                              <span className="font-mono text-foreground">{entry.value}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="shrink-0 text-left sm:text-right">
                        <div className="font-mono text-sm font-bold">
                          {formatUsdFromMicros(w.amount_micros)}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {t("手续费 {{amount}} · 到账", { amount: formatUsdFromMicros(w.fee_micros) })}{" "}
                          <span className="font-semibold text-primary">
                            {formatMoneyByCurrency(w.payout_amount_micros, w.payout_currency)}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {formatRateSnapshot(w.exchange_rate_micros, w.payout_currency)}
                        </div>
                      </div>
                    </div>
                    {w.payout_ref && (
                      <div className="flex items-center gap-2 rounded-lg border bg-success/8 px-3 py-1.5 text-[12px] text-success">
                        <CheckCircle2Icon className="size-3.5 shrink-0" />
                        <span className="min-w-0 break-all">
                          {t("打款流水号：")}
                          <span className="font-mono">{w.payout_ref}</span>
                        </span>
                      </div>
                    )}
                    {w.reject_reason && (
                      <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-1.5 text-[12px] text-destructive">
                        <ShieldAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        <span>
                          {t("驳回原因：{{reject_reason}}（冻结金额已退回可提现余额）", { reject_reason: w.reject_reason })}
                        </span>
                      </div>
                    )}
                    {w.status === "pending" && (
                      <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                        <ClockIcon className="size-3.5" />
                        {t("等待平台审核，申请金额已冻结")}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            <Pagination list={withdrawals} unit={t("笔")} />
          </div>
        )}
      </div>

      <SubsidyList />

      {applyOpen && wallet && (
        <WithdrawalApplyDialog
          methods={methods}
          balanceMicros={wallet.balance_micros}
          onClose={() => setApplyOpen(false)}
          onCreated={() => {
            setApplyOpen(false)
            refreshAll()
          }}
        />
      )}
    </div>
  )
}

function WithdrawalApplyDialog({
  methods,
  balanceMicros,
  onClose,
  onCreated,
}: {
  methods: WithdrawalMethodOption[]
  balanceMicros: number
  onClose: () => void
  onCreated: () => void
}) {
  const { toast } = useToast()
  const [methodCode, setMethodCode] = useState(methods[0]?.code ?? "")
  const [amountInput, setAmountInput] = useState("")
  const [accountInfo, setAccountInfo] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)

  const method = methods.find((m) => m.code === methodCode) ?? null
  const amountMicros = usdInputToMicros(amountInput)
  const quoted = useMemo(
    () => (method && amountMicros ? quoteWithdrawal(amountMicros, method) : null),
    [method, amountMicros],
  )

  const amountError = (() => {
    if (!amountInput.trim() || !method) return null
    if (amountMicros === null || amountMicros <= 0) return t("请输入有效的提现金额")
    if (amountMicros % CENT_MICROS !== 0) return t("金额最多保留两位小数")
    if (amountMicros > balanceMicros) return t("超出可提现余额")
    if (method.min_amount_micros && amountMicros < method.min_amount_micros)
      return t("单笔最低 {{amount}}", { amount: formatUsdFromMicros(method.min_amount_micros) })
    if (method.max_amount_micros && amountMicros > method.max_amount_micros)
      return t("单笔最高 {{amount}}", { amount: formatUsdFromMicros(method.max_amount_micros) })
    if (!quoted) return t("金额不足以覆盖手续费")
    return null
  })()

  const missingField = method?.account_fields.find(
    (f) => f.required && !(accountInfo[f.key] ?? "").trim(),
  )

  function fillAll() {
    const cents = Math.floor(balanceMicros / CENT_MICROS)
    const capped = method?.max_amount_micros
      ? Math.min(cents, Math.floor(method.max_amount_micros / CENT_MICROS))
      : cents
    setAmountInput(capped > 0 ? (capped / 100).toFixed(2) : "")
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!method || submitting) return
    if (!amountMicros || amountError) {
      toast.error(amountError ?? t("请输入提现金额"), t("金额不合法"))
      return
    }
    if (missingField) {
      toast.error(t("请填写「{{label}}」", { label: missingField.label }), t("收款信息不完整"))
      return
    }
    setSubmitting(true)
    try {
      const created = await createWithdrawal({
        method: method.code,
        amount_micros: amountMicros,
        account_info: Object.fromEntries(
          method.account_fields.map((f) => [f.key, (accountInfo[f.key] ?? "").trim()]),
        ),
      })
      toast.success(
        t("已冻结 {{amount}}，预计到账 {{moneyByCurrency}}", { amount: formatUsdFromMicros(created.amount_micros), moneyByCurrency: formatMoneyByCurrency(created.payout_amount_micros, created.payout_currency) }),
        t("提现申请已提交"),
      )
      onCreated()
    } catch (error) {
      toast.error(errorMessage(error), t("提交提现申请失败"))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onClose()
      }}
    >
      <DialogContent className="max-w-lg">
        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1 pr-6">
            <DialogTitle>{t("申请提现")}</DialogTitle>
            <DialogDescription>
              {t("可提现余额")}{" "}
              <span className="font-mono font-semibold text-foreground">
                {formatUsdFromMicros(balanceMicros)}
              </span>
              {t("，提交后申请金额会被冻结，审核驳回将自动解冻。")}
            </DialogDescription>
          </div>

          <div className="space-y-2">
            <Label>{t("提现方式")}</Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {methods.map((m) => (
                <button
                  key={m.code}
                  type="button"
                  onClick={() => {
                    setMethodCode(m.code)
                    setAccountInfo({})
                  }}
                  className={cn(
                    "cursor-pointer rounded-xl border px-3 py-2 text-left text-xs transition-colors",
                    m.code === methodCode
                      ? "border-primary bg-primary/8 ring-2 ring-primary/20"
                      : "bg-card hover:bg-muted/40",
                  )}
                >
                  <div className="font-semibold text-foreground">{m.name}</div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {t("到账 {{payout_currency}} · 手续费 {{feeLabel}}", { payout_currency: m.payout_currency, feeLabel: feeLabel(m) })}
                  </div>
                  <div className="text-[11px] text-muted-foreground">{t("单笔 {{limitLabel}}", { limitLabel: limitLabel(m) })}</div>
                </button>
              ))}
            </div>
            {method?.description && (
              <p className="text-[12px] text-muted-foreground">{method.description}</p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="wd-amount">{t("提现金额（USD）")}</Label>
              <button
                type="button"
                onClick={fillAll}
                className="cursor-pointer text-[12px] font-medium text-primary hover:underline"
              >
                {t("全部提现")}
              </button>
            </div>
            <Input
              id="wd-amount"
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="0.00"
              className="font-mono"
            />
            {amountError && <p className="text-[12px] text-destructive">{amountError}</p>}
          </div>

          {method && method.account_fields.length > 0 && (
            <div className="space-y-2.5">
              <Label>{t("收款账户")}</Label>
              {method.account_fields.map((field) => (
                <div key={field.key} className="space-y-1">
                  <Label htmlFor={`wd-acct-${field.key}`} className="text-[12px] font-normal">
                    {field.label}
                    {field.required && <span className="ml-0.5 text-destructive">*</span>}
                  </Label>
                  <Input
                    id={`wd-acct-${field.key}`}
                    value={accountInfo[field.key] ?? ""}
                    maxLength={200}
                    onChange={(e) =>
                      setAccountInfo((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                    placeholder={field.placeholder ?? ""}
                    className="font-mono text-xs"
                  />
                </div>
              ))}
            </div>
          )}

          {method && quoted && !amountError && (
            <div className="space-y-1 rounded-xl border bg-muted/30 px-3.5 py-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t("冻结金额")}</span>
                <span className="font-mono">{formatUsdFromMicros(amountMicros ?? 0)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t("手续费")}</span>
                <span className="font-mono">-{formatUsdFromMicros(quoted.fee_micros)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{t("汇率")}</span>
                <span className="font-mono">
                  {formatRateSnapshot(method.exchange_rate_micros, method.payout_currency)}
                </span>
              </div>
              <div className="flex justify-between border-t pt-1">
                <span className="font-semibold">{t("预计到账")}</span>
                <span className="font-mono font-bold text-primary">
                  {formatMoneyByCurrency(quoted.payout_amount_micros, method.payout_currency)}
                </span>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={submitting}
              onClick={onClose}
            >
              {t("取消")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting || !method || !amountMicros || Boolean(amountError)}
            >
              {submitting && <Loader2Icon className="animate-spin" />}
              {t("提交申请")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
