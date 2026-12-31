import { MoonIcon, SunIcon } from "lucide-react"
import { Link, useLocation, useNavigate } from "react-router"

import { Logo } from "@/components/brand/logo"
import { LanguageSwitch } from "@/components/language-switch"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/providers/auth-context"
import { useTheme } from "@/providers/theme-context"
import { useToast } from "@/providers/toast-context"

import { DOCS_PATH } from "@/lib/docs-path"
import { t } from "@/lib/i18n"

export function SiteHeader() {
  const navigate = useNavigate()
  const { theme, toggleTheme } = useTheme()
  const { user, status, openAuthDialog, logout } = useAuth()
  const { toast } = useToast()
  const isDark = theme === "dark"
  const { pathname } = useLocation()
  const onMarket = pathname === "/market"
  const onDocs = pathname === DOCS_PATH || pathname.startsWith(`${DOCS_PATH}/`)
  const redirectTo = onMarket ? "/console/market" : undefined

  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
        <div className="flex items-center gap-3 sm:gap-6">
          <Logo compact />
          {[
            { to: "/market", label: t("模型广场"), active: onMarket },
            { to: DOCS_PATH, label: t("文档"), active: onDocs },
          ].map(({ to, label, active }) => (
            <Link
              key={to}
              to={to}
              aria-current={active ? "page" : undefined}
              className="text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:text-primary sm:text-sm"
            >
              {label}
            </Link>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
          <LanguageSwitch />
          <Button
            variant="outline"
            size="sm"
            onClick={toggleTheme}
            title={t("切换浅色/深色主题")}
            className="hidden bg-card text-xs sm:inline-flex"
          >
            {isDark ? <SunIcon /> : <MoonIcon />}
            {isDark ? t("浅色") : t("深色")}
          </Button>

          {user ? (
            <div className="flex items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-lg border bg-card px-2.5 py-1.5 text-xs text-muted-foreground sm:inline-flex">
                <span className="size-2 rounded-full bg-success" />
                <span className="font-medium text-foreground">{user.email}</span>
              </span>
              <Button size="sm" className="text-xs" onClick={() => navigate("/console")}>
                {t("进入控制台")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="hidden text-xs text-muted-foreground sm:inline-flex"
                onClick={async () => {
                  await logout()
                  toast(t("已退出登录"))
                }}
              >
                {t("退出")}
              </Button>
            </div>
          ) : status === "loading" ? (
            <div className="h-8 w-32" />
          ) : (
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="bg-card px-3.5 text-xs"
                onClick={() => openAuthDialog("login", redirectTo)}
              >
                {t("登录")}
              </Button>
              <Button size="sm" className="px-3.5 text-xs" onClick={() => openAuthDialog("register", redirectTo)}>
                <span className="hidden sm:inline">{t("免费注册")}</span>
                <span className="sm:hidden">{t("注册")}</span>
              </Button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
