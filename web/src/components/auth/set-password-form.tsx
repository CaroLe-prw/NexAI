import { Loader2Icon } from "lucide-react"
import { useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { t } from "@/lib/i18n"
import { errorMessage } from "@/lib/api"
import { setFirstPassword } from "@/lib/email"
import { useToast } from "@/providers/toast-context"

export function SetPasswordForm({ email, onDone }: { email: string; onDone: () => void }) {
  const { toast } = useToast()
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    const length = [...next].length
    if (length < 8 || length > 128) {
      toast.error(t("密码长度须为 8 至 128 个字符"), t("无法设置"))
      return
    }
    if (next !== confirm) {
      toast.error(t("两次输入的密码不一致"), t("无法设置"))
      return
    }
    setSubmitting(true)
    try {
      await setFirstPassword(next)
      toast.success(t("以后也可以用邮箱和密码登录"), t("密码已设置"))
      onDone()
    } catch (cause) {
      toast.error(errorMessage(cause, t("设置失败，请重试")), t("设置失败"))
      setSubmitting(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-4">
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <div className="space-y-1.5">
        <Label htmlFor="first-password">{t("登录密码")}</Label>
        <Input
          id="first-password"
          type="password"
          autoComplete="new-password"
          placeholder={t("8 至 128 个字符")}
          disabled={submitting}
          value={next}
          onValueChange={setNext}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="first-password-confirm">{t("确认密码")}</Label>
        <Input
          id="first-password-confirm"
          type="password"
          autoComplete="new-password"
          disabled={submitting}
          value={confirm}
          onValueChange={setConfirm}
        />
      </div>
      <div className="flex justify-end pt-1">
        <Button type="submit" disabled={submitting}>
          {submitting && <Loader2Icon className="animate-spin" />}
          {t("设置密码")}
        </Button>
      </div>
    </form>
  )
}
