import { Loader2Icon } from "lucide-react"
import { useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { t } from "@/lib/i18n"
import { errorMessage } from "@/lib/api"
import { changePassword } from "@/lib/email"
import { useToast } from "@/providers/toast-context"

export function ChangePasswordForm({ email }: { email: string }) {
  const { toast } = useToast()
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (!current) {
      toast.error(t("请输入当前密码"), t("无法修改"))
      return
    }
    const length = [...next].length
    if (length < 8 || length > 128) {
      toast.error(t("新密码长度须为 8 至 128 个字符"), t("无法修改"))
      return
    }
    if (next === current) {
      toast.error(t("新密码不能与当前密码相同"), t("无法修改"))
      return
    }
    if (next !== confirm) {
      toast.error(t("两次输入的新密码不一致"), t("无法修改"))
      return
    }
    setSubmitting(true)
    try {
      await changePassword(current, next)
      toast.success(t("其他设备已退出登录，当前设备保持登录"), t("密码已修改"))
      setCurrent("")
      setNext("")
      setConfirm("")
    } catch (cause) {
      toast.error(errorMessage(cause, t("修改失败，请重试")), t("修改失败"))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-4">
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <div className="space-y-1.5">
        <Label htmlFor="current-password">{t("当前密码")}</Label>
        <Input
          id="current-password"
          type="password"
          autoComplete="current-password"
          disabled={submitting}
          value={current}
          onValueChange={setCurrent}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="new-password">{t("新密码")}</Label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          placeholder={t("8 至 128 个字符")}
          disabled={submitting}
          value={next}
          onValueChange={setNext}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="confirm-password">{t("确认新密码")}</Label>
        <Input
          id="confirm-password"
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
          {submitting ? t("正在修改…") : t("确认修改")}
        </Button>
      </div>
    </form>
  )
}
