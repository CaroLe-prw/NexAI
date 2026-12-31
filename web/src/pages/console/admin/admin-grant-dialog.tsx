import { AlertTriangleIcon, Loader2Icon } from "lucide-react"
import { useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  ADMIN_MODULES,
  revokeAdmin,
  saveAdmin,
  type AdminAccess,
  type AdminModule,
} from "@/lib/admin-access"
import { errorMessage } from "@/lib/api"
import { LIST_SEPARATOR, t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

export type GrantTarget = { user_id: string; email: string; access: AdminAccess | null }

function PasswordField({
  value,
  disabled,
  onChange,
}: {
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="grant-password">{t("你自己的登录密码")}</Label>
      <Input
        id="grant-password"
        type="password"
        autoComplete="current-password"
        disabled={disabled}
        value={value}
        onValueChange={onChange}
        placeholder={t("输入密码确认是你本人操作")}
      />
    </div>
  )
}

export function AdminGrantDialog({
  target,
  onClose,
  onSaved,
}: {
  target: GrantTarget
  onClose: () => void
  onSaved: () => void
}) {
  const { toast } = useToast()
  const [isSuper, setIsSuper] = useState(target.access?.is_super ?? false)
  const [modules, setModules] = useState<AdminModule[]>(target.access?.modules ?? [])
  const [password, setPassword] = useState("")
  const [saving, setSaving] = useState(false)
  const risky = ADMIN_MODULES.filter((item) => item.risky && modules.includes(item.key))

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    if (!isSuper && modules.length === 0) {
      toast.error(t("请至少勾选一个模块"), t("还没选权限"))
      return
    }
    if (!password) {
      toast.error(t("请输入你自己的登录密码"), t("需要确认身份"))
      return
    }
    setSaving(true)
    try {
      await saveAdmin(target.user_id, {
        is_super: isSuper,
        modules: isSuper ? [] : modules,
        password,
      })
      toast.success(
        target.access ? t("新权限已立即生效") : t("对方刷新页面后就能看到后台菜单"),
        target.access ? t("权限已更新") : t("已将 {{email}} 设为管理员", { email: target.email }),
      )
      onSaved()
    } catch (error) {
      toast.error(errorMessage(error), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open || saving) return
        const element = details.event?.target
        if (element instanceof Element && element.closest("[data-slot=toast-viewport]")) return
        onClose()
      }}
    >
      <DialogContent className="flex max-h-[90vh] max-w-xl flex-col gap-0 overflow-hidden p-0">
        <div className="space-y-1 border-b px-6 py-5 pr-14">
          <DialogTitle>{target.access ? t("修改管理员权限") : t("设为管理员")}</DialogTitle>
          <DialogDescription className="break-all">{target.email}</DialogDescription>
        </div>
        <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
            <div
              role="group"
              aria-label={t("管理员类型")}
              className="grid h-10 grid-cols-2 rounded-xl border bg-muted p-1 text-xs font-medium"
            >
              {(
                [
                  [false, t("普通管理员")],
                  [true, t("超级管理员")],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={label}
                  type="button"
                  disabled={saving}
                  aria-pressed={isSuper === value}
                  onClick={() => setIsSuper(value)}
                  className={cn(
                    "cursor-pointer rounded-lg transition-all",
                    isSuper === value
                      ? "bg-card font-semibold text-primary shadow-sm ring-1 ring-border dark:bg-white/10 dark:ring-white/15"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {isSuper ? (
              <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-3 text-xs text-destructive">
                <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  {t("超级管理员拥有全部权限，包括改余额、改收款网关、管理登录和邮件设置，也能修改或移除你的管理员身份。只给完全信任的人。")}
                </span>
              </div>
            ) : (
              <>
                <div className="grid gap-2 sm:grid-cols-2">
                  {ADMIN_MODULES.map((item) => {
                    const checked = modules.includes(item.key)
                    return (
                      <label
                        key={item.key}
                        className={cn(
                          "flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors",
                          checked ? "border-primary/50 bg-primary/6" : "hover:bg-muted/40",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={saving}
                          onChange={() =>
                            setModules((prev) =>
                              checked ? prev.filter((key) => key !== item.key) : [...prev, item.key],
                            )
                          }
                          className="mt-0.5 size-3.5 accent-primary"
                        />
                        <span>
                          <span className="font-semibold">{item.label}</span>
                          {item.risky && <span className="ml-1.5 text-warning">{t("涉及资金")}</span>}
                          <span className="mt-0.5 block text-muted-foreground">{item.hint}</span>
                        </span>
                      </label>
                    )
                  })}
                </div>
                {risky.length > 0 && (
                  <div className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3.5 py-3 text-xs text-warning">
                    <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                    <span>
                      {t("已勾选涉及资金的模块：{{list}}。对方的操作会直接影响余额或收款，请确认可以信任。", { list: risky.map((item) => item.label).join(LIST_SEPARATOR) })}
                    </span>
                  </div>
                )}
                <p className="text-[12px] text-muted-foreground">
                  {t("第三方登录、邮件设置、只读链接和管理员管理只对超级管理员开放。")}
                </p>
              </>
            )}
            <PasswordField value={password} disabled={saving} onChange={setPassword} />
          </div>
          <div className="flex justify-end gap-2 border-t px-6 py-4">
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              {t("取消")}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2Icon className="animate-spin" />}
              {target.access ? t("保存权限") : t("设为管理员")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function AdminRevokeDialog({
  target,
  onClose,
  onRevoked,
}: {
  target: { user_id: string; email: string }
  onClose: () => void
  onRevoked: () => void
}) {
  const { toast } = useToast()
  const [password, setPassword] = useState("")
  const [saving, setSaving] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    if (!password) {
      toast.error(t("请输入你自己的登录密码"), t("需要确认身份"))
      return
    }
    setSaving(true)
    try {
      await revokeAdmin(target.user_id, password)
      toast.success(t("对方已不能再使用后台，账号仍可正常登录"), t("已移除管理员"))
      onRevoked()
    } catch (error) {
      toast.error(errorMessage(error), t("移除失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open || saving) return
        const element = details.event?.target
        if (element instanceof Element && element.closest("[data-slot=toast-viewport]")) return
        onClose()
      }}
    >
      <DialogContent>
        <form noValidate onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5 pr-6">
            <DialogTitle>{t("移除管理员？")}</DialogTitle>
            <DialogDescription className="leading-relaxed break-all">
              {t("{{email}} 会立即失去全部后台权限，变回普通用户，账号、余额和密钥不受影响。", { email: target.email })}
            </DialogDescription>
          </div>
          <PasswordField value={password} disabled={saving} onChange={setPassword} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              {t("取消")}
            </Button>
            <Button type="submit" variant="destructive" disabled={saving}>
              {saving && <Loader2Icon className="animate-spin" />}
              {t("确认移除")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
