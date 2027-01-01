import { CheckIcon, CopyIcon, Loader2Icon, RefreshCwIcon } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"

import { ChangePasswordForm } from "@/components/auth/change-password-form"
import { SetPasswordForm } from "@/components/auth/set-password-form"
import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  getAccount,
  startOAuthLink,
  unlinkOAuthAccount,
  type Account,
  type LinkedAccount,
  type LoginMethod,
} from "@/lib/account"
import { errorMessage } from "@/lib/api"
import { useToast } from "@/providers/toast-context"

import { ShareLinkCard } from "./share-link-card"
import { t } from "@/lib/i18n"

function formatTime(ms: number | null) {
  return ms === null ? "—" : new Date(ms).toLocaleString("zh-CN", { hour12: false })
}

export function AccountPage() {
  const { toast } = useToast()
  const [account, setAccount] = useState<Account | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [loading, setLoading] = useState(true)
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
        setLoadError(errorMessage(error, t("加载个人资料失败，请稍后重试")))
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
      toast.error(errorMessage(error, t("无法发起绑定，请稍后重试")), t("绑定失败"))
      setLinking(null)
    }
  }

  async function handleUnlink(method: LoginMethod, linked: LinkedAccount) {
    setUnlinkTarget(null)
    try {
      await unlinkOAuthAccount(linked.id)
      toast.success(t("已解绑 {{name}}", { name: method.name }), t("解绑成功"))
    } catch (error) {
      toast.error(errorMessage(error, t("解绑失败，请稍后重试")), t("解绑失败"))
    }
    reload()
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("个人中心")}</h1>
          <p className="mt-1 text-xs text-muted-foreground">{t("管理个人资料、登录方式与账号安全")}</p>
        </div>
        <Button size="sm" variant="outline" disabled={loading} onClick={reload}>
          <RefreshCwIcon className={loading ? "animate-spin" : undefined} />
          {t("刷新")}
        </Button>
      </div>

      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-2.5 text-xs text-destructive">
          <span>{loadError}</span>
          <Button size="xs" variant="outline" disabled={loading} onClick={reload}>
            {t("重试")}
          </Button>
        </div>
      )}

      {!account && !loadError && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-xs text-muted-foreground shadow-2xs">
          <Loader2Icon className="size-4 animate-spin" />
          {t("正在加载个人资料…")}
        </div>
      )}

      {account && (
        <>
          <Section title={t("基本信息")}>
            <dl className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
              <InfoTile label={t("登录邮箱")}>
                <span className="min-w-0 break-all">{account.email}</span>
                {account.role === "admin" && (
                  <Badge variant="default">
                    {account.is_super_admin ? t("超级管理员") : t("普通管理员")}
                  </Badge>
                )}
              </InfoTile>
              <InfoTile label={t("用户 ID")}>
                <UserId id={account.id} />
              </InfoTile>
              <InfoTile label={t("注册时间")}>{formatTime(account.created_at_ms)}</InfoTile>
              <InfoTile label={t("最近登录")}>{formatTime(account.last_login_at_ms)}</InfoTile>
            </dl>
          </Section>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <Section title={t("登录方式")} description={t("绑定后可直接用第三方账号登录，不影响登录邮箱")}>
              {account.login_methods.length === 0 && (
                <div className="rounded-xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
                  {t("平台暂未启用第三方登录")}
                </div>
              )}
              {account.login_methods.map((method) =>
                method.accounts.length === 0 ? (
                  <ActionTile
                    key={method.provider}
                    icon={<ProviderIcon login provider={method.provider} className="size-5" />}
                    title={method.name}
                    badge={<Badge variant="outline">{t("未绑定")}</Badge>}
                    detail={t("绑定后可用 {{name}} 登录", { name: method.name })}
                    action={
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={linking !== null}
                        onClick={() => void handleLink(method)}
                      >
                        {linking === method.provider ? t("正在跳转…") : t("绑定")}
                      </Button>
                    }
                  />
                ) : (
                  method.accounts.map((linked) => (
                    <ActionTile
                      key={linked.id}
                      icon={<ProviderIcon login provider={method.provider} className="size-5" />}
                      title={method.name}
                      badge={<Badge variant="success">{t("已绑定")}</Badge>}
                      detail={t("{{value}} · 绑定于 {{time}}", { value: linked.account_name ?? t("账号名称将在下次使用它登录后显示"), time: formatTime(linked.created_at_ms) })}
                      action={
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setUnlinkTarget({ method, linked })}
                        >
                          {t("解绑")}
                        </Button>
                      }
                    />
                  ))
                ),
              )}
            </Section>

            <Section
              title={account.has_password ? t("修改密码") : t("设置登录密码")}
              description={
                account.has_password
                  ? t("修改后其他设备需要重新登录，当前设备保持登录")
                  : t("设置后也可以用邮箱和密码登录，第三方登录照常可用")
              }
            >
              {account.has_password ? (
                <ChangePasswordForm email={account.email} />
              ) : (
                <SetPasswordForm
                  email={account.email}
                  onDone={() => setAccount({ ...account, has_password: true })}
                />
              )}
            </Section>
          </div>

          {account.is_super_admin && <ShareLinkCard />}
        </>
      )}

      <ConfirmDialog
        open={unlinkTarget !== null}
        onOpenChange={(open) => {
          if (!open) setUnlinkTarget(null)
        }}
        title={t("解绑 {{value}}？", { value: unlinkTarget?.method.name ?? "" })}
        description={t("解绑后将不能再用{{value}}直接登录{{value2}}。", { value: unlinkTarget?.linked.account_name ? ` ${unlinkTarget.linked.account_name} ` : t("该账号"), value2: account?.has_password ? t("，仍可用邮箱和密码登录") : "" })}
        confirmLabel={t("确认解绑")}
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
      toast.error(t("浏览器不允许自动复制，请手动选中复制"), t("复制失败"))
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
        {copied ? t("已复制") : t("复制")}
      </button>
    </>
  )
}
