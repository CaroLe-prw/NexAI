import {
  AlertTriangleIcon,
  ClockIcon,
  CreditCardIcon,
  Loader2Icon,
  ReceiptTextIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react"
import { useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/ui/pagination"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { ApiError, errorMessage } from "@/lib/api"
import {
  formatTimestampMinutes,
  formatUsdFromMicros,
  usdInputToMicros,
  formatMicrosExact,
} from "@/lib/format"
import { localized, t } from "@/lib/i18n"
import { localizeMemo } from "@/lib/server-text"
import {
  listPaymentMethodOptions,
  type PayCurrency,
  type PaymentMethodOption,
} from "@/lib/payment-methods"
import {
  isAbortError,
  useDebounced,
  usePagedList,
  type PageRequest,
} from "@/lib/use-paged-list"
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

import { RedeemCard, TopUpModeTabs, type TopUpMode } from "./redeem-card"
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
  type ConsumerLedgerKind,
  type RechargeOrderRecord,
  type RechargeOrderStatus,
} from "./wallet-shared"

const CURRENCY_ORDER: readonly PayCurrency[] = ["CNY", "USDT", "USD"]
const CURRENCY_LABEL: Record<PayCurrency, string> = localized(() => ({
  CNY: t("人民币 CNY"),
  USDT: "USDT",
  USD: t("美元 USD"),
}))
const CENT_MICROS = 10_000
const RETURN_POLL_INTERVAL_MS = 3_000
const RETURN_POLL_ATTEMPTS = 40
const SEARCH_DEBOUNCE_MS = 300
const ORDER_ALREADY_PAID_CODE = 44007
const RANGE_DAYS: Record<"7d" | "30d", number> = { "7d": 7, "30d": 30 }

type LedgerKindFilter = "all" | ConsumerLedgerKind

const LEDGER_KIND_LABEL: Record<LedgerKindFilter, string> = localized(() => ({
  all: t("全部类型"),
  recharge: t("在线充值"),
  redeem: t("兑换码充值"),
  usage: t("调用扣费"),
  refund: t("订单退款"),
  adjustment: t("平台调账"),
  referral_transfer: t("返利转入"),
  referral_reversal: t("返利扣回"),
}))

type DetailTab = "ledger" | "orders"
type TimeRangeFilter = "all" | "7d" | "30d"

function isAlreadyPaid(error: unknown) {
  return error instanceof ApiError && error.code === ORDER_ALREADY_PAID_CODE
}

export function WalletPage() {
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const [wallet, setWallet] = useState<ConsumerWallet | null>(null)
  const [dataLoading, setDataLoading] = useState(true)
  const [dataError, setDataError] = useState<string | null>(null)
  const [dataReloadToken, setDataReloadToken] = useState(0)
  const [creating, setCreating] = useState(false)
  const [paying, setPaying] = useState(false)
  const [topUpMode, setTopUpMode] = useState<TopUpMode>("online")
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
  const loadLedger = useCallback(
    (request: PageRequest, signal?: AbortSignal) =>
      listLedger({ ...ledgerQuery, ...request }, signal),
    [ledgerQuery],
  )
  const loadOrders = useCallback(
    (request: PageRequest, signal?: AbortSignal) =>
      listRechargeOrders({ ...orderQuery, ...request }, signal),
    [orderQuery],
  )
  const ledger = usePagedList(loadLedger, true, t("账本流水加载失败"))
  const orders = usePagedList(loadOrders, true, t("充值订单加载失败"))
  const { reload: reloadLedger } = ledger
  const { reload: reloadOrders, replaceItem: updateOrder } = orders

  const refreshWallet = useCallback((signal?: AbortSignal) => {
    return getWallet(signal)
      .then((nextWallet) => {
        setWallet(nextWallet)
        setDataError(null)
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        setDataError(errorMessage(error, t("钱包数据加载失败")))
      })
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void refreshWallet(controller.signal).finally(() => {
      if (!controller.signal.aborted) setDataLoading(false)
    })
    return () => controller.abort()
  }, [dataReloadToken, refreshWallet])

  const reloadData = useCallback(() => {
    setDataLoading(true)
    setDataReloadToken((n) => n + 1)
    reloadLedger()
    reloadOrders()
  }, [reloadLedger, reloadOrders])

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
          updateOrder(order)
          if (order.status === "paid") {
            toast.success(
              t("已入账 {{amount}} USD", { amount: formatUsdFromMicros(order.amount_micros) }),
              t("充值支付成功"),
            )
            clearReturnParam()
            reloadData()
          } else if (order.status !== "pending") {
            toast.error(t("订单状态：{{label}}", { label: RECHARGE_STATUS_META[order.status].label }), t("未完成支付"))
            clearReturnParam()
          } else if (attempts < RETURN_POLL_ATTEMPTS) {
            timer = window.setTimeout(poll, RETURN_POLL_INTERVAL_MS)
          } else {
            toast(t("暂未收到支付结果，如已付款请稍后刷新订单列表"))
            clearReturnParam()
          }
        })
        .catch((error: unknown) => {
          if (isAbortError(error)) return
          toast.error(errorMessage(error), t("订单查询失败"))
          clearReturnParam()
        })
    }
    poll()
    return () => {
      controller.abort()
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [returnOrderId, reloadData, setSearchParams, toast, updateOrder])

  useEffect(() => {
    const controller = new AbortController()
    listPaymentMethodOptions(controller.signal)
      .then((items) => {
        setPaymentMethods(items)
        setMethodsError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setMethodsError(errorMessage(error, t("充值方式加载失败")))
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
      return t("请输入大于 0 的支付金额")
    }
    if (parsedPayMicros % CENT_MICROS !== 0) {
      return t("支付金额最多保留两位小数")
    }
    if (!selectedMethod || creditedMicros === null) return null
    if (creditedMicros <= 0) {
      return t("支付金额不足以覆盖渠道手续费，请提高金额")
    }
    if (
      selectedMethod.min_amount_micros !== null &&
      creditedMicros < selectedMethod.min_amount_micros &&
      limitPay?.min != null
    ) {
      return t("{{name}}单笔最低支付 {{currencyFromMicros}}（到账 {{amount}}）", { name: selectedMethod.name, currencyFromMicros: formatCurrencyFromMicros(limitPay.min, selectedMethod.pay_currency), amount: formatUsdFromMicros(selectedMethod.min_amount_micros) })
    }
    if (
      selectedMethod.max_amount_micros !== null &&
      creditedMicros > selectedMethod.max_amount_micros &&
      limitPay?.max != null
    ) {
      return t("{{name}}单笔最高支付 {{currencyFromMicros}}（到账 {{amount}}）", { name: selectedMethod.name, currencyFromMicros: formatCurrencyFromMicros(limitPay.max, selectedMethod.pay_currency), amount: formatUsdFromMicros(selectedMethod.max_amount_micros) })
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
    () => (checkoutOrderId ? (orders.items.find((o) => o.id === checkoutOrderId) ?? null) : null),
    [checkoutOrderId, orders.items],
  )

  async function handleCreateOrder(e: FormEvent) {
    e.preventDefault()
    if (creating) return
    if (!selectedMethod) {
      toast.error(t("暂无可用的充值方式，请联系管理员配置"), t("无法创建订单"))
      return
    }
    if (amountValidationError || parsedPayMicros === null || !quote) {
      toast.error(amountValidationError ?? t("请检查充值金额"), t("无法创建订单"))
      return
    }
    setCreating(true)
    try {
      const checkout = await createRechargeOrder(selectedMethod.code, parsedPayMicros)
      orders.upsertItem(checkout.order)
      window.location.assign(checkout.pay_url)
    } catch (error) {
      toast.error(errorMessage(error), t("下单失败"))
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
        toast.success(t("该订单已支付成功并已入账，无需再次付款"), t("支付已完成"))
      } else {
        toast.error(errorMessage(error), t("无法继续支付"))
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
      orders.upsertItem(await closeRechargeOrder(target.id))
      void refreshWallet()
      toast.success(t("已关闭待支付订单 {{id}}", { id: target.id }))
    } catch (error) {
      if (isAlreadyPaid(error)) {
        toast.success(t("该订单已支付成功并已入账，未关闭"), t("支付已完成"))
      } else {
        toast.error(errorMessage(error), t("关闭失败"))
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
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("钱包与充值")}</h1>
        </div>

        <Button size="sm" variant="outline" disabled={dataLoading} onClick={reloadData}>
          <RefreshCwIcon className={dataLoading ? "animate-spin" : undefined} />
          {t("刷新")}
        </Button>
      </div>

      {dataError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-2.5 text-xs text-destructive">
          <span>{dataError}</span>
          <Button size="xs" variant="outline" onClick={reloadData}>
            {t("重试")}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-10 gap-y-4 rounded-2xl border bg-card p-5 shadow-2xs">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {t("可用余额（美元）")}
            {isNegative ? (
              <Badge variant="destructive">
                <AlertTriangleIcon />
                {t("已透支")}
              </Badge>
            ) : (
              isLowBalance && <Badge variant="warning">{t("余额偏低")}</Badge>
            )}
          </div>
          <div
            title={wallet ? `${formatMicrosExact(wallet.balance_micros)} micros` : undefined}
            className={cn(
              "mt-1 font-mono text-3xl font-bold tracking-tight",
              isNegative ? "text-destructive" : "text-foreground",
            )}
          >
            {wallet ? formatUsdFromMicros(wallet.balance_micros) : "—"}
          </div>
        </div>
        {[
          { label: t("近 30 天消费"), micros: summary.spent30dMicros },
          { label: t("累计充值"), micros: summary.paidRechargeTotalMicros },
          ...(wallet && wallet.frozen_micros > 0
            ? [{ label: t("冻结金额"), micros: wallet.frozen_micros }]
            : []),
        ].map(({ label, micros }) => (
          <div key={label}>
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="mt-1 font-mono text-base font-semibold text-foreground">
              {formatUsdFromMicros(micros)}
            </div>
          </div>
        ))}
        {summary.pendingOrdersCount > 0 && (
          <Button
            size="sm"
            variant="outline"
            className="sm:ml-auto"
            onClick={() => {
              switchTab("orders")
              setOrderStatus("pending")
            }}
          >
            <ClockIcon className="text-warning" />
            {t("{{pendingOrdersCount}} 笔订单待支付", {
              pendingOrdersCount: summary.pendingOrdersCount,
            })}
          </Button>
        )}
        {isNegative && (
          <p className="w-full text-[12px] text-muted-foreground">
            {t("流式请求结束后才结算，余额可能短暂为负，下次充值会自动抵扣。")}
          </p>
        )}
      </div>

        {topUpMode === "redeem" ? (
          <RedeemCard onModeChange={setTopUpMode} onRedeemed={reloadData} />
        ) : (
          <form
            noValidate
            onSubmit={handleCreateOrder}
            className="flex flex-col justify-between gap-4 rounded-2xl border bg-card p-5 shadow-2xs"
          >
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-foreground">{t("充值")}</h2>
                <TopUpModeTabs value="online" onValueChange={setTopUpMode} />
              </div>
              {/* 1. 选择到账金额 */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-foreground">
                    {t("充值金额")}
                  </span>
                  {selectedMethod && limitPay && (
                    <span className="font-mono text-[12px] text-muted-foreground">
                      {t("限额：")}
                      {limitPay.min !== null
                        ? formatCurrencyFromMicros(limitPay.min, selectedMethod.pay_currency)
                        : t("不限")}
                      {" ~ "}
                      {limitPay.max !== null
                        ? formatCurrencyFromMicros(limitPay.max, selectedMethod.pay_currency)
                        : t("不限")}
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
                    placeholder={t("输入实际支付金额（{{value}}）", { value: activeCurrency ?? "USD" })}
                    aria-invalid={amountValidationError !== null}
                    className="h-10 pl-8 pr-20 font-mono text-sm"
                  />
                  <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 font-mono text-[12px] text-muted-foreground">
                    {t("{{value}} 支付", { value: activeCurrency ?? "USD" })}
                  </span>
                </div>
                {amountValidationError && (
                  <p className="text-[12px] text-destructive">{amountValidationError}</p>
                )}
              </div>

              {/* 2. 选择充值方式 */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-foreground">{t("支付方式")}</div>
                {activeMethods.length === 0 && (
                  <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-background px-3 py-6 text-center text-[12px] text-muted-foreground">
                    {methodsLoading ? (
                      <span>{t("正在加载充值方式…")}</span>
                    ) : methodsError ? (
                      <>
                        <span className="text-destructive">{methodsError}</span>
                        <Button type="button" size="xs" variant="outline" onClick={reloadMethods}>
                          {t("重试")}
                        </Button>
                      </>
                    ) : (
                      <span>{t("平台暂未开放充值方式，请稍后再试或联系管理员")}</span>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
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
                        </div>
                        {method.description && (
                          <div className="mt-1 truncate text-[12px] text-muted-foreground">
                            {method.description}
                          </div>
                        )}
                        <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-muted-foreground">
                          <span>{formatExchangeRate(method.exchange_rate_micros, method.pay_currency)}</span>
                          <span>{t("手续费：{{feeRule}}", { feeRule: formatFeeRule(method) })}</span>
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
                  <div className="text-[12px] text-muted-foreground">{t("到账金额")}</div>
                  <div className="mt-0.5 font-mono font-semibold text-foreground">
                    {quote && creditedMicros !== null
                      ? `${formatUsdFromMicros(creditedMicros)} USD`
                      : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[12px] text-muted-foreground">
                    {t("手续费")}
                  </div>
                  <div className="mt-0.5 font-mono font-semibold text-foreground">
                    {quote
                      ? quote.feeMicros > 0
                        ? `+${formatUsdFromMicros(quote.feeMicros)} USD`
                        : t("$0.00（免手续费）")
                      : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[12px] text-muted-foreground">
                    {t("实付金额")}
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold text-primary">
                    {quote && selectedMethod
                      ? formatCurrencyFromMicros(parsedPayMicros ?? quote.payAmountMicros, selectedMethod.pay_currency)
                      : "—"}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <span className="text-[12px] text-muted-foreground">
                  {t("付款后自动到账，30 分钟未付款的订单会自动关闭。")}
                </span>

                <Button
                  type="submit"
                  disabled={amountValidationError !== null || !quote || !selectedMethod || creating}
                >
                  <CreditCardIcon />
                  {quote && selectedMethod
                    ? t("去支付 {{currencyFromMicros}}", { currencyFromMicros: formatCurrencyFromMicros(parsedPayMicros ?? quote.payAmountMicros, selectedMethod.pay_currency) })
                    : t("去支付")}
                </Button>
              </div>
            </div>
          </form>
        )}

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
              <span>{t("收支明细")}</span>
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                  activeTab === "ledger" ? "bg-primary-foreground/20" : "bg-muted",
                )}
              >
                {ledger.total}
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
              <span>{t("充值订单")}</span>
              {summary.pendingOrdersCount > 0 ? (
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                    activeTab === "orders"
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-warning/15 text-warning",
                  )}
                >
                  {t("{{pendingOrdersCount}} 待支付", { pendingOrdersCount: summary.pendingOrdersCount })}
                </span>
              ) : (
                <span
                  className={cn(
                    "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                    activeTab === "orders" ? "bg-primary-foreground/20" : "bg-muted",
                  )}
                >
                  {orders.total}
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
                  placeholder={t("搜索流水 ID、关联单号或备注...")}
                  className="h-10 pl-8 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Select value={ledgerKind} onValueChange={(next) => next && setLedgerKind(next)}>
                  <SelectTrigger aria-label={t("按类型筛选")} className="h-9 w-auto min-w-28">
                    <SelectValue>
                      {(value: LedgerKindFilter | null) => LEDGER_KIND_LABEL[value ?? "all"]}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(LEDGER_KIND_LABEL) as LedgerKindFilter[]).map((value) => (
                      <SelectItem key={value} value={value}>
                        {LEDGER_KIND_LABEL[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
                  {(
                    [
                      ["all", t("全部时间")],
                      ["7d", t("近 7 天")],
                      ["30d", t("近 30 天")],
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

            {ledger.items.length === 0 ? (
              <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
                {ledger.loading ? (
                  <Loader2Icon className="mx-auto size-6 animate-spin text-muted-foreground" />
                ) : ledger.error ? (
                  <>
                    <div className="text-sm font-semibold text-destructive">{ledger.error}</div>
                    <Button size="xs" variant="outline" className="mt-3" onClick={ledger.reload}>
                      {t("重试")}
                    </Button>
                  </>
                ) : (
                  <>
                <ReceiptTextIcon className="mx-auto size-7 text-muted-foreground/60" />
                <div className="mt-3 text-sm font-semibold">{t("没有匹配的账本流水")}</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("尝试切换业务类型、时间范围或清空搜索关键词。")}
                </p>
                  </>
                )}
              </div>
            ) : (
              <div
                className={cn(
                  "overflow-hidden rounded-2xl border bg-card shadow-2xs",
                  ledger.loading && "opacity-60",
                )}
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-medium">{t("时间")}</th>
                        <th className="px-4 py-3 font-medium">{t("类型")}</th>
                        <th className="px-4 py-3 text-right font-medium">{t("金额")}</th>
                        <th className="px-4 py-3 text-right font-medium">{t("余额")}</th>
                        <th className="px-4 py-3 font-medium">{t("说明")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {ledger.items.map((entry) => {
                        const meta = ledgerKindMeta(entry.kind)
                        return (
                          <tr key={entry.id} className="transition-colors hover:bg-muted/25">
                            <td className="px-4 py-3 align-top whitespace-nowrap">
                              <div className="font-mono text-foreground">
                                {formatTimestampMinutes(entry.created_at_ms)}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                                #{entry.id}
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
                                  {localizeMemo(entry.memo)}
                                </div>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <Pagination list={ledger} />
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
                  placeholder={t("搜索订单号、支付渠道或渠道交易号...")}
                  className="h-10 pl-8 text-xs"
                />
              </div>

              <div className="inline-flex flex-wrap rounded-xl border bg-muted/40 p-0.5 text-xs">
                {(
                  [
                    ["all", t("全部状态")],
                    ["pending", t("待支付")],
                    ["paid", t("已支付")],
                    ["closed", t("已关闭")],
                    ["failed", t("失败")],
                    ["refunded", t("已退款")],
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

            {orders.items.length === 0 ? (
              <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
                {orders.loading ? (
                  <Loader2Icon className="mx-auto size-6 animate-spin text-muted-foreground" />
                ) : orders.error ? (
                  <>
                    <div className="text-sm font-semibold text-destructive">{orders.error}</div>
                    <Button size="xs" variant="outline" className="mt-3" onClick={orders.reload}>
                      {t("重试")}
                    </Button>
                  </>
                ) : (
                  <>
                <CreditCardIcon className="mx-auto size-7 text-muted-foreground/60" />
                <div className="mt-3 text-sm font-semibold">{t("没有匹配的充值订单")}</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("在上方选择金额与支付方式即可立即发起新的充值订单。")}
                </p>
                  </>
                )}
              </div>
            ) : (
              <div
                className={cn(
                  "overflow-hidden rounded-2xl border bg-card shadow-2xs",
                  orders.loading && "opacity-60",
                )}
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3 font-medium">{t("订单号 / 下单时间")}</th>
                        <th className="px-4 py-3 font-medium">{t("支付方式")}</th>
                        <th className="px-4 py-3 text-right font-medium">{t("到账金额")}</th>
                        <th className="px-4 py-3 text-right font-medium">{t("实付金额")}</th>
                        <th className="px-4 py-3 font-medium">{t("状态")}</th>
                        <th className="px-4 py-3 text-right font-medium">{t("操作")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {orders.items.map((order) => {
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
                              {order.fee_micros > 0 && (
                                <div className="mt-0.5 text-[11px] font-normal text-muted-foreground">
                                  {t("手续费 {{fee}}", { fee: formatUsdFromMicros(order.fee_micros) })}
                                </div>
                              )}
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
                                    {t("继续支付")}
                                  </Button>
                                  <Button
                                    size="xs"
                                    variant="ghost"
                                    className="text-muted-foreground hover:text-destructive"
                                    onClick={() => setClosingOrder(order)}
                                  >
                                    <XIcon />
                                    {t("关闭")}
                                  </Button>
                                </div>
                              ) : (
                                <span className="text-[12px] text-muted-foreground">
                                  {order.paid_at_ms
                                    ? t("支付于 {{time}}", { time: formatTimestampMinutes(order.paid_at_ms) })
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
                <Pagination list={orders} unit={t("笔")} />
              </div>
            )}
          </div>
        )}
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
        title={t("关闭该待支付充值订单？")}
        description={
          closingOrder
            ? t("关闭订单 {{id}}（应付 {{currencyFromMicros}}）后将无法再支付该笔订单，如需充值请重新下单。", { id: closingOrder.id, currencyFromMicros: formatCurrencyFromMicros(closingOrder.pay_amount_micros, closingOrder.pay_currency) })
            : ""
        }
        confirmLabel={t("确认关闭订单")}
        tone="destructive"
        onConfirm={() => void handleConfirmCloseOrder()}
      />
    </div>
  )
}
