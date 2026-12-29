import { Loader2Icon } from "lucide-react"
import { useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorMessage } from "@/lib/api"
import { changePassword } from "@/lib/email"
import { useToast } from "@/providers/toast-context"

export function ChangePasswordDialog({
  open,
  email,
  onOpenChange,
}: {
  open: boolean
  email: string
  onOpenChange: (open: boolean) => void
}) {
  const { toast } = useToast()
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  const [confirm, setConfirm] = useState("")
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (!current) {
      toast.error("请输入当前密码", "无法修改")
      return
    }
    const length = [...next].length
    if (length < 8 || length > 128) {
      toast.error("新密码长度须为 8 至 128 个字符", "无法修改")
      return
    }
    if (next === current) {
      toast.error("新密码不能与当前密码相同", "无法修改")
      return
    }
    if (next !== confirm) {
      toast.error("两次输入的新密码不一致", "无法修改")
      return
    }
    setSubmitting(true)
    try {
      await changePassword(current, next)
      toast.success("其他设备已退出登录，当前设备保持登录", "密码已修改")
      onOpenChange(false)
    } catch (cause) {
      toast.error(errorMessage(cause, "修改失败，请重试"), "修改失败")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!submitting) onOpenChange(value)
      }}
      onOpenChangeComplete={(value) => {
        if (value) return
        setCurrent("")
        setNext("")
        setConfirm("")
      }}
    >
      <DialogContent className="space-y-5">
        <div>
          <DialogTitle>修改密码</DialogTitle>
          <DialogDescription className="mt-1">
            {email} · 修改后其他设备需要重新登录
          </DialogDescription>
        </div>
        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <input type="email" autoComplete="username" value={email} readOnly hidden />
          <div className="space-y-1.5">
            <Label htmlFor="current-password">当前密码</Label>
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
            <Label htmlFor="new-password">新密码</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              placeholder="8 至 128 个字符"
              disabled={submitting}
              value={next}
              onValueChange={setNext}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirm-password">确认新密码</Label>
            <Input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              disabled={submitting}
              value={confirm}
              onValueChange={setConfirm}
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2Icon className="animate-spin" />}
              {submitting ? "正在修改…" : "确认修改"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
