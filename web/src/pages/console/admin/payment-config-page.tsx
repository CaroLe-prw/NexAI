import {
  CheckCircle2Icon,
  CoinsIcon,
  CreditCardIcon,
  ListChecksIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
  WalletIcon,
} from "lucide-react"
import { useMemo, useState } from "react"
import { useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { formatTimestampMinutes, formatUsdFromMicros } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { PaymentMethodFormDialog, WithdrawalMethodFormDialog } from "./payment-config-dialogs"
import {
  createInitialPaymentConfigs,
  formatCurrencyAmount,
  formatFeeSummary,
  formatRateMicros,
  previewRechargePayMicros,
  previewWithdrawalPayoutMicros,
  type PaymentMethodConfig,
  type WithdrawalMethodConfig,
} from "./payment-config-mock"

type ConfigTab = "payment" | "withdrawal"

export function AdminPaymentConfigPage() {
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const initial = useMemo(() => createInitialPaymentConfigs(), [])
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodConfig[]>(
    () => initial.paymentMethods,
  )
  const [withdrawalMethods, setWithdrawalMethods] = useState<WithdrawalMethodConfig[]>(
    () => initial.withdrawalMethods,
  )

  const rawTab = searchParams.get("tab")
  const tab: ConfigTab = rawTab === "withdrawal" ? "withdrawal" : "payment"

  function switchTab(next: ConfigTab) {
    setSearchParams(next === "payment" ? {} : { tab: next }, { replace: true })
  }

  // 弹窗状态
  const [pmDialogOpen, setPmDialogOpen] = useState(false)
  const [editingPm, setEditingPm] = useState<PaymentMethodConfig | null>(null)
  const [wmDialogOpen, setWmDialogOpen] = useState(false)
  const [editingWm, setEditingWm] = useState<WithdrawalMethodConfig | null>(null)

  const sortedPayments = useMemo(
    () => [...paymentMethods].sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code)),
    [paymentMethods],
  )
  const sortedWithdrawals = useMemo(
    () => [...withdrawalMethods].sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code)),
    [withdrawalMethods],
  )

  const paymentCodes = useMemo(() => new Set(paymentMethods.map((m) => m.code)), [paymentMethods])
  const withdrawalCodes = useMemo(
    () => new Set(withdrawalMethods.map((m) => m.code)),
    [withdrawalMethods],
  )

  const stats = useMemo(() => {
    const activePm = paymentMethods.filter((m) => m.is_active).length
    const activeWm = withdrawalMethods.filter((m) => m.is_active).length
    const currencies = Array.from(
      new Set([
        ...paymentMethods.map((m) => m.pay_currency),
        ...withdrawalMethods.map((m) => m.payout_currency),
      ]),
    )
    const totalDynamicFields = withdrawalMethods.reduce(
      (sum, m) => sum + m.account_fields.length,
      0,
    )
    return {
      activePm,
      totalPm: paymentMethods.length,
      activeWm,
      totalWm: withdrawalMethods.length,
      currencies,
      totalDynamicFields,
    }
  }, [paymentMethods, withdrawalMethods])

  function handleSavePayment(record: PaymentMethodConfig) {
    const exists = paymentMethods.some((m) => m.code === record.code)
    setPaymentMethods((prev) =>
      exists ? prev.map((m) => (m.code === record.code ? record : m)) : [...prev, record],
    )
    setPmDialogOpen(false)
    setEditingPm(null)
    toast.success(
      exists ? `充值方式「${record.name}」配置已更新` : `已新增充值方式「${record.name}」`,
      exists ? "保存成功" : "创建成功",
    )
  }

  function handleTogglePayment(method: PaymentMethodConfig, active: boolean) {
    setPaymentMethods((prev) =>
      prev.map((m) =>
        m.code === method.code ? { ...m, is_active: active, updated_at_ms: Date.now() } : m,
      ),
    )
    toast.success(
      active ? `已上线充值方式「${method.name}」` : `已停用充值方式「${method.name}」，不影响历史订单`,
    )
  }

  function handleSaveWithdrawal(record: WithdrawalMethodConfig) {
    const exists = withdrawalMethods.some((m) => m.code === record.code)
    setWithdrawalMethods((prev) =>
      exists ? prev.map((m) => (m.code === record.code ? record : m)) : [...prev, record],
    )
    setWmDialogOpen(false)
    setEditingWm(null)
    toast.success(
      exists ? `提现方式「${record.name}」配置已更新` : `已新增提现方式「${record.name}」`,
      exists ? "保存成功" : "创建成功",
    )
  }

  function handleToggleWithdrawal(method: WithdrawalMethodConfig, active: boolean) {
    setWithdrawalMethods((prev) =>
      prev.map((m) =>
        m.code === method.code ? { ...m, is_active: active, updated_at_ms: Date.now() } : m,
      ),
    )
    toast.success(
      active ? `已上线提现方式「${method.name}」` : `已停用提现方式「${method.name}」，不影响历史提现单`,
    )
  }

  function handleResetDemo() {
    const fresh = createInitialPaymentConfigs()
    setPaymentMethods(fresh.paymentMethods)
    setWithdrawalMethods(fresh.withdrawalMethods)
    toast.success("已恢复默认充提渠道与费率演示配置")
  }

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">充提渠道与费率配置</h1>
            <Badge variant="default">前端原型</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            动态配置用户充值方式与商户提现方式，维护结算币种汇率、比例 + 固定双重手续费、单笔限额与动态收款表单字段
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={handleResetDemo}>
            <RotateCcwIcon />
            重置示例
          </Button>
          {tab === "payment" ? (
            <Button
              size="sm"
              onClick={() => {
                setEditingPm(null)
                setPmDialogOpen(true)
              }}
            >
              <PlusIcon />
              新增充值方式
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => {
                setEditingWm(null)
                setWmDialogOpen(true)
              }}
            >
              <PlusIcon />
              新增提现方式
            </Button>
          )}
        </div>
      </div>

      {/* KPI 统计 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>用户充值方式</span>
            <CreditCardIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">{stats.activePm}</span>
            <span className="text-xs text-muted-foreground">/ {stats.totalPm} 个已上线</span>
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground">
            手续费由充值用户额外支付
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>商户提现方式</span>
            <WalletIcon className="size-4 text-success" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">{stats.activeWm}</span>
            <span className="text-xs text-muted-foreground">/ {stats.totalWm} 个已上线</span>
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground">
            手续费从申请提现金额中扣除
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>支持结算币种</span>
            <CoinsIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {stats.currencies.map((c) => (
              <Badge key={c} variant="outline" className="font-mono text-xs">
                {c}
              </Badge>
            ))}
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground">
            汇率以 micros 整数精度存储
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>动态收款字段</span>
            <ListChecksIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">
              {stats.totalDynamicFields}
            </span>
            <span className="text-xs text-muted-foreground">个表单字段定义</span>
          </div>
          <div className="mt-2 text-[11px] text-muted-foreground">
            修改汇率仅对新订单生效，历史快照隔离
          </div>
        </div>
      </div>

      {/* 子标签页 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => switchTab("payment")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "payment"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <CreditCardIcon className="size-3.5" />
            <span>用户充值方式</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                tab === "payment" ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {paymentMethods.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchTab("withdrawal")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "withdrawal"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <SlidersHorizontalIcon className="size-3.5" />
            <span>商户提现方式与动态表单</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                tab === "withdrawal" ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {withdrawalMethods.length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
          <span className="rounded-md border bg-card px-2 py-0.5">payment_methods</span>
          <span className="rounded-md border bg-card px-2 py-0.5">withdrawal_methods</span>
        </div>
      </div>

      {tab === "payment" ? (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {sortedPayments.map((m) => {
            const sample = previewRechargePayMicros(
              100_000_000,
              m.fee_bps,
              m.fee_fixed_micros,
              m.exchange_rate_micros,
            )
            return (
              <div
                key={m.code}
                className={cn(
                  "rounded-2xl border bg-card p-4 shadow-2xs transition-colors sm:p-5",
                  !m.is_active && "bg-muted/20 opacity-80",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-foreground">{m.name}</span>
                      <code className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {m.code}
                      </code>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {m.pay_currency}
                      </Badge>
                      <Badge variant={m.is_active ? "success" : "secondary"}>
                        {m.is_active ? "已上线" : "已停用"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {m.description || "暂无渠道说明"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Switch
                      checked={m.is_active}
                      aria-label={`切换 ${m.name} 启用状态`}
                      onCheckedChange={(checked) => handleTogglePayment(m, checked)}
                    />
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        setEditingPm(m)
                        setPmDialogOpen(true)
                      }}
                    >
                      <PencilIcon />
                      编辑
                    </Button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2.5 border-t pt-3.5 sm:grid-cols-4">
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[10px] text-muted-foreground">结算汇率</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                      {formatRateMicros(m.exchange_rate_micros, m.pay_currency)}
                    </div>
                  </div>
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[10px] text-muted-foreground">双重手续费</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                      {formatFeeSummary(m.fee_bps, m.fee_fixed_micros)}
                    </div>
                  </div>
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[10px] text-muted-foreground">单笔限额 (USD)</div>
                    <div className="mt-0.5 font-mono text-xs font-medium text-foreground">
                      {m.min_amount_micros ? formatUsdFromMicros(m.min_amount_micros, 0) : "不限"}
                      {" ~ "}
                      {m.max_amount_micros ? formatUsdFromMicros(m.max_amount_micros, 0) : "不限"}
                    </div>
                  </div>
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[10px] text-muted-foreground">充 $100 试算实付</div>
                    <div className="mt-0.5 font-mono text-xs font-bold text-primary">
                      {formatCurrencyAmount(sample.payMicros, m.pay_currency)}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between text-[11px] text-muted-foreground">
                  <span className="font-mono">排序权重：{m.sort_order}</span>
                  <span>更新于 {formatTimestampMinutes(m.updated_at_ms)}</span>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="space-y-3">
          {sortedWithdrawals.map((m) => {
            const sample = previewWithdrawalPayoutMicros(
              1_000_000_000,
              m.fee_bps,
              m.fee_fixed_micros,
              m.exchange_rate_micros,
            )
            return (
              <div
                key={m.code}
                className={cn(
                  "rounded-2xl border bg-card p-4 shadow-2xs transition-colors sm:p-5",
                  !m.is_active && "bg-muted/20 opacity-80",
                )}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-foreground">{m.name}</span>
                      <code className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {m.code}
                      </code>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        打款币种 {m.payout_currency}
                      </Badge>
                      <Badge variant={m.is_active ? "success" : "secondary"}>
                        {m.is_active ? "已上线" : "已停用"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {m.description || "暂无打款说明"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Switch
                      checked={m.is_active}
                      aria-label={`切换 ${m.name} 启用状态`}
                      onCheckedChange={(checked) => handleToggleWithdrawal(m, checked)}
                    />
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        setEditingWm(m)
                        setWmDialogOpen(true)
                      }}
                    >
                      <PencilIcon />
                      配置费率与字段
                    </Button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 border-t pt-3.5 lg:grid-cols-12">
                  {/* 左侧费率与限额 */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:col-span-7">
                    <div className="rounded-xl border bg-background/70 px-3 py-2">
                      <div className="text-[10px] text-muted-foreground">打款汇率</div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                        {formatRateMicros(m.exchange_rate_micros, m.payout_currency)}
                      </div>
                    </div>
                    <div className="rounded-xl border bg-background/70 px-3 py-2">
                      <div className="text-[10px] text-muted-foreground">提现手续费</div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                        {formatFeeSummary(m.fee_bps, m.fee_fixed_micros)}
                      </div>
                    </div>
                    <div className="rounded-xl border bg-background/70 px-3 py-2">
                      <div className="text-[10px] text-muted-foreground">单笔限额 (USD)</div>
                      <div className="mt-0.5 font-mono text-xs font-medium text-foreground">
                        {m.min_amount_micros ? formatUsdFromMicros(m.min_amount_micros, 0) : "不限"}
                        {" ~ "}
                        {m.max_amount_micros ? formatUsdFromMicros(m.max_amount_micros, 0) : "不限"}
                      </div>
                    </div>
                    <div className="rounded-xl border bg-background/70 px-3 py-2">
                      <div className="text-[10px] text-muted-foreground">提 $1,000 实打</div>
                      <div className="mt-0.5 font-mono text-xs font-bold text-primary">
                        {formatCurrencyAmount(sample.payoutMicros, m.payout_currency)}
                      </div>
                    </div>
                  </div>

                  {/* 右侧动态收款字段定义 */}
                  <div className="rounded-xl border bg-background/70 px-3 py-2 lg:col-span-5">
                    <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                      <span>商户动态收款字段（account_fields）</span>
                      <span className="font-mono">排序 {m.sort_order}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {m.account_fields.map((f) => (
                        <span
                          key={f.key}
                          className="inline-flex items-center gap-1 rounded-md border bg-card px-2 py-0.5 text-[11px] text-foreground"
                        >
                          <span>{f.label}</span>
                          {f.required && <span className="text-destructive">*</span>}
                          <code className="font-mono text-[10px] text-muted-foreground">
                            {f.key}
                          </code>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* 底部原型提示条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/60 px-4 py-2.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2Icon className="size-3.5 text-primary" />
          当前页面为前端 UI 原型（对应数据库表 <code className="font-mono">payment_methods</code> /{" "}
          <code className="font-mono">withdrawal_methods</code>），下线请使用停用开关，已有订单的方式不支持删除。
        </span>
        <Button size="xs" variant="ghost" onClick={handleResetDemo}>
          <RotateCcwIcon />
          重置示例数据
        </Button>
      </div>

      <PaymentMethodFormDialog
        open={pmDialogOpen}
        onOpenChange={(open) => {
          setPmDialogOpen(open)
          if (!open) setEditingPm(null)
        }}
        editing={editingPm}
        existingCodes={paymentCodes}
        onSave={handleSavePayment}
      />

      <WithdrawalMethodFormDialog
        open={wmDialogOpen}
        onOpenChange={(open) => {
          setWmDialogOpen(open)
          if (!open) setEditingWm(null)
        }}
        editing={editingWm}
        existingCodes={withdrawalCodes}
        onSave={handleSaveWithdrawal}
      />
    </div>
  )
}
