import { KeyRoundIcon } from "lucide-react"
import { useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import {
  GATEWAY_VARIANTS,
  notifyPathFor,
  type GatewaySignType,
  type GatewayVariant,
  type PaymentGateway,
  type PaymentGatewayInput,
} from "@/lib/payment-gateways"
import { cn } from "@/lib/utils"

const SIGN_TYPES: { value: GatewaySignType; label: string; hint: string }[] = [
  { value: "md5", label: "V1 · MD5", hint: "pid + 商户密钥，submit.php 跳转支付" },
  { value: "rsa", label: "V2 · RSA", hint: "商户私钥签名、平台公钥验签，/api/pay/submit" },
]

const URL_PATTERN = /^https?:\/\/[^\s/?#]+[^\s?#]*$/i
const FULL_URL_PATTERN = /^https?:\/\/[^\s/?#@]+[^\s#]*$/i

function cleanBaseUrl(raw: string) {
  return raw.trim().replace(/\/+$/, "")
}

const TEXTAREA_CLASS =
  "min-h-24 w-full rounded-lg border bg-background px-3 py-2 font-mono text-[12px] leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"

export function PaymentGatewayFormDialog({
  open,
  onOpenChange,
  editing,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: PaymentGateway | null
  onSave: (input: PaymentGatewayInput, editing: PaymentGateway | null) => Promise<void>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg overflow-hidden p-0">
        <PaymentGatewayFormInner
          key={`${editing?.id ?? "new"}-${open}`}
          editing={editing}
          onClose={() => onOpenChange(false)}
          onSave={onSave}
        />
      </DialogContent>
    </Dialog>
  )
}

function PaymentGatewayFormInner({
  editing,
  onClose,
  onSave,
}: {
  editing: PaymentGateway | null
  onClose: () => void
  onSave: (input: PaymentGatewayInput, editing: PaymentGateway | null) => Promise<void>
}) {
  const isEditing = editing !== null
  const [name, setName] = useState(editing?.name ?? "")
  const [variant, setVariant] = useState<GatewayVariant>(editing?.variant ?? "epay")
  const [baseUrl, setBaseUrl] = useState(editing?.api_base_url ?? "")
  const [pid, setPid] = useState(editing?.pid ?? "")
  const [signType, setSignType] = useState<GatewaySignType>(editing?.sign_type ?? "md5")
  const [secret, setSecret] = useState("")
  const [publicKey, setPublicKey] = useState(editing?.platform_public_key ?? "")
  const [notifyUrl, setNotifyUrl] = useState(
    editing?.notify_url ?? `${window.location.origin}${notifyPathFor(editing?.variant ?? "epay")}`,
  )
  const [returnUrl, setReturnUrl] = useState(
    editing?.return_url ?? `${window.location.origin}/console/wallet`,
  )
  const [isActive, setIsActive] = useState(editing?.is_active ?? true)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const signTypeChanged = isEditing && editing.sign_type !== signType
  const secretRequired = !isEditing || signTypeChanged

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    const cleanName = name.trim()
    if (!cleanName || Array.from(cleanName).length > 40) {
      setError("请输入 1-40 字的网关名称。")
      return
    }
    const cleanUrl = cleanBaseUrl(baseUrl)
    if (!URL_PATTERN.test(cleanUrl)) {
      setError("接口地址需为 http(s) 根地址，如 https://pay.example.com，不含查询参数。")
      return
    }
    const cleanNotify = notifyUrl.trim()
    if (!FULL_URL_PATTERN.test(cleanNotify)) {
      setError(
        `异步通知地址需为公网可访问的完整 http(s) URL，如 https://api.example.com${notifyPathFor(variant)}。`,
      )
      return
    }
    const cleanReturn = returnUrl.trim()
    if (!FULL_URL_PATTERN.test(cleanReturn)) {
      setError("同步跳转地址需为完整的 http(s) URL，如 https://example.com/console/wallet。")
      return
    }
    const cleanPid = pid.trim()
    if (!cleanPid || cleanPid.length > 64 || /\s/.test(cleanPid)) {
      setError("商户 ID（pid）需为 1-64 位且不含空白。")
      return
    }
    const cleanSecret = secret.trim()
    if (secretRequired && !cleanSecret) {
      setError(signTypeChanged ? "切换签名方式后必须重新填写密钥。" : "请填写商户密钥。")
      return
    }
    if (signType === "md5" && cleanSecret && (cleanSecret.length < 8 || /\s/.test(cleanSecret))) {
      setError("MD5 商户密钥需为 8-128 位且不含空白。")
      return
    }
    if (
      signType === "hmac" &&
      cleanSecret &&
      (cleanSecret.length < 8 || cleanSecret.length > 256 || /\s/.test(cleanSecret))
    ) {
      setError("EPUSDT secret_key 需为 8-256 位且不含空白。")
      return
    }
    const cleanPublicKey = publicKey.trim()
    if (signType === "rsa" && !cleanPublicKey) {
      setError("V2 RSA 需填写平台公钥，用于验证支付回调签名。")
      return
    }

    setSubmitting(true)
    try {
      await onSave(
        {
          name: cleanName,
          variant,
          api_base_url: cleanUrl,
          pid: cleanPid,
          sign_type: signType,
          secret: cleanSecret || null,
          platform_public_key: signType === "rsa" ? cleanPublicKey : null,
          notify_url: cleanNotify,
          return_url: cleanReturn,
          is_active: isActive,
        },
        editing,
      )
    } catch (err) {
      setError(errorMessage(err, "保存失败，请重试"))
      setSubmitting(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex max-h-[88vh] flex-col">
      <div className="shrink-0 space-y-1 border-b px-6 py-4 pr-12">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary/12 text-primary">
            <KeyRoundIcon className="size-4" />
          </span>
          <DialogTitle>{isEditing ? `编辑支付网关 · ${editing.name}` : "新增易支付网关"}</DialogTitle>
        </div>
        <DialogDescription>
          密钥加密存储，保存后不再明文展示；充值方式选择该网关后，开发者即可通过易支付下单。
        </DialogDescription>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="gw-name">
              网关名称 <span className="text-destructive">*</span>
            </Label>
            <Input
              id="gw-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setError(null)
              }}
              placeholder="如 彩虹易支付主商户"
              className="text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="gw-pid">
              商户 ID（pid） <span className="text-destructive">*</span>
            </Label>
            <Input
              id="gw-pid"
              value={pid}
              onChange={(e) => {
                setPid(e.target.value)
                setError(null)
              }}
              placeholder="如 1001"
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>网关类型</Label>
          <div className="grid grid-cols-2 gap-1.5">
            {GATEWAY_VARIANTS.map((v) => (
              <button
                key={v.value}
                type="button"
                onClick={() => {
                  if (v.value === variant) return
                  const currentDefault = `${window.location.origin}${notifyPathFor(variant)}`
                  if (!notifyUrl.trim() || notifyUrl.trim() === currentDefault) {
                    setNotifyUrl(`${window.location.origin}${notifyPathFor(v.value)}`)
                  }
                  setVariant(v.value)
                  setSignType(v.value === "epusdt" ? "hmac" : "md5")
                  setError(null)
                }}
                className={cn(
                  "cursor-pointer rounded-lg border px-3 py-2 text-left transition-colors",
                  variant === v.value
                    ? "border-primary bg-primary/10 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                <div className="text-xs font-semibold">{v.label}</div>
                <div className="mt-0.5 text-[11px] opacity-80">{v.hint}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="gw-url">
            接口地址 <span className="text-destructive">*</span>
          </Label>
          <Input
            id="gw-url"
            value={baseUrl}
            onChange={(e) => {
              setBaseUrl(e.target.value)
              setError(null)
            }}
            placeholder={
              variant === "epusdt" ? "https://epusdt.example.com" : "https://pay.example.com"
            }
            className="font-mono text-xs"
          />
          {variant === "epusdt" && (
            <p className="text-[12px] text-muted-foreground">
              填写 EPUSDT 部署根地址。系统在服务端调用{" "}
              <code className="font-mono">/payments/gmpay/v1/order/create-transaction</code>{" "}
              下单，主动查单走 <code className="font-mono">/pay/check-status</code>。
            </p>
          )}
        </div>

        {variant === "epay" && (
        <div className="space-y-1.5">
          <Label>签名方式</Label>
          <div className="grid grid-cols-2 gap-1.5">
            {SIGN_TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => {
                  setSignType(t.value)
                  setError(null)
                }}
                className={cn(
                  "cursor-pointer rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                  signType === t.value
                    ? "border-primary bg-primary/10 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                <div className="font-mono text-xs font-semibold">{t.label}</div>
                <div className="mt-0.5 text-[11px] opacity-80">{t.hint}</div>
              </button>
            ))}
          </div>
        </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="gw-secret">
            {signType === "md5"
              ? "商户密钥（key）"
              : signType === "hmac"
                ? "API 密钥（secret_key）"
                : "商户私钥（PEM 或 base64）"}
            {secretRequired && <span className="text-destructive"> *</span>}
          </Label>
          {signType !== "rsa" ? (
            <Input
              id="gw-secret"
              type="password"
              autoComplete="new-password"
              value={secret}
              onChange={(e) => {
                setSecret(e.target.value)
                setError(null)
              }}
              placeholder={
                isEditing && !signTypeChanged
                  ? `留空则保留原密钥（${editing.secret_hint}）`
                  : signType === "hmac"
                    ? "EPUSDT 后台 API Keys 中该 PID 的 secret_key"
                    : "易支付后台的商户密钥"
              }
              className="font-mono text-xs"
            />
          ) : (
            <textarea
              id="gw-secret"
              value={secret}
              onChange={(e) => {
                setSecret(e.target.value)
                setError(null)
              }}
              placeholder={
                isEditing && !signTypeChanged
                  ? `留空则保留原私钥（${editing.secret_hint}）`
                  : "-----BEGIN PRIVATE KEY-----\n..."
              }
              spellCheck={false}
              className={TEXTAREA_CLASS}
            />
          )}
        </div>

        {signType === "rsa" && (
          <div className="space-y-1.5">
            <Label htmlFor="gw-public">
              平台公钥（PEM 或 base64） <span className="text-destructive">*</span>
            </Label>
            <textarea
              id="gw-public"
              value={publicKey}
              onChange={(e) => {
                setPublicKey(e.target.value)
                setError(null)
              }}
              placeholder="-----BEGIN PUBLIC KEY-----\n..."
              spellCheck={false}
              className={TEXTAREA_CLASS}
            />
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="gw-notify">
            异步通知地址 <span className="text-destructive">*</span>
          </Label>
          <Input
            id="gw-notify"
            value={notifyUrl}
            onChange={(e) => {
              setNotifyUrl(e.target.value)
              setError(null)
            }}
            placeholder={`https://api.example.com${notifyPathFor(variant)}`}
            className="font-mono text-xs"
          />
          <p className="text-[12px] text-muted-foreground">
            支付成功后网关服务器回调此地址入账，需公网可访问，路径为{" "}
            <code className="font-mono">{notifyPathFor(variant)}</code>
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="gw-return">
            同步跳转地址 <span className="text-destructive">*</span>
          </Label>
          <Input
            id="gw-return"
            value={returnUrl}
            onChange={(e) => {
              setReturnUrl(e.target.value)
              setError(null)
            }}
            placeholder="https://example.com/console/wallet"
            className="font-mono text-xs"
          />
          <p className="text-[12px] text-muted-foreground">
            用户付款完成后浏览器跳回此页面，系统会自动追加 <code className="font-mono">tab=orders&amp;order=订单号</code> 以查询支付结果
          </p>
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border bg-background px-3.5 py-2.5">
          <div>
            <div className="text-xs font-semibold text-foreground">启用该网关</div>
            <div className="text-[12px] text-muted-foreground">
              停用后关联的充值方式不能下单，已下单订单的回调仍会正常入账。
            </div>
          </div>
          <Switch checked={isActive} onCheckedChange={setIsActive} />
        </label>

        {error && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}
      </div>

      <div className="flex shrink-0 justify-end gap-2 border-t bg-muted/15 px-6 py-3.5">
        <Button type="button" size="sm" variant="outline" onClick={onClose}>
          取消
        </Button>
        <Button type="submit" size="sm" disabled={submitting}>
          {submitting ? "保存中…" : isEditing ? "保存修改" : "创建网关"}
        </Button>
      </div>
    </form>
  )
}
