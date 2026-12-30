import { CheckIcon, CopyIcon, KeyRoundIcon, Loader2Icon, RefreshCwIcon } from "lucide-react"
import { useEffect, useState, type FormEvent, type ReactNode } from "react"

import { ChangePasswordDialog } from "@/components/auth/change-password-dialog"
import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  getAccount,
  MAX_DISPLAY_NAME_CHARS,
  startOAuthLink,
  unlinkOAuthAccount,
  updateAccount,
  type Account,
  type LinkedAccount,
  type LoginMethod,
} from "@/lib/account"
import { errorMessage } from "@/lib/api"
import { useAuth } from "@/providers/auth-context"
import { useToast } from "@/providers/toast-context"

function formatTime(ms: number | null) {
  return ms === null ? "—" : new Date(ms).toLocaleString("zh-CN", { hour12: false })
}

export function AccountPage() {
  const { toast } = useToast()
  const { reloadUser } = useAuth()
  const [account, setAccount] = useState<Account | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [loading, setLoading] = useState(true)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [linking, setLinking] = useState<string | null>(null)
  const [unlinkTarget, setUnlinkTarget] = useState<{
    method: LoginMethod
    linked: LinkedAccount
  } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    getAccount(controller.signal)
      .then((next) => {
        setAccount(next)
        setLoadError(null)
        setLoading(false)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setLoadError(errorMessage(error, "加载个人资料失败，请稍后重试"))
        setLoading(false)
      })
    return () => controller.abort()
  }, [reloadToken])

  function reload() {
    setLoading(true)
    setReloadToken((t) => t + 1)
  }

  async function handleLink(method: LoginMethod) {
    setLinking(method.provider)
    try {
      const { url } = await startOAuthLink(method.provider)
      window.location.assign(url)
    } catch (error) {
      toast.error(errorMessage(error, "无法发起绑定，请稍后重试"), "绑定失败")
      setLinking(null)
    }
  }

  async function handleUnlink(method: LoginMethod, linked: LinkedAccount) {
    setUnlinkTarget(null)
    try {
      await unlinkOAuthAccount(linked.id)
      toast.success(`已解绑 ${method.name}`, "解绑成功")
    } catch (error) {
      toast.error(errorMessage(error, "解绑失败，请稍后重试"), "解绑失败")
    }
    reload()
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">个人中心</h1>
          <p className="mt-1 text-xs text-muted-foreground">管理个人资料、登录方式与账号安全</p>
        </div>
        <Button size="sm" variant="outline" disabled={loading} onClick={reload}>
          <RefreshCwIcon className={loading ? "animate-spin" : undefined} />
          刷新
        </Button>
      </div>

      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-2.5 text-xs text-destructive">
          <span>{loadError}</span>
          <Button size="xs" variant="outline" disabled={loading} onClick={reload}>
            重试
          </Button>
        </div>
      )}

      {!account && !loadError && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-xs text-muted-foreground shadow-2xs">
          <Loader2Icon className="size-4 animate-spin" />
          正在加载个人资料…
        </div>
      )}

      {account && (
        <>
          <Section title="基本信息">
            <DisplayNameForm
              key={account.display_name ?? ""}
              account={account}
              onSaved={(next) => {
                setAccount(next)
                void reloadUser().catch(() => undefined)
              }}
            />
            <dl className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
              <InfoTile label="登录邮箱">
                <span className="min-w-0 break-all">{account.email}</span>
                {account.role === "admin" && <Badge variant="default">平台管理员</Badge>}
              </InfoTile>
              <InfoTile label="用户 ID">
                <UserId id={account.id} />
              </InfoTile>
              <InfoTile label="注册时间">{formatTime(account.created_at_ms)}</InfoTile>
              <InfoTile label="最近登录">{formatTime(account.last_login_at_ms)}</InfoTile>
            </dl>
          </Section>

          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
            <Section title="登录方式" description="绑定后可直接用第三方账号登录，不影响登录邮箱">
              {account.login_methods.length === 0 && (
                <div className="rounded-xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
                  平台暂未启用第三方登录
                </div>
              )}
              {account.login_methods.map((method) =>
                method.accounts.length === 0 ? (
                  <ActionTile
                    key={method.provider}
                    icon={<ProviderIcon provider={method.provider} className="size-5" />}
                    title={method.name}
                    badge={<Badge variant="outline">未绑定</Badge>}
                    detail={`绑定后可用 ${method.name} 登录`}
                    action={
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={linking !== null}
                        onClick={() => void handleLink(method)}
                      >
                        {linking === method.provider ? "正在跳转…" : "绑定"}
                      </Button>
                    }
                  />
                ) : (
                  method.accounts.map((linked) => (
                    <ActionTile
                      key={linked.id}
                      icon={<ProviderIcon provider={method.provider} className="size-5" />}
                      title={method.name}
                      badge={<Badge variant="success">已绑定</Badge>}
                      detail={`${linked.account_name ?? "账号名称将在下次使用它登录后显示"} · 绑定于 ${formatTime(linked.created_at_ms)}`}
                      action={
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setUnlinkTarget({ method, linked })}
                        >
                          解绑
                        </Button>
                      }
                    />
                  ))
                ),
              )}
            </Section>

            <Section title="账号安全" description="修改登录密码，保护账号安全">
              <ActionTile
                icon={<KeyRoundIcon className="size-5 text-muted-foreground" />}
                title="登录密码"
                badge={
                  <Badge variant={account.has_password ? "success" : "outline"}>
                    {account.has_password ? "已设置" : "未设置"}
                  </Badge>
                }
                detail="用于邮箱和密码登录"
                action={
                  account.has_password && (
                    <Button size="sm" variant="outline" onClick={() => setPasswordOpen(true)}>
                      修改密码
                    </Button>
                  )
                }
              />
            </Section>
          </div>

          <ChangePasswordDialog
            open={passwordOpen}
            email={account.email}
            onOpenChange={setPasswordOpen}
          />
        </>
      )}

      <ConfirmDialog
        open={unlinkTarget !== null}
        onOpenChange={(open) => {
          if (!open) setUnlinkTarget(null)
        }}
        title={`解绑 ${unlinkTarget?.method.name ?? ""}？`}
        description={`解绑后将不能再用${
          unlinkTarget?.linked.account_name ? ` ${unlinkTarget.linked.account_name} ` : "该账号"
        }直接登录，仍可用邮箱和密码登录。`}
        confirmLabel="确认解绑"
        tone="destructive"
        onConfirm={() => {
          if (unlinkTarget) void handleUnlink(unlinkTarget.method, unlinkTarget.linked)
        }}
      />
    </div>
  )
}

function Section({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-2xs sm:p-6">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  )
}

function InfoTile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border bg-background p-3.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-1 flex min-h-6 flex-wrap items-center gap-2 font-semibold text-foreground">
        {children}
      </dd>
    </div>
  )
}

function ActionTile({
  icon,
  title,
  badge,
  detail,
  action,
}: {
  icon: ReactNode
  title: string
  badge: ReactNode
  detail: string
  action: ReactNode
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-background p-3.5">
      <span className="shrink-0">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {title}
          {badge}
        </div>
        <p className="mt-1 text-xs break-words text-muted-foreground">{detail}</p>
      </div>
      <div className="shrink-0">{action}</div>
    </div>
  )
}

function UserId({ id }: { id: string }) {
  const { toast } = useToast()
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(id)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("浏览器不允许自动复制，请手动选中复制", "复制失败")
    }
  }

  return (
    <>
      <code className="min-w-0 flex-1 font-mono break-all">{id}</code>
      <button
        type="button"
        onClick={() => void copy()}
        className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-primary hover:underline"
      >
        {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
        {copied ? "已复制" : "复制"}
      </button>
    </>
  )
}

function DisplayNameForm({
  account,
  onSaved,
}: {
  account: Account
  onSaved: (account: Account) => void
}) {
  const { toast } = useToast()
  const [name, setName] = useState(account.display_name ?? "")
  const [saving, setSaving] = useState(false)
  const trimmed = name.trim()
  const unchanged = trimmed === (account.display_name ?? "")

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving || unchanged) return
    if ([...trimmed].length > MAX_DISPLAY_NAME_CHARS) {
      toast.error(`显示名称最多 ${MAX_DISPLAY_NAME_CHARS} 个字符`, "名称过长")
      return
    }
    setSaving(true)
    try {
      const next = await updateAccount({ display_name: trimmed || null })
      toast.success("显示名称已更新", "保存成功")
      onSaved(next)
    } catch (error) {
      toast.error(errorMessage(error, "保存失败，请稍后重试"), "保存失败")
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-1.5">
      <Label htmlFor="account-display-name">显示名称</Label>
      <div className="flex max-w-md items-center gap-2">
        <Input
          id="account-display-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="未设置"
        />
        <Button type="submit" disabled={saving || unchanged}>
          {saving ? "保存中…" : "保存"}
        </Button>
      </div>
    </form>
  )
}
