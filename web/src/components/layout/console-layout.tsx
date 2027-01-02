import {
  ActivityIcon,
  ArrowLeftIcon,
  BanknoteIcon,
  BookOpenIcon,
  BoxesIcon,
  CompassIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileSearchIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  MegaphoneIcon,
  MenuIcon,
  MoonIcon,
  NetworkIcon,
  ReceiptTextIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  StoreIcon,
  SunIcon,
  UserRoundIcon,
  UsersIcon,
  UsersRoundIcon,
  WalletIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"
import { useEffect, useState } from "react"
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router"

import { Logo } from "@/components/brand/logo"
import { LanguageSwitch } from "@/components/language-switch"
import { MenuIcon as CustomMenuIcon } from "@/components/menu-icon"
import { NoticeBanner } from "@/components/notices/notice-banner"
import { NoticeBell } from "@/components/notices/notice-bell"
import { NoticePopup } from "@/components/notices/notice-popup"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ACCOUNT_PATH } from "@/lib/account"
import { canAdmin, canOpenAdminPath, isSuperAdmin } from "@/lib/admin-access"
import {
  clearConsoleMenus,
  customMenuPath,
  loadConsoleMenus,
  useConsoleMenus,
} from "@/lib/custom-menus"
import { DOCS_PATH } from "@/lib/docs-path"
import { localized, t } from "@/lib/i18n"
import { getReferralEntry, REFERRAL_PATH } from "@/lib/referral"
import { useNotices } from "@/lib/use-notices"
import { cn } from "@/lib/utils"
import { useAdminMock } from "@/pages/console/admin/admin-mock-context"
import { useAuth } from "@/providers/auth-context"
import { useTheme } from "@/providers/theme-context"
import { useToast } from "@/providers/toast-context"

type Workspace = "user" | "merchant" | "admin"

type NavGroup = { title: string | null; items: NavItem[] }

type NavItem = {
  to: string
  label: string
  icon?: LucideIcon
  iconSvg?: string | null
  externalUrl?: string
  end?: boolean
  badge?: number | string
  badgeTone?: "success" | "warning" | "destructive" | "secondary"
}

const DEVELOPER_ITEMS: NavItem[] = localized(() => [
  { to: "/console/market", label: t("模型广场"), icon: CompassIcon },
  { to: "/console/keys", label: t("API 密钥"), icon: KeyRoundIcon },
  { to: "/console/wallet", label: t("钱包与充值"), icon: WalletIcon },
  { to: "/console/usage", label: t("调用明细"), icon: ActivityIcon },
  { to: DOCS_PATH, label: t("使用文档"), icon: BookOpenIcon },
])

const ACCOUNT_ITEMS: NavItem[] = localized(() => [
  { to: ACCOUNT_PATH, label: t("个人中心"), icon: UserRoundIcon },
])

const REFERRAL_ITEM: NavItem = localized(() => ({
  to: REFERRAL_PATH,
  label: t("邀请返利"),
  icon: UsersRoundIcon,
}))

const MERCHANT_ITEMS: NavItem[] = localized(() => [
  { to: "/console/merchant/channels", label: t("渠道与报价"), icon: NetworkIcon },
  { to: "/console/merchant/usage", label: t("调用记录"), icon: ActivityIcon },
  { to: "/console/merchant/settlements", label: t("收益与提现"), icon: BanknoteIcon },
])

export function ConsoleLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const { theme, toggleTheme } = useTheme()
  const { user, logout } = useAuth()
  const { toast } = useToast()
  const {
    merchants,
    refreshMerchants,
    myMerchant,
    refreshMyMerchant,
    channels,
    pendingWithdrawalCount,
    refreshWithdrawalQueue,
  } = useAdminMock()
  const [mobileOpen, setMobileOpen] = useState(false)
  const [referralVisible, setReferralVisible] = useState(false)

  const isDark = theme === "dark"
  const isRealAdmin = user?.role === "admin"
  const canMerchants = canAdmin(user, "merchants")
  const canFinance = canAdmin(user, "finance")
  const userId = user?.id
  const { items: notices, markRead } = useNotices(userId)
  const banners = notices.filter((notice) => notice.display === "banner" && !notice.is_read)
  const popup = user?.read_only
    ? null
    : (notices.find((notice) => notice.display === "popup" && !notice.is_read) ?? null)
  const referralRefreshKey = isRealAdmin ? location.pathname : ""

  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    getReferralEntry(controller.signal)
      .then(setReferralVisible)
      .catch(() => undefined)
    return () => controller.abort()
  }, [userId, referralRefreshKey])

  const consoleMenus = useConsoleMenus()

  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    loadConsoleMenus(controller.signal).catch(() => undefined)
    return () => {
      controller.abort()
      clearConsoleMenus()
    }
  }, [userId])

  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    void refreshMyMerchant(controller.signal)
    return () => controller.abort()
  }, [userId, refreshMyMerchant])

  useEffect(() => {
    if (!canMerchants && !canFinance) return
    const controller = new AbortController()
    if (canMerchants) void refreshMerchants(controller.signal)
    if (canFinance) void refreshWithdrawalQueue(controller.signal)
    return () => controller.abort()
  }, [canMerchants, canFinance, refreshMerchants, refreshWithdrawalQueue])

  const isMerchantActive = myMerchant?.status === "approved" || myMerchant?.status === "suspended"

  const pendingMerchantsCount = merchants.filter((m) => m.status === "pending").length
  const unhealthyChannelsCount = channels.filter((c) => c.status === "unhealthy").length

  const developerItems: NavItem[] = isMerchantActive
    ? DEVELOPER_ITEMS
    : [
        ...DEVELOPER_ITEMS,
        {
          to: "/console/merchant/apply",
          label: t("商户入驻申请"),
          icon: StoreIcon,
          badge:
            myMerchant?.status === "pending"
              ? t("待审核")
              : myMerchant?.status === "rejected"
                ? t("已驳回")
                : undefined,
          badgeTone: myMerchant?.status === "pending" ? "warning" : "destructive",
        },
      ]

  const merchantItems: NavItem[] = [
    ...MERCHANT_ITEMS,
    {
      to: "/console/merchant/apply",
      label: t("商户资质"),
      icon: StoreIcon,
      badge:
        myMerchant?.status === "suspended"
          ? t("已封禁")
          : myMerchant?.status === "approved"
            ? t("已认证")
            : undefined,
      badgeTone: myMerchant?.status === "suspended" ? "destructive" : "success",
    },
  ]

  const adminOverview: NavItem[] = [
    { to: "/console/admin", label: t("运营总览"), icon: LayoutDashboardIcon, end: true },
  ]
  const adminSupply: NavItem[] = [
    { to: "/console/admin/models", label: t("模型与定价"), icon: BoxesIcon },
    {
      to: "/console/admin/merchants",
      label: t("商户与供给"),
      icon: StoreIcon,
      badge: pendingMerchantsCount + unhealthyChannelsCount || undefined,
      badgeTone: unhealthyChannelsCount > 0 ? "destructive" : "warning",
    },
    { to: "/console/admin/quality", label: t("质量检测"), icon: ShieldCheckIcon },
  ]
  const adminFunds: NavItem[] = [
    { to: "/console/admin/users", label: t("用户与钱包"), icon: UsersIcon },
    {
      to: "/console/admin/finance",
      label: t("财务审核"),
      icon: ReceiptTextIcon,
      badge: pendingWithdrawalCount || undefined,
      badgeTone: "warning",
    },
    { to: "/console/admin/logs", label: t("调用日志"), icon: FileSearchIcon },
  ]
  const adminSystem: NavItem[] = [
    { to: "/console/admin/notices", label: t("通知管理"), icon: MegaphoneIcon },
    { to: "/console/admin/payment-config", label: t("系统设置"), icon: SlidersHorizontalIcon },
  ]
  const adminGroups: NavGroup[] = [
    { title: null, items: adminOverview },
    { title: t("供给"), items: adminSupply },
    { title: t("用户与资金"), items: adminFunds },
    { title: t("系统"), items: adminSystem },
  ].map((group) => ({
    ...group,
    items: group.items.filter((item) => canOpenAdminPath(user, item.to)),
  }))

  function customGroup(workspace: Workspace): NavGroup {
    return {
      title: t("更多服务"),
      items: (consoleMenus?.items ?? [])
        .filter((menu) => {
          if (menu.audience === "admin" && isRealAdmin) return workspace === "admin"
          if (menu.audience === "merchant" && isMerchantActive) return workspace === "merchant"
          return workspace === "user"
        })
        .map((menu) => ({
          to: customMenuPath(menu.id),
          label: menu.name,
          iconSvg: menu.icon_svg,
          externalUrl: menu.open_mode === "window" ? menu.url : undefined,
        })),
    }
  }

  const workspaces: { key: Workspace; label: string; groups: NavGroup[] }[] = [
    {
      key: "user" as const,
      label: t("用户", { context: "workspace" }),
      groups: [
        { title: t("开发者"), items: developerItems },
        {
          title: t("账号"),
          items: referralVisible ? [...ACCOUNT_ITEMS, REFERRAL_ITEM] : ACCOUNT_ITEMS,
        },
        customGroup("user"),
      ],
    },
    ...(isMerchantActive
      ? [
          {
            key: "merchant" as const,
            label: t("商户", { context: "workspace" }),
            groups: [{ title: null, items: merchantItems }, customGroup("merchant")],
          },
        ]
      : []),
    ...(isRealAdmin
      ? [
          {
            key: "admin" as const,
            label: t("管理后台"),
            groups: [...adminGroups, customGroup("admin")],
          },
        ]
      : []),
  ].map((space) => ({ ...space, groups: space.groups.filter((group) => group.items.length > 0) }))

  const isOnAdminRoute = location.pathname.startsWith("/console/admin")
  const isCurrent = (item: NavItem) =>
    location.pathname === item.to || (!item.end && location.pathname.startsWith(`${item.to}/`))
  const pathWorkspace: Workspace = isOnAdminRoute ? "admin" : "user"
  const activeSpace =
    workspaces.find((space) => space.groups.some((group) => group.items.some(isCurrent))) ??
    workspaces.find((space) => space.key === pathWorkspace) ??
    workspaces[0]
  const currentPage =
    activeSpace.groups.flatMap((group) => group.items).find(isCurrent)?.label ?? t("总览")
  const hasPending = (groups: NavGroup[]) =>
    groups.some((group) => group.items.some((item) => typeof item.badge === "number"))

  function openWorkspace(groups: NavGroup[]) {
    const first = groups.flatMap((group) => group.items).find((item) => !item.externalUrl)
    if (first) navigate(first.to)
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-sidebar-border px-4">
        <div className="flex items-center gap-2">
          <Logo />
          <span className="rounded-md border bg-muted px-1.5 py-0.5 font-mono text-[11px] leading-none font-medium text-muted-foreground">
            CONSOLE
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted lg:hidden"
          aria-label={t("关闭菜单")}
        >
          <XIcon className="size-4" />
        </button>
      </div>

      {workspaces.length > 1 && (
        <div
          role="group"
          aria-label={t("切换界面")}
          className="mx-3 mt-3 flex shrink-0 gap-1 rounded-lg bg-muted/70 p-1"
        >
          {workspaces.map((space) => {
            const active = space.key === activeSpace.key
            return (
              <button
                key={space.key}
                type="button"
                aria-pressed={active}
                onClick={() => !active && openWorkspace(space.groups)}
                className={cn(
                  "relative flex-1 cursor-pointer rounded-md px-1.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors",
                  active
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {space.label}
                {!active && hasPending(space.groups) && (
                  <span
                    role="img"
                    aria-label={t("有待处理事项")}
                    className="absolute top-1 right-1 size-1.5 rounded-full bg-warning"
                  />
                )}
              </button>
            )
          })}
        </div>
      )}

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {activeSpace.groups.map((group) => (
          <div key={group.title ?? activeSpace.key}>
            {group.title && (
              <div className="mb-1.5 px-2.5 text-[12px] font-semibold tracking-wider text-muted-foreground uppercase">
                {group.title}
              </div>
            )}

            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon
                const content = (
                  <span className="flex min-w-0 items-center gap-2.5">
                    {Icon ? (
                      <Icon className="size-4 shrink-0" />
                    ) : (
                      <CustomMenuIcon svg={item.iconSvg ?? null} className="size-4 shrink-0" />
                    )}
                    <span className="truncate">{item.label}</span>
                  </span>
                )
                if (item.externalUrl) {
                  return (
                    <a
                      key={item.to}
                      href={item.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMobileOpen(false)}
                      className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                    >
                      {content}
                      <ExternalLinkIcon className="size-3 shrink-0 opacity-60" />
                    </a>
                  )
                }
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={() => setMobileOpen(false)}
                    className={({ isActive }) =>
                      cn(
                        "group flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors",
                        isActive
                          ? "bg-primary/10 text-primary dark:bg-primary/15"
                          : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                      )
                    }
                  >
                    {content}
                    {item.badge !== undefined && item.badge !== 0 && item.badge !== "" && (
                      <Badge
                        variant={item.badgeTone ?? "secondary"}
                        className={cn(
                          "h-5 min-w-5 justify-center px-1.5 text-[11px]",
                          typeof item.badge === "number" && "font-mono",
                        )}
                      >
                        {item.badge}
                      </Badge>
                    )}
                  </NavLink>
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="shrink-0 space-y-2.5 border-t border-sidebar-border p-3">
        {user && (
          <div className="flex items-center justify-between gap-2 rounded-xl border bg-card px-2.5 py-2">
            <Link
              to={ACCOUNT_PATH}
              title={t("个人中心")}
              onClick={() => setMobileOpen(false)}
              className="min-w-0 flex-1 transition-opacity hover:opacity-75"
            >
              <div className="truncate text-xs font-medium text-foreground">
                {user.display_name || user.email}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <span className="size-1.5 rounded-full bg-success" />
                <span>{user.read_only ? t("只读访问") : user.role === "admin" ? (isSuperAdmin(user) ? t("超级管理员") : t("普通管理员")) : t("已登录账号")}</span>
              </div>
            </Link>
            <div className="flex shrink-0 items-center">
              <Button
                variant="ghost"
                size="icon-sm"
                title={t("退出登录")}
                onClick={async () => {
                  navigate("/", { replace: true })
                  await logout()
                  toast(t("已退出登录"))
                }}
              >
                <LogOutIcon className="size-3.5 text-muted-foreground" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )

  return (
    <div className="flex min-h-screen bg-background">
      {/* 桌面端固定侧边栏 */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-sidebar-border lg:block">
        {sidebarContent}
      </aside>

      {/* 移动端抽屉侧边栏 */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="fixed inset-y-0 left-0 z-10 w-64 border-r border-sidebar-border shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* 右侧主工作区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b bg-background/90 px-4 backdrop-blur sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <Button
              variant="outline"
              size="icon-sm"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label={t("打开导航菜单")}
            >
              <MenuIcon className="size-4" />
            </Button>
            <div className="flex items-center gap-1.5 truncate text-xs">
              <span className="text-muted-foreground">{activeSpace.label}</span>
              <span className="text-muted-foreground/50">/</span>
              <span className="truncate font-semibold text-foreground">{currentPage}</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              to="/"
              className="inline-flex h-8 items-center gap-1 rounded-lg border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ArrowLeftIcon className="size-3.5" />
              <span className="hidden sm:inline">{t("返回首页")}</span>
            </Link>
            <LanguageSwitch />
            <NoticeBell notices={notices} onRead={markRead} />
            <Button
              variant="outline"
              size="icon-sm"
              onClick={toggleTheme}
              title={t("切换浅色/深色主题")}
              className="bg-card"
            >
              {isDark ? <SunIcon className="size-3.5" /> : <MoonIcon className="size-3.5" />}
            </Button>
          </div>
        </header>

        {banners.map((notice) => (
          <NoticeBanner key={notice.id} notice={notice} onClose={() => markRead([notice])} />
        ))}

        {user?.read_only && (
          <div className="flex items-center gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs text-warning sm:px-6">
            <EyeIcon className="size-3.5 shrink-0" />
            <span>{t("只读模式：可以查看所有页面，不能修改。金额已隐藏，token 用量为示例值。")}</span>
          </div>
        )}

        <main className="w-full flex-1 p-4 sm:p-6 lg:p-8">
          {isOnAdminRoute && !canOpenAdminPath(user, location.pathname) ? (
            <div className="mx-auto my-16 max-w-md rounded-2xl border bg-card p-6 text-center shadow-xs">
              <div className="text-base font-bold">{t("无平台管理权限")}</div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {t("当前账号没有这个页面的权限，需要的话请联系超级管理员。")}
              </p>
              <Button variant="outline" className="mt-4" onClick={() => navigate("/console/keys")}>
                {t("前往开发者工作台")}
              </Button>
            </div>
          ) : (
            <Outlet />
          )}
        </main>
      </div>

      <NoticePopup
        notice={popup}
        onClose={() => {
          if (popup) markRead([popup])
        }}
      />
    </div>
  )
}
