import { Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"

import { Button } from "@/components/ui/button"
import { errorMessage } from "@/lib/api"
import { setToken } from "@/lib/auth-token"
import { takeLoginRedirect } from "@/lib/login-redirect"
import { exchangeOAuthTicket, oauthErrorMessage } from "@/lib/oauth"
import { useAuth } from "@/providers/auth-context"

import { OAuthCompleteForm } from "./oauth-complete-form"

export function OAuthCallbackPage() {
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
        正在完成登录…
      </div>
    )
  }

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 className="text-lg font-semibold">第三方登录未完成</h1>
      <p className="max-w-md text-sm text-muted-foreground">{error}</p>
      <div className="flex gap-2">
        <Button
          onClick={() => {
            openAuthDialog("login")
            navigate("/", { replace: true })
          }}
        >
          重新登录
        </Button>
        <Button variant="outline" render={<Link to="/" replace />}>
          返回首页
        </Button>
      </div>
    </div>
  )
}
