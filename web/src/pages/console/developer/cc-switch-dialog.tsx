import { AlertTriangleIcon, ExternalLinkIcon, Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { errorMessage } from "@/lib/api"
import { useApiEndpoints } from "@/lib/api-endpoints"
import { revealApiKey } from "@/lib/api-keys"
import {
  CC_SWITCH_APPS,
  CC_SWITCH_URL,
  ccSwitchLink,
  preferredCodexModel,
  type CcSwitchApp,
} from "@/lib/cc-switch"
import { t } from "@/lib/i18n"
import type { MarketMerchant } from "@/lib/market"
import { GATEWAY_ORIGIN } from "@/lib/runtime-config"
import { cn } from "@/lib/utils"

import type { ApiKeyRecord } from "./api-keys-shared"

const DEFAULT_MODEL = "default"

const APP_ICON: Record<CcSwitchApp, string> = {
  claude: "Claude",
  codex: "OpenAI",
  gemini: "Gemini",
}

export function CcSwitchDialog({
  target,
  channels,
  onClose,
}: {
  target: ApiKeyRecord | null
  channels: MarketMerchant[]
  onClose: () => void
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        {target && (
          <CcSwitchBody key={target.id} target={target} channels={channels} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function CcSwitchBody({
  target,
  channels,
  onClose,
}: {
  target: ApiKeyRecord
  channels: MarketMerchant[]
  onClose: () => void
}) {
  const configured = useApiEndpoints()
  const endpoints =
    configured && configured.length > 0
      ? configured
      : [{ name: t("默认地址"), url: GATEWAY_ORIGIN }]
  const [app, setApp] = useState<CcSwitchApp>("claude")
  const [endpointUrl, setEndpointUrl] = useState<string | null>(null)
  const [modelId, setModelId] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    revealApiKey(target.id)
      .then((plaintext) => {
        if (active) setSecret(plaintext)
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause))
      })
    return () => {
      active = false
    }
  }, [target.id])

  const { protocol, modelRequired, label } = CC_SWITCH_APPS[app]
  const allowed = target.allowed_models?.length ? new Set(target.allowed_models) : null
  const models = [
    ...new Set(
      channels
        .flatMap((channel) => channel.listings)
        .filter((l) => l.protocol === protocol && !l.is_image)
        .map((l) => l.base_model_id)
        .filter((id) => !allowed || allowed.has(id)),
    ),
  ].sort()
  const origin = endpoints.find((item) => item.url === endpointUrl)?.url ?? endpoints[0].url
  const fallback = modelRequired ? preferredCodexModel(models) : null
  const model = modelId && models.includes(modelId) ? modelId : fallback
  const ready = secret !== null && (!modelRequired || Boolean(model))

  return (
    <div className="space-y-4">
      <div className="space-y-1 pr-6">
        <DialogTitle>{t("导入 CC Switch")}</DialogTitle>
        <DialogDescription>
          {t("把密钥「{{name}}」的地址、密钥和余额查询一起填入 CC Switch。", { name: target.name })}
        </DialogDescription>
      </div>

      <div role="group" aria-label={t("选择应用")} className="grid grid-cols-3 gap-2">
        {(Object.keys(CC_SWITCH_APPS) as CcSwitchApp[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={app === key}
            onClick={() => setApp(key)}
            className={cn(
              "flex cursor-pointer flex-col items-center gap-2 rounded-xl border px-2 py-3 text-xs font-medium transition-colors",
              app === key
                ? "border-primary bg-primary/10 text-primary"
                : "bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            <ProviderIcon provider={APP_ICON[key]} className="size-5" />
            {CC_SWITCH_APPS[key].label}
          </button>
        ))}
      </div>

      {endpoints.length > 1 && (
        <div className="space-y-1.5">
          <Label>{t("API 端点")}</Label>
          <Select value={origin} onValueChange={setEndpointUrl}>
            <SelectTrigger aria-label={t("API 端点")}>
              <SelectValue>
                {(value: string | null) =>
                  endpoints.find((item) => item.url === value)?.name ?? value
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {endpoints.map((item) => (
                <SelectItem key={item.url} value={item.url}>
                  <span>{item.name}</span>
                  <span className="font-mono text-muted-foreground">{item.url}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {models.length > 0 ? (
        <div className="space-y-1.5">
          <Label>{t("默认模型")}</Label>
          <Select value={model ?? DEFAULT_MODEL} onValueChange={setModelId}>
            <SelectTrigger aria-label={t("默认模型")} className="font-mono">
              <SelectValue>
                {(value: string | null) =>
                  value === DEFAULT_MODEL ? t("使用 {{app}} 自带的默认模型", { app: label }) : value
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {!modelRequired && (
                <SelectItem value={DEFAULT_MODEL}>
                  {t("使用 {{app}} 自带的默认模型", { app: label })}
                </SelectItem>
              )}
              {models.map((id) => (
                <SelectItem key={id} value={id} className="font-mono">
                  {id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <p className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2.5 text-xs text-foreground">
          {t("当前没有此密钥可用的 {{app}} 模型，导入后可能无法调用。", { app: label })}
        </p>
      )}

      {!target.allow_balance_query && (
        <p className="rounded-xl border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground">
          {t("此密钥已关闭余额查询，导入后不显示余额。需要的话，先在密钥设置里打开。")}
        </p>
      )}

      <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs leading-relaxed">
        <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" />
        <span>{t("导入链接包含完整密钥，只会在本机打开 CC Switch，请不要复制给别人。")}</span>
      </div>

      {error && <p className="text-xs text-destructive">{error}</p>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <a
          href={CC_SWITCH_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          {t("还没安装？下载 CC Switch")}
          <ExternalLinkIcon className="size-3" />
        </a>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            {t("关闭")}
          </Button>
          {ready && secret ? (
            <a
              href={ccSwitchLink({
                app,
                name: `GoLLM - ${target.name}`,
                origin,
                apiKey: secret,
                model: model ?? null,
                withBalance: target.allow_balance_query,
              })}
              className="inline-flex h-9 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/85"
            >
              {t("打开 CC Switch 导入")}
            </a>
          ) : (
            <Button disabled>
              {secret === null && !error && <Loader2Icon className="animate-spin" />}
              {t("打开 CC Switch 导入")}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
