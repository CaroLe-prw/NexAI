import {
  ActivityIcon,
  ArrowLeftIcon,
  BanknoteIcon,
  BoxesIcon,
  CompassIcon,
  FileSearchIcon,
  KeyRoundIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  MenuIcon,
  MoonIcon,
  NetworkIcon,
  ReceiptTextIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  StoreIcon,
  SunIcon,
  TagIcon,
  UsersIcon,
  WalletIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"
import { useState } from "react"
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router"

import { Logo } from "@/components/brand/logo"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useAdminMock } from "@/pages/console/admin/admin-mock-context"
import { useAuth } from "@/providers/auth-context"
import { useTheme } from "@/providers/theme-context"
import { useToast } from "@/providers/toast-context"

type NavItem = {
  to: string
  label: string
  icon: LucideIcon
  end?: boolean
  badge?: number
  badgeTone?: "warning" | "destructive" | "secondary"
}

const DEVELOPER_ITEMS: NavItem[] = [
  { to: "/console/market", label: "模型广场", icon: CompassIcon },
  { to: "/console/keys", label: "API 密钥", icon: KeyRoundIcon },
  { to: "/console/wallet", label: "钱包与充值", icon: WalletIcon },
  { to: "/console/usage", label: "调用明细", icon: ActivityIcon },
]

const MERCHANT_ITEMS: NavItem[] = [
  { to: "/console/merchant/channels", label: "上游渠道", icon: NetworkIcon },
  { to: "/console/merchant/listings", label: "上架与倍率", icon: TagIcon },
  { to: "/console/merchant/settlements", label: "收益与提现", icon: BanknoteIcon },
]

export function ConsoleLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const { theme, toggleTheme } = useTheme()
  const { user, status, openAuthDialog, logout } = useAuth()
  const { toast } = useToast()
  const { merchants, channels, withdrawals, previewAsAdmin, setPreviewAsAdmin } = useAdminMock()
  const [mobileOpen, setMobileOpen] = useState(false)

  const isDark = theme === "dark"
  const isRealAdmin = user?.role === "admin"
  const isEffectiveAdmin = isRealAdmin || (import.meta.env.DEV && previewAsAdmin)

  const pendingMerchantsCount = merchants.filter((m) => m.status === "pending").length
  const unhealthyChannelsCount = channels.filter((c) => c.status === "unhealthy").length
  const pendingWithdrawalsCount = withdrawals.length

  const adminItems: NavItem[] = [
    { to: "/console/admin", label: "运营总览", icon: LayoutDashboardIcon, end: true },
    { to: "/console/admin/models", label: "模型与定价", icon: BoxesIcon },
    {
      to: "/console/admin/merchants",
      label: "商户与供给",
      icon: StoreIcon,
      badge: pendingMerchantsCount + unhealthyChannelsCount || undefined,
      badgeTone: unhealthyChannelsCount > 0 ? "destructive" : "warning",
    },
    { to: "/console/admin/users", label: "用户与钱包", icon: UsersIcon },
    {
      to: "/console/admin/finance",
      label: "财务审核",
      icon: ReceiptTextIcon,
      badge: pendingWithdrawalsCount || undefined,
      badgeTone: "warning",
    },
    { to: "/console/admin/payment-config", label: "充提配置", icon: SlidersHorizontalIcon },
    { to: "/console/admin/logs", label: "全局调用日志", icon: FileSearchIcon },
  ]

  const allGroups = [
    { title: "开发者", items: DEVELOPER_ITEMS, adminOnly: false },
    { title: "商户中心", items: MERCHANT_ITEMS, adminOnly: false },
    ...(isEffectiveAdmin ? [{ title: "平台管理", items: adminItems, adminOnly: true }] : []),
  ]

  let currentSection = "控制台"
  let currentPage = "总览"
  for (const group of allGroups) {
    for (const item of group.items) {
      const matched = item.end
        ? location.pathname === item.to
        : location.pathname === item.to || location.pathname.startsWith(`${item.to}/`)
      if (matched) {
        currentSection = group.title
        currentPage = item.label
      }
    }
  }

  const isOnAdminRoute = location.pathname.startsWith("/console/admin")

  // 生产环境下要求已登录才能访问控制台；开发环境下即使未登录也可直接预览 UI
  const requireLoginBlock = !import.meta.env.DEV && status === "ready" && !user

  const sidebarContent = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-sidebar-border px-4">
        <div className="flex items-center gap-2">
          <Logo />
          <span className="rounded-md border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
            CONSOLE
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted lg:hidden"
          aria-label="关闭菜单"
        >
          <XIcon className="size-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {allGroups.map((group) => (
          <div
            key={group.title}
            className={cn(group.adminOnly && "border-t border-sidebar-border pt-4")}
          >
            <div className="mb-1.5 flex items-center justify-between px-2.5">
              <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                {group.title}
              </span>
              {group.adminOnly && (
                <span className="inline-flex items-center gap-1 rounded bg-primary/12 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                  <ShieldCheckIcon className="size-2.5" />
                  ADMIN
                </span>
              )}
            </div>

            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon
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
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className="size-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge !== undefined && item.badge > 0 && (
                      <Badge
                        variant={item.badgeTone ?? "secondary"}
                        className="h-4.5 min-w-5 justify-center px-1.5 font-mono text-[10px]"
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
        {import.meta.env.DEV && !isRealAdmin && (
          <div className="rounded-xl border border-dashed bg-muted/50 p-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-foreground">侧边栏角色预览</span>
              <span className="font-mono text-[10px] text-muted-foreground">DEV</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1 rounded-lg bg-background p-0.5 border">
              <button
                type="button"
                onClick={() => {
                  setPreviewAsAdmin(true)
                  if (!location.pathname.startsWith("/console/admin")) {
                    navigate("/console/admin")
                  }
                }}
                className={cn(
                  "rounded-md py-1 text-[11px] font-medium transition-colors",
                  previewAsAdmin
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Admin 视角
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewAsAdmin(false)
                  if (location.pathname.startsWith("/console/admin")) {
                    navigate("/console/keys")
                  }
                }}
                className={cn(
                  "rounded-md py-1 text-[11px] font-medium transition-colors",
                  !previewAsAdmin
                    ? "bg-primary text-primary-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                普通用户
              </button>
            </div>
          </div>
        )}

        {user ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border bg-card px-2.5 py-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-foreground">{user.email}</div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className="size-1.5 rounded-full bg-success" />
                <span>{user.role === "admin" ? "平台管理员" : "已登录账号"}</span>
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              title="退出登录"
              onClick={async () => {
                navigate("/", { replace: true })
                await logout()
                toast("已退出登录")
              }}
            >
              <LogOutIcon className="size-3.5 text-muted-foreground" />
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="w-full justify-center text-xs"
            onClick={() => openAuthDialog("login")}
          >
            登录真实账号
          </Button>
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
              aria-label="打开导航菜单"
            >
              <MenuIcon className="size-4" />
            </Button>
            <div className="flex items-center gap-1.5 truncate text-xs">
              <span className="text-muted-foreground">{currentSection}</span>
              <span className="text-muted-foreground/50">/</span>
              <span className="truncate font-semibold text-foreground">{currentPage}</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Badge variant="outline" className="hidden sm:inline-flex">
              <span className="size-1.5 rounded-full bg-primary" />
              UI 原型预览（静态数据）
            </Badge>
            <Link
              to="/"
              className="inline-flex h-7 items-center gap-1 rounded-lg border bg-card px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ArrowLeftIcon className="size-3.5" />
              <span className="hidden sm:inline">返回首页</span>
            </Link>
            <Button
              variant="outline"
              size="icon-sm"
              onClick={toggleTheme}
              title="切换浅色/深色主题"
              className="bg-card"
            >
              {isDark ? <SunIcon className="size-3.5" /> : <MoonIcon className="size-3.5" />}
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 p-4 sm:p-6 lg:p-7">
          {requireLoginBlock ? (
            <div className="mx-auto my-16 max-w-md rounded-2xl border bg-card p-6 text-center shadow-xs">
              <div className="text-base font-bold">请先登录控制台</div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                登录后可管理 API 密钥、商户渠道或进入平台管理后台。
              </p>
              <Button className="mt-4" onClick={() => openAuthDialog("login")}>
                立即登录
              </Button>
            </div>
          ) : isOnAdminRoute && !isEffectiveAdmin ? (
            <div className="mx-auto my-16 max-w-md rounded-2xl border bg-card p-6 text-center shadow-xs">
              <div className="text-base font-bold">无平台管理权限</div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                当前视角为普通用户，侧边栏已自动隐藏「平台管理」分组。
              </p>
              <Button variant="outline" className="mt-4" onClick={() => navigate("/console/keys")}>
                前往开发者工作台
              </Button>
            </div>
          ) : (
            <Outlet />
          )}
        </main>
      </div>
    </div>
  )
}
