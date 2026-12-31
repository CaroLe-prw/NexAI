import { Loader2Icon } from "lucide-react"
import { useState, type FormEvent } from "react"
import { Link, useNavigate, useSearchParams } from "react-router"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { t } from "@/lib/i18n"
import { errorMessage } from "@/lib/api"
import { resetPassword } from "@/lib/email"
import { useAuth } from "@/providers/auth-context"
import { useToast } from "@/providers/toast-context"

export function ResetPasswordPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { openAuthDialog } = useAuth()
  const { toast } = useToast()
  const token = params.get("token") ?? ""
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (password.length < 8 || password.length > 128) {
      toast.error(t("密码长度须为 8 至 128 个字符"), t("无法重置"))
      return
    }
    if (password !== confirm) {
      toast.error(t("两次输入的密码不一致"), t("无法重置"))
      return
    }
    setSubmitting(true)
    try {
      await resetPassword(token, password)
      toast.success(t("密码已重置，请使用新密码登录"), t("重置成功"))
      openAuthDialog("login")
      navigate("/", { replace: true })
    } catch (cause) {
      toast.error(errorMessage(cause, t("重置失败，请重新申请")), t("重置失败"))
    } finally {
      setSubmitting(false)
    }
  }

  if (!token) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-lg font-semibold">{t("重置链接无效")}</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          {t("链接缺少令牌或已被截断，请重新在登录页点击「忘记密码？」获取。")}
        </p>
        <Button variant="outline" render={<Link to="/" replace />}>
          {t("返回首页")}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <form
        noValidate
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-5 rounded-2xl border bg-card p-6 shadow-2xs"
      >
        <div className="space-y-1">
          <h1 className="text-lg font-semibold">{t("设置新密码")}</h1>
          <p className="text-xs text-muted-foreground">{t("请输入 8 至 128 个字符的新密码")}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reset-password">{t("新密码")}</Label>
          <Input
            id="reset-password"
            type="password"
            autoComplete="new-password"
            disabled={submitting}
            value={password}
            onValueChange={setPassword}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reset-confirm">{t("确认新密码")}</Label>
          <Input
            id="reset-confirm"
            type="password"
            autoComplete="new-password"
            disabled={submitting}
            value={confirm}
            onValueChange={setConfirm}
          />
        </div>
        <Button type="submit" disabled={submitting} className="h-10 w-full rounded-xl font-semibold">
          {submitting && <Loader2Icon className="animate-spin" />}
          {submitting ? t("正在重置…") : t("重置密码")}
        </Button>
      </form>
    </div>
  )
}
