import {
  CheckCircle2Icon,
  CoinsIcon,
  CopyIcon,
  CreditCardIcon,
  GiftIcon,
  KeyRoundIcon,
  ListChecksIcon,
  MailIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  WalletIcon,
  CompassIcon,
  ScaleIcon,
  UsersRoundIcon,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { formatTimestampMinutes, formatUsdFromMicros } from "@/lib/format"
import {
  createPaymentGateway,
  deletePaymentGateway,
  channelLabel,
  listPaymentGateways,
  setPaymentGatewayActive,
  updatePaymentGateway,
  type PaymentGateway,
  type PaymentGatewayInput,
} from "@/lib/payment-gateways"
import {
  createPaymentMethod,
  deletePaymentMethod,
  listPaymentMethods,
  setPaymentMethodActive,
  updatePaymentMethod,
  type PaymentMethod,
  type PaymentMethodInput,
} from "@/lib/payment-methods"
import {
  createWithdrawalMethod,
  deleteWithdrawalMethod,
  listWithdrawalMethods,
  setWithdrawalMethodActive,
  updateWithdrawalMethod,
  type WithdrawalMethod,
  type WithdrawalMethodInput,
} from "@/lib/withdrawal-methods"
import { cn } from "@/lib/utils"
import { isSuperAdmin } from "@/lib/admin-access"
import { useAuth } from "@/providers/auth-context"
import { useToast } from "@/providers/toast-context"

import { PaymentMethodFormDialog, WithdrawalMethodFormDialog } from "./payment-config-dialogs"
import { EmailSettingsPanel } from "./email-settings-panel"
import { OAuthProvidersPanel } from "./oauth-providers-panel"
import { PaymentGatewayFormDialog } from "./payment-gateway-dialog"
import { GuestMarketPanel } from "./guest-market-panel"
import { LegalPanel } from "./legal-panel"
import { ProbeSubsidyPanel } from "./probe-subsidy-panel"
import { ReferralPanel } from "./referral-panel"
import {
  formatCurrencyAmount,
  formatFeeSummary,
  formatRateMicros,
  previewRechargePayMicros,
  previewWithdrawalPayoutMicros,
} from "./payment-config-shared"

type ConfigTab =
  | "payment"
  | "withdrawal"
  | "gateway"
  | "oauth"
  | "email"
  | "subsidy"
  | "referral"
  | "market"
  | "legal"

export function AdminPaymentConfigPage() {
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([])
  const [pmLoading, setPmLoading] = useState(true)
  const [pmLoadError, setPmLoadError] = useState<string | null>(null)
  const [pmReloadToken, setPmReloadToken] = useState(0)
  const [togglingCode, setTogglingCode] = useState<string | null>(null)
  const [deletingPm, setDeletingPm] = useState<PaymentMethod | null>(null)
  const [deletingWm, setDeletingWm] = useState<WithdrawalMethod | null>(null)
  const [withdrawalMethods, setWithdrawalMethods] = useState<WithdrawalMethod[]>([])
  const [wmLoading, setWmLoading] = useState(true)
  const [wmLoadError, setWmLoadError] = useState<string | null>(null)
  const [wmReloadToken, setWmReloadToken] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    listWithdrawalMethods(controller.signal)
      .then((items) => {
        setWithdrawalMethods(items)
        setWmLoadError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setWmLoadError(errorMessage(error, "提现方式加载失败"))
      })
      .finally(() => {
        if (!controller.signal.aborted) setWmLoading(false)
      })
    return () => controller.abort()
  }, [wmReloadToken])

  function reloadWithdrawals() {
    setWmLoading(true)
    setWmReloadToken((n) => n + 1)
  }

  const [gateways, setGateways] = useState<PaymentGateway[]>([])
  const [gwLoading, setGwLoading] = useState(true)
  const [gwLoadError, setGwLoadError] = useState<string | null>(null)
  const [gwReloadToken, setGwReloadToken] = useState(0)
  const [gwDialogOpen, setGwDialogOpen] = useState(false)
  const [editingGw, setEditingGw] = useState<PaymentGateway | null>(null)
  const [deletingGw, setDeletingGw] = useState<PaymentGateway | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    listPaymentGateways(controller.signal)
      .then((items) => {
        setGateways(items)
        setGwLoadError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setGwLoadError(errorMessage(error, "支付网关加载失败"))
      })
      .finally(() => {
        if (!controller.signal.aborted) setGwLoading(false)
      })
    return () => controller.abort()
  }, [gwReloadToken])

  function reloadGateways() {
    setGwLoading(true)
    setGwReloadToken((n) => n + 1)
  }

  const gatewayById = useMemo(() => new Map(gateways.map((g) => [g.id, g])), [gateways])

  function replaceGateway(saved: PaymentGateway) {
    setGateways((prev) => {
      const exists = prev.some((g) => g.id === saved.id)
      return exists ? prev.map((g) => (g.id === saved.id ? saved : g)) : [...prev, saved]
    })
  }

  async function handleSaveGateway(input: PaymentGatewayInput, editing: PaymentGateway | null) {
    const saved = editing
      ? await updatePaymentGateway(editing.id, input)
      : await createPaymentGateway(input)
    replaceGateway(saved)
    setGwDialogOpen(false)
    setEditingGw(null)
    toast.success(
      editing ? `支付网关「${saved.name}」已更新` : `已新增支付网关「${saved.name}」`,
      editing ? "保存成功" : "创建成功",
    )
  }

  async function handleToggleGateway(gateway: PaymentGateway, active: boolean) {
    setTogglingCode(`gw:${gateway.id}`)
    try {
      replaceGateway(await setPaymentGatewayActive(gateway.id, active))
      toast.success(
        active
          ? `已启用支付网关「${gateway.name}」`
          : `已停用支付网关「${gateway.name}」，关联的充值方式将暂停下单`,
      )
    } catch (error) {
      toast.error(errorMessage(error), "操作失败")
    } finally {
      setTogglingCode(null)
    }
  }

  async function handleConfirmDeleteGateway() {
    if (!deletingGw) return
    const target = deletingGw
    setDeletingGw(null)
    try {
      await deletePaymentGateway(target.id)
      setGateways((prev) => prev.filter((g) => g.id !== target.id))
      toast.success(`已删除支付网关「${target.name}」`, "删除成功")
    } catch (error) {
      toast.error(errorMessage(error), "删除失败")
    }
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success("已复制到剪贴板")
    } catch {
      toast.error("复制失败，请手动选择复制")
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    listPaymentMethods(controller.signal)
      .then((items) => {
        setPaymentMethods(items)
        setPmLoadError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setPmLoadError(errorMessage(error, "充值方式加载失败"))
      })
      .finally(() => {
        if (!controller.signal.aborted) setPmLoading(false)
      })
    return () => controller.abort()
  }, [pmReloadToken])

  function reloadPayments() {
    setPmLoading(true)
    setPmReloadToken((n) => n + 1)
  }

  const isSuper = isSuperAdmin(useAuth().user)
  const rawTab = searchParams.get("tab")
  const tab: ConfigTab =
    rawTab === "withdrawal" ||
    rawTab === "gateway" ||
    (isSuper && (rawTab === "oauth" || rawTab === "email" || rawTab === "legal")) ||
    rawTab === "subsidy" ||
    rawTab === "referral" ||
    rawTab === "market"
      ? rawTab
      : "payment"

  function switchTab(next: ConfigTab) {
    setSearchParams(next === "payment" ? {} : { tab: next }, { replace: true })
  }

  // 弹窗状态
  const [pmDialogOpen, setPmDialogOpen] = useState(false)
  const [editingPm, setEditingPm] = useState<PaymentMethod | null>(null)
  const [wmDialogOpen, setWmDialogOpen] = useState(false)
  const [editingWm, setEditingWm] = useState<WithdrawalMethod | null>(null)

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

  function replacePayment(saved: PaymentMethod) {
    setPaymentMethods((prev) => [saved, ...prev.filter((m) => m.code !== saved.code)])
  }

  async function handleSavePayment(code: string, input: PaymentMethodInput, isEditing: boolean) {
    const saved = isEditing
      ? await updatePaymentMethod(code, input)
      : await createPaymentMethod(code, input)
    replacePayment(saved)
    setPmDialogOpen(false)
    setEditingPm(null)
    toast.success(
      isEditing ? `充值方式「${saved.name}」配置已更新` : `已新增充值方式「${saved.name}」`,
      isEditing ? "保存成功" : "创建成功",
    )
  }

  async function handleTogglePayment(method: PaymentMethod, active: boolean) {
    setTogglingCode(`pm:${method.code}`)
    try {
      const saved = await setPaymentMethodActive(method.code, active)
      replacePayment(saved)
      toast.success(
        active
          ? `已上线充值方式「${method.name}」`
          : `已停用充值方式「${method.name}」，不影响历史订单`,
      )
    } catch (error) {
      toast.error(errorMessage(error), "操作失败")
    } finally {
      setTogglingCode(null)
    }
  }

  async function handleConfirmDeletePayment() {
    if (!deletingPm) return
    const target = deletingPm
    setDeletingPm(null)
    try {
      await deletePaymentMethod(target.code)
      setPaymentMethods((prev) => prev.filter((m) => m.code !== target.code))
      toast.success(`已删除充值方式「${target.name}」`, "删除成功")
    } catch (error) {
      toast.error(errorMessage(error), "删除失败")
    }
  }

  function replaceWithdrawal(saved: WithdrawalMethod) {
    setWithdrawalMethods((prev) => [saved, ...prev.filter((m) => m.code !== saved.code)])
  }

  async function handleConfirmDeleteWithdrawal() {
    if (!deletingWm) return
    const target = deletingWm
    setDeletingWm(null)
    try {
      await deleteWithdrawalMethod(target.code)
      setWithdrawalMethods((prev) => prev.filter((m) => m.code !== target.code))
      toast.success(`已删除提现方式「${target.name}」`, "删除成功")
    } catch (error) {
      toast.error(errorMessage(error), "删除失败")
    }
  }

  async function handleSaveWithdrawal(
    code: string,
    input: WithdrawalMethodInput,
    isEditing: boolean,
  ) {
    const saved = isEditing
      ? await updateWithdrawalMethod(code, input)
      : await createWithdrawalMethod(code, input)
    replaceWithdrawal(saved)
    setWmDialogOpen(false)
    setEditingWm(null)
    toast.success(
      isEditing ? `提现方式「${saved.name}」配置已更新` : `已新增提现方式「${saved.name}」`,
      isEditing ? "保存成功" : "创建成功",
    )
  }

  async function handleToggleWithdrawal(method: WithdrawalMethod, active: boolean) {
    setTogglingCode(`wm:${method.code}`)
    try {
      const saved = await setWithdrawalMethodActive(method.code, active)
      replaceWithdrawal(saved)
      toast.success(
        active
          ? `已上线提现方式「${method.name}」`
          : `已停用提现方式「${method.name}」，不影响历史提现单`,
      )
    } catch (error) {
      toast.error(errorMessage(error), "操作失败")
    } finally {
      setTogglingCode(null)
    }
  }

  const listLoading =
    tab === "payment" ? pmLoading : tab === "withdrawal" ? wmLoading : tab === "gateway" ? gwLoading : false

  const isPaymentTab = tab === "payment" || tab === "withdrawal" || tab === "gateway"

  function reloadCurrentTab() {
    if (tab === "payment") reloadPayments()
    else if (tab === "withdrawal") reloadWithdrawals()
    else if (tab === "gateway") reloadGateways()
  }

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">系统设置</h1>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            管理充值与提现、支付网关、第三方登录、邮件服务、检测补贴和邀请返利
          </p>
        </div>

        {isPaymentTab && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={listLoading} onClick={reloadCurrentTab}>
              <RefreshCwIcon className={listLoading ? "animate-spin" : undefined} />
              刷新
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
            ) : tab === "withdrawal" ? (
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
            ) : (
              <Button
                size="sm"
                onClick={() => {
                  setEditingGw(null)
                  setGwDialogOpen(true)
                }}
              >
                <PlusIcon />
                新增支付网关
              </Button>
            )}
          </div>
        )}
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
                "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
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
                "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                tab === "withdrawal" ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {withdrawalMethods.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchTab("gateway")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "gateway"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <KeyRoundIcon className="size-3.5" />
            <span>支付网关（易支付）</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                tab === "gateway" ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {gateways.length}
            </span>
          </button>

          {isSuper && (
            <>
              <button
                type="button"
                onClick={() => switchTab("oauth")}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
                  tab === "oauth"
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "border bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                <ShieldCheckIcon className="size-3.5" />
                <span>第三方登录</span>
              </button>

              <button
                type="button"
                onClick={() => switchTab("email")}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
                  tab === "email"
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "border bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                <MailIcon className="size-3.5" />
                <span>邮件设置</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => switchTab("subsidy")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "subsidy"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <GiftIcon className="size-3.5" />
            <span>检测补贴</span>
          </button>

          <button
            type="button"
            onClick={() => switchTab("referral")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "referral"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <UsersRoundIcon className="size-3.5" />
            <span>邀请返利</span>
          </button>

          <button
            type="button"
            onClick={() => switchTab("market")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "market"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <CompassIcon className="size-3.5" />
            <span>模型广场</span>
          </button>

          {isSuper && (
            <button
              type="button"
              onClick={() => switchTab("legal")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
                tab === "legal"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <ScaleIcon className="size-3.5" />
              <span>协议内容</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI 统计 */}
      {isPaymentTab && (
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
            <div className="mt-2 text-[12px] text-muted-foreground">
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
            <div className="mt-2 text-[12px] text-muted-foreground">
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
            <div className="mt-2 text-[12px] text-muted-foreground">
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
            <div className="mt-2 text-[12px] text-muted-foreground">
              修改汇率仅对新订单生效，历史快照隔离
            </div>
          </div>
        </div>
      )}

      {tab === "oauth" ? (
        <OAuthProvidersPanel />
      ) : tab === "email" ? (
        <EmailSettingsPanel />
      ) : tab === "subsidy" ? (
        <ProbeSubsidyPanel />
      ) : tab === "referral" ? (
        <ReferralPanel />
      ) : tab === "market" ? (
        <GuestMarketPanel />
      ) : tab === "legal" ? (
        <LegalPanel />
      ) : tab === "gateway" ? (
        gwLoading || gwLoadError || gateways.length === 0 ? (
          <ListPlaceholder
            loading={gwLoading}
            error={gwLoadError}
            loadingText="正在加载支付网关…"
            emptyText="暂无支付网关，请先接入易支付商户，再在充值方式中关联"
            createLabel="新增支付网关"
            onRetry={reloadGateways}
            onCreate={() => {
              setEditingGw(null)
              setGwDialogOpen(true)
            }}
          />
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {gateways.map((g) => (
              <div
                key={g.id}
                className={cn(
                  "rounded-2xl border bg-card p-4 shadow-2xs transition-colors sm:p-5",
                  !g.is_active && "bg-muted/20 opacity-80",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-foreground">{g.name}</span>
                      <Badge variant="outline" className="font-mono text-[11px]">
                        {g.variant === "epusdt"
                          ? "EPUSDT · GMPay"
                          : g.sign_type === "md5"
                            ? "易支付 V1 · MD5"
                            : "易支付 V2 · RSA"}
                      </Badge>
                      <Badge variant={g.is_active ? "success" : "secondary"}>
                        {g.is_active ? "已启用" : "已停用"}
                      </Badge>
                    </div>
                    <p className="font-mono text-xs break-all text-muted-foreground">
                      {g.api_base_url}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Switch
                      checked={g.is_active}
                      disabled={togglingCode === `gw:${g.id}`}
                      aria-label={`切换 ${g.name} 启用状态`}
                      onCheckedChange={(checked) => void handleToggleGateway(g, checked)}
                    />
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        setEditingGw(g)
                        setGwDialogOpen(true)
                      }}
                    >
                      <PencilIcon />
                      编辑
                    </Button>
                    <Button
                      size="xs"
                      variant="outline"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeletingGw(g)}
                    >
                      <Trash2Icon />
                      删除
                    </Button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2.5 border-t pt-3.5 sm:grid-cols-3">
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[11px] text-muted-foreground">商户 ID（pid）</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                      {g.pid}
                    </div>
                  </div>
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[11px] text-muted-foreground">密钥</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                      {g.secret_hint}
                    </div>
                  </div>
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[11px] text-muted-foreground">关联充值方式</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                      {g.method_count} 个
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border bg-background/70 px-3 py-2 text-[12px]">
                  <div className="min-w-0">
                    <div className="text-[11px] text-muted-foreground">异步通知地址</div>
                    <div
                      className={cn(
                        "mt-0.5 truncate font-mono",
                        g.notify_url ? "text-foreground" : "text-destructive",
                      )}
                    >
                      {g.notify_url ?? "未配置异步通知地址，请编辑网关补充，配置前无法下单"}
                    </div>
                  </div>
                  {g.notify_url && (
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label="复制回调地址"
                      onClick={() => void copyText(g.notify_url ?? "")}
                    >
                      <CopyIcon />
                    </Button>
                  )}
                </div>

                <div className="mt-3 text-right text-[12px] text-muted-foreground">
                  更新于 {formatTimestampMinutes(g.updated_at_ms)}
                </div>
              </div>
            ))}
          </div>
        )
      ) : tab === "payment" && (pmLoading || pmLoadError || sortedPayments.length === 0) ? (
        <ListPlaceholder
          loading={pmLoading}
          error={pmLoadError}
          loadingText="正在加载充值方式…"
          emptyText="暂无充值方式，开发者钱包页将无法下单"
          createLabel="新增充值方式"
          onRetry={reloadPayments}
          onCreate={() => {
            setEditingPm(null)
            setPmDialogOpen(true)
          }}
        />
      ) : tab === "withdrawal" && (wmLoading || wmLoadError || sortedWithdrawals.length === 0) ? (
        <ListPlaceholder
          loading={wmLoading}
          error={wmLoadError}
          loadingText="正在加载提现方式…"
          emptyText="暂无提现方式，商户将无法申请提现"
          createLabel="新增提现方式"
          onRetry={reloadWithdrawals}
          onCreate={() => {
            setEditingWm(null)
            setWmDialogOpen(true)
          }}
        />
      ) : tab === "payment" ? (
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
                      <code className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[12px] text-muted-foreground">
                        {m.code}
                      </code>
                      <Badge variant="outline" className="font-mono text-[11px]">
                        {m.pay_currency}
                      </Badge>
                      <Badge variant={m.is_active ? "success" : "secondary"}>
                        {m.is_active ? "已上线" : "已停用"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {m.description || "暂无渠道说明"}
                    </p>
                    <p
                      className={cn(
                        "text-[12px]",
                        m.gateway_id ? "text-muted-foreground" : "text-warning",
                      )}
                    >
                      {m.gateway_id
                        ? `收款网关：${gatewayById.get(m.gateway_id)?.name ?? "未知网关"} · ${
                            channelLabel(m.gateway_channel, gatewayById.get(m.gateway_id)?.variant)
                          }${gatewayById.get(m.gateway_id)?.is_active === false ? "（网关已停用）" : ""}`
                        : "未关联支付网关，开发者无法使用该方式下单"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Switch
                      checked={m.is_active}
                      disabled={togglingCode === `pm:${m.code}`}
                      aria-label={`切换 ${m.name} 启用状态`}
                      onCheckedChange={(checked) => void handleTogglePayment(m, checked)}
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
                    <Button
                      size="xs"
                      variant="outline"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeletingPm(m)}
                    >
                      <Trash2Icon />
                      删除
                    </Button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2.5 border-t pt-3.5 sm:grid-cols-4">
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[11px] text-muted-foreground">结算汇率</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                      {formatRateMicros(m.exchange_rate_micros, m.pay_currency)}
                    </div>
                  </div>
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[11px] text-muted-foreground">双重手续费</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                      {formatFeeSummary(m.fee_bps, m.fee_fixed_micros)}
                    </div>
                  </div>
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[11px] text-muted-foreground">单笔限额 (USD)</div>
                    <div className="mt-0.5 font-mono text-xs font-medium text-foreground">
                      {m.min_amount_micros ? formatUsdFromMicros(m.min_amount_micros, 0) : "不限"}
                      {" ~ "}
                      {m.max_amount_micros ? formatUsdFromMicros(m.max_amount_micros, 0) : "不限"}
                    </div>
                  </div>
                  <div className="rounded-xl border bg-background/70 px-3 py-2">
                    <div className="text-[11px] text-muted-foreground">充 $100 试算实付</div>
                    <div className="mt-0.5 font-mono text-xs font-bold text-primary">
                      {formatCurrencyAmount(sample.payMicros, m.pay_currency)}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between text-[12px] text-muted-foreground">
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
                      <code className="rounded-md border bg-muted/50 px-1.5 py-0.5 font-mono text-[12px] text-muted-foreground">
                        {m.code}
                      </code>
                      <Badge variant="outline" className="font-mono text-[11px]">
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
                      disabled={togglingCode === `wm:${m.code}`}
                      aria-label={`切换 ${m.name} 启用状态`}
                      onCheckedChange={(checked) => void handleToggleWithdrawal(m, checked)}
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
                    <Button
                      size="xs"
                      variant="outline"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeletingWm(m)}
                    >
                      <Trash2Icon />
                      删除
                    </Button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 border-t pt-3.5 lg:grid-cols-12">
                  {/* 左侧费率与限额 */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:col-span-7">
                    <div className="rounded-xl border bg-background/70 px-3 py-2">
                      <div className="text-[11px] text-muted-foreground">打款汇率</div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                        {formatRateMicros(m.exchange_rate_micros, m.payout_currency)}
                      </div>
                    </div>
                    <div className="rounded-xl border bg-background/70 px-3 py-2">
                      <div className="text-[11px] text-muted-foreground">提现手续费</div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                        {formatFeeSummary(m.fee_bps, m.fee_fixed_micros)}
                      </div>
                    </div>
                    <div className="rounded-xl border bg-background/70 px-3 py-2">
                      <div className="text-[11px] text-muted-foreground">单笔限额 (USD)</div>
                      <div className="mt-0.5 font-mono text-xs font-medium text-foreground">
                        {m.min_amount_micros ? formatUsdFromMicros(m.min_amount_micros, 0) : "不限"}
                        {" ~ "}
                        {m.max_amount_micros ? formatUsdFromMicros(m.max_amount_micros, 0) : "不限"}
                      </div>
                    </div>
                    <div className="rounded-xl border bg-background/70 px-3 py-2">
                      <div className="text-[11px] text-muted-foreground">提 $1,000 实打</div>
                      <div className="mt-0.5 font-mono text-xs font-bold text-primary">
                        {formatCurrencyAmount(sample.payoutMicros, m.payout_currency)}
                      </div>
                    </div>
                  </div>

                  {/* 右侧动态收款字段定义 */}
                  <div className="rounded-xl border bg-background/70 px-3 py-2 lg:col-span-5">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>商户动态收款字段（account_fields）</span>
                      <span className="font-mono">排序 {m.sort_order}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {m.account_fields.map((f) => (
                        <span
                          key={f.key}
                          className="inline-flex items-center gap-1 rounded-md border bg-card px-2 py-0.5 text-[12px] text-foreground"
                        >
                          <span>{f.label}</span>
                          {f.required && <span className="text-destructive">*</span>}
                          <code className="font-mono text-[11px] text-muted-foreground">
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
      {isPaymentTab && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/60 px-4 py-2.5 text-[12px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2Icon className="size-3.5 text-primary" />
            {tab === "payment" ? (
              <>
                停用后开发者钱包页不再展示，已有订单的方式不支持删除。
              </>
            ) : tab === "gateway" ? (
              <>
                网关密钥加密存储，回调地址由系统下单时自动传给易支付，被充值方式或订单引用的网关不支持删除。
              </>
            ) : (
              <>
                商户按收款字段填写账户信息，已有提现记录的方式不支持删除。
              </>
            )}
          </span>
        </div>
      )}

      <PaymentMethodFormDialog
        open={pmDialogOpen}
        onOpenChange={(open) => {
          setPmDialogOpen(open)
          if (!open) setEditingPm(null)
        }}
        editing={editingPm}
        existingCodes={paymentCodes}
        gateways={gateways}
        onSave={handleSavePayment}
      />

      <ConfirmDialog
        open={deletingPm !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingPm(null)
        }}
        title={`删除充值方式「${deletingPm?.name ?? ""}」？`}
        description="删除后开发者钱包页将不再展示该方式，且无法恢复。已有充值订单的方式无法删除，请改为停用。"
        confirmLabel="确认删除"
        tone="destructive"
        onConfirm={() => void handleConfirmDeletePayment()}
      />

      <PaymentGatewayFormDialog
        open={gwDialogOpen}
        onOpenChange={(open) => {
          setGwDialogOpen(open)
          if (!open) setEditingGw(null)
        }}
        editing={editingGw}
        onSave={handleSaveGateway}
      />

      <ConfirmDialog
        open={deletingGw !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingGw(null)
        }}
        title={`删除支付网关「${deletingGw?.name ?? ""}」？`}
        description="删除后密钥将一并清除且无法恢复。已被充值方式或订单引用的网关无法删除，请改为停用。"
        confirmLabel="确认删除"
        tone="destructive"
        onConfirm={() => void handleConfirmDeleteGateway()}
      />

      <ConfirmDialog
        open={deletingWm !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingWm(null)
        }}
        title={`删除提现方式「${deletingWm?.name ?? ""}」？`}
        description="删除后商户将无法再选择该方式提现，已有提现单不受影响。"
        confirmLabel="确认删除"
        tone="destructive"
        onConfirm={() => void handleConfirmDeleteWithdrawal()}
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

function ListPlaceholder({
  loading,
  error,
  loadingText,
  emptyText,
  createLabel,
  onRetry,
  onCreate,
}: {
  loading: boolean
  error: string | null
  loadingText: string
  emptyText: string
  createLabel: string
  onRetry: () => void
  onCreate: () => void
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed bg-card/60 px-4 py-12 text-center text-xs text-muted-foreground">
      {loading ? (
        <span>{loadingText}</span>
      ) : error ? (
        <>
          <span className="text-destructive">{error}</span>
          <Button size="xs" variant="outline" onClick={onRetry}>
            <RefreshCwIcon />
            重试
          </Button>
        </>
      ) : (
        <>
          <span>{emptyText}</span>
          <Button size="xs" onClick={onCreate}>
            <PlusIcon />
            {createLabel}
          </Button>
        </>
      )}
    </div>
  )
}
