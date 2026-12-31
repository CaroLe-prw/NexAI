import { Loader2Icon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Link, useLocation, useNavigate } from "react-router"

import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { setShareToken } from "@/lib/auth-token"
import { useAuth } from "@/providers/auth-context"

export function SharePage() {
  const { hash } = useLocation()
  const navigate = useNavigate()
  const { reloadUser } = useAuth()
  const [token] = useState(() => hash.slice(1))
  const [failed, setFailed] = useState(token === "")
  const started = useRef(false)

  useEffect(() => {
    if (!token || started.current) return
    started.current = true
    setShareToken(token)
    reloadUser()
      .then(() => navigate("/console", { replace: true }))
      .catch(() => setFailed(true))
  }, [token, navigate, reloadUser])

  if (!failed) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <Loader2Icon className="size-6 animate-spin" />
        {t("正在打开只读访问…")}
      </div>
    )
  }
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-lg font-semibold">{t("只读链接无法使用")}</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        {t("链接不完整、已过期或已被作废，请联系发给你链接的人重新生成。")}
      </p>
      <Button render={<Link to="/" replace />}>{t("返回首页")}</Button>
    </div>
  )
}
