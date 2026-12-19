import {
  AlertTriangleIcon,
  BanIcon,
  CheckCircle2Icon,
  CoinsIcon,
  MailCheckIcon,
  ReceiptTextIcon,
  RotateCcwIcon,
  SearchIcon,
  ShieldCheckIcon,
  StoreIcon,
  Undo2Icon,
  UsersIcon,
  WalletIcon,
} from "lucide-react"
import { useMemo, useState } from "react"
import { useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { formatTimestampMinutes, formatUsdFromMicros } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { UserWalletDetailDialog, WalletAdjustmentDialog } from "./user-wallet-dialogs"
import {
  createInitialAdminUsers,
  formatSignedUsdFromMicros,
  LEDGER_KIND_META,
  type AdminLedgerEntry,
  type AdminUserRecord,
  type LedgerEntryKind,
  type UserRole,
  type UserStatus,
  type WalletKind,
} from "./users-mock"

type PageTab = "users" | "ledger"
type LedgerGroupFilter = "all" | "adjustment" | "recharge" | "usage" | "earning" | "withdraw"

function userInitial(user: AdminUserRecord): string {
  const source = (user.display_name || user.email).trim()
  return (source[0] || "U").toUpperCase()
}

export function AdminUsersPage() {
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const initial = useMemo(() => createInitialAdminUsers(), [])
  const [users, setUsers] = useState<AdminUserRecord[]>(() => initial.users)
  const [ledger, setLedger] = useState<AdminLedgerEntry[]>(() => initial.ledger)

  const rawTab = searchParams.get("tab")
  const tab: PageTab = rawTab === "ledger" ? "ledger" : "users"

  function switchTab(next: PageTab) {
    setSearchParams(next === "users" ? {} : { tab: next }, { replace: true })
  }

  // 用户筛选
  const [userSearch, setUserSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState<"all" | UserRole>("all")
  const [statusFilter, setStatusFilter] = useState<"all" | UserStatus>("all")
  const [onlyMerchants, setOnlyMerchants] = useState(false)
  const [onlyNegativeBalance, setOnlyNegativeBalance] = useState(false)

  // 全局流水筛选
  const [ledgerSearch, setLedgerSearch] = useState("")
  const [ledgerWalletFilter, setLedgerWalletFilter] = useState<"all" | WalletKind>("all")
  const [ledgerGroupFilter, setLedgerGroupFilter] = useState<LedgerGroupFilter>("all")

  // 弹窗状态
  const [detailUserId, setDetailUserId] = useState<string | null>(null)
  const [adjustTarget, setAdjustTarget] = useState<{
    userId: string
    walletKind: WalletKind
  } | null>(null)
  const [statusToggleTarget, setStatusToggleTarget] = useState<AdminUserRecord | null>(null)
  const [kickSessionTarget, setKickSessionTarget] = useState<AdminUserRecord | null>(null)

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users])
  const detailUser = detailUserId ? (userMap.get(detailUserId) ?? null) : null
  const adjustUser = adjustTarget ? (userMap.get(adjustTarget.userId) ?? null) : null

  const existingAdjustmentRefIds = useMemo(() => {
    const set = new Set<string>()
    for (const entry of ledger) {
      if (entry.kind === "adjustment" && entry.ref_id) {
        set.add(`${entry.wallet_id}::${entry.ref_id}`)
      }
    }
    return set
  }, [ledger])

  // KPI 统计
  const stats = useMemo(() => {
    let activeCount = 0
    let disabledCount = 0
    let adminCount = 0
    let merchantCount = 0
    let negativeCount = 0
    let consumerTotalMicros = 0
    let merchantTotalMicros = 0
    let merchantFrozenMicros = 0
    let onlineSessionsTotal = 0

    for (const u of users) {
      if (u.status === "active") activeCount += 1
      else disabledCount += 1
      if (u.role === "admin") adminCount += 1
      if (u.merchant_wallet) {
        merchantCount += 1
        merchantTotalMicros += u.merchant_wallet.balance_micros
        merchantFrozenMicros += u.merchant_wallet.frozen_micros
      }
      if (u.consumer_wallet.balance_micros < 0) negativeCount += 1
      consumerTotalMicros += u.consumer_wallet.balance_micros
      onlineSessionsTotal += u.active_sessions
    }

    const adjustments = ledger.filter((e) => e.kind === "adjustment")
    const adjustmentNetMicros = adjustments.reduce((sum, e) => sum + e.amount_micros, 0)

    return {
      total: users.length,
      activeCount,
      disabledCount,
      adminCount,
      merchantCount,
      negativeCount,
      consumerTotalMicros,
      merchantTotalMicros,
      merchantFrozenMicros,
      onlineSessionsTotal,
      adjustmentCount: adjustments.length,
      adjustmentNetMicros,
    }
  }, [users, ledger])

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase()
    return users.filter((u) => {
      if (roleFilter !== "all" && u.role !== roleFilter) return false
      if (statusFilter !== "all" && u.status !== statusFilter) return false
      if (onlyMerchants && !u.merchant_wallet) return false
      if (onlyNegativeBalance && u.consumer_wallet.balance_micros >= 0) return false
      if (!q) return true
      return (
        u.email.toLowerCase().includes(q) ||
        (u.display_name ?? "").toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q) ||
        (u.merchant_name ?? "").toLowerCase().includes(q) ||
        (u.merchant_slug ?? "").toLowerCase().includes(q)
      )
    })
  }, [users, userSearch, roleFilter, statusFilter, onlyMerchants, onlyNegativeBalance])

  const filteredLedger = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase()
    return ledger.filter((e) => {
      if (ledgerWalletFilter !== "all" && e.wallet_kind !== ledgerWalletFilter) return false
      if (ledgerGroupFilter === "withdraw") {
        if (
          e.kind !== "withdraw_freeze" &&
          e.kind !== "withdraw_release" &&
          e.kind !== "withdraw_paid"
        ) {
          return false
        }
      } else if (ledgerGroupFilter !== "all" && e.kind !== ledgerGroupFilter) {
        return false
      }
      if (!q) return true
      return (
        String(e.id).includes(q) ||
        e.user_email.toLowerCase().includes(q) ||
        (e.ref_id ?? "").toLowerCase().includes(q) ||
        (e.memo ?? "").toLowerCase().includes(q)
      )
    })
  }, [ledger, ledgerSearch, ledgerWalletFilter, ledgerGroupFilter])

  function handleConfirmToggleStatus() {
    if (!statusToggleTarget) return
    const target = statusToggleTarget
    const nextStatus: UserStatus = target.status === "active" ? "disabled" : "active"
    const kicked = nextStatus === "disabled" ? target.active_sessions : 0

    setUsers((prev) =>
      prev.map((u) =>
        u.id === target.id
          ? {
              ...u,
              status: nextStatus,
              active_sessions: nextStatus === "disabled" ? 0 : u.active_sessions,
            }
          : u,
      ),
    )

    if (nextStatus === "disabled") {
      toast.success(
        `已禁用账号「${target.email}」，并同步清理 user_sessions 集合中的 ${kicked} 个活跃会话`,
        "账号已封禁并踢下线",
      )
    } else {
      toast.success(`账号「${target.email}」已恢复正常登录与调用权限`, "账号已启用")
    }
    setStatusToggleTarget(null)
  }

  function handleConfirmKickSessions() {
    if (!kickSessionTarget) return
    const target = kickSessionTarget
    const count = target.active_sessions
    setUsers((prev) =>
      prev.map((u) => (u.id === target.id ? { ...u, active_sessions: 0 } : u)),
    )
    toast.success(
      `已清理 user_sessions:${target.id.slice(0, 10)}… 集合中的 ${count} 个在线会话令牌`,
      "已强制下线",
    )
    setKickSessionTarget(null)
  }

  function handleAdjustmentSubmit(payload: {
    userId: string
    walletKind: WalletKind
    amountMicros: number
    refId: string
    memo: string
  }) {
    const target = userMap.get(payload.userId)
    if (!target) return
    const nowMs = Date.now()
    const targetWallet =
      payload.walletKind === "merchant" ? target.merchant_wallet : target.consumer_wallet
    if (!targetWallet) return

    const nextBalance = targetWallet.balance_micros + payload.amountMicros
    const nextLedgerId = ledger.reduce((max, item) => Math.max(max, item.id), 10000) + 1

    setUsers((prev) =>
      prev.map((u) => {
        if (u.id !== target.id) return u
        if (payload.walletKind === "merchant" && u.merchant_wallet) {
          return {
            ...u,
            merchant_wallet: {
              ...u.merchant_wallet,
              balance_micros: nextBalance,
              updated_at_ms: nowMs,
            },
          }
        }
        return {
          ...u,
          consumer_wallet: {
            ...u.consumer_wallet,
            balance_micros: nextBalance,
            updated_at_ms: nowMs,
          },
        }
      }),
    )

    const newEntry: AdminLedgerEntry = {
      id: nextLedgerId,
      wallet_id: targetWallet.id,
      user_id: target.id,
      user_email: target.email,
      wallet_kind: payload.walletKind,
      kind: "adjustment",
      amount_micros: payload.amountMicros,
      balance_after_micros: nextBalance,
      ref_type: "admin_adjustment",
      ref_id: payload.refId,
      memo: payload.memo,
      created_at_ms: nowMs,
    }
    setLedger((prev) => [newEntry, ...prev])
    setAdjustTarget(null)

    const walletLabel = payload.walletKind === "consumer" ? "消费钱包" : "商户收益钱包"
    toast.success(
      `${target.email} 的${walletLabel}已${formatSignedUsdFromMicros(payload.amountMicros)}，当前余额 ${formatUsdFromMicros(nextBalance)}（流水 #${nextLedgerId}）`,
      "人工调账已入账",
    )
  }

  function handleResetDemo() {
    const fresh = createInitialAdminUsers()
    setUsers(fresh.users)
    setLedger(fresh.ledger)
    setUserSearch("")
    setRoleFilter("all")
    setStatusFilter("all")
    setOnlyMerchants(false)
    setOnlyNegativeBalance(false)
    setLedgerSearch("")
    setLedgerWalletFilter("all")
    setLedgerGroupFilter("all")
    toast.success("已恢复默认演示用户与资金账本数据")
  }

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">用户与钱包调账</h1>
            <Badge variant="default">前端原型</Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            管理全平台注册开发者与商户账号，支持封禁违规账号（同步踢出全部 Redis 会话）、核查消费/收益双钱包流水并执行人工调账
          </p>
        </div>

        <Button size="sm" variant="outline" onClick={handleResetDemo}>
          <RotateCcwIcon />
          重置示例数据
        </Button>
      </div>

      {/* 四张核心指标卡片 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>全平台注册账号</span>
            <UsersIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">{stats.total}</span>
            <span className="text-xs text-muted-foreground">
              活跃 {stats.activeCount} · 管理员 {stats.adminCount}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>已禁用：{stats.disabledCount}</span>
            <span>在线会话：{stats.onlineSessionsTotal}</span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>消费钱包总余额</span>
            <WalletIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(stats.consumerTotalMicros)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">kind = consumer</span>
            {stats.negativeCount > 0 ? (
              <span className="inline-flex items-center gap-1 font-medium text-destructive">
                <AlertTriangleIcon className="size-3" />
                {stats.negativeCount} 个透支预警
              </span>
            ) : (
              <span className="text-success">全部余额正常</span>
            )}
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>商户收益钱包总额</span>
            <StoreIcon className="size-4 text-success" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(stats.merchantTotalMicros)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>认证商户：{stats.merchantCount} 家</span>
            <span className={cn(stats.merchantFrozenMicros > 0 && "font-medium text-warning")}>
              提现冻结：{formatUsdFromMicros(stats.merchantFrozenMicros)}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>管理员人工调账</span>
            <CoinsIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">
              {stats.adjustmentCount}
            </span>
            <span className="text-xs text-muted-foreground">笔调账记录</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
            <span>净调账金额</span>
            <span
              className={cn(
                "font-mono font-semibold",
                stats.adjustmentNetMicros >= 0 ? "text-success" : "text-destructive",
              )}
            >
              {formatSignedUsdFromMicros(stats.adjustmentNetMicros)}
            </span>
          </div>
        </div>
      </div>

      {/* 顶部子标签页 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => switchTab("users")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "users"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <UsersIcon className="size-3.5" />
            <span>用户与双钱包管理</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                tab === "users" ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {users.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchTab("ledger")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "ledger"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <ReceiptTextIcon className="size-3.5" />
            <span>全局资金流水账本</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                tab === "ledger" ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {ledger.length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
          <span className="rounded-md border bg-card px-2 py-0.5">users</span>
          <span className="rounded-md border bg-card px-2 py-0.5">wallets</span>
          <span className="rounded-md border bg-card px-2 py-0.5">ledger_entries</span>
        </div>
      </div>

      {tab === "users" ? (
        <div className="space-y-4">
          {/* 用户筛选工具栏 */}
          <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 lg:max-w-sm">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="搜索邮箱、昵称、用户 ID 或商户名称..."
                className="h-9 pl-8 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* 角色筛选 */}
              <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
                {(
                  [
                    ["all", "全部角色"],
                    ["user", "普通用户"],
                    ["admin", "管理员"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setRoleFilter(key)}
                    className={cn(
                      "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                      roleFilter === key
                        ? "bg-card text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* 状态筛选 */}
              <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
                {(
                  [
                    ["all", "全部状态"],
                    ["active", "正常"],
                    ["disabled", "已禁用"],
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

              {/* 快捷筛选芯片 */}
              <button
                type="button"
                onClick={() => setOnlyMerchants((v) => !v)}
                className={cn(
                  "inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition-colors",
                  onlyMerchants
                    ? "border-primary bg-primary/10 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                <StoreIcon className="size-3.5" />
                <span>仅商户</span>
              </button>

              <button
                type="button"
                onClick={() => setOnlyNegativeBalance((v) => !v)}
                className={cn(
                  "inline-flex h-8 cursor-pointer items-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition-colors",
                  onlyNegativeBalance
                    ? "border-destructive/50 bg-destructive/10 text-destructive"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                <AlertTriangleIcon className="size-3.5" />
                <span>欠费预警</span>
              </button>
            </div>
          </div>

          {/* 用户与钱包列表 */}
          {filteredUsers.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
              <UsersIcon className="mx-auto size-7 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-semibold">没有匹配当前筛选条件的账号</div>
              <p className="mt-1 text-xs text-muted-foreground">
                尝试清空搜索词或切换角色、账号状态筛选条件。
              </p>
              <Button
                className="mt-4"
                size="sm"
                variant="outline"
                onClick={() => {
                  setUserSearch("")
                  setRoleFilter("all")
                  setStatusFilter("all")
                  setOnlyMerchants(false)
                  setOnlyNegativeBalance(false)
                }}
              >
                清空筛选条件
              </Button>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">用户账号</th>
                      <th className="px-4 py-3 font-medium">角色与会话状态</th>
                      <th className="px-4 py-3 text-right font-medium">消费钱包 (consumer)</th>
                      <th className="px-4 py-3 text-right font-medium">商户收益钱包 (merchant)</th>
                      <th className="px-4 py-3 font-medium">最近登录 / 注册</th>
                      <th className="px-4 py-3 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredUsers.map((u) => {
                      const isDisabled = u.status === "disabled"
                      const isNegative = u.consumer_wallet.balance_micros < 0
                      return (
                        <tr
                          key={u.id}
                          className={cn(
                            "transition-colors hover:bg-muted/25",
                            isDisabled && "bg-muted/15 opacity-80",
                          )}
                        >
                          {/* 用户账号 */}
                          <td className="px-4 py-3.5 align-top">
                            <div className="flex items-start gap-2.5">
                              <span
                                className={cn(
                                  "flex size-8 shrink-0 items-center justify-center rounded-xl border text-xs font-bold",
                                  u.role === "admin"
                                    ? "border-primary/30 bg-primary/10 text-primary"
                                    : isDisabled
                                      ? "bg-muted text-muted-foreground"
                                      : "bg-secondary text-secondary-foreground",
                                )}
                              >
                                {userInitial(u)}
                              </span>
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => setDetailUserId(u.id)}
                                    className="cursor-pointer font-semibold text-foreground hover:text-primary hover:underline"
                                  >
                                    {u.display_name || u.email}
                                  </button>
                                  {u.merchant_name && (
                                    <Badge variant="outline" className="text-[10px]">
                                      <StoreIcon />
                                      {u.merchant_slug ?? u.merchant_name}
                                    </Badge>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                  <span className="font-mono">{u.email}</span>
                                  {u.email_verified_at_ms ? (
                                    <span title="邮箱已验证" className="text-success">
                                      <MailCheckIcon className="size-3" />
                                    </span>
                                  ) : (
                                    <span className="rounded bg-warning/12 px-1 py-0.2 text-[10px] text-warning">
                                      未验证
                                    </span>
                                  )}
                                  {u.oauth_providers.map((provider) => (
                                    <span
                                      key={provider}
                                      className="rounded border bg-background px-1 py-0.2 font-mono text-[10px] uppercase"
                                    >
                                      {provider}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* 角色与状态 */}
                          <td className="px-4 py-3.5 align-top whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant={u.role === "admin" ? "default" : "secondary"}>
                                {u.role === "admin" ? (
                                  <>
                                    <ShieldCheckIcon />
                                    admin
                                  </>
                                ) : (
                                  "user"
                                )}
                              </Badge>
                              <Badge variant={isDisabled ? "destructive" : "success"}>
                                {isDisabled ? "已禁用" : "正常"}
                              </Badge>
                            </div>
                            <div className="mt-1.5 text-[11px] text-muted-foreground">
                              在线会话：
                              <span
                                className={cn(
                                  "font-mono font-medium",
                                  u.active_sessions > 0 ? "text-foreground" : "text-muted-foreground",
                                )}
                              >
                                {u.active_sessions}
                              </span>
                            </div>
                          </td>

                          {/* 消费钱包 */}
                          <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                            <div
                              className={cn(
                                "font-mono text-sm font-semibold",
                                isNegative ? "text-destructive" : "text-foreground",
                              )}
                            >
                              {formatUsdFromMicros(u.consumer_wallet.balance_micros)}
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                              {isNegative ? (
                                <span className="text-destructive">流式结算透支</span>
                              ) : u.consumer_wallet.frozen_micros > 0 ? (
                                `冻结 ${formatUsdFromMicros(u.consumer_wallet.frozen_micros)}`
                              ) : (
                                "可用余额"
                              )}
                            </div>
                          </td>

                          {/* 商户收益钱包 */}
                          <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                            {u.merchant_wallet ? (
                              <>
                                <div className="font-mono text-sm font-semibold text-foreground">
                                  {formatUsdFromMicros(u.merchant_wallet.balance_micros)}
                                </div>
                                <div className="mt-0.5 text-[11px]">
                                  {u.merchant_wallet.frozen_micros > 0 ? (
                                    <span className="font-mono text-warning">
                                      冻结 {formatUsdFromMicros(u.merchant_wallet.frozen_micros)}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">无冻结提现</span>
                                  )}
                                </div>
                              </>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">未开通商户</span>
                            )}
                          </td>

                          {/* 最近登录与注册时间 */}
                          <td className="px-4 py-3.5 align-top whitespace-nowrap">
                            <div className="font-mono text-[11px] text-foreground">
                              {formatTimestampMinutes(u.last_login_at_ms)}
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                              注册 {formatTimestampMinutes(u.created_at_ms)}
                            </div>
                          </td>

                          {/* 操作 */}
                          <td className="px-4 py-3.5 text-right align-top whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => setDetailUserId(u.id)}
                              >
                                <ReceiptTextIcon />
                                流水
                              </Button>
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() =>
                                  setAdjustTarget({ userId: u.id, walletKind: "consumer" })
                                }
                              >
                                <CoinsIcon />
                                调账
                              </Button>
                              {isDisabled ? (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  className="text-success hover:border-success/40 hover:bg-success/10 hover:text-success"
                                  onClick={() => setStatusToggleTarget(u)}
                                >
                                  <Undo2Icon />
                                  启用
                                </Button>
                              ) : (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={u.role === "admin"}
                                  title={
                                    u.role === "admin"
                                      ? "管理员账号受保护，不能在列表直接禁用"
                                      : "禁用账号并踢出全部在线会话"
                                  }
                                  className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                                  onClick={() => setStatusToggleTarget(u)}
                                >
                                  <BanIcon />
                                  禁用
                                </Button>
                              )}
                            </div>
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
        <div className="space-y-4">
          {/* 全局流水筛选 */}
          <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 lg:max-w-sm">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder="搜索流水 ID、用户邮箱、关联单号 ref_id 或备注..."
                className="h-9 pl-8 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
                {(
                  [
                    ["all", "全部钱包"],
                    ["consumer", "消费钱包"],
                    ["merchant", "商户收益"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setLedgerWalletFilter(key)}
                    className={cn(
                      "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                      ledgerWalletFilter === key
                        ? "bg-card text-foreground shadow-2xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="inline-flex flex-wrap rounded-xl border bg-muted/40 p-0.5 text-xs">
                {(
                  [
                    ["all", "全部类型"],
                    ["adjustment", "人工调账"],
                    ["recharge", "充值"],
                    ["usage", "调用扣费"],
                    ["earning", "商户分账"],
                    ["withdraw", "提现相关"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setLedgerGroupFilter(key)}
                    className={cn(
                      "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                      ledgerGroupFilter === key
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

          {/* 全局账本表格 */}
          {filteredLedger.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
              <ReceiptTextIcon className="mx-auto size-7 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-semibold">没有匹配的资金流水记录</div>
              <p className="mt-1 text-xs text-muted-foreground">
                可调整钱包类型、流水类型或清空关键词重新检索。
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-muted/40 text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium">流水 ID / 记账时间</th>
                      <th className="px-4 py-3 font-medium">用户账号</th>
                      <th className="px-4 py-3 font-medium">钱包与业务类型</th>
                      <th className="px-4 py-3 text-right font-medium">变动金额</th>
                      <th className="px-4 py-3 text-right font-medium">变动后余额</th>
                      <th className="px-4 py-3 font-medium">关联单号与备注</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {filteredLedger.map((entry) => {
                      const meta = LEDGER_KIND_META[entry.kind as LedgerEntryKind]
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
                            <button
                              type="button"
                              onClick={() => setDetailUserId(entry.user_id)}
                              className="cursor-pointer font-mono text-xs text-foreground hover:text-primary hover:underline"
                            >
                              {entry.user_email}
                            </button>
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <Badge variant={meta.variant}>{meta.label}</Badge>
                              <Badge variant="outline" className="text-[10px]">
                                {entry.wallet_kind === "consumer" ? "消费钱包" : "收益钱包"}
                              </Badge>
                            </div>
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
                            {formatSignedUsdFromMicros(entry.amount_micros)}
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
      )}

      {/* 底部原型提示条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/60 px-4 py-2.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CheckCircle2Icon className="size-3.5 text-primary" />
          当前页面为前端 UI 原型（对应数据库表 <code className="font-mono">users</code> /{" "}
          <code className="font-mono">wallets</code> /{" "}
          <code className="font-mono">ledger_entries</code>），所有调账与封禁操作仅在本地状态生效。
        </span>
        <Button size="xs" variant="ghost" onClick={handleResetDemo}>
          <RotateCcwIcon />
          重置示例数据
        </Button>
      </div>

      {/* 用户详情与双钱包流水弹窗 */}
      <UserWalletDetailDialog
        user={detailUser}
        ledger={ledger}
        open={detailUser !== null}
        onOpenChange={(open) => {
          if (!open) setDetailUserId(null)
        }}
        onOpenAdjust={(u, walletKind) => {
          setAdjustTarget({ userId: u.id, walletKind })
        }}
        onKickSessions={(u) => setKickSessionTarget(u)}
      />

      {/* 管理员人工调账弹窗 */}
      <WalletAdjustmentDialog
        user={adjustUser}
        initialWalletKind={adjustTarget?.walletKind ?? "consumer"}
        open={adjustUser !== null}
        onOpenChange={(open) => {
          if (!open) setAdjustTarget(null)
        }}
        existingRefIds={existingAdjustmentRefIds}
        onSubmit={handleAdjustmentSubmit}
      />

      {/* 禁用 / 启用账号二次确认 */}
      <ConfirmDialog
        open={statusToggleTarget !== null}
        onOpenChange={(open) => {
          if (!open) setStatusToggleTarget(null)
        }}
        title={
          statusToggleTarget?.status === "active"
            ? "禁用账号并踢出全部在线会话？"
            : "恢复启用该用户账号？"
        }
        description={
          statusToggleTarget
            ? statusToggleTarget.status === "active"
              ? `禁用「${statusToggleTarget.email}」后，该账号将无法登录控制台，并同步清理 Redis 中的 user_sessions 集合（当前 ${statusToggleTarget.active_sessions} 个在线会话立即失效）。`
              : `恢复启用「${statusToggleTarget.email}」后，用户可重新登录控制台并使用消费钱包。`
            : ""
        }
        confirmLabel={statusToggleTarget?.status === "active" ? "确认禁用并踢下线" : "确认启用"}
        tone={statusToggleTarget?.status === "active" ? "destructive" : "default"}
        onConfirm={handleConfirmToggleStatus}
      />

      {/* 仅踢出全部会话二次确认 */}
      <ConfirmDialog
        open={kickSessionTarget !== null}
        onOpenChange={(open) => {
          if (!open) setKickSessionTarget(null)
        }}
        title="强制踢出该用户全部在线会话？"
        description={
          kickSessionTarget
            ? `将立即删除「${kickSessionTarget.email}」在 Redis 中的全部 ${kickSessionTarget.active_sessions} 个登录令牌，账号本身保持启用状态，用户需重新登录。`
            : ""
        }
        confirmLabel="确认踢出全部会话"
        tone="destructive"
        onConfirm={handleConfirmKickSessions}
      />
    </div>
  )
}
