import {
  AlertTriangleIcon,
  ArrowDownCircleIcon,
  ArrowUpCircleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CoinsIcon,
  Loader2Icon,
  LogOutIcon,
  ReceiptTextIcon,
  ShieldAlertIcon,
  SparklesIcon,
  StoreIcon,
  WalletIcon,
} from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  listAdminLedger,
  type AdminLedgerEntry,
  type AdminUser,
  type LedgerGroup,
  type WalletAdjustmentInput,
  type WalletKind,
} from "@/lib/admin-users"
import { errorMessage } from "@/lib/api"
import { formatTimestampMinutes, formatUsdFromMicros, usdInputToMicros } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import {
  ADJUSTMENT_MEMO_PRESETS,
  formatSignedUsdFromMicros,
  generateAdjustmentRefId,
  LEDGER_GROUP_OPTIONS,
  ledgerKindMeta,
} from "./users-shared"

const ADJUST_PRESETS_USD = ["5", "10", "50", "100", "500"] as const
const DETAIL_PAGE_SIZE = 20
const MAX_REF_ID_CHARS = 64

export function UserWalletDetailDialog({
  user,
  reloadToken,
  open,
  onOpenChange,
  onOpenAdjust,
  onKickSessions,
}: {
  user: AdminUser | null
  reloadToken: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenAdjust: (user: AdminUser, walletKind: WalletKind) => void
  onKickSessions: (user: AdminUser) => void
}) {
  const { toast } = useToast()
  const [walletFilter, setWalletFilter] = useState<"all" | WalletKind>("all")
  const [groupFilter, setGroupFilter] = useState<"all" | LedgerGroup>("all")
  const [userEntries, setUserEntries] = useState<AdminLedgerEntry[]>([])
  const [entriesTotal, setEntriesTotal] = useState(0)
  const [entriesCursor, setEntriesCursor] = useState<string | null>(null)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [moreLoading, setMoreLoading] = useState(false)

  const userId = user?.id ?? null
  const ledgerQuery = {
    user_id: userId ?? undefined,
    wallet_kind: walletFilter === "all" ? undefined : walletFilter,
    group: groupFilter === "all" ? undefined : groupFilter,
    limit: DETAIL_PAGE_SIZE,
  }
  const queryKey = `${userId}|${walletFilter}|${groupFilter}|${reloadToken}`
  const entriesLoading = loadedKey !== queryKey

  useEffect(() => {
    if (!open || !userId) return
    const controller = new AbortController()
    listAdminLedger(
      {
        user_id: userId,
        wallet_kind: walletFilter === "all" ? undefined : walletFilter,
        group: groupFilter === "all" ? undefined : groupFilter,
        limit: DETAIL_PAGE_SIZE,
      },
      controller.signal,
    )
      .then((page) => {
        setUserEntries(page.items)
        setEntriesTotal(page.total)
        setEntriesCursor(page.next_cursor)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        toast.error(errorMessage(error), "资金流水加载失败")
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadedKey(queryKey)
      })
    return () => controller.abort()
  }, [open, userId, walletFilter, groupFilter, queryKey, toast])

  async function loadMore() {
    if (!entriesCursor || moreLoading) return
    setMoreLoading(true)
    try {
      const page = await listAdminLedger({ ...ledgerQuery, cursor: entriesCursor })
      setUserEntries((prev) => [
        ...prev,
        ...page.items.filter((item) => !prev.some((p) => p.id === item.id)),
      ])
      setEntriesTotal(page.total)
      setEntriesCursor(page.next_cursor)
    } catch (error) {
      toast.error(errorMessage(error), "加载更多流水失败")
    } finally {
      setMoreLoading(false)
    }
  }

  if (!user) return null

  const consumerBalance = user.consumer_wallet?.balance_micros ?? 0
  const consumerNegative = consumerBalance < 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(86vh,760px)] max-w-6xl flex-col gap-0 overflow-hidden p-0">
        {/* 顶部用户概览 */}
        <div className="shrink-0 space-y-3 border-b px-6 py-5 pr-12">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className="truncate">
                  {user.display_name || user.email}
                </DialogTitle>
                <Badge variant={user.role === "admin" ? "default" : "secondary"}>
                  {user.role === "admin" ? "管理员" : "开发者"}
                </Badge>
                <Badge variant={user.status === "active" ? "success" : "destructive"}>
                  {user.status === "active" ? "正常" : "已禁用"}
                </Badge>
                {user.merchant_name && (
                  <Badge variant="outline">
                    <StoreIcon />
                    {user.merchant_name}
                    {user.merchant_slug ? ` (${user.merchant_slug})` : ""}
                  </Badge>
                )}
              </div>
              <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono text-foreground">{user.email}</span>
                {user.oauth_providers.length > 0 && (
                  <span>
                    第三方登录：{user.oauth_providers.map((p) => p.toUpperCase()).join(" / ")}
                  </span>
                )}
              </DialogDescription>
            </div>

            <div className="flex items-center gap-2">
              <div className="rounded-lg border bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground">
                在线会话：
                <strong className="font-mono text-foreground">{user.active_sessions}</strong>
              </div>
              {user.active_sessions > 0 && (
                <Button
                  size="xs"
                  variant="outline"
                  className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => onKickSessions(user)}
                >
                  <LogOutIcon />
                  踢出全部会话
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
            <span>
              用户 ID：<code className="font-mono text-foreground">{user.id}</code>
            </span>
            <span>注册于 {formatTimestampMinutes(user.created_at_ms)}</span>
            <span>最近登录 {formatTimestampMinutes(user.last_login_at_ms)}</span>
          </div>
        </div>

        {/* 内容区 */}
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
          {/* 双钱包卡片 */}
          <div className="grid shrink-0 grid-cols-1 gap-4 sm:grid-cols-2">
            {/* 消费钱包 */}
            <div
              className={cn(
                "space-y-4 rounded-xl border bg-background p-5",
                consumerNegative && "border-destructive/40 bg-destructive/4",
              )}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <WalletIcon className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-foreground">消费钱包</div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {user.consumer_wallet
                        ? `kind = consumer · ${user.consumer_wallet.id}`
                        : "尚未创建，首次调账时自动创建"}
                    </div>
                  </div>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => onOpenAdjust(user, "consumer")}
                >
                  <CoinsIcon />
                  调账
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-4 border-t pt-3.5">
                <div>
                  <div className="text-[12px] text-muted-foreground">可用余额</div>
                  <div
                    className={cn(
                      "mt-1 font-mono text-xl font-bold",
                      consumerNegative ? "text-destructive" : "text-foreground",
                    )}
                  >
                    {formatUsdFromMicros(consumerBalance)}
                  </div>
                  {consumerNegative && (
                    <div className="mt-0.5 text-[11px] text-destructive">流式结算短暂透支</div>
                  )}
                </div>
                <div>
                  <div className="text-[12px] text-muted-foreground">冻结金额</div>
                  <div className="mt-1 font-mono text-xl font-semibold text-muted-foreground">
                    {formatUsdFromMicros(user.consumer_wallet?.frozen_micros ?? 0)}
                  </div>
                </div>
              </div>
            </div>

            {/* 商户收益钱包 */}
            <div className="space-y-4 rounded-xl border bg-background p-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-lg",
                      user.merchant_wallet
                        ? "bg-success/12 text-success"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    <StoreIcon className="size-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-foreground">商户收益钱包</div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {user.merchant_wallet
                        ? `kind = merchant · ${user.merchant_wallet.id}`
                        : "尚未开通商户身份"}
                    </div>
                  </div>
                </div>
                {user.merchant_wallet && (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => onOpenAdjust(user, "merchant")}
                  >
                    <CoinsIcon />
                    调账
                  </Button>
                )}
              </div>

              {user.merchant_wallet ? (
                <div className="grid grid-cols-2 gap-4 border-t pt-3.5">
                  <div>
                    <div className="text-[12px] text-muted-foreground">可提现收益</div>
                    <div className="mt-1 font-mono text-xl font-bold text-foreground">
                      {formatUsdFromMicros(user.merchant_wallet.balance_micros)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[12px] text-muted-foreground">提现冻结中</div>
                    <div
                      className={cn(
                        "mt-1 font-mono text-xl font-semibold",
                        user.merchant_wallet.frozen_micros > 0
                          ? "text-warning"
                          : "text-muted-foreground",
                      )}
                    >
                      {formatUsdFromMicros(user.merchant_wallet.frozen_micros)}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex h-[64px] items-center justify-center rounded-lg border border-dashed bg-muted/25 text-xs text-muted-foreground">
                  仅认证商户拥有收益分账钱包
                </div>
              )}
            </div>
          </div>

          {/* 不可篡改账本流水 */}
          <div className="flex flex-1 flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <ReceiptTextIcon className="size-3.5 text-primary" />
                <span>资金流水账本（ledger_entries）</span>
                <Badge variant="outline" className="font-mono text-[11px]">
                  {entriesTotal} 条
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-[12px]">
                  {(
                    [
                      ["all", "全部钱包"],
                      ["consumer", "消费钱包"],
                      ...(user.merchant_wallet ? ([["merchant", "收益钱包"]] as const) : []),
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setWalletFilter(key)}
                      className={cn(
                        "cursor-pointer rounded-md px-2 py-0.5 font-medium transition-colors",
                        walletFilter === key
                          ? "bg-card text-foreground shadow-2xs"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <Select
                  value={groupFilter}
                  onValueChange={(next) => {
                    if (next) setGroupFilter(next as "all" | LedgerGroup)
                  }}
                >
                  <SelectTrigger
                    aria-label="按流水类型筛选"
                    className="h-7 w-auto min-w-28 rounded-lg px-2.5 text-[12px]"
                  >
                    <SelectValue>
                      {(val: string | null) =>
                        LEDGER_GROUP_OPTIONS.find(([key]) => key === val)?.[1] ?? "全部类型"
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="end">
                    {LEDGER_GROUP_OPTIONS.map(([key, label]) => (
                      <SelectItem key={key} value={key}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {userEntries.length === 0 ? (
              <div className="flex min-h-56 flex-1 items-center justify-center rounded-xl border border-dashed bg-muted/20 text-center text-xs text-muted-foreground">
                {entriesLoading ? (
                  <Loader2Icon className="size-5 animate-spin" />
                ) : (
                  "当前筛选条件下暂无资金流水记录"
                )}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border bg-background">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">流水 ID / 时间</th>
                      <th className="px-3 py-2 font-medium">钱包与类型</th>
                      <th className="px-3 py-2 text-right font-medium">变动金额</th>
                      <th className="px-3 py-2 text-right font-medium">变动后余额</th>
                      <th className="px-3 py-2 font-medium">关联单号与备注</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {userEntries.map((entry) => {
                      const meta = ledgerKindMeta(entry.kind)
                      return (
                        <tr key={entry.id} className="hover:bg-muted/20">
                          <td className="px-3 py-2.5 align-top whitespace-nowrap">
                            <div className="font-mono font-medium text-foreground">#{entry.id}</div>
                            <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                              {formatTimestampMinutes(entry.created_at_ms)}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 align-top whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <Badge variant={meta.variant} className="text-[11px]">
                                {meta.label}
                              </Badge>
                              <Badge variant="outline" className="text-[11px]">
                                {entry.wallet_kind === "consumer" ? "消费" : "收益"}
                              </Badge>
                            </div>
                          </td>
                          <td
                            className={cn(
                              "px-3 py-2.5 text-right align-top font-mono font-semibold whitespace-nowrap",
                              entry.amount_micros > 0
                                ? "text-success"
                                : entry.amount_micros < 0
                                  ? "text-destructive"
                                  : "text-foreground",
                            )}
                          >
                            {formatSignedUsdFromMicros(entry.amount_micros)}
                          </td>
                          <td className="px-3 py-2.5 text-right align-top font-mono whitespace-nowrap text-foreground">
                            {formatUsdFromMicros(entry.balance_after_micros)}
                          </td>
                          <td className="max-w-xs px-3 py-2.5 align-top">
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
                            {entry.operator_email && (
                              <div className="mt-0.5 text-[11px] text-muted-foreground">
                                操作人 {entry.operator_email}
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                {entriesCursor && (
                  <div className="flex justify-center border-t py-2">
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={moreLoading}
                      onClick={() => void loadMore()}
                    >
                      {moreLoading ? <Loader2Icon className="animate-spin" /> : <ChevronDownIcon />}
                      加载更多（已显示 {userEntries.length} / {entriesTotal}）
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between border-t bg-muted/15 px-6 py-3.5">
          <span className="text-[12px] text-muted-foreground">
            账本流水仅追加写入，不可修改或删除；每次余额变更严格对应一条流水。
          </span>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function WalletAdjustmentDialog({
  user,
  initialWalletKind,
  open,
  onOpenChange,
  submitting,
  onSubmit,
}: {
  user: AdminUser | null
  initialWalletKind: WalletKind
  open: boolean
  onOpenChange: (open: boolean) => void
  submitting: boolean
  onSubmit: (payload: WalletAdjustmentInput) => void
}) {
  if (!user) return null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl overflow-hidden p-0">
        <WalletAdjustmentForm
          key={`${user.id}-${initialWalletKind}-${open}`}
          user={user}
          initialWalletKind={initialWalletKind}
          submitting={submitting}
          onClose={() => onOpenChange(false)}
          onSubmit={onSubmit}
        />
      </DialogContent>
    </Dialog>
  )
}

function WalletAdjustmentForm({
  user,
  initialWalletKind,
  submitting,
  onClose,
  onSubmit,
}: {
  user: AdminUser
  initialWalletKind: WalletKind
  submitting: boolean
  onClose: () => void
  onSubmit: (payload: WalletAdjustmentInput) => void
}) {
  const { toast } = useToast()
  const [walletKind, setWalletKind] = useState<WalletKind>(() =>
    initialWalletKind === "merchant" && user.merchant_wallet ? "merchant" : "consumer",
  )
  const [direction, setDirection] = useState<"credit" | "debit">("credit")
  const [amountUsd, setAmountUsd] = useState("10")
  const [refId, setRefId] = useState(() => generateAdjustmentRefId())
  const [memo, setMemo] = useState("")
  const [error, setError] = useState<string | null>(null)

  const targetBalanceMicros =
    walletKind === "merchant" && user.merchant_wallet
      ? user.merchant_wallet.balance_micros
      : (user.consumer_wallet?.balance_micros ?? 0)
  const parsedAbsMicros = usdInputToMicros(amountUsd)
  const deltaMicros =
    parsedAbsMicros !== null && parsedAbsMicros > 0
      ? direction === "credit"
        ? parsedAbsMicros
        : -parsedAbsMicros
      : null
  const projectedBalanceMicros =
    deltaMicros !== null ? targetBalanceMicros + deltaMicros : null

  function fail(message: string) {
    setError(message)
    toast.error(message, "调账校验未通过")
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (deltaMicros === null) {
      fail("请输入大于 $0 的有效调账金额。")
      return
    }
    const cleanRef = refId.trim()
    if (!cleanRef) {
      fail("关联单号（ref_id）不能为空，用于财务核对与幂等防重。")
      return
    }
    if ([...cleanRef].length > MAX_REF_ID_CHARS) {
      fail(`关联单号请控制在 ${MAX_REF_ID_CHARS} 个字符以内。`)
      return
    }
    if (projectedBalanceMicros !== null && deltaMicros < 0 && projectedBalanceMicros < 0) {
      fail("扣减后钱包余额将小于 $0，请调整扣减金额。")
      return
    }
    const cleanMemo = memo.trim()
    if ([...cleanMemo].length < 4) {
      fail("请填写至少 4 个字的调账原因与审计备注。")
      return
    }
    if ([...cleanMemo].length > 200) {
      fail("备注内容不能超过 200 字。")
      return
    }

    onSubmit({
      user_id: user.id,
      wallet_kind: walletKind,
      amount_micros: deltaMicros,
      ref_id: cleanRef,
      memo: cleanMemo,
    })
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex max-h-[90vh] flex-col">
      <div className="shrink-0 space-y-1 border-b px-7 py-5 pr-12">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary/12 text-primary">
            <CoinsIcon className="size-4" />
          </span>
          <DialogTitle>管理员人工调账</DialogTitle>
          <Badge variant="outline" className="font-mono text-[11px]">
            kind = adjustment
          </Badge>
        </div>
        <DialogDescription>
          目标账号：<span className="font-medium text-foreground">{user.display_name || user.email}</span>
          {" · "}
          <span className="font-mono">{user.email}</span>
        </DialogDescription>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-7 py-6">
        {/* 选择钱包 */}
        <div className="space-y-2">
          <Label>目标钱包</Label>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setWalletKind("consumer")
                setError(null)
              }}
              className={cn(
                "cursor-pointer rounded-xl border p-4 text-left transition-colors",
                walletKind === "consumer"
                  ? "border-primary bg-primary/8"
                  : "bg-background hover:bg-muted/40",
              )}
            >
              <div className="flex items-center justify-between text-sm font-semibold">
                <span>消费钱包</span>
                {walletKind === "consumer" && <CheckCircle2Icon className="size-4 text-primary" />}
              </div>
              <div className="mt-1 font-mono text-xs text-muted-foreground">
                余额 {formatUsdFromMicros(user.consumer_wallet?.balance_micros ?? 0)}
              </div>
            </button>

            <button
              type="button"
              disabled={!user.merchant_wallet}
              onClick={() => {
                setWalletKind("merchant")
                setError(null)
              }}
              className={cn(
                "rounded-xl border p-4 text-left transition-colors",
                !user.merchant_wallet
                  ? "cursor-not-allowed bg-muted/30 opacity-60"
                  : walletKind === "merchant"
                    ? "cursor-pointer border-primary bg-primary/8"
                    : "cursor-pointer bg-background hover:bg-muted/40",
              )}
            >
              <div className="flex items-center justify-between text-sm font-semibold">
                <span>商户收益钱包</span>
                {walletKind === "merchant" && <CheckCircle2Icon className="size-4 text-primary" />}
              </div>
              <div className="mt-1 font-mono text-xs text-muted-foreground">
                {user.merchant_wallet
                  ? `余额 ${formatUsdFromMicros(user.merchant_wallet.balance_micros)}`
                  : "未开通商户"}
              </div>
            </button>
          </div>
        </div>

        {/* 调账方向 + 金额 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="adjust-amount-usd">调账方向与金额（USD）</Label>
            <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setDirection("credit")
                  setError(null)
                }}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors",
                  direction === "credit"
                    ? "bg-success text-white shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <ArrowUpCircleIcon className="size-3.5" />
                调增 (+)
              </button>
              <button
                type="button"
                onClick={() => {
                  setDirection("debit")
                  setError(null)
                }}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors",
                  direction === "debit"
                    ? "bg-destructive text-white shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <ArrowDownCircleIcon className="size-3.5" />
                调减 (-)
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {ADJUST_PRESETS_USD.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setAmountUsd(preset)
                  setError(null)
                }}
                className={cn(
                  "cursor-pointer rounded-lg border px-2.5 py-1 font-mono text-xs transition-colors",
                  amountUsd === preset
                    ? "border-primary bg-primary/10 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {direction === "credit" ? "+" : "-"}${preset}
              </button>
            ))}
          </div>

          <div className="relative">
            <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-mono text-sm text-muted-foreground">
              {direction === "credit" ? "+$" : "-$"}
            </span>
            <Input
              id="adjust-amount-usd"
              type="number"
              min="0"
              step="0.01"
              value={amountUsd}
              onChange={(e) => {
                setAmountUsd(e.target.value)
                setError(null)
              }}
              placeholder="输入美元金额，例如 25.00"
              className="pl-10 font-mono"
            />
          </div>

          {/* 实时余额变动预览 */}
          <div className="rounded-xl border bg-muted/30 px-4 py-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground">预计余额变动</span>
              <div className="flex items-center gap-2 font-mono">
                <span className="text-muted-foreground">
                  {formatUsdFromMicros(targetBalanceMicros)}
                </span>
                <span className="text-muted-foreground">→</span>
                <strong
                  className={cn(
                    "text-base",
                    projectedBalanceMicros !== null && projectedBalanceMicros < 0
                      ? "text-destructive"
                      : direction === "credit"
                        ? "text-success"
                        : "text-foreground",
                  )}
                >
                  {projectedBalanceMicros !== null
                    ? formatUsdFromMicros(projectedBalanceMicros)
                    : "—"}
                </strong>
              </div>
            </div>
            {deltaMicros !== null && (
              <div className="mt-1 flex items-center justify-between font-mono text-[12px] text-muted-foreground">
                <span>写入 amount_micros</span>
                <span>{deltaMicros > 0 ? `+${deltaMicros}` : deltaMicros} micros</span>
              </div>
            )}
          </div>

          {projectedBalanceMicros !== null && projectedBalanceMicros < 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-warning/35 bg-warning/10 px-3 py-2 text-[12px] text-foreground">
              <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
              <span>扣减后钱包余额将小于 $0，后端会拒绝此次调账，请调整金额。</span>
            </div>
          )}
        </div>

        {/* 关联单号 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="adjust-ref-id">
              关联单号（ref_id） <span className="text-destructive">*</span>
            </Label>
            <button
              type="button"
              onClick={() => {
                setRefId(generateAdjustmentRefId())
                setError(null)
              }}
              className="inline-flex cursor-pointer items-center gap-1 text-[12px] font-medium text-primary hover:underline"
            >
              <SparklesIcon className="size-3" />
              生成单号
            </button>
          </div>
          <Input
            id="adjust-ref-id"
            value={refId}
            onChange={(e) => {
              setRefId(e.target.value)
              setError(null)
            }}
            placeholder="例如 ADJ-20261218-001 或工单号 / 银行回单号"
            className="font-mono text-xs"
          />
          <p className="text-[12px] text-muted-foreground">
            与 <code className="font-mono">wallet_id + kind + ref_type</code> 构成唯一幂等键，防止重复记账。
          </p>
        </div>

        {/* 调账备注 */}
        <div className="space-y-1.5">
          <Label htmlFor="adjust-memo">
            调账原因与备注（memo） <span className="text-destructive">*</span>
          </Label>
          <textarea
            id="adjust-memo"
            rows={4}
            value={memo}
            onChange={(e) => {
              setMemo(e.target.value)
              setError(null)
            }}
            placeholder="请清晰说明调账依据（如客诉工单、银行转账回单号或异常扣费核实结论），将永久写入账本不可篡改"
            className="w-full min-w-0 resize-y rounded-xl border border-input bg-background px-3 py-2.5 text-xs leading-relaxed transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
          />
          <div className="flex flex-wrap gap-2">
            {ADJUSTMENT_MEMO_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setMemo(preset)
                  setError(null)
                }}
                className="cursor-pointer rounded-md border bg-muted/40 px-2.5 py-1 text-[12px] text-muted-foreground transition-colors hover:border-border hover:text-foreground"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive">
            <ShieldAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2 border-t bg-muted/15 px-7 py-4">
        <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
          取消
        </Button>
        <Button
          type="submit"
          disabled={submitting}
          variant={direction === "debit" ? "destructive" : "default"}
        >
          {submitting && <Loader2Icon className="animate-spin" />}
          {direction === "credit" ? "确认调增入账" : "确认调减扣款"}
        </Button>
      </div>
    </form>
  )
}
