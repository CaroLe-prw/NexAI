import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ClockIcon,
  CoinsIcon,
  CreditCardIcon,
  KeyRoundIcon,
  Loader2Icon,
  ReceiptTextIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  WalletIcon,
  XIcon,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react"
import { Link, useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { ApiError, errorMessage } from "@/lib/api"
import { formatTimestampMinutes, formatUsdFromMicros, usdInputToMicros } from "@/lib/format"
import {
  listPaymentMethodOptions,
  type PayCurrency,
  type PaymentMethodOption,
} from "@/lib/payment-methods"
import { cn } from "@/lib/utils"
import {
  closeRechargeOrder,
  createRechargeOrder,
  getRechargeOrder,
  getWallet,
  listLedger,
  listRechargeOrders,
  resumeRechargeOrder,
  type ConsumerWallet,
} from "@/lib/wallet"
import { useToast } from "@/providers/toast-context"

import { RechargeCheckoutDialog } from "./wallet-checkout-dialog"
import {
  calculateRechargeQuote,
  creditedFromPayMicros,
  formatCurrencyFromMicros,
  formatExchangeRate,
  formatFeeRule,
  formatPresetAmount,
  formatSignedUsd,
  ledgerKindMeta,
  PAY_AMOUNT_PRESETS,
  RECHARGE_STATUS_META,
  type ConsumerLedgerEntry,
  type ConsumerLedgerKind,
  type RechargeOrderRecord,
  type RechargeOrderStatus,
} from "./wallet-shared"

const CURRENCY_ORDER: readonly PayCurrency[] = ["CNY", "USDT", "USD"]
const CURRENCY_LABEL: Record<PayCurrency, string> = {
  CNY: "人民币 CNY",
  USDT: "USDT",
  USD: "美元 USD",
}
const CENT_MICROS = 10_000
const RETURN_POLL_INTERVAL_MS = 3_000
const RETURN_POLL_ATTEMPTS = 40
const SEARCH_DEBOUNCE_MS = 300
const ORDER_ALREADY_PAID_CODE = 44007
const RANGE_DAYS: Record<"7d" | "30d", number> = { "7d": 7, "30d": 30 }

type DetailTab = "ledger" | "orders"
type TimeRangeFilter = "all" | "7d" | "30d"

function isAlreadyPaid(error: unknown) {
  return error instanceof ApiError && error.code === ORDER_ALREADY_PAID_CODE
}

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError"
}

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

export function WalletPage() {
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const [wallet, setWallet] = useState<ConsumerWallet | null>(null)
  const [orders, setOrders] = useState<RechargeOrderRecord[]>([])
  const [ordersTotal, setOrdersTotal] = useState(0)
  const [ordersCursor, setOrdersCursor] = useState<string | null>(null)
  const [ordersLoadedKey, setOrdersLoadedKey] = useState<string | null>(null)
  const [ordersMoreLoading, setOrdersMoreLoading] = useState(false)
  const [ledger, setLedger] = useState<ConsumerLedgerEntry[]>([])
  const [ledgerTotal, setLedgerTotal] = useState(0)
  const [ledgerCursor, setLedgerCursor] = useState<string | null>(null)
  const [ledgerLoadedKey, setLedgerLoadedKey] = useState<string | null>(null)
  const [ledgerMoreLoading, setLedgerMoreLoading] = useState(false)
  const [dataLoading, setDataLoading] = useState(true)
  const [dataError, setDataError] = useState<string | null>(null)
  const [dataReloadToken, setDataReloadToken] = useState(0)
  const [creating, setCreating] = useState(false)
  const [paying, setPaying] = useState(false)
  const returnOrderId = searchParams.get("order")

  // 在线充值表单状态
  const [amountInput, setAmountInput] = useState("50")
  const [methodCode, setMethodCode] = useState<string | null>(null)
  const [currencyChoice, setCurrencyChoice] = useState<PayCurrency | null>(null)
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodOption[]>([])
  const [methodsLoading, setMethodsLoading] = useState(true)
  const [methodsError, setMethodsError] = useState<string | null>(null)
  const [methodsReloadToken, setMethodsReloadToken] = useState(0)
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
  const debouncedLedgerSearch = useDebounced(ledgerSearch.trim(), SEARCH_DEBOUNCE_MS)
  const debouncedOrderSearch = useDebounced(orderSearch.trim(), SEARCH_DEBOUNCE_MS)

  const ledgerQuery = useMemo(
    () => ({
      kind: ledgerKind === "all" ? undefined : ledgerKind,
      days: ledgerRange === "all" ? undefined : RANGE_DAYS[ledgerRange],
      q: debouncedLedgerSearch,
    }),
    [ledgerKind, ledgerRange, debouncedLedgerSearch],
  )
  const orderQuery = useMemo(
    () => ({
      status: orderStatus === "all" ? undefined : orderStatus,
      q: debouncedOrderSearch,
    }),
    [orderStatus, debouncedOrderSearch],
  )
  const ledgerKey = `${JSON.stringify(ledgerQuery)}#${dataReloadToken}`
  const ordersKey = `${JSON.stringify(orderQuery)}#${dataReloadToken}`
  const ledgerLoading = ledgerLoadedKey !== ledgerKey
  const ordersLoading = ordersLoadedKey !== ordersKey

  const refreshWallet = useCallback((signal?: AbortSignal) => {
    return getWallet(signal)
      .then((nextWallet) => {
        setWallet(nextWallet)
        setDataError(null)
      })
      .catch((error: unknown) => {
        if (isAbort(error)) return
        setDataError(errorMessage(error, "钱包数据加载失败"))
      })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void refreshWallet(controller.signal).finally(() => {
      if (!controller.signal.aborted) setDataLoading(false)
    })
    return () => controller.abort()
  }, [dataReloadToken, refreshWallet])

  useEffect(() => {
    const controller = new AbortController()
    listLedger(ledgerQuery, controller.signal)
      .then((page) => {
        setLedger(page.items)
        setLedgerTotal(page.total)
        setLedgerCursor(page.next_cursor)
      })
      .catch((error: unknown) => {
        if (isAbort(error)) return
        toast.error(errorMessage(error), "账本流水加载失败")
      })
      .finally(() => {
        if (!controller.signal.aborted) setLedgerLoadedKey(ledgerKey)
      })
    return () => controller.abort()
  }, [ledgerQuery, ledgerKey, toast])

  useEffect(() => {
    const controller = new AbortController()
    listRechargeOrders(orderQuery, controller.signal)
      .then((page) => {
        setOrders(page.items)
        setOrdersTotal(page.total)
        setOrdersCursor(page.next_cursor)
      })
      .catch((error: unknown) => {
        if (isAbort(error)) return
        toast.error(errorMessage(error), "充值订单加载失败")
      })
      .finally(() => {
        if (!controller.signal.aborted) setOrdersLoadedKey(ordersKey)
      })
    return () => controller.abort()
  }, [orderQuery, ordersKey, toast])

  async function loadMoreLedger() {
    if (!ledgerCursor || ledgerMoreLoading) return
    setLedgerMoreLoading(true)
    try {
      const page = await listLedger({ ...ledgerQuery, cursor: ledgerCursor })
      setLedger((prev) => [
        ...prev,
        ...page.items.filter((item) => !prev.some((p) => p.id === item.id)),
      ])
      setLedgerTotal(page.total)
      setLedgerCursor(page.next_cursor)
    } catch (error) {
      toast.error(errorMessage(error), "加载更多流水失败")
    } finally {
      setLedgerMoreLoading(false)
    }
  }

  async function loadMoreOrders() {
    if (!ordersCursor || ordersMoreLoading) return
    setOrdersMoreLoading(true)
    try {
      const page = await listRechargeOrders({ ...orderQuery, cursor: ordersCursor })
      setOrders((prev) => [
        ...prev,
        ...page.items.filter((item) => !prev.some((p) => p.id === item.id)),
      ])
      setOrdersTotal(page.total)
      setOrdersCursor(page.next_cursor)
    } catch (error) {
      toast.error(errorMessage(error), "加载更多订单失败")
    } finally {
      setOrdersMoreLoading(false)
    }
  }

  const reloadData = useCallback(() => {
    setDataLoading(true)
    setDataReloadToken((n) => n + 1)
  }, [])

  useEffect(() => {
    if (!returnOrderId) return
    let attempts = 0
    let timer: number | undefined
    const controller = new AbortController()
    const clearReturnParam = () => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete("order")
          return next
        },
        { replace: true },
      )
    }
    const poll = () => {
      attempts += 1
      getRechargeOrder(returnOrderId, controller.signal)
        .then((order) => {
          setOrders((prev) => prev.map((o) => (o.id === order.id ? order : o)))
          if (order.status === "paid") {
            toast.success(
              `已入账 ${formatUsdFromMicros(order.amount_micros)} USD`,
              "充值支付成功",
            )
            clearReturnParam()
            reloadData()
          } else if (order.status !== "pending") {
            toast.error(`订单状态：${RECHARGE_STATUS_META[order.status].label}`, "未完成支付")
            clearReturnParam()
          } else if (attempts < RETURN_POLL_ATTEMPTS) {
            timer = window.setTimeout(poll, RETURN_POLL_INTERVAL_MS)
          } else {
            toast("暂未收到支付结果，如已付款请稍后刷新订单列表")
            clearReturnParam()
          }
        })
        .catch((error: unknown) => {
          if (isAbort(error)) return
          toast.error(errorMessage(error), "订单查询失败")
          clearReturnParam()
        })
    }
    poll()
    return () => {
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [returnOrderId, reloadData, setSearchParams, toast])

  useEffect(() => {
    const controller = new AbortController()
    listPaymentMethodOptions(controller.signal)
      .then((items) => {
        setPaymentMethods(items)
        setMethodsError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setMethodsError(errorMessage(error, "充值方式加载失败"))
      })
      .finally(() => {
        if (!controller.signal.aborted) setMethodsLoading(false)
      })
    return () => controller.abort()
  }, [methodsReloadToken])

  function reloadMethods() {
    setMethodsLoading(true)
    setMethodsReloadToken((n) => n + 1)
  }

  const activeMethods = useMemo(
    () =>
      [...paymentMethods].sort(
        (a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code),
      ),
    [paymentMethods],
  )
  const currencies = useMemo(
    () => CURRENCY_ORDER.filter((c) => activeMethods.some((m) => m.pay_currency === c)),
    [activeMethods],
  )
  const activeCurrency: PayCurrency | undefined =
    currencyChoice && currencies.includes(currencyChoice) ? currencyChoice : currencies[0]
  const currencyMethods = useMemo(
    () => activeMethods.filter((m) => m.pay_currency === activeCurrency),
    [activeMethods, activeCurrency],
  )
  const selectedMethod: PaymentMethodOption | undefined =
    currencyMethods.find((m) => m.code === methodCode) ?? currencyMethods[0]
  const presets = activeCurrency ? PAY_AMOUNT_PRESETS[activeCurrency] : []

  function switchCurrency(next: PayCurrency) {
    if (next === activeCurrency) return
    setCurrencyChoice(next)
    setMethodCode(null)
    setAmountInput(next === "CNY" ? "100" : "50")
  }

  const parsedPayMicros = usdInputToMicros(amountInput)
  const creditedMicros =
    selectedMethod && parsedPayMicros !== null && parsedPayMicros > 0
      ? creditedFromPayMicros(parsedPayMicros, selectedMethod)
      : null

  const limitPay = useMemo(() => {
    if (!selectedMethod) return null
    const toPay = (usd: number | null) =>
      usd === null ? null : calculateRechargeQuote(usd, selectedMethod).payAmountMicros
    return {
      min: toPay(selectedMethod.min_amount_micros),
      max: toPay(selectedMethod.max_amount_micros),
    }
  }, [selectedMethod])

  const amountValidationError = useMemo(() => {
    if (parsedPayMicros === null || parsedPayMicros <= 0) {
      return "请输入大于 0 的支付金额"
    }
    if (parsedPayMicros % CENT_MICROS !== 0) {
      return "支付金额最多保留两位小数"
    }
    if (!selectedMethod || creditedMicros === null) return null
    if (creditedMicros <= 0) {
      return "支付金额不足以覆盖渠道手续费，请提高金额"
    }
    if (
      selectedMethod.min_amount_micros !== null &&
      creditedMicros < selectedMethod.min_amount_micros &&
      limitPay?.min != null
    ) {
      return `${selectedMethod.name}单笔最低支付 ${formatCurrencyFromMicros(limitPay.min, selectedMethod.pay_currency)}（到账 ${formatUsdFromMicros(selectedMethod.min_amount_micros)}）`
    }
    if (
      selectedMethod.max_amount_micros !== null &&
      creditedMicros > selectedMethod.max_amount_micros &&
      limitPay?.max != null
    ) {
      return `${selectedMethod.name}单笔最高支付 ${formatCurrencyFromMicros(limitPay.max, selectedMethod.pay_currency)}（到账 ${formatUsdFromMicros(selectedMethod.max_amount_micros)}）`
    }
    return null
  }, [parsedPayMicros, creditedMicros, selectedMethod, limitPay])

  const quote = useMemo(() => {
    if (creditedMicros === null || creditedMicros <= 0 || !selectedMethod) return null
    return calculateRechargeQuote(creditedMicros, selectedMethod)
  }, [creditedMicros, selectedMethod])

  const summary = {
    spent30dMicros: wallet?.spend_30d_micros ?? 0,
    paidRechargeTotalMicros: wallet?.paid_total_micros ?? 0,
    pendingOrdersCount: wallet?.pending_orders ?? 0,
  }

  const checkoutOrder = useMemo(
    () => (checkoutOrderId ? (orders.find((o) => o.id === checkoutOrderId) ?? null) : null),
    [checkoutOrderId, orders],
  )

  function replaceOrder(order: RechargeOrderRecord) {
    setOrders((prev) => {
      const exists = prev.some((o) => o.id === order.id)
      if (exists) return prev.map((o) => (o.id === order.id ? order : o))
      setOrdersTotal((n) => n + 1)
      return [order, ...prev]
    })
  }

  async function handleCreateOrder(e: FormEvent) {
    e.preventDefault()
    if (creating) return
    if (!selectedMethod) {
      toast.error("暂无可用的充值方式，请联系管理员配置", "无法创建订单")
      return
    }
    if (amountValidationError || parsedPayMicros === null || !quote) {
      toast.error(amountValidationError ?? "请检查充值金额", "无法创建订单")
      return
    }
    setCreating(true)
    try {
      const checkout = await createRechargeOrder(selectedMethod.code, parsedPayMicros)
      replaceOrder(checkout.order)
      window.location.assign(checkout.pay_url)
    } catch (error) {
      toast.error(errorMessage(error), "下单失败")
      setCreating(false)
    }
  }

  async function handlePayOrder(order: RechargeOrderRecord) {
    if (paying) return
    setPaying(true)
    try {
      const checkout = await resumeRechargeOrder(order.id)
      window.location.assign(checkout.pay_url)
    } catch (error) {
      if (isAlreadyPaid(error)) {
        toast.success("该订单已支付成功并已入账，无需再次付款", "支付已完成")
      } else {
        toast.error(errorMessage(error), "无法继续支付")
      }
      setPaying(false)
      setCheckoutOrderId(null)
      reloadData()
    }
  }

  async function handleConfirmCloseOrder() {
    if (!closingOrder) return
    const target = closingOrder
    setClosingOrder(null)
    if (checkoutOrderId === target.id) setCheckoutOrderId(null)
    try {
      replaceOrder(await closeRechargeOrder(target.id))
      void refreshWallet()
      toast.success(`已关闭待支付订单 ${target.id}`)
    } catch (error) {
      if (isAlreadyPaid(error)) {
        toast.success("该订单已支付成功并已入账，未关闭", "支付已完成")
      } else {
        toast.error(errorMessage(error), "关闭失败")
      }
      reloadData()
    }
  }

  const balanceMicros = wallet?.balance_micros ?? 0
  const isNegative = balanceMicros < 0
  const isLowBalance = wallet !== null && balanceMicros >= 0 && balanceMicros < 10_000_000

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">消费钱包与在线充值</h1>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            查看消费钱包实时微美元余额，按支付渠道实时试算汇率与手续费并创建充值订单，核对每一笔不可篡改账本流水
          </p>
        </div>

        <Button size="sm" variant="outline" disabled={dataLoading} onClick={reloadData}>
          <RefreshCwIcon className={dataLoading ? "animate-spin" : undefined} />
          刷新
        </Button>
      </div>

      {dataError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-2.5 text-xs text-destructive">
          <span>{dataError}</span>
          <Button size="xs" variant="outline" onClick={reloadData}>
            重试
          </Button>
        </div>
      )}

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
                  <div className="font-mono text-[12px] text-muted-foreground">
                    kind = consumer ·{" "}
                    {wallet ? `更新于 ${formatTimestampMinutes(wallet.updated_at_ms)}` : "加载中…"}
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
                {wallet ? formatUsdFromMicros(wallet.balance_micros) : "—"}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
                <span className="font-mono">
                  精确余额：{wallet ? wallet.balance_micros.toLocaleString("en-US") : "—"} micros
                </span>
                <span>1 USD = 1,000,000 micros</span>
              </div>
            </div>

            {/* 4 项紧凑统计 */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl border bg-background/80 px-3 py-2.5">
                <div className="text-[12px] text-muted-foreground">近 30 天调用消耗</div>
                <div className="mt-1 font-mono text-sm font-bold text-foreground">
                  {formatUsdFromMicros(summary.spent30dMicros)}
                </div>
              </div>
              <div className="rounded-xl border bg-background/80 px-3 py-2.5">
                <div className="text-[12px] text-muted-foreground">累计已充值入账</div>
                <div className="mt-1 font-mono text-sm font-bold text-success">
                  {formatUsdFromMicros(summary.paidRechargeTotalMicros)}
                </div>
              </div>
              <div className="rounded-xl border bg-background/80 px-3 py-2.5">
                <div className="text-[12px] text-muted-foreground">冻结金额</div>
                <div className="mt-1 font-mono text-sm font-semibold text-muted-foreground">
                  {wallet ? formatUsdFromMicros(wallet.frozen_micros) : "—"}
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
                <div className="flex items-center justify-between text-[12px] text-muted-foreground">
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
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <KeyRoundIcon className="size-3.5 text-primary" />
                管理 API Key
              </Link>
              <Link
                to="/console/usage"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-background px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <ActivityIcon className="size-3.5 text-primary" />
                查看调用明细
              </Link>
            </div>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              网关按微美元实时计费，无最低月租；流式请求在结束结算时若余额略有不足可能短暂显示为负，下次充值将自动抵扣。
            </p>
          </div>
        </div>

        {/* 右栏：在线充值与实时试算 */}
        <form
          noValidate
          onSubmit={handleCreateOrder}
          className="flex flex-col justify-between gap-4 rounded-2xl border bg-card p-5 shadow-2xs xl:col-span-7"
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CoinsIcon className="size-4 text-primary" />
                <h2 className="text-sm font-bold text-foreground">在线充值（创建充值订单）</h2>
              </div>
              <span className="text-[12px] text-muted-foreground">
                下单时锁定渠道汇率快照，不受后续汇率调整影响
              </span>
            </div>

            {/* 1. 选择到账金额 */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground">
                  1. 选择支付币种与金额{activeCurrency ? `（${activeCurrency}）` : ""}
                </span>
                {selectedMethod && limitPay && (
                  <span className="font-mono text-[12px] text-muted-foreground">
                    限额：
                    {limitPay.min !== null
                      ? formatCurrencyFromMicros(limitPay.min, selectedMethod.pay_currency)
                      : "不限"}
                    {" ~ "}
                    {limitPay.max !== null
                      ? formatCurrencyFromMicros(limitPay.max, selectedMethod.pay_currency)
                      : "不限"}
                  </span>
                )}
              </div>

              {currencies.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {currencies.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => switchCurrency(c)}
                      className={cn(
                        "cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                        c === activeCurrency
                          ? "border-primary bg-primary/10 text-primary"
                          : "bg-background text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {CURRENCY_LABEL[c]}
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {activeCurrency &&
                  presets.map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setAmountInput(value)}
                      className={cn(
                        "cursor-pointer rounded-xl border py-2 font-mono text-xs font-semibold transition-colors",
                        amountInput === value
                          ? "border-primary bg-primary/10 text-primary shadow-2xs"
                          : "bg-background text-foreground hover:border-primary/40 hover:bg-muted/40",
                      )}
                    >
                      {formatPresetAmount(value, activeCurrency)}
                    </button>
                  ))}
              </div>

              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-mono text-sm text-muted-foreground">
                  {activeCurrency === "CNY" ? "¥" : activeCurrency === "USDT" ? "₮" : "$"}
                </span>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder={`输入实际支付金额（${activeCurrency ?? "USD"}）`}
                  aria-invalid={amountValidationError !== null}
                  className="h-10 pl-8 pr-20 font-mono text-sm"
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 font-mono text-[12px] text-muted-foreground">
                  {activeCurrency ?? "USD"} 支付
                </span>
              </div>
              {amountValidationError && (
                <p className="text-[12px] text-destructive">{amountValidationError}</p>
              )}
            </div>

            {/* 2. 选择充值方式 */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-foreground">2. 选择支付方式</div>
              {activeMethods.length === 0 && (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-background px-3 py-6 text-center text-[12px] text-muted-foreground">
                  {methodsLoading ? (
                    <span>正在加载充值方式…</span>
                  ) : methodsError ? (
                    <>
                      <span className="text-destructive">{methodsError}</span>
                      <Button type="button" size="xs" variant="outline" onClick={reloadMethods}>
                        重试
                      </Button>
                    </>
                  ) : (
                    <span>平台暂未开放充值方式，请稍后再试或联系管理员</span>
                  )}
                </div>
              )}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {currencyMethods.map((method) => {
                  const selected = method.code === selectedMethod?.code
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
                          <span className="rounded bg-muted px-1.5 py-0.2 font-mono text-[11px] text-muted-foreground">
                            {method.pay_currency}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {formatFeeRule(method)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px] text-muted-foreground">
                        <span className="truncate">{method.description ?? ""}</span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-muted-foreground">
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
                <div className="text-[12px] text-muted-foreground">钱包到账金额</div>
                <div className="mt-0.5 font-mono font-semibold text-foreground">
                  {quote && creditedMicros !== null
                    ? `${formatUsdFromMicros(creditedMicros)} USD`
                    : "—"}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-muted-foreground">
                  渠道手续费（{selectedMethod ? formatFeeRule(selectedMethod) : "—"}）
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
                <div className="text-[12px] text-muted-foreground">
                  实际应付（{selectedMethod?.pay_currency ?? "—"}）
                </div>
                <div className="mt-0.5 font-mono text-base font-bold text-primary">
                  {quote && selectedMethod
                    ? formatCurrencyFromMicros(parsedPayMicros ?? quote.payAmountMicros, selectedMethod.pay_currency)
                    : "—"}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <ShieldCheckIcon className="size-3.5 text-success" />
                <span>
                  {selectedMethod
                    ? formatExchangeRate(
                        selectedMethod.exchange_rate_micros,
                        selectedMethod.pay_currency,
                      )
                    : "暂无可用汇率"}
                </span>
              </span>

              <Button
                type="submit"
                disabled={amountValidationError !== null || !quote || !selectedMethod || creating}
              >
                <CreditCardIcon />
                {quote && selectedMethod
                  ? `创建充值订单 · 应付 ${formatCurrencyFromMicros(parsedPayMicros ?? quote.payAmountMicros, selectedMethod.pay_currency)}`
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
                  "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                  activeTab === "ledger" ? "bg-primary-foreground/20" : "bg-muted",
                )}
              >
                {ledgerTotal}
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
                    "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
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
                    "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                    activeTab === "orders" ? "bg-primary-foreground/20" : "bg-muted",
                  )}
                >
                  {ordersTotal}
                </span>
              )}
            </button>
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
                  placeholder="搜索流水 ID、关联单号或备注..."
                  className="h-10 pl-8 text-xs"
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

            {ledger.length === 0 ? (
              <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
                {ledgerLoading ? (
                  <Loader2Icon className="mx-auto size-6 animate-spin text-muted-foreground" />
                ) : (
                  <>
                <ReceiptTextIcon className="mx-auto size-7 text-muted-foreground/60" />
                <div className="mt-3 text-sm font-semibold">没有匹配的账本流水</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  尝试切换业务类型、时间范围或清空搜索关键词。
                </p>
                  </>
                )}
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-medium">流水 ID / 记账时间</th>
                        <th className="px-4 py-3 font-medium">业务类型</th>
                        <th className="px-4 py-3 text-right font-medium">变动金额</th>
                        <th className="px-4 py-3 text-right font-medium">变动后余额</th>
                        <th className="px-4 py-3 font-medium">关联单号与说明</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {ledger.map((entry) => {
                        const meta = ledgerKindMeta(entry.kind)
                        return (
                          <tr key={entry.id} className="transition-colors hover:bg-muted/25">
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <div className="font-mono font-semibold text-foreground">
                                #{entry.id}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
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
                                <div className="font-mono text-[12px] text-foreground">
                                  {entry.ref_type ? `${entry.ref_type}: ` : ""}
                                  {entry.ref_id}
                                </div>
                              )}
                              {entry.memo && (
                                <div className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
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
                <div className="flex items-center justify-between gap-2 border-t px-4 py-2.5 text-[12px] text-muted-foreground">
                  <span>
                    已显示 {ledger.length} / {ledgerTotal} 条流水
                  </span>
                  {ledgerCursor && (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={ledgerMoreLoading}
                      onClick={() => void loadMoreLedger()}
                    >
                      {ledgerMoreLoading ? (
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
          <div className="space-y-3">
            {/* 订单筛选条 */}
            <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
              <div className="relative flex-1 lg:max-w-sm">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="搜索订单号、支付渠道或渠道交易号..."
                  className="h-10 pl-8 text-xs"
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

            {orders.length === 0 ? (
              <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
                {ordersLoading ? (
                  <Loader2Icon className="mx-auto size-6 animate-spin text-muted-foreground" />
                ) : (
                  <>
                <CreditCardIcon className="mx-auto size-7 text-muted-foreground/60" />
                <div className="mt-3 text-sm font-semibold">没有匹配的充值订单</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  在上方选择金额与支付方式即可立即发起新的充值订单。
                </p>
                  </>
                )}
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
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
                      {orders.map((order) => {
                        const meta = RECHARGE_STATUS_META[order.status]
                        return (
                          <tr key={order.id} className="transition-colors hover:bg-muted/25">
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <div className="font-mono font-semibold text-foreground">
                                {order.id}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                                {formatTimestampMinutes(order.created_at_ms)}
                              </div>
                            </td>
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <div className="font-medium text-foreground">
                                {order.pay_method_name}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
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
                                <div className="mt-1 font-mono text-[11px] text-muted-foreground">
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
                                <span className="text-[12px] text-muted-foreground">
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
                <div className="flex items-center justify-between gap-2 border-t px-4 py-2.5 text-[12px] text-muted-foreground">
                  <span>
                    已显示 {orders.length} / {ordersTotal} 笔订单
                  </span>
                  {ordersCursor && (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={ordersMoreLoading}
                      onClick={() => void loadMoreOrders()}
                    >
                      {ordersMoreLoading ? (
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
      </div>

      {/* 底部原型提示条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/60 px-4 py-2.5 text-[12px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2Icon className="size-3.5 text-primary" />
          下单后跳转支付网关收银台付款，支付结果以网关异步通知为准，入账后余额与账本流水实时更新；待支付订单 30 分钟未付款自动关闭。
        </span>
      </div>

      {/* 模拟收银台弹窗 */}
      <RechargeCheckoutDialog
        order={checkoutOrder}
        open={checkoutOrder !== null}
        onOpenChange={(open) => {
          if (!open) setCheckoutOrderId(null)
        }}
        paying={paying}
        onPay={(order) => void handlePayOrder(order)}
        onCloseOrder={(order) => setClosingOrder(order)}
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
        onConfirm={() => void handleConfirmCloseOrder()}
      />
    </div>
  )
}
