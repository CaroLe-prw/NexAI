import { AlertTriangleIcon, ArrowRightIcon, ImageIcon, Loader2Icon } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { CodeBlock } from "@/components/doc-content"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { useApiEndpoints } from "@/lib/api-endpoints"
import { t } from "@/lib/i18n"
import { keyListings, newestModels, preferredCodexModel } from "@/lib/key-models"
import {
  agySupports,
  USAGE_CLIENTS,
  USAGE_KINDS,
  usageSnippets,
  type UsageClient,
  type UsageKind,
  type UsageOs,
} from "@/lib/key-usage"
import type { MarketMerchant } from "@/lib/market"
import { GATEWAY_ORIGIN } from "@/lib/runtime-config"
import { cn } from "@/lib/utils"

import type { ApiKeyRecord } from "./api-keys-shared"
import { useRevealedKey } from "./use-revealed-key"

const DEFAULT_MODEL = "default"

const KIND_LABEL: Record<UsageKind, () => string> = {
  claude: () => "Claude",
  gpt: () => "GPT",
  gemini: () => "Gemini",
  image: () => t("生图"),
}

export function KeyUsageDialog({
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
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto">
        {target && <KeyUsageBody key={target.id} target={target} channels={channels} />}
      </DialogContent>
    </Dialog>
  )
}

function Tabs<T extends string>({
  label,
  value,
  items,
  onChange,
}: {
  label: string
  value: T
  items: { value: T; label: string; legacy?: boolean }[]
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex w-fit flex-wrap gap-1 rounded-lg bg-muted/60 p-1">
      {items.map((item) => (
        <button
          key={item.value}
          type="button"
          aria-pressed={item.value === value}
          onClick={() => onChange(item.value)}
          className={cn(
            "cursor-pointer rounded-md px-3 py-1 text-xs font-medium transition-colors",
            item.value === value
              ? "bg-card text-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {item.label}
          {item.legacy && <span className="ml-1 text-muted-foreground">{t("旧版")}</span>}
        </button>
      ))}
    </div>
  )
}

function KeyUsageBody({
  target,
  channels,
}: {
  target: ApiKeyRecord
  channels: MarketMerchant[]
}) {
  const configured = useApiEndpoints()
  const endpoints =
    configured && configured.length > 0
      ? configured
      : [{ name: t("默认地址"), url: GATEWAY_ORIGIN }]
  const { secret, error } = useRevealedKey(target.id)
  const [kind, setKind] = useState<UsageKind>("claude")
  const [client, setClient] = useState<UsageClient>("claude-code")
  const [os, setOs] = useState<UsageOs>(() =>
    navigator.userAgent.includes("Windows") ? "windows" : "unix",
  )
  const [endpointUrl, setEndpointUrl] = useState<string | null>(null)
  const [modelId, setModelId] = useState<string | null>(null)
  const [codexImages, setCodexImages] = useState(false)

  const { protocol, image = false, label, doc } = USAGE_CLIENTS[client]
  const listings = keyListings(channels, target, protocol, image)
  const available = newestModels(listings)
  const models = client === "agy" ? available.filter(agySupports) : available
  const ownDefault = client === "claude-code"
  const fallback = ownDefault
    ? null
    : client === "codex" || client === "opencode-gpt"
      ? (preferredCodexModel(models) ?? null)
      : (models[0] ?? null)
  const model = modelId && models.includes(modelId) ? modelId : fallback
  const origin = endpoints.find((item) => item.url === endpointUrl)?.url ?? endpoints[0].url
  const tiers = listings
    .filter((listing) => listing.base_model_id === model)
    .map((listing) => (listing.image_prices_micros ?? []).findIndex((price) => price !== null))
    .filter((tier) => tier >= 0)
  const codexCanDraw = keyListings(channels, target, "openai", true).some(
    (listing) => listing.base_model_id === "gpt-image-2",
  )

  function selectClient(next: UsageClient) {
    setClient(next)
    setModelId(null)
  }

  const snippets =
    secret !== null && models.length > 0
      ? usageSnippets(client, {
          origin,
          apiKey: secret,
          model,
          os,
          codexImages: codexImages && codexCanDraw,
          imageTier: tiers.length > 0 ? Math.min(...tiers) : 0,
        })
      : []

  return (
    <div className="space-y-4">
      <div className="space-y-1 pr-6">
        <DialogTitle>{t("使用密钥")}</DialogTitle>
        <DialogDescription>
          {t("选择用途和客户端，复制已填好密钥「{{name}}」的配置。", { name: target.name })}
        </DialogDescription>
      </div>

      <div role="group" aria-label={t("选择用途")} className="grid grid-cols-4 gap-2">
        {(Object.keys(USAGE_KINDS) as UsageKind[]).map((key) => {
          const { icon, clients } = USAGE_KINDS[key]
          return (
            <button
              key={key}
              type="button"
              aria-pressed={kind === key}
              onClick={() => {
                setKind(key)
                selectClient(clients[0])
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center gap-2 rounded-xl border px-2 py-3 text-xs font-medium transition-colors",
                kind === key
                  ? "border-primary bg-primary/10 text-primary"
                  : "bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {icon ? (
                <ProviderIcon provider={icon} className="size-5" />
              ) : (
                <ImageIcon className="size-5" />
              )}
              {KIND_LABEL[key]()}
            </button>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          label={t("选择客户端")}
          value={client}
          items={USAGE_KINDS[kind].clients.map((value) => ({ value, ...USAGE_CLIENTS[value] }))}
          onChange={selectClient}
        />
        <Tabs
          label={t("选择系统")}
          value={os}
          items={[
            { value: "unix", label: "macOS / Linux" },
            { value: "windows", label: "Windows" },
          ]}
          onChange={setOs}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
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
        {models.length > 0 && (
          <div className="space-y-1.5">
            <Label>{t("模型")}</Label>
            <Select value={model ?? DEFAULT_MODEL} onValueChange={setModelId}>
              <SelectTrigger aria-label={t("模型")} className="font-mono">
                <SelectValue>
                  {(value: string | null) =>
                    value === DEFAULT_MODEL
                      ? t("使用 {{app}} 自带的默认模型", { app: label })
                      : value
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {ownDefault && (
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
        )}
      </div>

      {client === "codex" && codexCanDraw && models.length > 0 && (
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border bg-muted/30 px-3 py-2.5">
          <span className="space-y-0.5 text-xs">
            <span className="block font-medium text-foreground">{t("在 Codex 里生图")}</span>
            <span className="block text-muted-foreground">
              {t("用 gpt-image-2 生成，按张计费。这是 Codex 未公开的用法，更新后可能失效。")}
            </span>
          </span>
          <Switch
            checked={codexImages}
            aria-label={t("在 Codex 里生图")}
            onCheckedChange={setCodexImages}
          />
        </label>
      )}

      {models.length === 0 && (
        <p className="rounded-xl border border-warning/30 bg-warning/10 px-3 py-2.5 text-xs text-foreground">
          {available.length > 0
            ? t("agy 只能使用它内置的模型，此密钥可用的 Gemini 模型都不在其中，请改用 OpenCode。")
            : t("此密钥当前没有可用于 {{app}} 的模型。请检查密钥的模型白名单和商户设置，或在模型广场查看。", { app: label })}
        </p>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
      {models.length > 0 && secret === null && !error && (
        <div className="flex justify-center py-8 text-muted-foreground">
          <Loader2Icon className="size-5 animate-spin" />
        </div>
      )}

      {snippets.length > 0 && (
        <>
          <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs leading-relaxed">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" />
            <span>
              {t("下面的内容包含完整密钥，不要发给别人或提交到代码仓库。")}
              {!image && t("已有同名配置文件时，请把内容合并进去，不要整个覆盖。")}
            </span>
          </div>
          {snippets.map((snippet) => (
            <div key={`${client}-${snippet.label}`} className="min-w-0 space-y-1.5">
              <p className="text-xs font-medium text-foreground">{snippet.title}</p>
              <CodeBlock language={snippet.label} code={snippet.code} />
            </div>
          ))}
          {client === "agy" && (
            <p className="text-xs text-muted-foreground">
              {t("需要 agy 1.1.13 或更高版本。环境变量只在当前终端生效，换一个终端要重新设置。")}
            </p>
          )}
          {client === "codex" && (
            <p className="text-xs text-muted-foreground">
              {t("需要 Codex 0.156 或更高版本。保存后重新启动 Codex。")}
            </p>
          )}
        </>
      )}

      <Link
        to={`/docs/${doc}`}
        target="_blank"
        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
      >
        {t("查看完整使用文档")}
        <ArrowRightIcon className="size-3" />
      </Link>
    </div>
  )
}
