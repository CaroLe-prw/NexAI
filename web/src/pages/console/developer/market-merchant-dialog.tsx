import {
  CheckIcon,
  Loader2Icon,
  CopyIcon,
  GaugeIcon,
  KeyRoundIcon,
  TerminalIcon,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { localized, t } from "@/lib/i18n"
import { localizeReason } from "@/lib/quality-reasons"
import { PROTOCOL_META } from "@/lib/channels"
import {
  formatDurationMs,
  formatMultiplierFromBps,
  formatTokens,
  formatUnitPrice,
} from "@/lib/format"
import { errorMessage } from "@/lib/api"
import { imagePricesText } from "@/lib/image-prices"
import { GATEWAY_ORIGIN } from "@/lib/runtime-config"
import {
  merchantCode,
  merchantMultiplierRange,
  effectivePriceMicros,
  listQualityProbes,
  MODEL_SOURCE_LABEL,
  QUALITY_KIND_LABEL,
  svgDataUrl,
  type MarketHealth,
  type MarketMerchant,
  type MarketQualityKind,
  type QualityProbe,
  MODEL_AVAILABILITY_LABEL,
} from "@/lib/market"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { FingerprintSection } from "./fingerprint-status"
import { ImagePriceChangeBadge, MultiplierChangeBadge } from "../multiplier-change-badge"
import { LongContextBadge } from "./long-context-badge"
import { TimePriceBadge } from "./time-price-badge"
import { GATEWAY_BASE_URL } from "./api-keys-shared"
import { useMarketGuest } from "./market-guest"

const HEALTH_META: Record<
  MarketHealth,
  { label: string; variant: "success" | "warning" | "destructive" | "secondary" }
> = localized(() => ({
  healthy: { label: t("正常"), variant: "success" },
  fluctuating: { label: t("偶发波动"), variant: "warning" },
  degraded: { label: t("需要关注"), variant: "destructive" },
  unknown: { label: t("暂无数据"), variant: "secondary" },
}))

function nullableAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a - b
}

export function MarketMerchantDialog({
  open,
  onOpenChange,
  merchant,
  initialModelFilter,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  merchant: MarketMerchant | null
  initialModelFilter?: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
        {open && merchant && (
          <MarketMerchantDialogBody
            key={`${merchant.id}-${initialModelFilter ?? ""}`}
            merchant={merchant}
            initialModelFilter={initialModelFilter}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function MarketMerchantDialogBody({
  merchant,
  initialModelFilter,
  onClose,
}: {
  merchant: MarketMerchant
  initialModelFilter?: string
  onClose: () => void
}) {
  const { toast } = useToast()
  const requireLogin = useMarketGuest()
  const sortedListings = useMemo(
    () =>
      [...merchant.listings].sort(
        (a, b) =>
          a.multiplier_bps - b.multiplier_bps || nullableAsc(a.avg_ttft_ms, b.avg_ttft_ms),
      ),
    [merchant.listings],
  )

  const defaultModelId =
    (initialModelFilter &&
      initialModelFilter !== "all" &&
      sortedListings.some((l) => l.base_model_id === initialModelFilter) &&
      initialModelFilter) ||
    sortedListings[0]?.base_model_id ||
    ""

  const [selectedModelId, setSelectedModelId] = useState(defaultModelId)
  const [snippetMode, setSnippetMode] = useState<"curl" | "python">("curl")
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const healthMeta = HEALTH_META[merchant.health]
  const tokenListings = sortedListings.filter((listing) => !listing.is_image)
  const selectedListing = sortedListings.find((l) => l.base_model_id === selectedModelId)
  const slug = merchant.slug ?? ""
  const prefixedTarget = slug ? `${slug}/${selectedModelId}` : selectedModelId

  const snippet = selectedListing?.is_image
    ? imageSnippet(prefixedTarget, selectedListing.protocol === "gemini", snippetMode)
    : snippetMode === "curl"
      ? `curl ${GATEWAY_BASE_URL}/chat/completions \\
  -H "Authorization: Bearer sk-YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${prefixedTarget}",
    "messages": [{"role": "user", "content": "Hello GoLLM"}]
  }'`
      : `from openai import OpenAI

client = OpenAI(
    base_url="${GATEWAY_BASE_URL}",
    api_key="sk-YOUR_API_KEY",
)

resp = client.chat.completions.create(
    model="${prefixedTarget}",
    messages=[{"role": "user", "content": "Hello GoLLM"}],
)`

  async function copyText(text: string, key: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(key)
      toast.success(t("已复制 {{label}}：{{text}}", { label, text }))
      window.setTimeout(() => setCopiedId(null), 1600)
    } catch {
      toast.error(t("复制失败，请手动复制"))
    }
  }

  return (
    <>
      {/* 头部 */}
      <div className="shrink-0 border-b px-6 py-4 pr-12">
        <div className="flex flex-wrap items-center gap-2">
          <ProviderIcon provider={merchant.primary_vendor} className="size-6 shrink-0" />
          <DialogTitle className="font-mono">{merchantCode(merchant)}</DialogTitle>
          <Badge variant="default">{merchant.channel_label}</Badge>
          <Badge variant={healthMeta.variant}>{healthMeta.label}</Badge>
          {merchant.multiplier_change && (
            <MultiplierChangeBadge
              fromBps={merchantMultiplierRange(merchant).minBps}
              toBps={merchant.multiplier_change.to_bps}
              effectiveAtMs={merchant.multiplier_change.effective_at_ms}
            />
          )}
        </div>
        <DialogDescription className="mt-1.5">
          {merchant.description || t("该渠道暂未填写描述")}
        </DialogDescription>

        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <MiniStat
            label={merchant.request_based ? t("请求成功率") : t("探测成功率")}
            value={
              merchant.success_rate_pct === null ? "—" : `${merchant.success_rate_pct.toFixed(2)}%`
            }
          />
          <MiniStat
            label={t("缓存命中率")}
            value={merchant.cache_hit_pct === null ? "—" : `${merchant.cache_hit_pct.toFixed(1)}%`}
            highlight
          />
          <MiniStat
            label={t("平均首字 (TTFT)")}
            value={formatDurationMs(merchant.avg_ttft_ms)}
          />
          <MiniStat
            label={t("输出速度 (TPS)")}
            value={merchant.tps === null ? "—" : `${merchant.tps.toFixed(1)} tok/s`}
          />
        </div>
      </div>

      {/* 主体 */}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        <section className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-foreground">
              {t("该商户在售模型与实时价格（{{count}} 个）", { count: sortedListings.length })}
            </h3>
            {slug && (
              <span className="text-[12px] text-muted-foreground">
                {t("使用")}{" "}<code className="font-mono">{t("{{slug}}/模型ID", { slug })}</code>{" "}{t("即可锁定路由到此商户")}
              </span>
            )}
          </div>

          <div className="space-y-2">
            {sortedListings.map((listing) => {
              const prefixed = slug ? `${slug}/${listing.base_model_id}` : listing.base_model_id
              const effectiveIn = effectivePriceMicros(
                listing.input_price_micros,
                listing.multiplier_bps,
                listing.time_input_bps,
              )
              const effectiveOut = effectivePriceMicros(
                listing.output_price_micros,
                listing.multiplier_bps,
                listing.time_output_bps,
              )
              const isSelected = selectedModelId === listing.base_model_id

              return (
                <div
                  key={listing.id}
                  onClick={() => setSelectedModelId(listing.base_model_id)}
                  className={cn(
                    "flex cursor-pointer flex-col gap-3 rounded-xl border bg-card p-3.5 transition-colors lg:flex-row lg:items-center lg:justify-between",
                    isSelected ? "border-primary/60 bg-primary/5" : "hover:border-border/90",
                  )}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <ProviderIcon
                        provider={listing.tier_vendor ?? listing.vendor}
                        className="size-4 shrink-0"
                      />
                      <span className="text-xs font-bold text-foreground">
                        {listing.base_model_name}
                      </span>
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-muted-foreground">
                        {listing.base_model_id}
                      </code>
                      {listing.available !== null && (
                        <Badge
                          variant={listing.available ? "success" : "destructive"}
                          title={MODEL_AVAILABILITY_LABEL[String(listing.available)]}
                          className="text-[11px]"
                        >
                          {listing.available ? t("可用") : t("不可用")}
                        </Badge>
                      )}
                      {listing.tier_name && (
                        <Badge variant="outline" className="font-mono text-[11px]">
                          {listing.tier_vendor ? `${listing.tier_vendor} · ` : ""}
                          {listing.tier_name}
                        </Badge>
                      )}
                      <Badge variant="secondary" className="font-mono text-[11px]">
                        {PROTOCOL_META[listing.protocol].label}
                      </Badge>
                      {listing.image_price_change && (
                        <ImagePriceChangeBadge
                          model={listing.base_model_id}
                          from={listing.image_prices_micros}
                          to={listing.image_price_change.to_prices_micros}
                          effectiveAtMs={listing.image_price_change.effective_at_ms}
                        />
                      )}
                      <TimePriceBadge listings={[listing]} />
                      <LongContextBadge listings={[listing]} />
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <GaugeIcon className="size-3" />
                        TTFT {formatDurationMs(listing.avg_ttft_ms)}
                      </span>
                      {listing.context_length !== null && (
                        <span>{t("上下文 {{tokens}}", { tokens: formatTokens(listing.context_length) })}</span>
                      )}
                      <span>
                        {listing.rpm_limit
                          ? `${listing.rpm_limit.toLocaleString("en-US")} RPM`
                          : t("不限 RPM")}
                      </span>
                      {!requireLogin && (
                        <span>{t("今日 {{total}} 次", { total: listing.today_requests.toLocaleString("en-US") })}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 lg:justify-end">
                    <div className="text-left lg:text-right">
                      <div className="flex items-center gap-2 lg:justify-end">
                        {!listing.is_image && (
                          <Badge variant="success" className="font-mono">
                            {formatMultiplierFromBps(listing.multiplier_bps)}
                          </Badge>
                        )}
                        <span className="font-mono text-xs font-semibold text-foreground">
                          {listing.image_prices_micros
                            ? imagePricesText(listing.image_prices_micros)
                            : `${formatUnitPrice(effectiveIn)} / ${formatUnitPrice(effectiveOut)}`}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {listing.is_image ? t("实付（每张图片）") : t("实付输入 / 输出（每 1M Tokens）")}
                      </div>
                    </div>

                    {!requireLogin && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelectedModelId(listing.base_model_id)
                          void copyText(prefixed, listing.id, t("指定商户调用名"))
                        }}
                      >
                        {copiedId === listing.id ? (
                          <CheckIcon className="text-success" />
                        ) : (
                          <CopyIcon />
                        )}
                        {copiedId === listing.id ? t("已复制") : t("复制 slug/model")}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {tokenListings.length > 0 && (
          <FingerprintSection listings={tokenListings} formatTime={formatProbeTime} />
        )}

        {!requireLogin && (
          <>
            {merchant.quality_kinds.length > 0 && (
              <QualitySection key={merchant.id} channelId={merchant.id} kinds={merchant.quality_kinds} />
            )}

            {/* 快速调用示例 */}
            <section className="space-y-2.5 rounded-2xl border bg-background p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <TerminalIcon className="size-3.5 text-primary" />
                  <span>{t("锁定此商户调用示例")}</span>
                  <code className="rounded border bg-muted/50 px-1.5 py-0.5 font-mono text-[12px] text-primary">
                    {prefixedTarget}
                  </code>
                </div>

                <div className="flex items-center gap-1">
                  {(
                    [
                      ["curl", "cURL"],
                      ["python", selectedListing?.is_image ? "Python" : "OpenAI Python"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setSnippetMode(mode)}
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-[12px] font-medium transition-colors",
                        snippetMode === mode
                          ? "border-primary bg-primary/10 text-primary"
                          : "bg-card text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="relative">
                <pre className="overflow-x-auto rounded-xl border bg-muted/35 p-3 font-mono text-[12px] leading-relaxed text-foreground">
                  <code>{snippet}</code>
                </pre>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="absolute top-2 right-2 bg-card"
                  onClick={() => void copyText(snippet, "snippet", t("调用示例"))}
                >
                  {copiedId === "snippet" ? <CheckIcon /> : <CopyIcon />}
                  {copiedId === "snippet" ? t("已复制") : t("复制")}
                </Button>
              </div>
            </section>
          </>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t bg-muted/15 px-6 py-3">
        <span className="text-[12px] text-muted-foreground">
          {requireLogin ? t("登录后可以查看检测详情和调用示例") : t("点击任意模型行即可切换下方代码片段的调用目标")}
        </span>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={onClose}>
            {t("关闭")}
          </Button>
          {requireLogin ? (
            <Button
              onClick={() => {
                onClose()
                requireLogin(merchant.id)
              }}
            >
              <KeyRoundIcon />
              {t("登录后使用此商户")}
            </Button>
          ) : (
            <Link
              to={`/console/keys?merchant=${encodeURIComponent(merchant.id)}`}
              onClick={onClose}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/85"
            >
              <KeyRoundIcon className="size-3.5" />
              {t("用此商户创建密钥")}
            </Link>
          )}
        </div>
      </div>
    </>
  )
}

function imageSnippet(model: string, gemini: boolean, mode: "curl" | "python"): string {
  if (gemini) {
    const url = `${GATEWAY_ORIGIN}/v1beta/models/${model}:generateContent`
    return mode === "curl"
      ? `curl "${url}" \\
  -H "x-goog-api-key: sk-YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "contents": [{"parts": [{"text": "A cute cat"}]}],
    "generationConfig": {"imageConfig": {"imageSize": "1K"}}
  }'`
      : `import requests

resp = requests.post(
    "${url}",
    headers={"x-goog-api-key": "sk-YOUR_API_KEY"},
    json={
        "contents": [{"parts": [{"text": "A cute cat"}]}],
        "generationConfig": {"imageConfig": {"imageSize": "1K"}},
    },
)`
  }
  return mode === "curl"
    ? `curl ${GATEWAY_BASE_URL}/images/generations \\
  -H "Authorization: Bearer sk-YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${model}",
    "prompt": "A cute cat",
    "size": "1024x1024"
  }'`
    : `from openai import OpenAI

client = OpenAI(
    base_url="${GATEWAY_BASE_URL}",
    api_key="sk-YOUR_API_KEY",
)

resp = client.images.generate(
    model="${model}",
    prompt="A cute cat",
    size="1024x1024",
)`
}

function MiniStat({
  label,
  value,
  highlight,
}: {
  label: string
  value: string
  highlight?: boolean
}) {
  return (
    <div className="rounded-xl border bg-muted/25 px-3 py-2">
      <div className="text-[12px] text-muted-foreground">{label}</div>
      <div
        className={cn(
          "mt-0.5 font-mono text-xs font-bold",
          highlight ? "text-success" : "text-foreground",
        )}
      >
        {value}
      </div>
    </div>
  )
}

const VERDICT_META: Record<
  QualityProbe["verdict"],
  { label: string; variant: "success" | "destructive" | "warning" }
> = localized(() => ({
  passed: { label: t("通过"), variant: "success" },
  failed: { label: t("未通过"), variant: "destructive" },
  error: { label: t("未完成"), variant: "warning" },
}))

function formatProbeTime(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function QualitySection({
  channelId,
  kinds,
}: {
  channelId: string
  kinds: MarketQualityKind[]
}) {
  const shownKinds = (["pelican", "candy"] as const).filter((k) => kinds.includes(k))
  const [selected, setSelected] = useState<MarketQualityKind>("pelican")
  const kind = kinds.includes(selected) ? selected : shownKinds[0]
  const [items, setItems] = useState<QualityProbe[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [preview, setPreview] = useState<QualityProbe | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    listQualityProbes(channelId, kind, 12, controller.signal)
      .then((res) => {
        setItems(res.items)
        setError(null)
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return
        setError(errorMessage(err, t("加载质量检测记录失败")))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [channelId, kind])

  return (
    <section className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground">{t("质量检测记录（最近 12 次）")}</h3>
        <div className="flex items-center gap-1">
          {shownKinds.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                if (k === kind) return
                setLoading(true)
                setPreview(null)
                setSelected(k)
              }}
              className={cn(
                "rounded-md border px-2 py-0.5 text-[12px] font-medium transition-colors",
                kind === k
                  ? "border-primary bg-primary/10 text-primary"
                  : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {QUALITY_KIND_LABEL[k]}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
          {error}
        </div>
      ) : loading ? (
        <div className="flex items-center gap-2 rounded-xl border bg-card px-3 py-4 text-[12px] text-muted-foreground">
          <Loader2Icon className="size-3.5 animate-spin" />
          {t("正在加载…")}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-card px-3 py-4 text-center text-[12px] text-muted-foreground">
          {t("暂无{{value}}检测记录（平台未配置规则，或该渠道没有可用的出题模型）", { value: QUALITY_KIND_LABEL[kind] })}
        </div>
      ) : kind === "pelican" ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPreview(item)}
              className="group overflow-hidden rounded-xl border bg-card text-left transition-colors hover:border-primary/50"
            >
              <div className="flex aspect-[3/2] items-center justify-center bg-muted/30">
                {item.svg ? (
                  <img
                    src={svgDataUrl(item.svg)}
                    alt={t("绘图检测 {{probeTime}}", { probeTime: formatProbeTime(item.created_at_ms) })}
                    className="size-full object-contain"
                    loading="lazy"
                  />
                ) : (
                  <span className="px-2 text-center text-[11px] text-muted-foreground">
                    {item.reasons[0] ? localizeReason(item.reasons[0]) : t("无 SVG")}
                  </span>
                )}
              </div>
              <div className="space-y-0.5 px-2 py-1.5">
                <div className="flex items-center justify-between gap-1">
                  <Badge variant={VERDICT_META[item.verdict].variant} className="text-[11px]">
                    {VERDICT_META[item.verdict].label}
                  </Badge>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {formatProbeTime(item.created_at_ms)}
                  </span>
                </div>
                <div className="truncate font-mono text-[11px] text-muted-foreground">
                  {item.base_model_id}
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="divide-y overflow-hidden rounded-xl border bg-card">
          {items.map((item) => (
            <div key={item.id}>
              <button
                type="button"
                onClick={() => setPreview((current) => (current?.id === item.id ? null : item))}
                className={cn(
                  "flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-[12px] transition-colors hover:bg-muted/30",
                  preview?.id === item.id && "bg-primary/5",
                )}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Badge variant={VERDICT_META[item.verdict].variant} className="text-[11px]">
                    {VERDICT_META[item.verdict].label}
                  </Badge>
                  <span className="font-mono text-muted-foreground">
                    {formatProbeTime(item.created_at_ms)}
                  </span>
                  <span className="truncate font-mono text-foreground">{item.base_model_id}</span>
                  <span className="text-muted-foreground">
                    {MODEL_SOURCE_LABEL[item.model_source]}
                    {item.reasoning_effort ? ` · ${item.reasoning_effort}` : ""}
                    {item.completion_tokens !== null ? ` · ${item.completion_tokens} tokens` : ""}
                  </span>
                </div>
                <div className="font-mono text-muted-foreground">
                  {item.verdict === "error"
                    ? (item.reasons[0] ? localizeReason(item.reasons[0]) : t("未完成"))
                    : t("答 {{value}} / 正确 {{value2}}", { value: item.answer ?? "—", value2: item.expected_answer ?? "—" })}
                  {item.latency_ms !== null && ` · ${formatDurationMs(item.latency_ms)}`}
                </div>
              </button>
              {preview?.id === item.id && (
                <div className="border-t bg-muted/10 p-3">
                  <ProbeDetail probe={item} onClose={() => setPreview(null)} inline />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={preview?.kind === "pelican"}
        onOpenChange={(open) => {
          if (!open) setPreview(null)
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogTitle className="pr-6">{t("绘图检测详情")}</DialogTitle>
          {preview?.kind === "pelican" && (
            <ProbeDetail probe={preview} onClose={() => setPreview(null)} />
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}

function ProbeDetail({
  probe,
  onClose,
  inline = false,
}: {
  probe: QualityProbe
  onClose: () => void
  inline?: boolean
}) {
  return (
    <div className="space-y-2">
      {!inline && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={VERDICT_META[probe.verdict].variant}>
              {VERDICT_META[probe.verdict].label}
            </Badge>
            <span className="font-mono text-muted-foreground">
              {formatProbeTime(probe.created_at_ms)} · {probe.base_model_id}
              {t("（{{source}}）", { source: MODEL_SOURCE_LABEL[probe.model_source] })}
            </span>
            {probe.scene && <span className="text-muted-foreground">{t("场景：{{scene}}", { scene: probe.scene })}</span>}
            {probe.svg_elements !== null && (
              <span className="text-muted-foreground">{t("{{svg_elements}} 个元素", { svg_elements: probe.svg_elements })}</span>
            )}
            {probe.completion_tokens !== null && (
              <span className="text-muted-foreground">{probe.completion_tokens} tokens</span>
            )}
          </div>
          <Button size="xs" variant="ghost" onClick={onClose}>
            {t("收起")}
          </Button>
        </div>
      )}
      {probe.svg && (
        <div className="flex justify-center rounded-lg border bg-white p-2">
          <img
            src={svgDataUrl(probe.svg)}
            alt={t("绘图检测大图")}
            className="max-h-[60vh] w-full object-contain"
          />
        </div>
      )}
      {probe.reasons.length > 0 && (
        <ul className="list-inside list-disc text-[12px] text-destructive">
          {probe.reasons.map((reason) => (
            <li key={reason}>{localizeReason(reason)}</li>
          ))}
        </ul>
      )}
      <details className="rounded-lg border bg-muted/20 px-3 py-2" open={probe.kind === "candy"}>
        <summary className="cursor-pointer text-[12px] font-medium text-foreground">{t("题目")}</summary>
        <pre className="mt-2 max-h-64 overflow-auto font-sans text-[12px] leading-relaxed whitespace-pre-wrap text-foreground">
          {probe.prompt}
        </pre>
      </details>
      <details className="rounded-lg border bg-muted/20 px-3 py-2" open={probe.kind === "candy"}>
        <summary className="cursor-pointer text-[12px] font-medium text-foreground">{t("模型回答")}</summary>
        <pre className="mt-2 max-h-80 overflow-auto font-sans text-[12px] leading-relaxed whitespace-pre-wrap text-foreground">
          {probe.output || t("（没有拿到回答，可能是请求失败、超时，或思考过程用完了输出额度）")}
        </pre>
      </details>
    </div>
  )
}
