import { CheckIcon, CopyIcon, Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { t } from "@/lib/i18n"
import {
  listAdminOAuthProviders,
  setOAuthProviderEnabled,
  updateOAuthProvider,
  type AdminOAuthProvider,
  type OAuthProviderKey,
} from "@/lib/oauth"
import { useToast } from "@/providers/toast-context"

export function OAuthProvidersPanel() {
  const [items, setItems] = useState<AdminOAuthProvider[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    listAdminOAuthProviders(controller.signal)
      .then((data) => {
        setItems(data)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return
        setError(errorMessage(cause, t("第三方登录配置加载失败")))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [reloadToken])

  function replace(updated: AdminOAuthProvider) {
    setItems((prev) => prev.map((item) => (item.provider === updated.provider ? updated : item)))
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-xs text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" />
        {t("正在加载第三方登录配置…")}
      </div>
    )
  }
  if (error) {
    return (
      <div className="rounded-2xl border bg-card p-10 text-center">
        <div className="text-sm font-semibold text-destructive">{error}</div>
        <Button size="xs" variant="outline" className="mt-3" onClick={() => setReloadToken((n) => n + 1)}>
          {t("重试")}
        </Button>
      </div>
    )
  }
  return (
    <div className="space-y-4">
      {items.map((item) => (
        <ProviderCard key={item.provider} item={item} onChange={replace} />
      ))}
      <p className="text-[12px] text-muted-foreground">
        {t("密钥加密保存，保存后不再明文展示。未启用或未填写 Client ID 的方式不会出现在登录页。")}
      </p>
    </div>
  )
}

function ProviderCard({
  item,
  onChange,
}: {
  item: AdminOAuthProvider
  onChange: (updated: AdminOAuthProvider) => void
}) {
  const { toast } = useToast()
  const [clientId, setClientId] = useState(item.client_id ?? "")
  const [clientSecret, setClientSecret] = useState("")
  const [redirectUrl, setRedirectUrl] = useState(item.redirect_url ?? "")
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [copied, setCopied] = useState(false)
  const configured = item.client_id !== null && item.has_secret && item.redirect_url !== null

  async function handleSave() {
    if (saving) return
    setSaving(true)
    try {
      onChange(
        await updateOAuthProvider(item.provider, {
          client_id: clientId,
          client_secret: clientSecret.trim() || null,
          redirect_url: redirectUrl,
        }),
      )
      setClientSecret("")
      toast.success(t("{{name}} 配置已保存", { name: item.name }), t("已保存"))
    } catch (cause) {
      toast.error(errorMessage(cause), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  async function handleToggle(checked: boolean) {
    if (toggling) return
    setToggling(true)
    try {
      onChange(await setOAuthProviderEnabled(item.provider, checked))
      toast.success(checked ? t("{{name}} 登录已启用", { name: item.name }) : t("{{name}} 登录已停用", { name: item.name }))
    } catch (cause) {
      toast.error(errorMessage(cause), t("操作失败"))
    } finally {
      setToggling(false)
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(redirectUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error(t("复制失败，请手动选中复制"))
    }
  }

  function fillCurrentSite() {
    setRedirectUrl(`${window.location.origin}${item.callback_path}`)
  }

  return (
    <div className="space-y-5 rounded-2xl border bg-card p-5 shadow-2xs">
      <div>
        <div className="flex items-center gap-2">
          <ProviderIcon login provider={item.provider} />
          <h2 className="text-base font-semibold">{t("{{name}} 登录", { name: item.name })}</h2>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("配置 {{name}} OAuth，用于用户登录", { name: item.name })}
        </p>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium">{t("启用 {{name}} 登录", { name: item.name })}</div>
          <div className="text-xs text-muted-foreground">
            {t("在登录/注册页面显示 {{name}} 登录入口", { name: item.name })}
          </div>
        </div>
        <Switch
          checked={item.enabled}
          disabled={toggling}
          aria-label={t("启用 {{name}} 登录", { name: item.name })}
          onCheckedChange={(checked: boolean) => void handleToggle(checked)}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor={`oauth-client-id-${item.provider}`}>Client ID</Label>
        <Input
          id={`oauth-client-id-${item.provider}`}
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          placeholder={t("从 {{name}} 后台获取", { name: item.name })}
          className="font-mono text-xs"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor={`oauth-client-secret-${item.provider}`}>Client Secret</Label>
        <Input
          id={`oauth-client-secret-${item.provider}`}
          type="password"
          autoComplete="new-password"
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
          placeholder={item.has_secret ? "••••••••" : t("请填写")}
          className="font-mono text-xs"
        />
        <p className="text-[12px] text-muted-foreground">
          {item.has_secret
            ? t("密钥已配置{{value}}，留空以保留当前值。", { value: item.secret_hint ? t("（{{value}}）", { value: item.secret_hint }) : "" })
            : t("首次配置必须填写。")}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`oauth-redirect-${item.provider}`}>{t("回调地址（Redirect URL）")}</Label>
        <Input
          id={`oauth-redirect-${item.provider}`}
          value={redirectUrl}
          onChange={(e) => setRedirectUrl(e.target.value)}
          placeholder={t("https://你的域名{{callback_path}}", { callback_path: item.callback_path })}
          className="font-mono text-xs"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="xs" variant="outline" onClick={fillCurrentSite}>
            {t("使用当前站点生成")}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!redirectUrl}
            onClick={() => void handleCopy()}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            {t("复制")}
          </Button>
        </div>
        <p className="text-[12px] text-muted-foreground">
          {t("需与 {{name}} 后台配置的回调地址完全一致", { name: item.name })}
        </p>
      </div>

      <div className="flex items-center gap-3">
        <Button type="button" size="sm" disabled={saving} onClick={() => void handleSave()}>
          {saving && <Loader2Icon className="animate-spin" />}
          {t("保存")}
        </Button>
        {!configured && (
          <span className="text-[12px] text-muted-foreground">
            {t("填好 Client ID、密钥和回调地址后才能启用")}
          </span>
        )}
      </div>
    </div>
  )
}

export type { OAuthProviderKey }
