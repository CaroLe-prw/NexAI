import {
  AlertTriangleIcon,
  BanIcon,
  CheckCircle2Icon,
  CoinsIcon,
  Loader2Icon,
  ReceiptTextIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  StoreIcon,
  Undo2Icon,
  UsersIcon,
  WalletIcon,
  ShieldPlusIcon,
  UserCogIcon,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { useSearchParams } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/ui/pagination"
import {
  createWalletAdjustment,
  getAdminUser,
  getAdminUserStats,
  listAdminLedger,
  listAdminUsers,
  revokeAdminUserSessions,
  updateAdminUserStatus,
  type AdminUser,
  type AdminUserStats,
  type LedgerGroup,
  type UserRole,
  type UserStatus,
  type WalletAdjustmentInput,
  type WalletKind,
} from "@/lib/admin-users"
import { errorMessage } from "@/lib/api"
import { formatTimestampMinutes, formatUsdFromMicros } from "@/lib/format"
import { t } from "@/lib/i18n"
import {
  isAbortError,
  useDebounced,
  usePagedList,
  type PageRequest,
} from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { isSuperAdmin } from "@/lib/admin-access"
import { localizeMemo } from "@/lib/server-text"
import { useAuth } from "@/providers/auth-context"
import { useToast } from "@/providers/toast-context"

import { AdminsPanel } from "./admins-panel"
import { AdminGrantDialog, type GrantTarget } from "./admin-grant-dialog"
import { UserWalletDetailDialog, WalletAdjustmentDialog } from "./user-wallet-dialogs"
import { formatSignedUsdFromMicros, LEDGER_GROUP_OPTIONS, ledgerKindMeta } from "./users-shared"

type PageTab = "users" | "ledger" | "admins"

const SEARCH_DEBOUNCE_MS = 300

function userInitial(user: AdminUser): string {
  const source = (user.display_name || user.email).trim()
  return (source[0] || "U").toUpperCase()
}

export function AdminUsersPage() {
  const { toast } = useToast()
  const { user: currentUser } = useAuth()
  const isSuper = isSuperAdmin(currentUser)
  const [grantTarget, setGrantTarget] = useState<GrantTarget | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()

  const rawTab = searchParams.get("tab")
  const tab: PageTab =
    rawTab === "ledger" ? "ledger" : rawTab === "admins" && isSuper ? "admins" : "users"

  function switchTab(next: PageTab) {
    setSearchParams(next === "users" ? {} : { tab: next }, { replace: true })
  }

  const [reloadToken, setReloadToken] = useState(0)

  const [userSearch, setUserSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState<"all" | UserRole>("all")
  const [statusFilter, setStatusFilter] = useState<"all" | UserStatus>("all")
  const [onlyMerchants, setOnlyMerchants] = useState(false)
  const [onlyNegativeBalance, setOnlyNegativeBalance] = useState(false)
  const debouncedUserSearch = useDebounced(userSearch.trim(), SEARCH_DEBOUNCE_MS)

  const [ledgerSearch, setLedgerSearch] = useState("")
  const [ledgerWalletFilter, setLedgerWalletFilter] = useState<"all" | WalletKind>("all")
  const [ledgerGroupFilter, setLedgerGroupFilter] = useState<"all" | LedgerGroup>("all")
  const debouncedLedgerSearch = useDebounced(ledgerSearch.trim(), SEARCH_DEBOUNCE_MS)

  const [stats, setStats] = useState<AdminUserStats | null>(null)
  const [detailUser, setDetailUser] = useState<AdminUser | null>(null)
  const [detailReloadToken, setDetailReloadToken] = useState(0)
  const [adjustTarget, setAdjustTarget] = useState<{
    user: AdminUser
    walletKind: WalletKind
  } | null>(null)
  const [adjusting, setAdjusting] = useState(false)
  const [statusToggleTarget, setStatusToggleTarget] = useState<AdminUser | null>(null)
  const [kickSessionTarget, setKickSessionTarget] = useState<AdminUser | null>(null)

  const userQuery = useMemo(
    () => ({
      role: roleFilter === "all" ? undefined : roleFilter,
      status: statusFilter === "all" ? undefined : statusFilter,
      merchant_only: onlyMerchants,
      negative_only: onlyNegativeBalance,
      q: debouncedUserSearch,
    }),
    [roleFilter, statusFilter, onlyMerchants, onlyNegativeBalance, debouncedUserSearch],
  )
  const ledgerQuery = useMemo(
    () => ({
      wallet_kind: ledgerWalletFilter === "all" ? undefined : ledgerWalletFilter,
      group: ledgerGroupFilter === "all" ? undefined : ledgerGroupFilter,
      q: debouncedLedgerSearch,
    }),
    [ledgerWalletFilter, ledgerGroupFilter, debouncedLedgerSearch],
  )
  const loadUsers = useCallback(
    (request: PageRequest, signal?: AbortSignal) =>
      listAdminUsers({ ...userQuery, ...request }, signal),
    [userQuery],
  )
  const loadLedger = useCallback(
    (request: PageRequest, signal?: AbortSignal) =>
      listAdminLedger({ ...ledgerQuery, ...request }, signal),
    [ledgerQuery],
  )
  const users = usePagedList(loadUsers, true, t("用户列表加载失败"))
  const ledger = usePagedList(loadLedger, tab === "ledger", t("资金流水加载失败"))

  function reload() {
    setReloadToken((n) => n + 1)
    users.reload()
    ledger.reload()
  }

  useEffect(() => {
    const controller = new AbortController()
    getAdminUserStats(controller.signal)
      .then(setStats)
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        toast.error(errorMessage(error), t("统计数据加载失败"))
      })
    return () => controller.abort()
  }, [reloadToken, toast])

  async function refreshUser(id: string) {
    try {
      const fresh = await getAdminUser(id)
      users.replaceItem(fresh)
      setDetailUser((prev) => (prev?.id === id ? fresh : prev))
      setAdjustTarget((prev) => (prev?.user.id === id ? { ...prev, user: fresh } : prev))
    } catch (error) {
      toast.error(errorMessage(error), t("刷新用户信息失败"))
    }
  }

  async function refreshStats() {
    try {
      setStats(await getAdminUserStats())
    } catch (error) {
      toast.error(errorMessage(error), t("统计数据加载失败"))
    }
  }

  async function handleConfirmToggleStatus() {
    if (!statusToggleTarget) return
    const target = statusToggleTarget
    const nextStatus: UserStatus = target.status === "active" ? "disabled" : "active"
    setStatusToggleTarget(null)
    try {
      const result = await updateAdminUserStatus(target.id, nextStatus)
      if (nextStatus === "disabled") {
        toast.success(
          t("已禁用账号「{{email}}」，并清理 {{count}} 个登录会话", { email: target.email, count: result.revoked_sessions }),
          t("账号已禁用并踢下线"),
        )
      } else {
        toast.success(t("账号「{{email}}」已恢复正常登录", { email: target.email }), t("账号已启用"))
      }
      await Promise.all([refreshUser(target.id), refreshStats()])
    } catch (error) {
      toast.error(errorMessage(error), t("操作失败"))
    }
  }

  async function handleConfirmKickSessions() {
    if (!kickSessionTarget) return
    const target = kickSessionTarget
    setKickSessionTarget(null)
    try {
      const result = await revokeAdminUserSessions(target.id)
      toast.success(
        t("已清理「{{email}}」的 {{count}} 个登录会话", { email: target.email, count: result.revoked_sessions }),
        t("已强制下线"),
      )
      await Promise.all([refreshUser(target.id), refreshStats()])
    } catch (error) {
      toast.error(errorMessage(error), t("操作失败"))
    }
  }

  async function handleAdjustmentSubmit(payload: WalletAdjustmentInput) {
    if (adjusting || !adjustTarget) return
    const target = adjustTarget.user
    setAdjusting(true)
    try {
      const result = await createWalletAdjustment(payload)
      setAdjustTarget(null)
      const walletLabel = payload.wallet_kind === "consumer" ? t("消费钱包") : t("商户收益钱包")
      toast.success(
        t("{{email}} 的{{walletLabel}}已{{signedUsdFromMicros}}，当前余额 {{amount}}（流水 #{{id}}）", { email: target.email, walletLabel, signedUsdFromMicros: formatSignedUsdFromMicros(payload.amount_micros), amount: formatUsdFromMicros(result.balance_micros), id: result.entry.id }),
        t("人工调账已入账"),
      )
      ledger.reload()
      setDetailReloadToken((n) => n + 1)
      await Promise.all([refreshUser(target.id), refreshStats()])
    } catch (error) {
      toast.error(errorMessage(error), t("调账失败"))
    } finally {
      setAdjusting(false)
    }
  }

  function openUserById(id: string) {
    const known = users.items.find((u) => u.id === id)
    if (known) {
      setDetailUser(known)
      return
    }
    getAdminUser(id)
      .then(setDetailUser)
      .catch((error: unknown) => toast.error(errorMessage(error), t("用户信息加载失败")))
  }

  function clearUserFilters() {
    setUserSearch("")
    setRoleFilter("all")
    setStatusFilter("all")
    setOnlyMerchants(false)
    setOnlyNegativeBalance(false)
  }

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("用户与钱包调账")}</h1>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("管理全平台注册开发者与商户账号，支持封禁违规账号（同步踢出全部 Redis 会话）、核查消费/收益双钱包流水并执行人工调账")}
          </p>
        </div>

        <Button size="sm" variant="outline" disabled={users.loading} onClick={reload}>
          <RefreshCwIcon className={users.loading ? "animate-spin" : undefined} />
          {t("刷新")}
        </Button>
      </div>

      {/* 四张核心指标卡片 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("全平台注册账号")}</span>
            <UsersIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">{stats?.total ?? "—"}</span>
            <span className="text-xs text-muted-foreground">
              {t("活跃 {{value}} · 管理员 {{value2}}", { value: stats?.active ?? 0, value2: stats?.admins ?? 0 })}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] text-muted-foreground">
            <span>{t("已禁用：{{value}}", { value: stats?.disabled ?? 0 })}</span>
            <span>{t("在线会话：{{value}}", { value: stats?.online_sessions ?? 0 })}</span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("消费钱包总余额")}</span>
            <WalletIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(stats?.consumer_total_micros ?? 0)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px]">
            <span className="text-muted-foreground">kind = consumer</span>
            {(stats?.negative_balance ?? 0) > 0 ? (
              <span className="inline-flex items-center gap-1 font-medium text-destructive">
                <AlertTriangleIcon className="size-3" />
                {stats?.negative_balance}{" "}{t("个透支预警")}
              </span>
            ) : (
              <span className="text-success">{t("全部余额正常")}</span>
            )}
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("商户收益钱包总额")}</span>
            <StoreIcon className="size-4 text-success" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-foreground">
            {formatUsdFromMicros(stats?.merchant_total_micros ?? 0)}
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] text-muted-foreground">
            <span>{t("认证商户：{{value}} 家", { value: stats?.merchants ?? 0 })}</span>
            <span
              className={cn(
                (stats?.merchant_frozen_micros ?? 0) > 0 && "font-medium text-warning",
              )}
            >
              {t("提现冻结：{{amount}}", { amount: formatUsdFromMicros(stats?.merchant_frozen_micros ?? 0) })}
            </span>
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("管理员人工调账")}</span>
            <CoinsIcon className="size-4 text-primary" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-foreground">
              {stats?.adjustment_count ?? 0}
            </span>
            <span className="text-xs text-muted-foreground">{t("笔调账记录")}</span>
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] text-muted-foreground">
            <span>{t("净调账金额")}</span>
            <span
              className={cn(
                "font-mono font-semibold",
                (stats?.adjustment_net_micros ?? 0) >= 0 ? "text-success" : "text-destructive",
              )}
            >
              {formatSignedUsdFromMicros(stats?.adjustment_net_micros ?? 0)}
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
            <span>{t("用户与双钱包管理")}</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                tab === "users" ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {users.total}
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
            <span>{t("全局资金流水账本")}</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                tab === "ledger" ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {ledger.total}
            </span>
          </button>

          {isSuper && (
            <button
              type="button"
              onClick={() => switchTab("admins")}
              className={cn(
                "inline-flex cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
                tab === "admins"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <UserCogIcon className="size-3.5" />
              <span>{t("管理员", { context: "list" })}</span>
            </button>
          )}
        </div>
      </div>

      {tab === "admins" ? (
        <AdminsPanel onAdd={() => switchTab("users")} onChanged={users.reload} />
      ) : tab === "users" ? (
        <div className="space-y-4">
          {/* 用户筛选工具栏 */}
          <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 lg:max-w-sm">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder={t("搜索邮箱、昵称、用户 ID 或商户名称...")}
                className="h-9 pl-8 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* 角色筛选 */}
              <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
                {(
                  [
                    ["all", t("全部角色")],
                    ["user", t("普通用户")],
                    ["admin", t("管理员")],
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
                    ["all", t("全部状态")],
                    ["active", t("正常", { context: "account" })],
                    ["disabled", t("已禁用")],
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
                <span>{t("仅商户")}</span>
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
                <span>{t("欠费预警")}</span>
              </button>
            </div>
          </div>

          {users.error && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-2.5 text-xs text-destructive">
              <span>{users.error}</span>
              <Button size="xs" variant="outline" onClick={reload}>
                {t("重试")}
              </Button>
            </div>
          )}

          {/* 用户与钱包列表 */}
          {users.items.length === 0 && users.loading ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
              <Loader2Icon className="mx-auto size-6 animate-spin text-muted-foreground" />
            </div>
          ) : users.items.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
              <UsersIcon className="mx-auto size-7 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-semibold">{t("没有匹配当前筛选条件的账号")}</div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("尝试清空搜索词或切换角色、账号状态筛选条件。")}
              </p>
              <Button
                className="mt-4"
                size="sm"
                variant="outline"
                onClick={clearUserFilters}
              >
                {t("清空筛选条件")}
              </Button>
            </div>
          ) : (
            <div
              className={cn(
                "overflow-hidden rounded-2xl border bg-card shadow-2xs",
                users.loading && "opacity-60",
              )}
            >
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1040px] text-left text-xs">
                  <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                    <tr>
                      <th className="w-[25%] px-5 py-3.5 font-medium">{t("用户账号")}</th>
                      <th className="w-[8%] px-4 py-3.5 font-medium">{t("角色")}</th>
                      <th className="w-[8%] px-4 py-3.5 font-medium">{t("状态")}</th>
                      <th className="w-[8%] px-4 py-3.5 text-center font-medium">{t("在线会话")}</th>
                      <th className="w-[13%] px-5 py-3.5 text-right font-medium">{t("消费钱包 (consumer)")}</th>
                      <th className="w-[13%] px-5 py-3.5 text-right font-medium">{t("商户收益钱包 (merchant)")}</th>
                      <th className="w-[13%] py-3.5 pr-5 pl-8 font-medium">{t("最近登录 / 注册")}</th>
                      <th className="w-[12%] px-5 py-3.5 text-right font-medium">{t("操作")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {users.items.map((u) => {
                      const isDisabled = u.status === "disabled"
                      const isSelf = u.id === currentUser?.id
                      const hasDisplayName = Boolean(u.display_name && u.display_name !== u.email)
                      const consumerBalance = u.consumer_wallet?.balance_micros ?? 0
                      const consumerFrozen = u.consumer_wallet?.frozen_micros ?? 0
                      const isNegative = consumerBalance < 0
                      return (
                        <tr
                          key={u.id}
                          className={cn(
                            "transition-colors hover:bg-muted/25",
                            isDisabled && "bg-muted/15 opacity-80",
                          )}
                        >
                          {/* 用户账号 */}
                          <td className="px-5 py-4 align-middle">
                            <div className="flex items-center gap-3">
                              <span
                                className={cn(
                                  "flex size-9 shrink-0 items-center justify-center rounded-xl border text-xs font-bold",
                                  u.role === "admin"
                                    ? "border-primary/30 bg-primary/10 text-primary"
                                    : isDisabled
                                      ? "bg-muted text-muted-foreground"
                                      : "bg-secondary text-secondary-foreground",
                                )}
                              >
                                {userInitial(u)}
                              </span>
                              <div className="min-w-0 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setDetailUser(u)}
                                    className="cursor-pointer font-semibold text-foreground hover:text-primary hover:underline"
                                  >
                                    {hasDisplayName ? u.display_name : u.email}
                                  </button>
                                  {u.merchant_name && (
                                    <Badge variant="outline" className="text-[11px]">
                                      <StoreIcon />
                                      {u.merchant_slug ?? u.merchant_name}
                                    </Badge>
                                  )}
                                  {!hasDisplayName &&
                                    u.oauth_providers.map((provider) => (
                                      <span
                                        key={provider}
                                        className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-[11px] leading-none uppercase text-muted-foreground"
                                      >
                                        {provider}
                                      </span>
                                    ))}
                                </div>
                                {hasDisplayName && (
                                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
                                    <span className="font-mono">{u.email}</span>
                                    {u.oauth_providers.map((provider) => (
                                      <span
                                        key={provider}
                                        className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-[11px] leading-none uppercase"
                                      >
                                        {provider}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* 角色 */}
                          <td className="px-4 py-4 align-middle whitespace-nowrap">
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
                          </td>

                          {/* 账号状态 */}
                          <td className="px-4 py-4 align-middle whitespace-nowrap">
                            <Badge variant={isDisabled ? "destructive" : "success"}>
                              {isDisabled ? t("已禁用") : t("正常", { context: "account" })}
                            </Badge>
                          </td>

                          {/* 在线会话 */}
                          <td className="px-4 py-4 text-center align-middle whitespace-nowrap">
                            <span
                              className={cn(
                                "font-mono text-sm font-medium",
                                u.active_sessions > 0 ? "text-foreground" : "text-muted-foreground",
                              )}
                            >
                              {u.active_sessions}
                            </span>
                          </td>

                          {/* 消费钱包 */}
                          <td className="px-5 py-4 text-right align-middle whitespace-nowrap">
                            <div
                              className={cn(
                                "font-mono text-sm font-semibold",
                                isNegative ? "text-destructive" : "text-foreground",
                              )}
                            >
                              {formatUsdFromMicros(consumerBalance)}
                            </div>
                            <div className="mt-1 text-[12px] text-muted-foreground">
                              {isNegative ? (
                                <span className="text-destructive">{t("流式结算透支")}</span>
                              ) : consumerFrozen > 0 ? (
                                t("冻结 {{amount}}", { amount: formatUsdFromMicros(consumerFrozen) })
                              ) : u.consumer_wallet ? (
                                t("可用余额")
                              ) : (
                                t("未创建")
                              )}
                            </div>
                          </td>

                          {/* 商户收益钱包 */}
                          <td className="px-5 py-4 text-right align-middle whitespace-nowrap">
                            {u.merchant_wallet ? (
                              <>
                                <div className="font-mono text-sm font-semibold text-foreground">
                                  {formatUsdFromMicros(u.merchant_wallet.balance_micros)}
                                </div>
                                <div className="mt-1 text-[12px]">
                                  {u.merchant_wallet.frozen_micros > 0 ? (
                                    <span className="font-mono text-warning">
                                      {t("冻结 {{amount}}", { amount: formatUsdFromMicros(u.merchant_wallet.frozen_micros) })}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">{t("无冻结提现")}</span>
                                  )}
                                </div>
                              </>
                            ) : (
                              <span className="text-[12px] text-muted-foreground">{t("未开通商户")}</span>
                            )}
                          </td>

                          {/* 最近登录与注册时间 */}
                          <td className="py-4 pr-5 pl-8 align-middle whitespace-nowrap">
                            <div className="font-mono text-[12px] text-foreground">
                              {formatTimestampMinutes(u.last_login_at_ms)}
                            </div>
                            <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                              {t("注册 {{time}}", { time: formatTimestampMinutes(u.created_at_ms) })}
                            </div>
                          </td>

                          {/* 操作 */}
                          <td className="px-5 py-4 text-right align-middle whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-2">
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => setDetailUser(u)}
                              >
                                <ReceiptTextIcon />
                                {t("流水")}
                              </Button>
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={u.role === "admin" && !isSuper}
                                title={
                                  u.role === "admin" && !isSuper
                                    ? t("只有超级管理员可以调整管理员的余额")
                                    : undefined
                                }
                                onClick={() => setAdjustTarget({ user: u, walletKind: "consumer" })}
                              >
                                <CoinsIcon />
                                {t("调账")}
                              </Button>
                              {isSuper && !isSelf && !isDisabled && u.role !== "admin" && (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  onClick={() =>
                                    setGrantTarget({ user_id: u.id, email: u.email, access: null })
                                  }
                                >
                                  <ShieldPlusIcon />
                                  {t("设为管理员")}
                                </Button>
                              )}
                              {isDisabled ? (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  className="text-success hover:border-success/40 hover:bg-success/10 hover:text-success"
                                  disabled={u.role === "admin" && !isSuper}
                                  onClick={() => setStatusToggleTarget(u)}
                                >
                                  <Undo2Icon />
                                  {t("启用")}
                                </Button>
                              ) : (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={u.role === "admin" || isSelf}
                                  title={
                                    isSelf
                                      ? t("不能禁用自己的账号")
                                      : u.role === "admin"
                                        ? t("管理员账号受保护，不能在列表直接禁用")
                                        : t("禁用账号并踢出全部在线会话")
                                  }
                                  className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                                  onClick={() => setStatusToggleTarget(u)}
                                >
                                  <BanIcon />
                                  {t("禁用")}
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
              <Pagination list={users} unit={t("个")} />
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* 全局流水筛选 */}
          <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1 lg:max-w-sm lg:min-w-60">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder={t("搜索流水 ID、用户邮箱、关联单号 ref_id 或备注...")}
                className="h-9 pl-8 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
                {(
                  [
                    ["all", t("全部钱包")],
                    ["consumer", t("消费钱包")],
                    ["merchant", t("商户收益")],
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
                {LEDGER_GROUP_OPTIONS.map(([key, label]) => (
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
          {ledger.items.length === 0 && ledger.loading ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
              <Loader2Icon className="mx-auto size-6 animate-spin text-muted-foreground" />
            </div>
          ) : ledger.items.length === 0 ? (
            <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
              <ReceiptTextIcon className="mx-auto size-7 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-semibold">
                {ledger.error ?? t("没有匹配的资金流水记录")}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t("可调整钱包类型、流水类型或清空关键词重新检索。")}
              </p>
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
                      <th className="px-4 py-3 font-medium">{t("流水 ID / 记账时间")}</th>
                      <th className="px-4 py-3 font-medium">{t("用户账号")}</th>
                      <th className="px-4 py-3 font-medium">{t("钱包与业务类型")}</th>
                      <th className="px-4 py-3 text-right font-medium">{t("变动金额")}</th>
                      <th className="px-4 py-3 text-right font-medium">{t("变动后余额")}</th>
                      <th className="px-4 py-3 font-medium">{t("关联单号与备注")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {ledger.items.map((entry) => {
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
                            <button
                              type="button"
                              onClick={() => openUserById(entry.user_id)}
                              className="cursor-pointer font-mono text-xs text-foreground hover:text-primary hover:underline"
                            >
                              {entry.user_email}
                            </button>
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <Badge variant={meta.variant}>{meta.label}</Badge>
                              <Badge variant="outline" className="text-[11px]">
                                {entry.wallet_kind === "consumer" ? t("消费钱包") : t("收益钱包")}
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
                            {entry.operator_email && (
                              <div className="mt-0.5 text-[11px] text-muted-foreground">
                                {t("操作人 {{operator_email}}", { operator_email: entry.operator_email })}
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
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card/60 px-4 py-2.5 text-[12px] text-muted-foreground">
        <CheckCircle2Icon className="size-3.5 text-primary" />
        {t("禁用账号会同时清除该用户的全部登录会话；人工调账在同一事务内更新余额并追加一条不可修改的账本流水，关联单号用于防重复记账。")}
      </div>

      {/* 用户详情与双钱包流水弹窗 */}
      <UserWalletDetailDialog
        key={detailUser?.id ?? "none"}
        user={detailUser}
        reloadToken={detailReloadToken}
        open={detailUser !== null}
        onOpenChange={(open) => {
          if (!open) setDetailUser(null)
        }}
        onOpenAdjust={(u, walletKind) => {
          setAdjustTarget({ user: u, walletKind })
        }}
        onKickSessions={(u) => setKickSessionTarget(u)}
      />

      {/* 管理员人工调账弹窗 */}
      <WalletAdjustmentDialog
        user={adjustTarget?.user ?? null}
        initialWalletKind={adjustTarget?.walletKind ?? "consumer"}
        open={adjustTarget !== null}
        onOpenChange={(open) => {
          if (!open && !adjusting) setAdjustTarget(null)
        }}
        submitting={adjusting}
        onSubmit={(payload) => void handleAdjustmentSubmit(payload)}
      />

      {/* 禁用 / 启用账号二次确认 */}
      <ConfirmDialog
        open={statusToggleTarget !== null}
        onOpenChange={(open) => {
          if (!open) setStatusToggleTarget(null)
        }}
        title={
          statusToggleTarget?.status === "active"
            ? t("禁用账号并踢出全部在线会话？")
            : t("恢复启用该用户账号？")
        }
        description={
          statusToggleTarget
            ? statusToggleTarget.status === "active"
              ? t("禁用「{{email}}」后，该账号将无法登录控制台，当前 {{count}} 个在线会话立即失效。", { email: statusToggleTarget.email, count: statusToggleTarget.active_sessions })
              : t("恢复启用「{{email}}」后，用户可重新登录控制台并使用消费钱包。", { email: statusToggleTarget.email })
            : ""
        }
        confirmLabel={statusToggleTarget?.status === "active" ? t("确认禁用并踢下线") : t("确认启用")}
        tone={statusToggleTarget?.status === "active" ? "destructive" : "default"}
        onConfirm={() => void handleConfirmToggleStatus()}
      />

      {grantTarget && (
        <AdminGrantDialog
          target={grantTarget}
          onClose={() => setGrantTarget(null)}
          onSaved={() => {
            const id = grantTarget.user_id
            setGrantTarget(null)
            void refreshUser(id)
          }}
        />
      )}

      {/* 仅踢出全部会话二次确认 */}
      <ConfirmDialog
        open={kickSessionTarget !== null}
        onOpenChange={(open) => {
          if (!open) setKickSessionTarget(null)
        }}
        title={t("强制踢出该用户全部在线会话？")}
        description={
          kickSessionTarget
            ? t("将立即清除「{{email}}」的全部 {{count}} 个登录会话，账号本身保持启用状态，用户需重新登录。", { email: kickSessionTarget.email, count: kickSessionTarget.active_sessions })
            : ""
        }
        confirmLabel={t("确认踢出全部会话")}
        tone="destructive"
        onConfirm={() => void handleConfirmKickSessions()}
      />
    </div>
  )
}
