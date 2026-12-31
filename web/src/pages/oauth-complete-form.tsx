import { Loader2Icon } from "lucide-react"
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { Link, useNavigate } from "react-router"

import { InviteCodeField } from "@/components/auth/invite-code-field"
import { LogoMark } from "@/components/brand/logo"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { t } from "@/lib/i18n"
import { ApiError, errorMessage } from "@/lib/api"
import { setToken } from "@/lib/auth-token"
import { getAuthFeatures, sendRegisterCode } from "@/lib/email"
import { takeLoginRedirect } from "@/lib/login-redirect"
import { completeOAuthSignup, getPendingOAuthSignup, type PendingOAuthSignup } from "@/lib/oauth"
import { clearInviteCode, getInviteCode } from "@/lib/referral"
import { useAuth } from "@/providers/auth-context"
import { useToast } from "@/providers/toast-context"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CODE_COOLDOWN_SECONDS = 60
const INVITE_INVALID_CODE = 10028

export function OAuthCompleteForm({ ticket }: { ticket: string }) {
  const navigate = useNavigate()
  const { reloadUser } = useAuth()
  const { toast } = useToast()
  const [signup, setSignup] = useState<PendingOAuthSignup | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [emailEnabled, setEmailEnabled] = useState(false)
  const [referralEnabled, setReferralEnabled] = useState(false)
  const [inviteCode, setInviteCode] = useState(getInviteCode)
  const [email, setEmail] = useState("")
  const [code, setCode] = useState("")
  const [countdown, setCountdown] = useState(0)
  const [sendingCode, setSendingCode] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const started = useRef(false)

  const finish = useCallback(
    async (verifiedEmail: string, emailCode: string, invite: string) => {
      const result = await completeOAuthSignup({
        ticket,
        email: verifiedEmail,
        code: emailCode,
        invite_code: invite,
      })
      clearInviteCode()
      setToken(result.token)
      await reloadUser()
      toast.success(t("欢迎使用 GoLLM"), t("注册成功"))
      navigate(takeLoginRedirect(), { replace: true })
    },
    [ticket, reloadUser, toast, navigate],
  )

  useEffect(() => {
    if (started.current) return
    started.current = true
    getPendingOAuthSignup(ticket)
      .then(async (data) => {
        if (!data.email) {
          setSignup(data)
          return
        }
        try {
          await finish(data.email, "", getInviteCode())
        } catch (cause) {
          if (!(cause instanceof ApiError) || cause.code !== INVITE_INVALID_CODE) throw cause
          clearInviteCode()
          await finish(data.email, "", "")
        }
      })
      .catch((cause: unknown) =>
        setLoadError(errorMessage(cause, t("登录信息加载失败，请重新登录"))),
      )
    getAuthFeatures()
      .then((features) => {
        setEmailEnabled(features.email_enabled)
        setReferralEnabled(features.referral_enabled)
      })
      .catch(() => undefined)
  }, [ticket, finish])

  useEffect(() => {
    if (countdown <= 0) return
    const timer = window.setTimeout(() => setCountdown((n) => n - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [countdown])

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-lg font-semibold">{t("无法继续注册")}</h1>
        <p className="max-w-md text-sm text-muted-foreground">{loadError}</p>
        <Button render={<Link to="/" replace />}>{t("返回首页")}</Button>
      </div>
    )
  }
  if (!signup) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2Icon className="size-5 animate-spin" />
        {t("正在完成注册…")}
      </div>
    )
  }

  const trimmedEmail = email.trim().toLowerCase()

  async function handleSendCode() {
    if (sendingCode || countdown > 0) return
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      toast.error(t("请输入有效的邮箱地址"), t("邮箱格式有误"))
      return
    }
    setSendingCode(true)
    try {
      await sendRegisterCode(trimmedEmail)
      setCountdown(CODE_COOLDOWN_SECONDS)
      toast.success(t("验证码已发送，请查收邮箱"), t("发送成功"))
    } catch (cause) {
      toast.error(errorMessage(cause, t("验证码发送失败，请重试")), t("发送失败"))
    } finally {
      setSendingCode(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      toast.error(t("请输入有效的邮箱地址"), t("邮箱格式有误"))
      return
    }
    if (!/^\d{6}$/.test(code.trim())) {
      toast.error(t("请输入 6 位邮箱验证码"), t("无法继续"))
      return
    }
    setSubmitting(true)
    try {
      await finish(trimmedEmail, code.trim(), referralEnabled ? inviteCode.trim() : "")
    } catch (cause) {
      toast.error(errorMessage(cause, t("提交失败，请重试")), t("注册失败"))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <form
        noValidate
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-5 rounded-2xl border bg-card p-6 shadow-2xs"
      >
        <div className="flex flex-col items-center gap-2 text-center">
          <LogoMark className="size-10 rounded-xl" />
          <h1 className="text-lg font-semibold">
            {t("绑定邮箱")}
          </h1>
          <p className="text-xs text-muted-foreground">
            {t("已通过 {{provider_name}} 验证身份，完成这一步即可开始使用", { provider_name: signup.provider_name })}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="complete-email">{t("邮箱地址")}</Label>
          <Input
            id="complete-email"
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            disabled={submitting}
            value={email}
            onValueChange={setEmail}
          />
          <p className="text-[12px] text-muted-foreground">
            {emailEnabled
              ? t("需要用验证码确认该邮箱归你所有。")
              : t("平台尚未开启邮件服务，暂时无法验证邮箱，请联系管理员。")}
          </p>
        </div>

        {emailEnabled && (
          <div className="space-y-1.5">
            <Label htmlFor="complete-code">{t("邮箱验证码")}</Label>
            <div className="flex gap-2">
              <Input
                id="complete-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder={t("6 位验证码")}
                disabled={submitting}
                value={code}
                onValueChange={setCode}
                className="font-mono"
              />
              <Button
                type="button"
                variant="outline"
                disabled={submitting || sendingCode || countdown > 0}
                onClick={() => void handleSendCode()}
                className="h-10 shrink-0 rounded-xl px-3 text-xs"
              >
                {sendingCode ? t("发送中…") : countdown > 0 ? t("{{countdown}}s 后重发", { countdown }) : t("发送验证码")}
              </Button>
            </div>
          </div>
        )}

        {referralEnabled && (
          <InviteCodeField
            id="complete-invite"
            value={inviteCode}
            disabled={submitting}
            onValueChange={setInviteCode}
          />
        )}

        <Button
          type="submit"
          disabled={submitting || !emailEnabled}
          className="h-10 w-full rounded-xl font-semibold"
        >
          {submitting && <Loader2Icon className="animate-spin" />}
          {submitting ? t("正在提交…") : t("完成并进入控制台")}
        </Button>
      </form>
    </div>
  )
}
