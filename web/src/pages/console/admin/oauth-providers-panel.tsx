import { CheckIcon, CopyIcon, Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import {
  listAdminOAuthProviders,
  setOAuthProviderEnabled,
  updateOAuthProvider,
  type AdminOAuthProvider,
  type OAuthProviderKey,
} from "@/lib/oauth"
import { useToast } from "@/providers/toast-context"

function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-4">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
    </svg>
  )
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
      />
    </svg>
  )
}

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
        setError(errorMessage(cause, "第三方登录配置加载失败"))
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
        正在加载第三方登录配置…
      </div>
    )
  }
  if (error) {
    return (
      <div className="rounded-2xl border bg-card p-10 text-center">
        <div className="text-sm font-semibold text-destructive">{error}</div>
        <Button size="xs" variant="outline" className="mt-3" onClick={() => setReloadToken((n) => n + 1)}>
          重试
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
        密钥加密保存，保存后不再明文展示。未启用或未填写 Client ID 的方式不会出现在登录页。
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
      toast.success(`${item.name} 配置已保存`, "已保存")
    } catch (cause) {
      toast.error(errorMessage(cause), "保存失败")
    } finally {
      setSaving(false)
    }
  }

  async function handleToggle(checked: boolean) {
    if (toggling) return
    setToggling(true)
    try {
      onChange(await setOAuthProviderEnabled(item.provider, checked))
      toast.success(checked ? `${item.name} 登录已启用` : `${item.name} 登录已停用`)
    } catch (cause) {
      toast.error(errorMessage(cause), "操作失败")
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
      toast.error("复制失败，请手动选中复制")
    }
  }

  function fillCurrentSite() {
    setRedirectUrl(`${window.location.origin}${item.callback_path}`)
  }

  return (
    <div className="space-y-5 rounded-2xl border bg-card p-5 shadow-2xs">
      <div>
        <div className="flex items-center gap-2">
          {item.provider === "github" ? <GitHubIcon /> : <GoogleIcon />}
          <h2 className="text-base font-semibold">{item.name} 登录</h2>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          配置 {item.name} OAuth，用于用户登录
        </p>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium">启用 {item.name} 登录</div>
          <div className="text-xs text-muted-foreground">
            在登录/注册页面显示 {item.name} 登录入口
          </div>
        </div>
        <Switch
          checked={item.enabled}
          disabled={toggling}
          aria-label={`启用 ${item.name} 登录`}
          onCheckedChange={(checked: boolean) => void handleToggle(checked)}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor={`oauth-client-id-${item.provider}`}>Client ID</Label>
        <Input
          id={`oauth-client-id-${item.provider}`}
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          placeholder="从 GitHub 或 Google 后台获取"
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
          placeholder={item.has_secret ? "••••••••" : "请填写"}
          className="font-mono text-xs"
        />
        <p className="text-[12px] text-muted-foreground">
          {item.has_secret
            ? `密钥已配置${item.secret_hint ? `（${item.secret_hint}）` : ""}，留空以保留当前值。`
            : "首次配置必须填写。"}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`oauth-redirect-${item.provider}`}>回调地址（Redirect URL）</Label>
        <Input
          id={`oauth-redirect-${item.provider}`}
          value={redirectUrl}
          onChange={(e) => setRedirectUrl(e.target.value)}
          placeholder={`https://你的域名${item.callback_path}`}
          className="font-mono text-xs"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="xs" variant="outline" onClick={fillCurrentSite}>
            使用当前站点生成
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!redirectUrl}
            onClick={() => void handleCopy()}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            复制
          </Button>
        </div>
        <p className="text-[12px] text-muted-foreground">
          需与 {item.name} 后台配置的回调地址完全一致
        </p>
      </div>

      <div className="flex items-center gap-3">
        <Button type="button" size="sm" disabled={saving} onClick={() => void handleSave()}>
          {saving && <Loader2Icon className="animate-spin" />}
          保存
        </Button>
        {!configured && (
          <span className="text-[12px] text-muted-foreground">
            填好 Client ID、密钥和回调地址后才能启用
          </span>
        )}
      </div>
    </div>
  )
}

export type { OAuthProviderKey }
