import { LinkIcon, UnlinkIcon } from "lucide-react"
import { useState, type FormEvent } from "react"

import { VendorSelect } from "@/components/brand/vendor-select"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import {
  microsToUsdInput,
  multiplierInputToBps,
  usdInputToMicros,
} from "@/lib/format"
import { LIST_SEPARATOR, localized, t } from "@/lib/i18n"
import { IMAGE_SIZES, parseImagePrices } from "@/lib/image-prices"
import {
  featuresToTagIds,
  formatDateTime,
  guessVendor,
  multiplierBps,
  suggestDisplayName,
  suggestModelId,
  type CatalogEntry,
} from "@/lib/model-catalog"
import { errorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import type { BaseModel, BaseModelDraft, ModelTag } from "./admin-mock-context"
import { CatalogPicker } from "./catalog-picker"

type CatalogField = "context" | "cacheRead" | "cacheWrite5m" | "cacheWrite1h"

const CATALOG_FIELD_LABEL: Record<CatalogField, string> = localized(() => ({
  context: t("上下文长度"),
  cacheRead: t("缓存读取价"),
  cacheWrite5m: t("5 分钟缓存写入价"),
  cacheWrite1h: t("1 小时缓存写入价"),
}))

function bpsToMultiplierInput(bps: number | null): string {
  return bps === null ? "1.00" : (Math.max(bps, 10_000) / 10_000).toFixed(2)
}

export function ModelFormDialog({
  open,
  onOpenChange,
  editing,
  existingIds,
  tags,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: BaseModel | null
  existingIds: string[]
  tags: ModelTag[]
  onSave: (draft: BaseModelDraft) => Promise<void>
}) {
  const { toast } = useToast()
  const [saving, setSaving] = useState(false)
  const formKey = open ? (editing?.id ?? "__create__") : "__closed__"

  async function handleSave(draft: BaseModelDraft) {
    if (saving) return
    setSaving(true)
    try {
      await onSave(draft)
      onOpenChange(false)
      toast.success(
        editing ? t("已更新模型「{{display_name}}」基准定价", { display_name: draft.display_name }) : t("已添加标准模型 {{id}}", { id: draft.id }),
        editing ? t("模型已更新") : t("标准模型已创建"),
      )
    } catch (error) {
      toast.error(errorMessage(error, t("模型保存失败，请稍后重试")), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next)
      }}
    >
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <div className="space-y-1 pr-6">
          <DialogTitle>{editing ? t("编辑标准模型 · {{id}}", { id: editing.id }) : t("新增平台标准模型")}</DialogTitle>
          <DialogDescription>
            {t("商户只能从标准模型目录中选择模型上架；缓存单价留空时网关自动退回基准输入价计费。")}
          </DialogDescription>
        </div>

        <ModelFormBody
          key={formKey}
          editing={editing}
          existingIds={existingIds}
          tags={tags}
          saving={saving}
          onCancel={() => onOpenChange(false)}
          onSave={(draft) => void handleSave(draft)}
        />
      </DialogContent>
    </Dialog>
  )
}

function ModelFormBody({
  editing,
  existingIds,
  tags,
  saving,
  onCancel,
  onSave,
}: {
  editing: BaseModel | null
  existingIds: string[]
  tags: ModelTag[]
  saving: boolean
  onCancel: () => void
  onSave: (draft: BaseModelDraft) => void
}) {
  const { toast } = useToast()

  const [id, setId] = useState(() => editing?.id ?? "")
  const [displayName, setDisplayName] = useState(() => editing?.display_name ?? "")
  const [vendor, setVendor] = useState(() => editing?.vendor ?? "Anthropic")
  const [contextLength, setContextLength] = useState(() =>
    editing && !editing.image_prices_micros ? String(editing.context_length) : "",
  )
  const [description, setDescription] = useState(() => editing?.description ?? "")
  const [perImage, setPerImage] = useState(() => Boolean(editing?.image_prices_micros))
  const [imagePrices, setImagePrices] = useState<string[]>(() =>
    IMAGE_SIZES.map((_, index) => microsToUsdInput(editing?.image_prices_micros?.[index] ?? null)),
  )
  const [inputPrice, setInputPrice] = useState(() =>
    editing ? microsToUsdInput(editing.input_price_micros) : "",
  )
  const [outputPrice, setOutputPrice] = useState(() =>
    editing ? microsToUsdInput(editing.output_price_micros) : "",
  )
  const [cacheReadPrice, setCacheReadPrice] = useState(() =>
    editing ? microsToUsdInput(editing.cache_read_price_micros) : "",
  )
  const [cacheWrite5mPrice, setCacheWrite5mPrice] = useState(() =>
    editing ? microsToUsdInput(editing.cache_write_5m_price_micros) : "",
  )
  const [cacheWrite1hPrice, setCacheWrite1hPrice] = useState(() =>
    editing ? microsToUsdInput(editing.cache_write_1h_price_micros) : "",
  )
  const [longContextEnabled, setLongContextEnabled] = useState(
    () => editing?.long_context_enabled ?? false,
  )
  const [longContextThreshold, setLongContextThreshold] = useState(() =>
    String(editing?.long_context_threshold ?? 200_000),
  )
  const [longInMult, setLongInMult] = useState(() =>
    editing ? (editing.long_context_input_multiplier_bps / 10_000).toFixed(2) : "2.00",
  )
  const [longOutMult, setLongOutMult] = useState(() =>
    editing ? (editing.long_context_output_multiplier_bps / 10_000).toFixed(2) : "2.00",
  )
  const [selectedTags, setSelectedTags] = useState<string[]>(() => editing?.tag_ids ?? [])
  const [isActive, setIsActive] = useState(() => editing?.is_active ?? true)
  const [priceSourceKey, setPriceSourceKey] = useState<string | null>(
    () => editing?.price_source_key ?? null,
  )
  const [pickedEntry, setPickedEntry] = useState<CatalogEntry | null>(null)
  const [missingFields, setMissingFields] = useState<CatalogField[]>([])

  function applyCatalogEntry(entry: CatalogEntry) {
    if (!editing) {
      setId(suggestModelId(entry.model_key))
      setDisplayName(suggestDisplayName(entry.model_key))
      setVendor(guessVendor(entry))
      setSelectedTags(
        featuresToTagIds(
          entry.features,
          tags.map((t) => t.id),
        ),
      )
    }
    if (entry.max_input_tokens !== null) setContextLength(String(entry.max_input_tokens))
    setInputPrice(microsToUsdInput(entry.input_price_micros))
    setOutputPrice(microsToUsdInput(entry.output_price_micros))
    setCacheReadPrice(microsToUsdInput(entry.cache_read_price_micros))
    setCacheWrite5mPrice(microsToUsdInput(entry.cache_write_5m_price_micros))
    setCacheWrite1hPrice(microsToUsdInput(entry.cache_write_1h_price_micros))

    if (entry.long_context_threshold !== null && entry.long_context_input_price_micros !== null) {
      setLongContextEnabled(true)
      setLongContextThreshold(String(entry.long_context_threshold))
      setLongInMult(
        bpsToMultiplierInput(
          multiplierBps(entry.long_context_input_price_micros, entry.input_price_micros),
        ),
      )
      setLongOutMult(
        bpsToMultiplierInput(
          multiplierBps(entry.long_context_output_price_micros, entry.output_price_micros),
        ),
      )
    } else if (!editing) {
      setLongContextEnabled(false)
    }

    const missing: CatalogField[] = []
    if (entry.max_input_tokens === null) missing.push("context")
    if (entry.cache_read_price_micros === null) missing.push("cacheRead")
    if (entry.cache_write_5m_price_micros === null) missing.push("cacheWrite5m")
    if (entry.cache_write_1h_price_micros === null) missing.push("cacheWrite1h")
    setMissingFields(missing)
    setPriceSourceKey(entry.model_key)
    setPickedEntry(entry)
    toast.success(
      missing.length > 0 ? t("部分字段价格库未提供，请检查后手动补齐") : t("价格已全部自动填入"),
      t("已填入 {{model_key}}", { model_key: entry.model_key }),
    )
  }

  function unlinkCatalog() {
    setPriceSourceKey(null)
    setPickedEntry(null)
    setMissingFields([])
  }

  function missingClass(field: CatalogField) {
    return missingFields.includes(field) ? "border-warning ring-2 ring-warning/20" : ""
  }

  function fillAnthropicCachePreset() {
    const baseIn = Number(inputPrice)
    if (!Number.isFinite(baseIn) || baseIn <= 0) {
      toast.error(t("请先填写有效的基准输入价"), t("无法自动折算"))
      return
    }
    setCacheReadPrice(Number((baseIn * 0.1).toFixed(6)).toString())
    setCacheWrite5mPrice(Number((baseIn * 1.25).toFixed(6)).toString())
    setCacheWrite1hPrice(Number((baseIn * 2).toFixed(6)).toString())
  }

  function toggleTag(tagId: string) {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((item) => item !== tagId) : [...prev, tagId],
    )
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const cleanId = id.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9.-]{1,62}$/.test(cleanId)) {
      toast.error(t("模型 ID 仅限小写字母、数字、点号与连字符"), t("格式不正确"))
      return
    }
    if (!editing && existingIds.includes(cleanId)) {
      toast.error(t("模型 ID \"{{cleanId}}\" 已存在", { cleanId }), t("保存失败"))
      return
    }
    if (!displayName.trim() || !vendor.trim()) {
      toast.error(t("请填写展示名称和模型厂商"), t("信息不完整"))
      return
    }

    if (perImage) {
      const prices = parseImagePrices(imagePrices)
      if (!prices) {
        toast.error(t("请至少填写一个尺寸的每张价格，且必须是非负数字"), t("价格格式错误"))
        return
      }
      onSave({
        id: cleanId,
        display_name: displayName.trim(),
        vendor: vendor.trim(),
        description: description.trim(),
        context_length: 0,
        input_price_micros: 0,
        output_price_micros: 0,
        cache_read_price_micros: null,
        cache_write_5m_price_micros: null,
        cache_write_1h_price_micros: null,
        long_context_enabled: false,
        long_context_threshold: null,
        long_context_input_multiplier_bps: 20_000,
        long_context_output_multiplier_bps: 20_000,
        tag_ids: selectedTags,
        is_active: isActive,
        price_source_key: null,
        image_prices_micros: prices,
      })
      return
    }

    const inMicros = usdInputToMicros(inputPrice)
    const outMicros = usdInputToMicros(outputPrice)
    if (inMicros === null || outMicros === null) {
      toast.error(t("基准输入价与输出价必须是非负数字"), t("价格格式错误"))
      return
    }

    const readMicros = cacheReadPrice.trim() ? usdInputToMicros(cacheReadPrice) : null
    const write5mMicros = cacheWrite5mPrice.trim() ? usdInputToMicros(cacheWrite5mPrice) : null
    const write1hMicros = cacheWrite1hPrice.trim() ? usdInputToMicros(cacheWrite1hPrice) : null
    if (
      (cacheReadPrice.trim() && readMicros === null) ||
      (cacheWrite5mPrice.trim() && write5mMicros === null) ||
      (cacheWrite1hPrice.trim() && write1hMicros === null)
    ) {
      toast.error(t("缓存价格必须是非负数字，不支持请留空"), t("价格格式错误"))
      return
    }

    const ctxLen = Number(contextLength)
    if (!Number.isInteger(ctxLen) || ctxLen <= 0) {
      toast.error(t("上下文长度需填写正整数（单位 tokens）"), t("参数错误"))
      return
    }

    let thresholdVal: number | null = null
    let inMultBps = 20_000
    let outMultBps = 20_000
    if (longContextEnabled) {
      const th = Number(longContextThreshold)
      const parsedIn = multiplierInputToBps(longInMult)
      const parsedOut = multiplierInputToBps(longOutMult)
      if (!Number.isInteger(th) || th <= 0) {
        toast.error(t("开启长上下文加价时必须填写大于 0 的阈值 tokens"), t("约束校验失败"))
        return
      }
      if (!parsedIn || parsedIn < 10_000 || !parsedOut || parsedOut < 10_000) {
        toast.error(t("长上下文加价倍数最低为 1.00x (10000 bps)"), t("约束校验失败"))
        return
      }
      thresholdVal = th
      inMultBps = parsedIn
      outMultBps = parsedOut
    }

    onSave({
      id: cleanId,
      display_name: displayName.trim(),
      vendor: vendor.trim(),
      description: description.trim(),
      context_length: ctxLen,
      input_price_micros: inMicros,
      output_price_micros: outMicros,
      cache_read_price_micros: readMicros,
      cache_write_5m_price_micros: write5mMicros,
      cache_write_1h_price_micros: write1hMicros,
      long_context_enabled: longContextEnabled,
      long_context_threshold: thresholdVal,
      long_context_input_multiplier_bps: inMultBps,
      long_context_output_multiplier_bps: outMultBps,
      tag_ids: selectedTags,
      is_active: isActive,
      price_source_key: priceSourceKey,
      image_prices_micros: null,
    })
  }

  const previewInMicros = usdInputToMicros(inputPrice)
  const previewOutMicros = usdInputToMicros(outputPrice)

  return (
    <form noValidate onSubmit={handleSubmit} className="mt-4 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label>{t("计费方式")}</Label>
        <div className="inline-flex rounded-xl border bg-muted/40 p-0.5">
          {[
            { image: false, label: t("按 Token") },
            { image: true, label: t("按张（生图模型）") },
          ].map(({ image, label }) => (
            <button
              key={label}
              type="button"
              aria-pressed={perImage === image}
              onClick={() => setPerImage(image)}
              className={cn(
                "cursor-pointer rounded-lg px-3 py-1 text-xs font-medium transition-colors",
                perImage === image
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {!perImage && (
        <>
          <CatalogPicker
            initialQuery={editing ? (editing.price_source_key ?? editing.id) : ""}
            selectedKey={priceSourceKey}
            onPick={applyCatalogEntry}
          />

          {priceSourceKey && (
            <div className="space-y-1.5 rounded-xl border bg-muted/30 px-3.5 py-2.5 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <LinkIcon className="size-3.5 shrink-0 text-primary" />
                  <span className="text-muted-foreground">{t("关联价格库：")}</span>
                  <span className="truncate font-mono font-medium">{priceSourceKey}</span>
                  {pickedEntry && (
                    <span className="shrink-0 text-muted-foreground">
                      {t("· 同步于 {{dateTime}}", { dateTime: formatDateTime(pickedEntry.synced_at_ms) })}
                    </span>
                  )}
                </div>
                <Button type="button" size="xs" variant="ghost" onClick={unlinkCatalog}>
                  <UnlinkIcon />
                  {t("解除关联")}
                </Button>
              </div>
              {missingFields.length > 0 && (
                <div className="text-warning">
                  {t("价格库未提供：{{list}}。已用黄色框标出，请手动填写（缓存价可留空，按输入价计费）。", { list: missingFields.map((f) => CATALOG_FIELD_LABEL[f]).join(LIST_SEPARATOR) })}
                </div>
              )}
              {!pickedEntry && (
                <div className="text-muted-foreground">
                  {t("定时同步只更新价格库，不会自动改动本模型定价；如需采用最新参考价，请在上方重新选择该模型。")}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* 基础元数据 */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="bm-id">{t("标准模型 ID（开发者调用标识）")}</Label>
          <Input
            id="bm-id"
            value={id}
            onChange={(e) => setId(e.target.value)}
            disabled={Boolean(editing)}
            placeholder={t("如 claude-3-7-sonnet")}
            className="h-9 font-mono text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="bm-name">{t("展示名称")}</Label>
          <Input
            id="bm-name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={t("如 Claude 3.7 Sonnet")}
            className="h-9 text-xs"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="bm-vendor">{t("模型厂商")}</Label>
          <VendorSelect id="bm-vendor" value={vendor} onValueChange={setVendor} />
        </div>

        {!perImage && (
          <div className="space-y-1.5">
            <Label htmlFor="bm-ctx">{t("上下文窗口长度 (tokens)")}</Label>
            <Input
              id="bm-ctx"
              type="number"
              value={contextLength}
              onChange={(e) => setContextLength(e.target.value)}
              placeholder={t("如 200000")}
              className={cn("h-9 font-mono text-xs", missingClass("context"))}
            />
          </div>
        )}

        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="bm-desc">{t("模型简介")}</Label>
          <Input
            id="bm-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("用于模型广场展示的一句话说明")}
            className="h-9 text-xs"
          />
        </div>
      </div>

      {perImage ? (
        <div className="space-y-3 rounded-xl border bg-muted/30 p-3.5">
          <div>
            <div className="text-xs font-semibold">{t("每张价格（USD）")}</div>
            <div className="text-[12px] text-muted-foreground">
              {t("按生成的图片尺寸收费，留空表示不开放该尺寸。用户实付再乘以商户倍率")}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {IMAGE_SIZES.map((size, index) => (
              <div key={size} className="space-y-1">
                <Label htmlFor={`bm-image-${size}`}>{size}</Label>
                <Input
                  id={`bm-image-${size}`}
                  inputMode="decimal"
                  value={imagePrices[index]}
                  onChange={(e) =>
                    setImagePrices((prev) =>
                      prev.map((price, at) => (at === index ? e.target.value : price)),
                    )
                  }
                  placeholder={t("不开放")}
                  className="h-9 font-mono text-xs"
                />
              </div>
            ))}
          </div>
          <div className="text-[12px] text-muted-foreground">
            {t("生图模型不做探测，状态按真实请求统计；商户保存后直接上架。")}
          </div>
        </div>
      ) : (
        <>
          {/* 5 类 Token 基准单价 */}
          <div className="space-y-3 rounded-xl border bg-muted/30 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold">{t("基准单价（USD / 100 万 tokens）")}</div>
                <div className="text-[12px] text-muted-foreground">
                  {t("底层自动换算为整数 micros 存储，杜绝浮点误差")}
                </div>
              </div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="bg-card"
                onClick={fillAnthropicCachePreset}
              >
                {t("按 Anthropic 比例填入缓存价 (0.1x / 1.25x / 2x)")}
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="bm-in">{t("基准输入价 ($ / 1M) *")}</Label>
                <Input
                  id="bm-in"
                  value={inputPrice}
                  onChange={(e) => setInputPrice(e.target.value)}
                  placeholder={t("如 3.00")}
                  className="h-9 font-mono text-xs"
                />
                <div className="font-mono text-[11px] text-muted-foreground">
                  {previewInMicros !== null
                    ? `= ${previewInMicros.toLocaleString("en-US")} micros`
                    : t("请输入非负数字")}
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="bm-out">{t("基准输出价 ($ / 1M) *")}</Label>
                <Input
                  id="bm-out"
                  value={outputPrice}
                  onChange={(e) => setOutputPrice(e.target.value)}
                  placeholder={t("如 15.00")}
                  className="h-9 font-mono text-xs"
                />
                <div className="font-mono text-[11px] text-muted-foreground">
                  {previewOutMicros !== null
                    ? `= ${previewOutMicros.toLocaleString("en-US")} micros`
                    : t("请输入非负数字")}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="bm-cr">{t("缓存读取价 (可选)")}</Label>
                <Input
                  id="bm-cr"
                  value={cacheReadPrice}
                  onChange={(e) => setCacheReadPrice(e.target.value)}
                  placeholder={t("留空按输入价")}
                  className={cn("h-9 font-mono text-xs", missingClass("cacheRead"))}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="bm-cw5">{t("5 分钟缓存写入价 (可选)")}</Label>
                <Input
                  id="bm-cw5"
                  value={cacheWrite5mPrice}
                  onChange={(e) => setCacheWrite5mPrice(e.target.value)}
                  placeholder={t("留空按输入价")}
                  className={cn("h-9 font-mono text-xs", missingClass("cacheWrite5m"))}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="bm-cw1h">{t("1 小时缓存写入价 (可选)")}</Label>
                <Input
                  id="bm-cw1h"
                  value={cacheWrite1hPrice}
                  onChange={(e) => setCacheWrite1hPrice(e.target.value)}
                  placeholder={t("留空按输入价")}
                  className={cn("h-9 font-mono text-xs", missingClass("cacheWrite1h"))}
                />
              </div>
            </div>
          </div>

          {/* 长上下文阶梯加价 */}
          <div className="space-y-3 rounded-xl border bg-muted/30 p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold">{t("长上下文阶梯加价")}</div>
                <div className="text-[12px] text-muted-foreground">
                  {t("单次总输入（含缓存读写）超过阈值时，整次请求按加价倍数计费")}
                </div>
              </div>
              <Switch
                checked={longContextEnabled}
                onCheckedChange={setLongContextEnabled}
                aria-label={t("开启长上下文加价")}
              />
            </div>

            {longContextEnabled && (
              <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="bm-lc-th">{t("触发阈值 (输入 tokens)")}</Label>
                  <Input
                    id="bm-lc-th"
                    type="number"
                    value={longContextThreshold}
                    onChange={(e) => setLongContextThreshold(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="bm-lc-in">{t("输入加价倍数 (最低 1.00x)")}</Label>
                  <Input
                    id="bm-lc-in"
                    value={longInMult}
                    onChange={(e) => setLongInMult(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="bm-lc-out">{t("输出加价倍数 (最低 1.00x)")}</Label>
                  <Input
                    id="bm-lc-out"
                    value={longOutMult}
                    onChange={(e) => setLongOutMult(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* 能力标签与开放状态 */}
      {tags.length > 0 && (
      <div className="space-y-2">
        <Label>{t("能力标签绑定")}</Label>
        <div className="flex flex-wrap gap-1.5">
          {tags.map((tag) => {
            const active = selectedTags.includes(tag.id)
            return (
              <button
                key={tag.id}
                type="button"
                onClick={() => toggleTag(tag.id)}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                  active
                    ? "border-primary bg-primary/12 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {tag.name}
              </button>
            )
          })}
        </div>
      </div>
      )}

      <div className="flex items-center justify-between border-t pt-4">
        <label className="flex items-center gap-2 text-xs">
          <Switch checked={isActive} onCheckedChange={setIsActive} />
          <span className="font-medium">{t("开放商户上架与网关路由")}</span>
        </label>

        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            {t("取消")}
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? t("保存中…") : editing ? t("保存修改") : t("创建模型")}
          </Button>
        </div>
      </div>
    </form>
  )
}
