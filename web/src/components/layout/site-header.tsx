import { MoonIcon, SunIcon } from "lucide-react"
import { useNavigate } from "react-router"

import { Logo } from "@/components/brand/logo"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/providers/auth-context"
import { useTheme } from "@/providers/theme-context"
import { useToast } from "@/providers/toast-context"

export function SiteHeader() {
  const navigate = useNavigate()
  const { theme, toggleTheme } = useTheme()
  const { user, status, openAuthDialog, logout } = useAuth()
  const { toast } = useToast()
  const isDark = theme === "dark"

  return (
    <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <Logo />

        <div className="flex shrink-0 items-center gap-2.5">
          <Button
            variant="outline"
            size="sm"
            onClick={toggleTheme}
            title="切换浅色/深色主题"
            className="bg-card text-xs"
          >
            {isDark ? <SunIcon /> : <MoonIcon />}
            <span className="hidden sm:inline">{isDark ? "浅色" : "深色"}</span>
          </Button>

          {user ? (
            <div className="flex items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-lg border bg-card px-2.5 py-1.5 text-xs text-muted-foreground sm:inline-flex">
                <span className="size-2 rounded-full bg-success" />
                <span className="font-medium text-foreground">{user.email}</span>
              </span>
              <Button size="sm" className="text-xs" onClick={() => navigate("/console")}>
                进入控制台
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-xs text-muted-foreground"
                onClick={async () => {
                  await logout()
                  toast("已退出登录")
                }}
              >
                退出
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
                onClick={() => openAuthDialog("login")}
              >
                登录
              </Button>
              <Button size="sm" className="px-3.5 text-xs" onClick={() => openAuthDialog("register")}>
                免费注册
              </Button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
