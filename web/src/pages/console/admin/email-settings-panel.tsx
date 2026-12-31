import { Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import {
  getAdminEmailSettings,
  sendTestEmail,
  setEmailSettingsEnabled,
  updateEmailSettings,
  type EmailSettings,
  type EmailSettingsInput,
} from "@/lib/email"
import { type Language, LANGUAGES, localized } from "@/lib/i18n"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

const TLS_LABELS: Record<EmailSettingsInput["tls_mode"], string> = localized(() => ({
  tls: t("TLS / SSL（如 465）"),
  starttls: t("STARTTLS（如 587）"),
  none: t("不加密"),
}))

const EMPTY_INPUT: EmailSettingsInput = {
  host: "",
  port: 465,
  tls_mode: "tls",
  username: "",
  password: null,
  from_name: "",
  from_address: "",
  site_url: "",
  code_ttl_minutes: 10,
  reset_ttl_minutes: 30,
  code_subject: null,
  code_body: null,
  reset_subject: null,
  reset_body: null,
  code_subject_en: null,
  code_body_en: null,
  reset_subject_en: null,
  reset_body_en: null,
}

const TEMPLATE_KEYS = [
  "code_subject",
  "code_body",
  "reset_subject",
  "reset_body",
  "code_subject_en",
  "code_body_en",
  "reset_subject_en",
  "reset_body_en",
] as const

type TemplateKey = (typeof TEMPLATE_KEYS)[number]
type Templates = Record<TemplateKey, string>

function fillTemplates(value: (key: TemplateKey) => string): Templates {
  return Object.fromEntries(TEMPLATE_KEYS.map((key) => [key, value(key)])) as Templates
}

function shownTemplates(settings: EmailSettings): Templates {
  return fillTemplates((key) => settings[key] ?? settings.defaults?.[key] ?? "")
}

function toInput(settings: EmailSettings): EmailSettingsInput {
  return {
    host: settings.host ?? "",
    port: settings.port ?? 465,
    tls_mode: settings.tls_mode ?? "tls",
    username: settings.username ?? "",
    password: null,
    from_name: settings.from_name ?? "",
    from_address: settings.from_address ?? "",
    site_url: settings.site_url ?? "",
    code_ttl_minutes: settings.code_ttl_minutes ?? 10,
    reset_ttl_minutes: settings.reset_ttl_minutes ?? 30,
    code_subject: settings.code_subject,
    code_body: settings.code_body,
    reset_subject: settings.reset_subject,
    reset_body: settings.reset_body,
    code_subject_en: settings.code_subject_en ?? null,
    code_body_en: settings.code_body_en ?? null,
    reset_subject_en: settings.reset_subject_en ?? null,
    reset_body_en: settings.reset_body_en ?? null,
  }
}

export function EmailSettingsPanel() {
  const { toast } = useToast()
  const [settings, setSettings] = useState<EmailSettings | null>(null)
  const [form, setForm] = useState<EmailSettingsInput>(EMPTY_INPUT)
  const [password, setPassword] = useState("")
  const [templates, setTemplates] = useState<Templates>(() => fillTemplates(() => ""))
  const [templateLanguage, setTemplateLanguage] = useState<Language>("zh")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [testTo, setTestTo] = useState("")
  const [testing, setTesting] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    getAdminEmailSettings(controller.signal)
      .then((data) => {
        setSettings(data)
        setForm(toInput(data))
        setPassword("")
        setTemplates(shownTemplates(data))
        setError(null)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return
        setError(errorMessage(cause, t("邮件配置加载失败")))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [reloadToken])

  function patch<K extends keyof EmailSettingsInput>(key: K, value: EmailSettingsInput[K]) {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  async function handleSave() {
    if (saving) return
    setSaving(true)
    try {
      const saved = await updateEmailSettings({
        ...form,
        host: form.host.trim(),
        username: form.username.trim(),
        from_name: form.from_name?.trim() || null,
        from_address: form.from_address.trim(),
        site_url: form.site_url.trim(),
        ...Object.fromEntries(TEMPLATE_KEYS.map((key) => [key, templateInput(key)])),
        password: password.trim() || null,
      })
      setSettings(saved)
      setForm(toInput(saved))
      setPassword("")
      setTemplates(shownTemplates(saved))
      toast.success(t("邮件配置已保存"), t("已保存"))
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
      const saved = await setEmailSettingsEnabled(checked)
      setSettings(saved)
      setForm(toInput(saved))
      toast.success(checked ? t("邮件服务已启用，注册与找回密码已开放") : t("邮件服务已停用"))
    } catch (cause) {
      toast.error(errorMessage(cause), t("操作失败"))
    } finally {
      setToggling(false)
    }
  }

  async function handleTest() {
    if (testing) return
    const to = testTo.trim()
    if (!to) {
      toast.error(t("请输入测试收件邮箱"), t("无法发送"))
      return
    }
    setTesting(true)
    try {
      await sendTestEmail(to)
      toast.success(t("测试邮件已发送至 {{to}}", { to }), t("发送成功"))
    } catch (cause) {
      toast.error(errorMessage(cause, t("测试邮件发送失败")), t("发送失败"))
    } finally {
      setTesting(false)
    }
  }

  function fillCurrentSite() {
    patch("site_url", window.location.origin)
  }

  function templateInput(key: TemplateKey): string | null {
    const text = templates[key].trim()
    return text && text !== settings?.defaults?.[key] ? text : null
  }

  function restoreTemplates() {
    setTemplates((prev) =>
      fillTemplates((key) =>
        key.endsWith("_en") === (templateLanguage === "en")
          ? (settings?.defaults?.[key] ?? "")
          : prev[key],
      ),
    )
  }

  const templateKey = (base: "code_subject" | "code_body" | "reset_subject" | "reset_body") =>
    templateLanguage === "en" ? (`${base}_en` as const) : base

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-xs text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" />
        {t("正在加载邮件配置…")}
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

  const configured =
    settings?.host !== null &&
    settings?.port !== null &&
    settings?.username !== null &&
    settings?.has_password &&
    settings?.from_address !== null &&
    settings?.site_url !== null

  return (
    <div className="space-y-5">
      <div className="space-y-5 rounded-2xl border bg-card p-5 shadow-2xs">
        <div>
          <h2 className="text-base font-semibold">{t("邮件服务（SMTP）")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("启用后开放邮箱验证码注册与忘记密码；停用后注册暂不开放")}
          </p>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium">{t("启用邮件服务")}</div>
            <div className="text-xs text-muted-foreground">{t("开启即同时开启忘记密码")}</div>
          </div>
          <Switch
            checked={settings?.enabled ?? false}
            disabled={toggling}
            aria-label={t("启用邮件服务")}
            onCheckedChange={(checked: boolean) => void handleToggle(checked)}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="mail-host">{t("SMTP 服务器")}</Label>
            <Input
              id="mail-host"
              value={form.host}
              onChange={(e) => patch("host", e.target.value)}
              placeholder="smtp.qq.com"
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-port">{t("端口")}</Label>
            <Input
              id="mail-port"
              type="number"
              value={String(form.port)}
              onChange={(e) => patch("port", Number(e.target.value) || 0)}
              placeholder="465"
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-tls">{t("加密方式")}</Label>
            <Select
              value={form.tls_mode}
              onValueChange={(next) => {
                if (next) patch("tls_mode", next)
              }}
            >
              <SelectTrigger id="mail-tls">
                <SelectValue>
                  {(mode: EmailSettingsInput["tls_mode"] | null) => TLS_LABELS[mode ?? "tls"]}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(TLS_LABELS) as EmailSettingsInput["tls_mode"][]).map((mode) => (
                  <SelectItem key={mode} value={mode}>
                    {TLS_LABELS[mode]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-username">{t("SMTP 用户名")}</Label>
            <Input
              id="mail-username"
              value={form.username}
              onChange={(e) => patch("username", e.target.value)}
              placeholder={t("登录账号（通常为邮箱）")}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="mail-password">{t("SMTP 密码 / 授权码")}</Label>
            <Input
              id="mail-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={settings?.has_password ? "••••••••" : t("请填写")}
              className="font-mono text-xs"
            />
            <p className="text-[12px] text-muted-foreground">
              {settings?.has_password
                ? t("密码已配置{{value}}，留空以保留当前值。", { value: settings.password_hint ? t("（{{value}}）", { value: settings.password_hint }) : "" })
                : t("首次配置必须填写。")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-from-address">{t("发件人邮箱")}</Label>
            <Input
              id="mail-from-address"
              value={form.from_address}
              onChange={(e) => patch("from_address", e.target.value)}
              placeholder="noreply@example.com"
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-from-name">{t("发件人名称")}</Label>
            <Input
              id="mail-from-name"
              value={form.from_name ?? ""}
              onChange={(e) => patch("from_name", e.target.value)}
              placeholder="GoLLM"
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="mail-site-url">{t("站点地址")}</Label>
            <div className="flex gap-2">
              <Input
                id="mail-site-url"
                value={form.site_url}
                onChange={(e) => patch("site_url", e.target.value)}
                placeholder="https://your-domain.com"
                className="font-mono text-xs"
              />
              <Button type="button" size="xs" variant="outline" onClick={fillCurrentSite}>
                {t("使用当前站点")}
              </Button>
            </div>
            <p className="text-[12px] text-muted-foreground">
              {t("用于拼接重置密码链接：站点地址 + /reset-password?token=...")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-code-ttl">{t("注册验证码有效期（分钟）")}</Label>
            <Input
              id="mail-code-ttl"
              type="number"
              value={String(form.code_ttl_minutes)}
              onChange={(e) => patch("code_ttl_minutes", Number(e.target.value) || 0)}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-reset-ttl">{t("重置链接有效期（分钟）")}</Label>
            <Input
              id="mail-reset-ttl"
              type="number"
              value={String(form.reset_ttl_minutes)}
              onChange={(e) => patch("reset_ttl_minutes", Number(e.target.value) || 0)}
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" disabled={saving} onClick={() => void handleSave()}>
            {saving && <Loader2Icon className="animate-spin" />}
            {t("保存")}
          </Button>
          {!configured && (
            <span className="text-[12px] text-muted-foreground">
              {t("填好 SMTP 与发件配置后才能启用")}
            </span>
          )}
        </div>
      </div>


      <div className="space-y-5 rounded-2xl border bg-card p-5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">{t("邮件模板")}</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("按用户的语言发送对应模板。正文为 HTML，留空则使用默认模板；保存时与 SMTP 配置一起提交")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
              {LANGUAGES.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={templateLanguage === key}
                  onClick={() => setTemplateLanguage(key)}
                  className={cn(
                    "cursor-pointer rounded-lg px-2.5 py-1 font-medium transition-colors",
                    templateLanguage === key
                      ? "bg-card text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <Button type="button" size="xs" variant="outline" onClick={restoreTemplates}>
              {t("恢复默认模板")}
            </Button>
          </div>
        </div>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="mail-code-subject">{t("注册验证码 · 邮件标题")}</Label>
            <Input
              id="mail-code-subject"
              value={templates[templateKey("code_subject")]}
              onChange={(e) => {
                const text = e.target.value
                setTemplates((prev) => ({ ...prev, [templateKey("code_subject")]: text }))
              }}
              placeholder={settings?.defaults?.[templateKey("code_subject")] ?? ""}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-code-body">{t("注册验证码 · 邮件正文（HTML）")}</Label>
            <textarea
              id="mail-code-body"
              rows={5}
              value={templates[templateKey("code_body")]}
              onChange={(e) => {
                const text = e.target.value
                setTemplates((prev) => ({ ...prev, [templateKey("code_body")]: text }))
              }}
              placeholder={settings?.defaults?.[templateKey("code_body")] ?? ""}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
            <p className="text-[12px] text-muted-foreground">
              {t("可用变量：{{site}} 站点 / 发件人名称、{{code}} 验证码、{{minutes}} 有效期分钟数", { site: "{{site_name}}", code: "{{code}}", minutes: "{{minutes}}" })}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-reset-subject">{t("重置密码 · 邮件标题")}</Label>
            <Input
              id="mail-reset-subject"
              value={templates[templateKey("reset_subject")]}
              onChange={(e) => {
                const text = e.target.value
                setTemplates((prev) => ({ ...prev, [templateKey("reset_subject")]: text }))
              }}
              placeholder={settings?.defaults?.[templateKey("reset_subject")] ?? ""}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="mail-reset-body">{t("重置密码 · 邮件正文（HTML）")}</Label>
            <textarea
              id="mail-reset-body"
              rows={5}
              value={templates[templateKey("reset_body")]}
              onChange={(e) => {
                const text = e.target.value
                setTemplates((prev) => ({ ...prev, [templateKey("reset_body")]: text }))
              }}
              placeholder={settings?.defaults?.[templateKey("reset_body")] ?? ""}
              className="w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
            <p className="text-[12px] text-muted-foreground">
              {t("可用变量：{{site}} 站点 / 发件人名称、{{link}} 重置链接、{{minutes}} 有效期分钟数", { site: "{{site_name}}", link: "{{reset_link}}", minutes: "{{minutes}}" })}
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-3 rounded-2xl border bg-card p-5 shadow-2xs">
        <div>
          <h2 className="text-base font-semibold">{t("发送测试邮件")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("使用已保存的配置（需先填好并保存）向外发送一封测试邮件")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            placeholder={t("收件邮箱")}
            className="max-w-xs font-mono text-xs"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={testing || !configured}
            onClick={() => void handleTest()}
          >
            {testing && <Loader2Icon className="animate-spin" />}
            {t("发送测试")}
          </Button>
        </div>
      </div>
    </div>
  )
}
