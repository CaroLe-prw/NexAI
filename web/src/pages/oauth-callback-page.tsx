import { Loader2Icon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"

import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { ACCOUNT_PATH, confirmOAuthLink } from "@/lib/account"
import { errorMessage } from "@/lib/api"
import { setToken } from "@/lib/auth-token"
import { takeLoginRedirect } from "@/lib/login-redirect"
import { exchangeOAuthTicket, oauthErrorMessage, oauthLinkErrorMessage } from "@/lib/oauth"
import { useAuth } from "@/providers/auth-context"
import { useToast } from "@/providers/toast-context"

import { OAuthCompleteForm } from "./oauth-complete-form"

export function OAuthCallbackPage() {
  const [params] = useSearchParams()
  const linkTicket = params.get("link")
  const linkFailure = params.get("link_error")
  if (linkTicket || linkFailure) return <OAuthLinkResult ticket={linkTicket} failure={linkFailure} />
  return <OAuthLoginResult />
}

function OAuthLinkResult({ ticket, failure }: { ticket: string | null; failure: string | null }) {
  const navigate = useNavigate()
  const { toast } = useToast()
  const [error, setError] = useState(() => (failure ? oauthLinkErrorMessage(failure) : null))
  const submitted = useRef(false)

  useEffect(() => {
    if (!ticket || submitted.current) return
    submitted.current = true
    confirmOAuthLink(ticket)
      .then(({ provider_name }) => {
        toast.success(t("现在可以用 {{provider_name}} 登录了", { provider_name }), t("绑定成功"))
        navigate(ACCOUNT_PATH, { replace: true })
      })
      .catch((cause: unknown) => setError(errorMessage(cause, oauthLinkErrorMessage("internal"))))
  }, [ticket, navigate, toast])

  if (!error) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <Loader2Icon className="size-6 animate-spin" />
        {t("正在完成绑定…")}
      </div>
    )
  }
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-lg font-semibold">{t("绑定未完成")}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{error}</p>
      <Button render={<Link to={ACCOUNT_PATH} replace />}>{t("返回个人中心")}</Button>
    </div>
  )
}

function OAuthLoginResult() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { reloadUser, openAuthDialog } = useAuth()
  const [exchangeError, setExchangeError] = useState<string | null>(null)
  const ticket = params.get("ticket")
  const pending = params.get("pending")
  const failure = params.get("error")

  useEffect(() => {
    if (!ticket) return
    let cancelled = false
    exchangeOAuthTicket(ticket)
      .then(async (result) => {
        setToken(result.token)
        await reloadUser()
        if (!cancelled) navigate(takeLoginRedirect(), { replace: true })
      })
      .catch((cause: unknown) => {
        if (!cancelled) setExchangeError(errorMessage(cause, oauthErrorMessage(failure)))
      })
    return () => {
      cancelled = true
    }
  }, [ticket, failure, navigate, reloadUser])

  if (pending) return <OAuthCompleteForm ticket={pending} />

  const error = ticket ? exchangeError : oauthErrorMessage(failure)

  if (!error) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <Loader2Icon className="size-6 animate-spin" />
        {t("正在完成登录…")}
      </div>
    )
  }

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-lg font-semibold">{t("第三方登录未完成")}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{error}</p>
      <div className="flex gap-2">
        <Button
          onClick={() => {
            openAuthDialog("login")
            navigate("/", { replace: true })
          }}
        >
          {t("重新登录")}
        </Button>
        <Button variant="outline" render={<Link to="/" replace />}>
          {t("返回首页")}
        </Button>
      </div>
    </div>
  )
}
