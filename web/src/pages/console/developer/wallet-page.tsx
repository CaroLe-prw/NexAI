import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  ClockIcon,
  CoinsIcon,
  CreditCardIcon,
  KeyRoundIcon,
  ReceiptTextIcon,
  RotateCcwIcon,
  SearchIcon,
  ShieldCheckIcon,
  WalletIcon,
  XIcon,
} from "lucide-react"
import { useMemo, useState, type FormEvent } from "react"
import { Link, useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { formatTimestampMinutes, formatUsdFromMicros, usdInputToMicros } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { RechargeCheckoutDialog } from "./wallet-checkout-dialog"
import {
  calculateRechargeQuote,
  CONSUMER_LEDGER_META,
  createInitialWalletData,
  formatCurrencyFromMicros,
  formatExchangeRate,
  formatFeeRule,
  formatSignedUsd,
  PAYMENT_METHODS,
  RECHARGE_STATUS_META,
  type ConsumerLedgerEntry,
  type ConsumerLedgerKind,
  type ConsumerWalletState,
  type RechargeOrderRecord,
  type RechargeOrderStatus,
} from "./wallet-mock"

const AMOUNT_PRESETS_USD = ["10", "25", "50", "100", "200", "500"] as const
const DAY_MS = 24 * 60 * 60 * 1000

type DetailTab = "ledger" | "orders"
type TimeRangeFilter = "all" | "7d" | "30d"

export function WalletPage() {
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const initial = useMemo(() => createInitialWalletData(), [])
  const [wallet, setWallet] = useState<ConsumerWalletState>(() => initial.wallet)
  const [orders, setOrders] = useState<RechargeOrderRecord[]>(() => initial.orders)
  const [ledger, setLedger] = useState<ConsumerLedgerEntry[]>(() => initial.ledger)
  const [nowMs, setNowMs] = useState(() => Date.now())

  // 在线充值表单状态
  const [amountInput, setAmountInput] = useState("50")
  const [methodCode, setMethodCode] = useState<string>(PAYMENT_METHODS[0].code)
  const [checkoutOrderId, setCheckoutOrderId] = useState<string | null>(null)
  const [closingOrder, setClosingOrder] = useState<RechargeOrderRecord | null>(null)

  // 下方明细标签与筛选
  const rawTab = searchParams.get("tab")
  const activeTab: DetailTab = rawTab === "orders" ? "orders" : "ledger"

  function switchTab(next: DetailTab) {
    setSearchParams(next === "ledger" ? {} : { tab: next }, { replace: true })
  }

  const [ledgerSearch, setLedgerSearch] = useState("")
  const [ledgerKind, setLedgerKind] = useState<"all" | ConsumerLedgerKind>("all")
  const [ledgerRange, setLedgerRange] = useState<TimeRangeFilter>("all")

  const [orderSearch, setOrderSearch] = useState("")
  const [orderStatus, setOrderStatus] = useState<"all" | RechargeOrderStatus>("all")

  const activeMethods = useMemo(
    () => PAYMENT_METHODS.filter((m) => m.is_active).sort((a, b) => a.sort_order - b.sort_order),
    [],
  )
  const selectedMethod =
    activeMethods.find((m) => m.code === methodCode) ?? activeMethods[0]

  const parsedAmountMicros = usdInputToMicros(amountInput)
  const amountValidationError = useMemo(() => {
    if (parsedAmountMicros === null || parsedAmountMicros <= 0) {
      return "请输入大于 $0 的充值到账金额"
    }
    if (
      selectedMethod.min_amount_micros !== null &&
      parsedAmountMicros < selectedMethod.min_amount_micros
    ) {
      return `${selectedMethod.name}单笔最低充值 ${formatUsdFromMicros(selectedMethod.min_amount_micros)}`
    }
    if (
      selectedMethod.max_amount_micros !== null &&
      parsedAmountMicros > selectedMethod.max_amount_micros
    ) {
      return `${selectedMethod.name}单笔最高充值 ${formatUsdFromMicros(selectedMethod.max_amount_micros)}`
    }
    return null
  }, [parsedAmountMicros, selectedMethod])

  const quote = useMemo(() => {
    if (parsedAmountMicros === null || parsedAmountMicros <= 0) return null
    return calculateRechargeQuote(parsedAmountMicros, selectedMethod)
  }, [parsedAmountMicros, selectedMethod])

  // 汇总统计
  const summary = useMemo(() => {
    const cutoff30d = nowMs - 30 * DAY_MS
    let spent30dMicros = 0
    for (const item of ledger) {
      if (item.kind === "usage" && item.created_at_ms >= cutoff30d) {
        spent30dMicros += Math.abs(item.amount_micros)
      }
    }
    let paidRechargeTotalMicros = 0
    let pendingOrdersCount = 0
    for (const order of orders) {
      if (order.status === "paid") paidRechargeTotalMicros += order.amount_micros
      if (order.status === "pending") pendingOrdersCount += 1
    }
    return { spent30dMicros, paidRechargeTotalMicros, pendingOrdersCount }
  }, [ledger, orders, nowMs])

  const checkoutOrder = useMemo(
    () => (checkoutOrderId ? (orders.find((o) => o.id === checkoutOrderId) ?? null) : null),
    [checkoutOrderId, orders],
  )

  const filteredLedger = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase()
    const cutoff =
      ledgerRange === "7d"
        ? nowMs - 7 * DAY_MS
        : ledgerRange === "30d"
          ? nowMs - 30 * DAY_MS
          : null

    return ledger.filter((entry) => {
      if (ledgerKind !== "all" && entry.kind !== ledgerKind) return false
      if (cutoff !== null && entry.created_at_ms < cutoff) return false
      if (!q) return true
      return (
        String(entry.id).includes(q) ||
        (entry.ref_id ?? "").toLowerCase().includes(q) ||
        (entry.memo ?? "").toLowerCase().includes(q)
      )
    })
  }, [ledger, ledgerSearch, ledgerKind, ledgerRange, nowMs])

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase()
    return orders.filter((order) => {
      if (orderStatus !== "all" && order.status !== orderStatus) return false
      if (!q) return true
      return (
        order.id.toLowerCase().includes(q) ||
        order.pay_method_name.toLowerCase().includes(q) ||
        (order.provider_trade_no ?? "").toLowerCase().includes(q)
      )
    })
  }, [orders, orderSearch, orderStatus])

  function handleCreateOrder(e: FormEvent) {
    e.preventDefault()
    if (amountValidationError || parsedAmountMicros === null || !quote) {
      toast.error(amountValidationError ?? "请检查充值金额", "无法创建订单")
      return
    }
    const createdAt = Date.now()
    const d = new Date(createdAt)
    const pad = (n: number) => String(n).padStart(2, "0")
    const suffix = Math.floor(0x1000 + Math.random() * 0xefff).toString(16)
    const id = `ord_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${suffix}`

    const newOrder: RechargeOrderRecord = {
      id,
      amount_micros: parsedAmountMicros,
      pay_method: selectedMethod.code,
      pay_method_name: selectedMethod.name,
      pay_currency: selectedMethod.pay_currency,
      exchange_rate_micros: selectedMethod.exchange_rate_micros,
      fee_micros: quote.feeMicros,
      pay_amount_micros: quote.payAmountMicros,
      status: "pending",
      provider_trade_no: null,
      paid_at_ms: null,
      created_at_ms: createdAt,
    }
    setOrders((prev) => [newOrder, ...prev])
    setNowMs(createdAt)
    setCheckoutOrderId(id)
    toast.success(`充值订单 ${id} 已创建，请完成支付`, "下单成功")
  }

  function handleSimulatePaid(order: RechargeOrderRecord) {
    if (order.status !== "pending") return
    const paidAt = Date.now()
    const tradeNo =
      order.pay_method === "stripe"
        ? `pi_${Math.random().toString(36).slice(2, 16)}`
        : order.pay_method === "usdt_trc20"
          ? `0x${Math.random().toString(16).slice(2, 18)}`
          : `${paidAt}${Math.floor(100000 + Math.random() * 899999)}`

    const nextBalance = wallet.balance_micros + order.amount_micros
    const nextLedgerId = ledger.reduce((max, item) => Math.max(max, item.id), 20000) + 1

    setOrders((prev) =>
      prev.map((item) =>
        item.id === order.id
          ? { ...item, status: "paid", provider_trade_no: tradeNo, paid_at_ms: paidAt }
          : item,
      ),
    )
    setWallet((prev) => ({
      ...prev,
      balance_micros: nextBalance,
      updated_at_ms: paidAt,
    }))
    setLedger((prev) => [
      {
        id: nextLedgerId,
        wallet_id: wallet.id,
        kind: "recharge",
        amount_micros: order.amount_micros,
        balance_after_micros: nextBalance,
        ref_type: "recharge_order",
        ref_id: order.id,
        memo: `${order.pay_method_name}在线充值到账（实付 ${formatCurrencyFromMicros(order.pay_amount_micros, order.pay_currency)} ${order.pay_currency}）`,
        created_at_ms: paidAt,
      },
      ...prev,
    ])
    setNowMs(paidAt)
    setCheckoutOrderId(null)
    toast.success(
      `已入账 ${formatUsdFromMicros(order.amount_micros)} USD，当前可用余额 ${formatUsdFromMicros(nextBalance)}`,
      "充值支付成功",
    )
  }

  function handleSimulateFailed(order: RechargeOrderRecord) {
    if (order.status !== "pending") return
    setOrders((prev) =>
      prev.map((item) => (item.id === order.id ? { ...item, status: "failed" } : item)),
    )
    setCheckoutOrderId(null)
    toast.error(`订单 ${order.id} 支付渠道返回失败，可重新发起充值`, "支付失败")
  }

  function handleConfirmCloseOrder() {
    if (!closingOrder) return
    const target = closingOrder
    setOrders((prev) =>
      prev.map((item) => (item.id === target.id ? { ...item, status: "closed" } : item)),
    )
    if (checkoutOrderId === target.id) setCheckoutOrderId(null)
    setClosingOrder(null)
    toast.success(`已关闭待支付订单 ${target.id}`)
  }

  function handleResetDemo() {
    const ts = Date.now()
    const fresh = createInitialWalletData(ts)
    setWallet(fresh.wallet)
    setOrders(fresh.orders)
    setLedger(fresh.ledger)
    setNowMs(ts)
    setAmountInput("50")
    setMethodCode(PAYMENT_METHODS[0].code)
    setLedgerSearch("")
    setLedgerKind("all")
    setLedgerRange("all")
    setOrderSearch("")
    setOrderStatus("all")
    setCheckoutOrderId(null)
    toast.success("已恢复默认消费钱包与账本演示数据")
  }

  const isNegative = wallet.balance_micros < 0
  const isLowBalance = wallet.balance_micros >= 0 && wallet.balance_micros < 10_000_000

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">消费钱包与在线充值</h1>
            <Badge variant="default">前端原型</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            查看消费钱包实时微美元余额，按支付渠道实时试算汇率与手续费并创建充值订单，核对每一笔不可篡改账本流水
          </p>
        </div>

        <Button size="sm" variant="outline" onClick={handleResetDemo}>
          <RotateCcwIcon />
          重置示例数据
        </Button>
      </div>

      {/* 顶部双栏主区：左侧消费钱包总览 + 右侧在线充值下单 */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* 左栏：消费钱包资产卡片 */}
        <div className="flex flex-col justify-between gap-4 rounded-2xl border bg-card p-5 shadow-2xs xl:col-span-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-9 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
                  <WalletIcon className="size-4.5" />
                </span>
                <div>
                  <div className="text-sm font-bold text-foreground">我的消费钱包</div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    kind = consumer · 更新于 {formatTimestampMinutes(wallet.updated_at_ms)}
                  </div>
                </div>
              </div>

              {isNegative ? (
                <Badge variant="destructive">
                  <AlertTriangleIcon />
                  已透支
                </Badge>
              ) : isLowBalance ? (
                <Badge variant="warning">余额偏低</Badge>
              ) : (
                <Badge variant="success">
                  <CheckCircle2Icon />
                  状态正常
                </Badge>
              )}
            </div>

            {/* 实时微美元余额 */}
            <div
              className={cn(
                "rounded-2xl border bg-background p-4",
                isNegative && "border-destructive/40 bg-destructive/5",
              )}
            >
              <div className="text-xs text-muted-foreground">当前可用余额（USD）</div>
              <div
                className={cn(
                  "mt-1 font-mono text-3xl font-bold tracking-tight sm:text-4xl",
                  isNegative ? "text-destructive" : "text-foreground",
                )}
              >
                {formatUsdFromMicros(wallet.balance_micros)}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="font-mono">
                  精确余额：{wallet.balance_micros.toLocaleString("en-US")} micros
                </span>
                <span>1 USD = 1,000,000 micros</span>
              </div>
            </div>

            {/* 4 项紧凑统计 */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border bg-background/80 px-3 py-2.5">
                <div className="text-[11px] text-muted-foreground">近 30 天调用消耗</div>
                <div className="mt-1 font-mono text-sm font-bold text-foreground">
                  {formatUsdFromMicros(summary.spent30dMicros)}
                </div>
              </div>
              <div className="rounded-xl border bg-background/80 px-3 py-2.5">
                <div className="text-[11px] text-muted-foreground">累计已充值入账</div>
                <div className="mt-1 font-mono text-sm font-bold text-success">
                  {formatUsdFromMicros(summary.paidRechargeTotalMicros)}
                </div>
              </div>
              <div className="rounded-xl border bg-background/80 px-3 py-2.5">
                <div className="text-[11px] text-muted-foreground">冻结金额</div>
                <div className="mt-1 font-mono text-sm font-semibold text-muted-foreground">
                  {formatUsdFromMicros(wallet.frozen_micros)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  switchTab("orders")
                  setOrderStatus("pending")
                }}
                className="cursor-pointer rounded-xl border bg-background/80 px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
              >
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>待支付订单</span>
                  <ArrowRightIcon className="size-3" />
                </div>
                <div
                  className={cn(
                    "mt-1 font-mono text-sm font-bold",
                    summary.pendingOrdersCount > 0 ? "text-warning" : "text-foreground",
                  )}
                >
                  {summary.pendingOrdersCount} 笔
                </div>
              </button>
            </div>
          </div>

          {/* 快捷入口与扣费说明 */}
          <div className="space-y-3 border-t pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/console/keys"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <KeyRoundIcon className="size-3.5 text-primary" />
                管理 API Key
              </Link>
              <Link
                to="/console/usage"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <ActivityIcon className="size-3.5 text-primary" />
                查看调用明细
              </Link>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              网关按微美元实时计费，无最低月租；流式请求在结束结算时若余额略有不足可能短暂显示为负，下次充值将自动抵扣。
            </p>
          </div>
        </div>

        {/* 右栏：在线充值与实时试算 */}
        <form
          onSubmit={handleCreateOrder}
          className="flex flex-col justify-between gap-4 rounded-2xl border bg-card p-5 shadow-2xs xl:col-span-7"
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CoinsIcon className="size-4 text-primary" />
                <h2 className="text-sm font-bold text-foreground">在线充值（创建充值订单）</h2>
              </div>
              <span className="text-[11px] text-muted-foreground">
                下单时锁定渠道汇率快照，不受后续汇率调整影响
              </span>
            </div>

            {/* 1. 选择到账金额 */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground">1. 选择钱包到账金额（USD）</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  限额：
                  {selectedMethod.min_amount_micros
                    ? formatUsdFromMicros(selectedMethod.min_amount_micros)
                    : "不限"}
                  {" ~ "}
                  {selectedMethod.max_amount_micros
                    ? formatUsdFromMicros(selectedMethod.max_amount_micros)
                    : "不限"}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {AMOUNT_PRESETS_USD.map((usd) => (
                  <button
                    key={usd}
                    type="button"
                    onClick={() => setAmountInput(usd)}
                    className={cn(
                      "cursor-pointer rounded-xl border py-2 font-mono text-xs font-semibold transition-colors",
                      amountInput === usd
                        ? "border-primary bg-primary/10 text-primary shadow-2xs"
                        : "bg-background text-foreground hover:border-primary/40 hover:bg-muted/40",
                    )}
                  >
                    ${usd}
                  </button>
                ))}
              </div>

              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-mono text-sm text-muted-foreground">
                  $
                </span>
                <Input
                  type="number"
                  min="1"
                  step="0.01"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="输入自定义到账金额（USD）"
                  aria-invalid={amountValidationError !== null}
                  className="h-9 pl-8 pr-16 font-mono text-sm"
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 font-mono text-[11px] text-muted-foreground">
                  USD 到账
                </span>
              </div>
              {amountValidationError && (
                <p className="text-[11px] text-destructive">{amountValidationError}</p>
              )}
            </div>

            {/* 2. 选择充值方式 */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-foreground">2. 选择支付方式</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {activeMethods.map((method) => {
                  const selected = method.code === selectedMethod.code
                  return (
                    <button
                      key={method.code}
                      type="button"
                      onClick={() => setMethodCode(method.code)}
                      className={cn(
                        "cursor-pointer rounded-xl border p-3 text-left transition-colors",
                        selected
                          ? "border-primary bg-primary/8 shadow-2xs"
                          : "bg-background hover:border-primary/35 hover:bg-muted/30",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-semibold text-foreground">
                            {method.name}
                          </span>
                          <span className="rounded bg-muted px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground">
                            {method.pay_currency}
                          </span>
                        </div>
                        {method.badge ? (
                          <Badge variant="success" className="text-[10px]">
                            {method.badge}
                          </Badge>
                        ) : (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            {formatFeeRule(method)}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="truncate">{method.description}</span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-muted-foreground">
                        <span>{formatExchangeRate(method.exchange_rate_micros, method.pay_currency)}</span>
                        <span>手续费：{formatFeeRule(method)}</span>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* 3. 实时试算摘要 + 提交按钮 */}
          <div className="space-y-3 rounded-xl border bg-muted/30 p-3.5">
            <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
              <div>
                <div className="text-[11px] text-muted-foreground">钱包到账金额</div>
                <div className="mt-0.5 font-mono font-semibold text-foreground">
                  {parsedAmountMicros !== null && parsedAmountMicros > 0
                    ? `${formatUsdFromMicros(parsedAmountMicros)} USD`
                    : "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  渠道手续费（{formatFeeRule(selectedMethod)}）
                </div>
                <div className="mt-0.5 font-mono font-semibold text-foreground">
                  {quote
                    ? quote.feeMicros > 0
                      ? `+${formatUsdFromMicros(quote.feeMicros)} USD`
                      : "$0.00（免手续费）"
                    : "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">
                  实际应付（{selectedMethod.pay_currency}）
                </div>
                <div className="mt-0.5 font-mono text-base font-bold text-primary">
                  {quote
                    ? formatCurrencyFromMicros(quote.payAmountMicros, selectedMethod.pay_currency)
                    : "—"}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <ShieldCheckIcon className="size-3.5 text-success" />
                <span>
                  {formatExchangeRate(
                    selectedMethod.exchange_rate_micros,
                    selectedMethod.pay_currency,
                  )}
                </span>
              </span>

              <Button type="submit" disabled={amountValidationError !== null || !quote}>
                <CreditCardIcon />
                {quote
                  ? `创建充值订单 · 应付 ${formatCurrencyFromMicros(quote.payAmountMicros, selectedMethod.pay_currency)}`
                  : "创建充值订单"}
              </Button>
            </div>
          </div>
        </form>
      </div>

      {/* 下方双标签页：账本流水 & 充值订单 */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => switchTab("ledger")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
                activeTab === "ledger"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <ReceiptTextIcon className="size-3.5" />
              <span>账本变动流水</span>
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                  activeTab === "ledger" ? "bg-primary-foreground/20" : "bg-muted",
                )}
              >
                {ledger.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => switchTab("orders")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
                activeTab === "orders"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <CreditCardIcon className="size-3.5" />
              <span>充值订单记录</span>
              {summary.pendingOrdersCount > 0 ? (
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                    activeTab === "orders"
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-warning/15 text-warning",
                  )}
                >
                  {summary.pendingOrdersCount} 待支付
                </span>
              ) : (
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                    activeTab === "orders" ? "bg-primary-foreground/20" : "bg-muted",
                  )}
                >
                  {orders.length}
                </span>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <span className="rounded-md border bg-card px-2 py-0.5">wallets</span>
            <span className="rounded-md border bg-card px-2 py-0.5">recharge_orders</span>
            <span className="rounded-md border bg-card px-2 py-0.5">ledger_entries</span>
          </div>
        </div>

        {activeTab === "ledger" ? (
          <div className="space-y-3">
            {/* 流水筛选条 */}
            <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1 lg:max-w-sm">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={ledgerSearch}
                  onChange={(e) => setLedgerSearch(e.target.value)}
                  placeholder="搜索流水 ID、关联单号（req_ / ord_）或备注..."
                  className="h-9 pl-8 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex flex-wrap rounded-xl border bg-muted/40 p-0.5 text-xs">
                  {(
                    [
                      ["all", "全部类型"],
                      ["recharge", "在线充值"],
                      ["usage", "调用扣费"],
                      ["refund", "订单退款"],
                      ["adjustment", "平台调账"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setLedgerKind(key)}
                      className={cn(
                        "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                        ledgerKind === key
                          ? "bg-card text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
                  {(
                    [
                      ["all", "全部时间"],
                      ["7d", "近 7 天"],
                      ["30d", "近 30 天"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setLedgerRange(key)}
                      className={cn(
                        "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                        ledgerRange === key
                          ? "bg-card text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredLedger.length === 0 ? (
              <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
                <ReceiptTextIcon className="mx-auto size-7 text-muted-foreground/60" />
                <div className="mt-3 text-sm font-semibold">没有匹配的账本流水</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  尝试切换业务类型、时间范围或清空搜索关键词。
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-medium">流水 ID / 记账时间</th>
                        <th className="px-4 py-3 font-medium">业务类型</th>
                        <th className="px-4 py-3 text-right font-medium">变动金额</th>
                        <th className="px-4 py-3 text-right font-medium">变动后余额</th>
                        <th className="px-4 py-3 font-medium">关联单号与说明</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {filteredLedger.map((entry) => {
                        const meta = CONSUMER_LEDGER_META[entry.kind]
                        return (
                          <tr key={entry.id} className="transition-colors hover:bg-muted/25">
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <div className="font-mono font-semibold text-foreground">
                                #{entry.id}
                              </div>
                              <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                                {formatTimestampMinutes(entry.created_at_ms)}
                              </div>
                            </td>
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <Badge variant={meta.variant}>{meta.label}</Badge>
                            </td>
                            <td
                              className={cn(
                                "px-4 py-3 text-right align-top font-mono font-semibold whitespace-nowrap",
                                entry.amount_micros > 0
                                  ? "text-success"
                                  : entry.amount_micros < 0
                                    ? "text-destructive"
                                    : "text-foreground",
                              )}
                            >
                              {formatSignedUsd(entry.amount_micros)}
                            </td>
                            <td className="px-4 py-3 text-right align-top font-mono whitespace-nowrap text-foreground">
                              {formatUsdFromMicros(entry.balance_after_micros)}
                            </td>
                            <td className="max-w-md px-4 py-3 align-top">
                              {entry.ref_id && (
                                <div className="font-mono text-[11px] text-foreground">
                                  {entry.ref_type ? `${entry.ref_type}: ` : ""}
                                  {entry.ref_id}
                                </div>
                              )}
                              {entry.memo && (
                                <div className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                                  {entry.memo}
                                </div>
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
        ) : (
          <div className="space-y-3">
            {/* 订单筛选条 */}
            <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1 lg:max-w-sm">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="搜索订单号、支付渠道或渠道交易号..."
                  className="h-9 pl-8 text-xs"
                />
              </div>

              <div className="inline-flex flex-wrap rounded-xl border bg-muted/40 p-0.5 text-xs">
                {(
                  [
                    ["all", "全部状态"],
                    ["pending", "待支付"],
                    ["paid", "已支付"],
                    ["closed", "已关闭"],
                    ["failed", "失败"],
                    ["refunded", "已退款"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setOrderStatus(key)}
                    className={cn(
                      "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                      orderStatus === key
                        ? "bg-card text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
                <CreditCardIcon className="mx-auto size-7 text-muted-foreground/60" />
                <div className="mt-3 text-sm font-semibold">没有匹配的充值订单</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  在上方选择金额与支付方式即可立即发起新的充值订单。
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-medium">订单号 / 下单时间</th>
                        <th className="px-4 py-3 font-medium">支付方式与汇率快照</th>
                        <th className="px-4 py-3 text-right font-medium">到账金额</th>
                        <th className="px-4 py-3 text-right font-medium">手续费</th>
                        <th className="px-4 py-3 text-right font-medium">实付金额</th>
                        <th className="px-4 py-3 font-medium">状态与渠道交易号</th>
                        <th className="px-4 py-3 text-right font-medium">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {filteredOrders.map((order) => {
                        const meta = RECHARGE_STATUS_META[order.status]
                        return (
                          <tr key={order.id} className="transition-colors hover:bg-muted/25">
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <div className="font-mono font-semibold text-foreground">
                                {order.id}
                              </div>
                              <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                                {formatTimestampMinutes(order.created_at_ms)}
                              </div>
                            </td>
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <div className="font-medium text-foreground">
                                {order.pay_method_name}
                              </div>
                              <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                                {formatExchangeRate(order.exchange_rate_micros, order.pay_currency)}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right align-top font-mono font-semibold whitespace-nowrap text-foreground">
                              {formatUsdFromMicros(order.amount_micros)}
                            </td>
                            <td className="px-4 py-3 text-right align-top font-mono whitespace-nowrap text-muted-foreground">
                              {order.fee_micros > 0
                                ? formatUsdFromMicros(order.fee_micros)
                                : "$0.00"}
                            </td>
                            <td className="px-4 py-3 text-right align-top font-mono font-semibold whitespace-nowrap text-foreground">
                              {formatCurrencyFromMicros(order.pay_amount_micros, order.pay_currency)}
                            </td>
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <Badge variant={meta.variant}>
                                {order.status === "pending" && <ClockIcon />}
                                {meta.label}
                              </Badge>
                              {order.provider_trade_no && (
                                <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                                  {order.provider_trade_no}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right align-top whitespace-nowrap">
                              {order.status === "pending" ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <Button
                                    size="xs"
                                    onClick={() => setCheckoutOrderId(order.id)}
                                  >
                                    继续支付
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    className="text-muted-foreground hover:text-destructive"
                                    onClick={() => setClosingOrder(order)}
                                  >
                                    <XIcon />
                                    关闭
                                  </Button>
                                </div>
                              ) : (
                                <span className="text-[11px] text-muted-foreground">
                                  {order.paid_at_ms
                                    ? `支付于 ${formatTimestampMinutes(order.paid_at_ms)}`
                                    : "—"}
                                </span>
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
      </div>

      {/* 底部原型提示条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/60 px-4 py-2.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2Icon className="size-3.5 text-primary" />
          当前页面为前端 UI 原型（对应数据库表 <code className="font-mono">wallets</code> /{" "}
          <code className="font-mono">payment_methods</code> /{" "}
          <code className="font-mono">recharge_orders</code> /{" "}
          <code className="font-mono">ledger_entries</code>），下单与支付回调均在本地模拟。
        </span>
        <Button size="xs" variant="ghost" onClick={handleResetDemo}>
          <RotateCcwIcon />
          重置示例数据
        </Button>
      </div>

      {/* 模拟收银台弹窗 */}
      <RechargeCheckoutDialog
        order={checkoutOrder}
        open={checkoutOrder !== null}
        onOpenChange={(open) => {
          if (!open) setCheckoutOrderId(null)
        }}
        onSimulatePaid={handleSimulatePaid}
        onSimulateFailed={handleSimulateFailed}
      />

      {/* 关闭待支付订单确认 */}
      <ConfirmDialog
        open={closingOrder !== null}
        onOpenChange={(open) => {
          if (!open) setClosingOrder(null)
        }}
        title="关闭该待支付充值订单？"
        description={
          closingOrder
            ? `关闭订单 ${closingOrder.id}（应付 ${formatCurrencyFromMicros(closingOrder.pay_amount_micros, closingOrder.pay_currency)}）后将无法再支付该笔订单，如需充值请重新下单。`
            : ""
        }
        confirmLabel="确认关闭订单"
        tone="destructive"
        onConfirm={handleConfirmCloseOrder}
      />
    </div>
  )
}
