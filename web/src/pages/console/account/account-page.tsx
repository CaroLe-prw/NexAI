import { CheckIcon, CopyIcon, KeyRoundIcon, Loader2Icon } from "lucide-react"
import { useEffect, useState, type FormEvent, type ReactNode } from "react"

import { ChangePasswordDialog } from "@/components/auth/change-password-dialog"
import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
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
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setLoadError(errorMessage(error, "加载个人资料失败，请稍后重试"))
      })
    return () => controller.abort()
  }, [reloadToken])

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
    setReloadToken((t) => t + 1)
  }

  if (!account) {
    return loadError ? (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
        <span>{loadError}</span>
        <Button size="xs" variant="outline" onClick={() => setReloadToken((t) => t + 1)}>
          重新加载
        </Button>
      </div>
    ) : (
      <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-sm text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" />
        正在加载个人资料…
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <ChangePasswordDialog
        open={passwordOpen}
        email={account.email}
        onOpenChange={setPasswordOpen}
      />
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

      <div>
        <h1 className="text-xl font-bold tracking-tight">个人中心</h1>
        <p className="mt-1 text-xs text-muted-foreground">管理个人资料、登录方式与账号安全</p>
      </div>

      <Section title="基本信息">
        <DisplayNameForm
          key={account.display_name ?? ""}
          account={account}
          onSaved={(next) => {
            setAccount(next)
            void reloadUser().catch(() => undefined)
          }}
        />
        <Row label="登录邮箱">
          <span className="break-all">{account.email}</span>
          {account.role === "admin" && <Badge variant="default">平台管理员</Badge>}
        </Row>
        <Row label="用户 ID">
          <UserId id={account.id} />
        </Row>
        <Row label="注册时间">{formatTime(account.created_at_ms)}</Row>
        <Row label="最近登录">{formatTime(account.last_login_at_ms)}</Row>
      </Section>

      <Section title="登录方式" description="绑定后可直接用第三方账号登录，不影响登录邮箱">
        {account.login_methods.length === 0 && (
          <div className="px-4 py-6 text-center text-xs text-muted-foreground">
            平台暂未启用第三方登录
          </div>
        )}
        {account.login_methods.map((method) => (
          <div key={method.provider} className="flex items-center gap-3 px-4 py-3">
            <ProviderIcon provider={method.provider} className="size-5" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 text-sm font-medium">
                {method.name}
                <Badge variant={method.accounts.length > 0 ? "success" : "outline"}>
                  {method.accounts.length > 0 ? "已绑定" : "未绑定"}
                </Badge>
              </div>
              {method.accounts.map((linked) => (
                <div
                  key={linked.id}
                  className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"
                >
                  <span className="break-all">
                    {linked.account_name ?? "账号名称将在下次使用它登录后显示"}
                  </span>
                  <span>绑定于 {formatTime(linked.created_at_ms)}</span>
                  <button
                    type="button"
                    className="text-destructive hover:underline"
                    onClick={() => setUnlinkTarget({ method, linked })}
                  >
                    解绑
                  </button>
                </div>
              ))}
            </div>
            {method.accounts.length === 0 && (
              <Button
                size="sm"
                variant="outline"
                disabled={linking !== null}
                onClick={() => void handleLink(method)}
              >
                {linking === method.provider ? "正在跳转…" : `绑定 ${method.name}`}
              </Button>
            )}
          </div>
        ))}
      </Section>

      <Section title="账号安全">
        <Row label="登录密码">
          <span>{account.has_password ? "已设置" : "未设置"}</span>
          {account.has_password && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={() => setPasswordOpen(true)}
            >
              <KeyRoundIcon />
              修改密码
            </Button>
          )}
        </Row>
      </Section>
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
    <section className="rounded-2xl border bg-card shadow-2xs">
      <div className="border-b px-4 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      <div className="divide-y">{children}</div>
    </section>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 px-4 py-3 text-sm sm:flex-row sm:items-center sm:gap-4">
      <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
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
      <code className="rounded bg-muted px-2 py-1 font-mono text-xs break-all">{id}</code>
      <Button size="xs" variant="outline" onClick={() => void copy()}>
        {copied ? <CheckIcon className="text-success" /> : <CopyIcon />}
        {copied ? "已复制" : "复制"}
      </Button>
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
    <form onSubmit={(event) => void handleSubmit(event)}>
      <Row label="显示名称">
        <Input
          aria-label="显示名称"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="未设置"
          className="h-9 max-w-64"
        />
        <Button type="submit" size="sm" disabled={saving || unchanged}>
          {saving ? "保存中…" : "保存"}
        </Button>
      </Row>
    </form>
  )
}
