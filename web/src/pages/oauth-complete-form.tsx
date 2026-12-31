import { Loader2Icon } from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"
import { Link, useNavigate } from "react-router"

import { InviteCodeField } from "@/components/auth/invite-code-field"
import { LogoMark } from "@/components/brand/logo"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorMessage } from "@/lib/api"
import { setToken } from "@/lib/auth-token"
import { getAuthFeatures, sendRegisterCode } from "@/lib/email"
import { takeLoginRedirect } from "@/lib/login-redirect"
import { completeOAuthSignup, getPendingOAuthSignup, type PendingOAuthSignup } from "@/lib/oauth"
import { clearInviteCode, getInviteCode } from "@/lib/referral"
import { useAuth } from "@/providers/auth-context"
import { useToast } from "@/providers/toast-context"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const CODE_COOLDOWN_SECONDS = 60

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
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [countdown, setCountdown] = useState(0)
  const [sendingCode, setSendingCode] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let cancelled = false
    getPendingOAuthSignup(ticket)
      .then((data) => {
        if (cancelled) return
        setSignup(data)
        setEmail(data.email ?? "")
      })
      .catch((cause: unknown) => {
        if (!cancelled) setLoadError(errorMessage(cause, "登录信息加载失败，请重新登录"))
      })
    getAuthFeatures()
      .then((features) => {
        if (cancelled) return
        setEmailEnabled(features.email_enabled)
        setReferralEnabled(features.referral_enabled)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [ticket])

  useEffect(() => {
    if (countdown <= 0) return
    const timer = window.setTimeout(() => setCountdown((n) => n - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [countdown])

  if (loadError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-lg font-semibold">无法继续注册</h1>
        <p className="max-w-md text-sm text-muted-foreground">{loadError}</p>
        <Button render={<Link to="/" replace />}>返回首页</Button>
      </div>
    )
  }
  if (!signup) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2Icon className="size-5 animate-spin" />
        正在加载…
      </div>
    )
  }

  const trimmedEmail = email.trim().toLowerCase()
  const emailLocked = signup.email_locked || (signup.email !== null && !emailEnabled)
  const needsCode = !signup.email_locked && trimmedEmail !== signup.email

  async function handleSendCode() {
    if (sendingCode || countdown > 0) return
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      toast.error("请输入有效的邮箱地址", "邮箱格式有误")
      return
    }
    setSendingCode(true)
    try {
      await sendRegisterCode(trimmedEmail)
      setCountdown(CODE_COOLDOWN_SECONDS)
      toast.success("验证码已发送，请查收邮箱", "发送成功")
    } catch (cause) {
      toast.error(errorMessage(cause, "验证码发送失败，请重试"), "发送失败")
    } finally {
      setSendingCode(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      toast.error("请输入有效的邮箱地址", "邮箱格式有误")
      return
    }
    if (needsCode && !/^\d{6}$/.test(code.trim())) {
      toast.error("请输入 6 位邮箱验证码", "无法继续")
      return
    }
    const length = [...password].length
    if (length < 8 || length > 128) {
      toast.error("密码长度须为 8 至 128 个字符", "无法继续")
      return
    }
    if (password !== confirm) {
      toast.error("两次输入的密码不一致", "无法继续")
      return
    }
    setSubmitting(true)
    try {
      const result = await completeOAuthSignup({
        ticket,
        email: trimmedEmail,
        code: code.trim(),
        password,
        invite_code: referralEnabled ? inviteCode.trim() : "",
      })
      clearInviteCode()
      setToken(result.token)
      await reloadUser()
      toast.success("以后也可以用邮箱和密码登录", "设置完成")
      navigate(takeLoginRedirect(), { replace: true })
    } catch (cause) {
      toast.error(errorMessage(cause, "提交失败，请重试"), "设置失败")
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
            {signup.email_locked ? "设置登录密码" : "绑定邮箱并设置密码"}
          </h1>
          <p className="text-xs text-muted-foreground">
            已通过 {signup.provider_name} 验证身份，完成这一步即可开始使用
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="complete-email">邮箱地址</Label>
          <Input
            id="complete-email"
            type="email"
            autoComplete="email"
            placeholder="name@company.com"
            disabled={submitting || emailLocked}
            value={email}
            onValueChange={setEmail}
          />
          <p className="text-[12px] text-muted-foreground">
            {!needsCode
              ? `该邮箱已由 ${signup.provider_name} 验证，无需验证码。`
              : emailEnabled
                ? "需要用验证码确认该邮箱归你所有。"
                : "平台尚未开启邮件服务，暂时无法验证邮箱，请联系管理员。"}
          </p>
        </div>

        {needsCode && emailEnabled && (
          <div className="space-y-1.5">
            <Label htmlFor="complete-code">邮箱验证码</Label>
            <div className="flex gap-2">
              <Input
                id="complete-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="6 位验证码"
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
                {sendingCode ? "发送中…" : countdown > 0 ? `${countdown}s 后重发` : "发送验证码"}
              </Button>
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="complete-password">登录密码</Label>
          <Input
            id="complete-password"
            type="password"
            autoComplete="new-password"
            placeholder="8 至 128 个字符"
            disabled={submitting}
            value={password}
            onValueChange={setPassword}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="complete-confirm">确认密码</Label>
          <Input
            id="complete-confirm"
            type="password"
            autoComplete="new-password"
            disabled={submitting}
            value={confirm}
            onValueChange={setConfirm}
          />
        </div>

        {referralEnabled && !signup.email_locked && (
          <InviteCodeField
            id="complete-invite"
            value={inviteCode}
            disabled={submitting}
            onValueChange={setInviteCode}
          />
        )}

        <Button
          type="submit"
          disabled={submitting || (needsCode && !emailEnabled)}
          className="h-10 w-full rounded-xl font-semibold"
        >
          {submitting && <Loader2Icon className="animate-spin" />}
          {submitting ? "正在提交…" : "完成并进入控制台"}
        </Button>
      </form>
    </div>
  )
}
