import {
  ArrowDownIcon,
  ArrowUpIcon,
  CodeIcon,
  CreditCardIcon,
  PlusIcon,
  Trash2Icon,
  WalletIcon,
} from "lucide-react"
import { useState, type FormEvent } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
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
import { microsToUsdInput, percentInputToBps, usdInputToMicros } from "@/lib/format"
import { t } from "@/lib/i18n"
import {
  channelLabel,
  channelsFor,
  currencyAllowed,
  type GatewayChannel,
  type PaymentGateway,
} from "@/lib/payment-gateways"
import type { PaymentMethod, PaymentMethodInput } from "@/lib/payment-methods"
import type {
  AccountFieldDef,
  WithdrawalMethod,
  WithdrawalMethodInput,
} from "@/lib/withdrawal-methods"
import { cn } from "@/lib/utils"

import {
  formatCurrencyAmount,
  formatRateMicros,
  METHOD_CODE_PATTERN,
  previewRechargePayMicros,
  previewWithdrawalPayoutMicros,
  type SettlementCurrency,
} from "./payment-config-shared"

const CURRENCIES: readonly SettlementCurrency[] = ["CNY", "USD", "USDT"]
const NO_GATEWAY = "none"
const DEFAULT_RATE: Record<SettlementCurrency, string> = { CNY: "7.2", USD: "1", USDT: "1" }
const FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{1,31}$/

function parsePositiveRateMicros(raw: string): number | null {
  const num = Number(raw.trim())
  if (!Number.isFinite(num) || num <= 0) return null
  return Math.round(num * 1_000_000)
}

export function PaymentMethodFormDialog({
  open,
  onOpenChange,
  editing,
  existingCodes,
  gateways,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: PaymentMethod | null
  existingCodes: Set<string>
  gateways: PaymentGateway[]
  onSave: (code: string, input: PaymentMethodInput, isEditing: boolean) => Promise<void>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg overflow-hidden p-0">
        <PaymentMethodFormInner
          key={`${editing?.code ?? "new"}-${open}`}
          editing={editing}
          existingCodes={existingCodes}
          gateways={gateways}
          onClose={() => onOpenChange(false)}
          onSave={onSave}
        />
      </DialogContent>
    </Dialog>
  )
}

function PaymentMethodFormInner({
  editing,
  existingCodes,
  gateways,
  onClose,
  onSave,
}: {
  editing: PaymentMethod | null
  existingCodes: Set<string>
  gateways: PaymentGateway[]
  onClose: () => void
  onSave: (code: string, input: PaymentMethodInput, isEditing: boolean) => Promise<void>
}) {
  const isEditing = editing !== null
  const [code, setCode] = useState(editing?.code ?? "")
  const [name, setName] = useState(editing?.name ?? "")
  const [description, setDescription] = useState(editing?.description ?? "")
  const [currency, setCurrency] = useState<SettlementCurrency>(editing?.pay_currency ?? "CNY")
  const [rateStr, setRateStr] = useState(() =>
    editing
      ? String(Number((editing.exchange_rate_micros / 1_000_000).toFixed(6)))
      : DEFAULT_RATE.CNY,
  )
  const [feePct, setFeePct] = useState(() =>
    editing ? String(Number(((editing.fee_bps / 10_000) * 100).toFixed(2))) : "0",
  )
  const [feeFixedUsd, setFeeFixedUsd] = useState(() =>
    editing ? microsToUsdInput(editing.fee_fixed_micros) : "0",
  )
  const [minUsd, setMinUsd] = useState(() => microsToUsdInput(editing?.min_amount_micros ?? 5_000_000))
  const [maxUsd, setMaxUsd] = useState(() =>
    microsToUsdInput(editing?.max_amount_micros ?? 5_000_000_000),
  )
  const [sortOrder, setSortOrder] = useState(String(editing?.sort_order ?? 10))
  const [isActive, setIsActive] = useState(editing?.is_active ?? true)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [gatewayId, setGatewayId] = useState(editing?.gateway_id ?? "")
  const [gatewayChannel, setGatewayChannel] = useState<GatewayChannel>(
    editing?.gateway_channel ?? "alipay",
  )
  const selectableGateways = gateways.filter((g) => g.is_active || g.id === editing?.gateway_id)
  const selectedGateway = gateways.find((g) => g.id === gatewayId)
  const channelOptions = channelsFor(selectedGateway?.variant)

  const rateMicros = parsePositiveRateMicros(rateStr)
  const feeBps = percentInputToBps(feePct)
  const feeFixedMicros = feeFixedUsd.trim() === "" ? 0 : usdInputToMicros(feeFixedUsd)
  const samplePreview =
    rateMicros !== null && feeBps !== null && feeFixedMicros !== null
      ? previewRechargePayMicros(100_000_000, feeBps, feeFixedMicros, rateMicros)
      : null

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    const cleanCode = code.trim().toLowerCase()
    if (!isEditing) {
      if (!METHOD_CODE_PATTERN.test(cleanCode)) {
        setError(t("方式编码需以小写字母开头，由 2-32 位小写字母、数字或下划线组成（如 alipay）。"))
        return
      }
      if (existingCodes.has(cleanCode)) {
        setError(t("编码「{{cleanCode}}」已存在，请更换。", { cleanCode }))
        return
      }
    }
    const cleanName = name.trim()
    if (!cleanName || Array.from(cleanName).length > 40) {
      setError(t("请输入 1-40 字的展示名称。"))
      return
    }
    const cleanDescription = description.trim()
    if (Array.from(cleanDescription).length > 200) {
      setError(t("渠道说明不能超过 200 字。"))
      return
    }
    if (rateMicros === null) {
      setError(t("汇率须大于 0。"))
      return
    }
    if (feeBps === null) {
      setError(t("比例手续费须在 0% ~ 100% 之间。"))
      return
    }
    if (feeFixedMicros === null || feeFixedMicros < 0) {
      setError(t("固定手续费不能为负数。"))
      return
    }
    const parsedMin = minUsd.trim() === "" ? null : usdInputToMicros(minUsd)
    const parsedMax = maxUsd.trim() === "" ? null : usdInputToMicros(maxUsd)
    if (minUsd.trim() !== "" && (parsedMin === null || parsedMin <= 0)) {
      setError(t("单笔最低金额须大于 $0 或留空。"))
      return
    }
    if (maxUsd.trim() !== "" && (parsedMax === null || parsedMax <= 0)) {
      setError(t("单笔最高金额须大于 $0 或留空。"))
      return
    }
    if (parsedMin !== null && parsedMax !== null && parsedMax < parsedMin) {
      setError(t("单笔最高限额不能低于最低限额。"))
      return
    }
    const parsedSort = Number.parseInt(sortOrder, 10)
    if (!Number.isFinite(parsedSort) || parsedSort < 0 || parsedSort > 99999) {
      setError(t("排序值须在 0 ~ 99999 之间。"))
      return
    }
    if (gatewayId && !currencyAllowed(selectedGateway?.variant, currency)) {
      setError(
        selectedGateway?.variant === "epusdt"
          ? t("EPUSDT 网关支持 CNY / USD / USDT 计价。")
          : t("标准易支付仅支持人民币结算，关联网关时支付币种须为 CNY。"),
      )
      return
    }
    if (gatewayId && !channelOptions.some((c) => c.value === gatewayChannel)) {
      setError(t("请选择该网关支持的支付通道。"))
      return
    }

    setSubmitting(true)
    try {
      await onSave(
        isEditing ? editing.code : cleanCode,
        {
          name: cleanName,
          description: cleanDescription || null,
          pay_currency: currency,
          exchange_rate_micros: rateMicros,
          fee_bps: feeBps,
          fee_fixed_micros: feeFixedMicros,
          min_amount_micros: parsedMin,
          max_amount_micros: parsedMax,
          is_active: isActive,
          sort_order: parsedSort,
          gateway_id: gatewayId || null,
          gateway_channel: gatewayId ? gatewayChannel : null,
        },
        isEditing,
      )
    } catch (err) {
      setError(errorMessage(err, t("保存失败，请重试")))
      setSubmitting(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex max-h-[88vh] flex-col">
      <div className="shrink-0 space-y-1 border-b px-6 py-4 pr-12">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary/12 text-primary">
            <CreditCardIcon className="size-4" />
          </span>
          <DialogTitle>{isEditing ? t("编辑充值方式 · {{name}}", { name: editing.name }) : t("新增用户充值方式")}</DialogTitle>
        </div>
        <DialogDescription>
          {t("充值手续费由用户在到账金额外额外支付。")}
        </DialogDescription>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pm-code">
              {t("方式编码（code）")}{" "}<span className="text-destructive">*</span>
            </Label>
            <Input
              id="pm-code"
              value={code}
              disabled={isEditing}
              onChange={(e) => {
                setCode(e.target.value)
                setError(null)
              }}
              placeholder={t("如 alipay / stripe")}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pm-name">
              {t("展示名称")}{" "}<span className="text-destructive">*</span>
            </Label>
            <Input
              id="pm-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setError(null)
              }}
              placeholder={t("如 支付宝")}
              className="text-xs"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="pm-desc">{t("渠道说明")}</Label>
          <Input
            id="pm-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("如：扫码即时到账，按实时汇率折算")}
            className="text-xs"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>{t("支付币种（pay_currency）")}</Label>
            <div className="grid grid-cols-3 gap-1.5">
              {CURRENCIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  disabled={gatewayId !== "" && !currencyAllowed(selectedGateway?.variant, c)}
                  onClick={() => {
                    if (c === currency) return
                    setCurrency(c)
                    setRateStr(DEFAULT_RATE[c])
                    setError(null)
                  }}
                  className={cn(
                    "cursor-pointer rounded-lg border py-2 font-mono text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                    currency === c
                      ? "border-primary bg-primary/10 text-primary"
                      : "bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pm-rate">{t("汇率（1 USD 折合 {{currency}}）", { currency })}</Label>
            <Input
              id="pm-rate"
              type="number"
              step="0.0001"
              min="0.0001"
              value={rateStr}
              onChange={(e) => {
                setRateStr(e.target.value)
                setError(null)
              }}
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pm-gateway">{t("收款网关")}</Label>
            <Select
              value={gatewayId || NO_GATEWAY}
              onValueChange={(next) => {
                const value = next && next !== NO_GATEWAY ? next : ""
                const variant = gateways.find((g) => g.id === value)?.variant
                setGatewayId(value)
                setError(null)
                const options = channelsFor(variant)
                if (!options.some((c) => c.value === gatewayChannel)) {
                  setGatewayChannel(options[0].value)
                }
                if (value && !currencyAllowed(variant, currency)) {
                  setCurrency("CNY")
                  setRateStr(DEFAULT_RATE.CNY)
                }
              }}
            >
              <SelectTrigger id="pm-gateway" className="h-8 w-full text-xs">
                <SelectValue>
                  {(val: string | null) => {
                    const gateway = selectableGateways.find((g) => g.id === val)
                    return gateway ? gateway.name : t("不关联（开发者不可下单）")
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_GATEWAY}>{t("不关联（开发者不可下单）")}</SelectItem>
                {selectableGateways.map((g) => (
                  <SelectItem key={g.id} value={g.id}>
                    {g.name} ·{" "}
                    {g.variant === "epusdt"
                      ? "EPUSDT"
                      : g.sign_type === "md5"
                        ? t("易支付 V1")
                        : t("易支付 V2")}
                    {g.is_active ? "" : t("（已停用）")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pm-channel">{t("网关支付通道")}</Label>
            <Select
              value={gatewayChannel}
              disabled={!gatewayId}
              onValueChange={(next) => {
                if (next) setGatewayChannel(next)
              }}
            >
              <SelectTrigger id="pm-channel" className="h-8 w-full text-xs">
                <SelectValue>
                  {(val: string | null) =>
                    val ? channelLabel(val, selectedGateway?.variant) : t("选择通道")
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {channelOptions.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}（{c.value}）
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pm-fee-pct">{t("比例手续费（%，存 fee_bps）")}</Label>
            <Input
              id="pm-fee-pct"
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={feePct}
              onChange={(e) => {
                setFeePct(e.target.value)
                setError(null)
              }}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pm-fee-fixed">{t("单笔固定手续费（USD）")}</Label>
            <Input
              id="pm-fee-fixed"
              type="number"
              step="0.01"
              min="0"
              value={feeFixedUsd}
              onChange={(e) => {
                setFeeFixedUsd(e.target.value)
                setError(null)
              }}
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="pm-min">{t("最低到账 (USD)")}</Label>
            <Input
              id="pm-min"
              type="number"
              step="0.01"
              value={minUsd}
              onChange={(e) => setMinUsd(e.target.value)}
              placeholder={t("留空不限")}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pm-max">{t("最高到账 (USD)")}</Label>
            <Input
              id="pm-max"
              type="number"
              step="0.01"
              value={maxUsd}
              onChange={(e) => setMaxUsd(e.target.value)}
              placeholder={t("留空不限")}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pm-sort">{t("排序权重")}</Label>
            <Input
              id="pm-sort"
              type="number"
              min="0"
              max="99999"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
        </div>

        {/* 实时试算预览 */}
        {samplePreview && (
          <div className="rounded-xl border bg-muted/30 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground">
                {t("试算：用户充值到账 $100.00 USD")}
                {rateMicros !== null && t(" · 按 {{rateMicros}}", { rateMicros: formatRateMicros(rateMicros, currency) })}
              </span>
              <span className="font-mono">
                {t("手续费 ${{value}} · 实付", { value: (samplePreview.feeMicros / 1_000_000).toFixed(2) })}{" "}
                <strong className="text-primary">
                  {formatCurrencyAmount(samplePreview.payMicros, currency)}
                </strong>
              </span>
            </div>
          </div>
        )}

        <label className="flex cursor-pointer items-center justify-between rounded-xl border bg-background px-3.5 py-2.5">
          <div>
            <div className="text-xs font-semibold text-foreground">{t("前台启用该充值方式")}</div>
            <div className="text-[12px] text-muted-foreground">
              {t("停用后开发者充值页不再展示，已有订单不受影响。")}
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
          {t("取消")}
        </Button>
        <Button type="submit" size="sm" disabled={submitting}>
          {submitting ? t("保存中…") : isEditing ? t("保存修改") : t("创建充值方式")}
        </Button>
      </div>
    </form>
  )
}

export function WithdrawalMethodFormDialog({
  open,
  onOpenChange,
  editing,
  existingCodes,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: WithdrawalMethod | null
  existingCodes: Set<string>
  onSave: (code: string, input: WithdrawalMethodInput, isEditing: boolean) => Promise<void>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl overflow-hidden p-0">
        <WithdrawalMethodFormInner
          key={`${editing?.code ?? "new"}-${open}`}
          editing={editing}
          existingCodes={existingCodes}
          onClose={() => onOpenChange(false)}
          onSave={onSave}
        />
      </DialogContent>
    </Dialog>
  )
}

function WithdrawalMethodFormInner({
  editing,
  existingCodes,
  onClose,
  onSave,
}: {
  editing: WithdrawalMethod | null
  existingCodes: Set<string>
  onClose: () => void
  onSave: (code: string, input: WithdrawalMethodInput, isEditing: boolean) => Promise<void>
}) {
  const isEditing = editing !== null
  const [code, setCode] = useState(editing?.code ?? "")
  const [name, setName] = useState(editing?.name ?? "")
  const [description, setDescription] = useState(editing?.description ?? "")
  const [currency, setCurrency] = useState<SettlementCurrency>(editing?.payout_currency ?? "USDT")
  const [rateStr, setRateStr] = useState(() =>
    editing
      ? String(Number((editing.exchange_rate_micros / 1_000_000).toFixed(6)))
      : DEFAULT_RATE.USDT,
  )
  const [feePct, setFeePct] = useState(() =>
    editing ? String(Number(((editing.fee_bps / 10_000) * 100).toFixed(2))) : "0.5",
  )
  const [feeFixedUsd, setFeeFixedUsd] = useState(() =>
    editing ? microsToUsdInput(editing.fee_fixed_micros) : "1",
  )
  const [minUsd, setMinUsd] = useState(() =>
    microsToUsdInput(editing?.min_amount_micros ?? 50_000_000),
  )
  const [maxUsd, setMaxUsd] = useState(() =>
    microsToUsdInput(editing?.max_amount_micros ?? 20_000_000_000),
  )
  const [sortOrder, setSortOrder] = useState(String(editing?.sort_order ?? 10))
  const [isActive, setIsActive] = useState(editing?.is_active ?? true)
  const [fields, setFields] = useState<AccountFieldDef[]>(() =>
    editing?.account_fields.length
      ? editing.account_fields.map((f) => ({ ...f }))
      : [{ key: "address", label: t("收款地址"), placeholder: "", required: true }],
  )
  const [showJson, setShowJson] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const rateMicros = parsePositiveRateMicros(rateStr)
  const feeBps = percentInputToBps(feePct)
  const feeFixedMicros = feeFixedUsd.trim() === "" ? 0 : usdInputToMicros(feeFixedUsd)
  const samplePreview =
    rateMicros !== null && feeBps !== null && feeFixedMicros !== null
      ? previewWithdrawalPayoutMicros(1_000_000_000, feeBps, feeFixedMicros, rateMicros)
      : null

  function updateField(index: number, patch: Partial<AccountFieldDef>) {
    setFields((prev) => prev.map((f, i) => (i === index ? { ...f, ...patch } : f)))
    setError(null)
  }

  function addField() {
    setFields((prev) => [
      ...prev,
      { key: "", label: "", placeholder: "", required: true },
    ])
  }

  function removeField(index: number) {
    setFields((prev) => prev.filter((_, i) => i !== index))
  }

  function moveField(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= fields.length) return
    setFields((prev) => {
      const next = [...prev]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    const cleanCode = code.trim().toLowerCase()
    if (!isEditing) {
      if (!METHOD_CODE_PATTERN.test(cleanCode)) {
        setError(t("方式编码需以小写字母开头，由 2-32 位小写字母、数字或下划线组成（如 bank_cn）。"))
        return
      }
      if (existingCodes.has(cleanCode)) {
        setError(t("编码「{{cleanCode}}」已存在，请更换。", { cleanCode }))
        return
      }
    }
    const cleanName = name.trim()
    if (!cleanName || Array.from(cleanName).length > 40) {
      setError(t("请输入 1-40 字的展示名称。"))
      return
    }
    const cleanDescription = description.trim()
    if (Array.from(cleanDescription).length > 200) {
      setError(t("打款说明不能超过 200 字。"))
      return
    }
    if (rateMicros === null) {
      setError(t("汇率须大于 0。"))
      return
    }
    if (feeBps === null) {
      setError(t("比例手续费须在 0% ~ 100% 之间。"))
      return
    }
    if (feeFixedMicros === null || feeFixedMicros < 0) {
      setError(t("固定手续费不能为负数。"))
      return
    }
    const parsedMin = minUsd.trim() === "" ? null : usdInputToMicros(minUsd)
    const parsedMax = maxUsd.trim() === "" ? null : usdInputToMicros(maxUsd)
    if (minUsd.trim() !== "" && (parsedMin === null || parsedMin <= 0)) {
      setError(t("单笔最低金额须大于 $0 或留空。"))
      return
    }
    if (maxUsd.trim() !== "" && (parsedMax === null || parsedMax <= 0)) {
      setError(t("单笔最高金额须大于 $0 或留空。"))
      return
    }
    if (parsedMin !== null && parsedMax !== null && parsedMax < parsedMin) {
      setError(t("单笔最高限额不能低于最低限额。"))
      return
    }
    const parsedSort = Number.parseInt(sortOrder, 10)
    if (!Number.isFinite(parsedSort) || parsedSort < 0 || parsedSort > 99999) {
      setError(t("排序值须在 0 ~ 99999 之间。"))
      return
    }
    if (fields.length === 0 || fields.length > 20) {
      setError(t("商户收款表单字段（account_fields）需配置 1-20 个。"))
      return
    }
    const seenKeys = new Set<string>()
    const cleanedFields: AccountFieldDef[] = []
    for (const f of fields) {
      const k = f.key.trim().toLowerCase()
      const l = f.label.trim()
      if (!FIELD_KEY_PATTERN.test(k)) {
        setError(t("字段键名「{{value}}」无效：仅限小写字母开头、2-32 位字母/数字/下划线。", { value: f.key || t("(空)") }))
        return
      }
      if (!l || Array.from(l).length > 32) {
        setError(t("字段「{{k}}」的展示名称需为 1-32 字。", { k }))
        return
      }
      if (Array.from(f.placeholder?.trim() ?? "").length > 100) {
        setError(t("字段「{{k}}」的输入提示不能超过 100 字。", { k }))
        return
      }
      if (seenKeys.has(k)) {
        setError(t("字段键名「{{k}}」重复，请修改。", { k }))
        return
      }
      seenKeys.add(k)
      cleanedFields.push({
        key: k,
        label: l,
        placeholder: f.placeholder?.trim() || undefined,
        required: f.required,
      })
    }

    setSubmitting(true)
    try {
      await onSave(
        isEditing ? editing.code : cleanCode,
        {
          name: cleanName,
          description: cleanDescription || null,
          account_fields: cleanedFields,
          payout_currency: currency,
          exchange_rate_micros: rateMicros,
          fee_bps: feeBps,
          fee_fixed_micros: feeFixedMicros,
          min_amount_micros: parsedMin,
          max_amount_micros: parsedMax,
          is_active: isActive,
          sort_order: parsedSort,
        },
        isEditing,
      )
    } catch (err) {
      setError(errorMessage(err, t("保存失败，请重试")))
      setSubmitting(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex max-h-[88vh] flex-col">
      <div className="shrink-0 space-y-1 border-b px-6 py-4 pr-12">
        <div className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary/12 text-primary">
            <WalletIcon className="size-4" />
          </span>
          <DialogTitle>{isEditing ? t("编辑提现方式 · {{name}}", { name: editing.name }) : t("新增商户提现方式")}</DialogTitle>
        </div>
        <DialogDescription>
          {t("提现手续费从申请提现总额中扣除。")}
        </DialogDescription>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="wm-code">
              {t("方式编码（code）")}{" "}<span className="text-destructive">*</span>
            </Label>
            <Input
              id="wm-code"
              value={code}
              disabled={isEditing}
              onChange={(e) => {
                setCode(e.target.value)
                setError(null)
              }}
              placeholder={t("如 usdt_trc20 / bank_cn")}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wm-name">
              {t("展示名称")}{" "}<span className="text-destructive">*</span>
            </Label>
            <Input
              id="wm-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                setError(null)
              }}
              placeholder={t("如 USDT (TRC20)")}
              className="text-xs"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="wm-desc">{t("打款时效与说明")}</Label>
          <Input
            id="wm-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("如：审核通过后 2 小时内链上打款")}
            className="text-xs"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>{t("打款币种（payout_currency）")}</Label>
            <div className="grid grid-cols-3 gap-1.5">
              {CURRENCIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    if (c === currency) return
                    setCurrency(c)
                    setRateStr(DEFAULT_RATE[c])
                    setError(null)
                  }}
                  className={cn(
                    "cursor-pointer rounded-lg border py-2 font-mono text-xs font-medium transition-colors",
                    currency === c
                      ? "border-primary bg-primary/10 text-primary"
                      : "bg-background text-muted-foreground hover:text-foreground",
                  )}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="wm-rate">{t("汇率（1 USD 折合 {{currency}}）", { currency })}</Label>
            <Input
              id="wm-rate"
              type="number"
              step="0.0001"
              min="0.0001"
              value={rateStr}
              onChange={(e) => {
                setRateStr(e.target.value)
                setError(null)
              }}
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="wm-fee-pct">{t("比例手续费（%，存 fee_bps）")}</Label>
            <Input
              id="wm-fee-pct"
              type="number"
              step="0.01"
              min="0"
              max="100"
              value={feePct}
              onChange={(e) => setFeePct(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wm-fee-fixed">{t("每笔固定手续费（USD）")}</Label>
            <Input
              id="wm-fee-fixed"
              type="number"
              step="0.01"
              min="0"
              value={feeFixedUsd}
              onChange={(e) => setFeeFixedUsd(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="wm-min">{t("最低提现 (USD)")}</Label>
            <Input
              id="wm-min"
              type="number"
              step="0.01"
              value={minUsd}
              onChange={(e) => setMinUsd(e.target.value)}
              placeholder={t("留空不限")}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wm-max">{t("最高提现 (USD)")}</Label>
            <Input
              id="wm-max"
              type="number"
              step="0.01"
              value={maxUsd}
              onChange={(e) => setMaxUsd(e.target.value)}
              placeholder={t("留空不限")}
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wm-sort">{t("排序权重")}</Label>
            <Input
              id="wm-sort"
              type="number"
              min="0"
              max="99999"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
        </div>

        {/* 动态收款字段可视化配置器 */}
        <div className="space-y-2.5 rounded-xl border bg-muted/20 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <span>{t("动态收款表单字段（account_fields JSON）")}</span>
                <Badge variant="outline" className="font-mono text-[11px]">
                  {t("{{count}} 个字段", { count: fields.length })}
                </Badge>
              </div>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                {t("商户申请提现时前端按此渲染表单，后端据此校验")}{" "}<code className="font-mono">account_info</code>
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => setShowJson((v) => !v)}
              >
                <CodeIcon />
                {showJson ? t("隐藏 JSON") : t("预览 JSON")}
              </Button>
              <Button type="button" size="xs" variant="outline" onClick={addField}>
                <PlusIcon />
                {t("添加字段")}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            {fields.map((field, index) => (
              <div
                key={index}
                className="grid grid-cols-1 gap-2 rounded-lg border bg-background p-2.5 sm:grid-cols-12 sm:items-center"
              >
                <div className="sm:col-span-3">
                  <Input
                    value={field.key}
                    onChange={(e) => updateField(index, { key: e.target.value })}
                    placeholder={t("键名 如 address")}
                    className="h-8 font-mono text-xs"
                  />
                </div>
                <div className="sm:col-span-3">
                  <Input
                    value={field.label}
                    onChange={(e) => updateField(index, { label: e.target.value })}
                    placeholder={t("展示名 如 钱包地址")}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="sm:col-span-3">
                  <Input
                    value={field.placeholder ?? ""}
                    onChange={(e) => updateField(index, { placeholder: e.target.value })}
                    placeholder={t("填写提示（选填）")}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="flex items-center justify-between gap-1 sm:col-span-3 sm:justify-end">
                  <label className="inline-flex cursor-pointer items-center gap-1 text-[12px] text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={field.required}
                      onChange={(e) => updateField(index, { required: e.target.checked })}
                      className="rounded border-input accent-primary"
                    />
                    {t("必填")}
                  </label>
                  <div className="flex items-center gap-0.5">
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      disabled={index === 0}
                      onClick={() => moveField(index, -1)}
                    >
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      disabled={index === fields.length - 1}
                      onClick={() => moveField(index, 1)}
                    >
                      <ArrowDownIcon />
                    </Button>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      disabled={fields.length <= 1}
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() => removeField(index)}
                    >
                      <Trash2Icon />
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {showJson && (
            <pre className="overflow-x-auto rounded-lg border bg-background p-2.5 font-mono text-[12px] text-muted-foreground">
              {JSON.stringify(fields, null, 2)}
            </pre>
          )}
        </div>

        {/* 实时试算预览 */}
        {samplePreview && (
          <div className="rounded-xl border bg-muted/30 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground">
                {t("试算：商户申请提现 $1,000.00 USD")}
                {rateMicros !== null && t(" · 按 {{rateMicros}}", { rateMicros: formatRateMicros(rateMicros, currency) })}
              </span>
              <span className="font-mono">
                {t("扣除手续费 ${{value}} · 实打", { value: (samplePreview.feeMicros / 1_000_000).toFixed(2) })}{" "}
                <strong className="text-primary">
                  {formatCurrencyAmount(samplePreview.payoutMicros, currency)}
                </strong>
              </span>
            </div>
          </div>
        )}

        <label className="flex cursor-pointer items-center justify-between rounded-xl border bg-background px-3.5 py-2.5">
          <div>
            <div className="text-xs font-semibold text-foreground">{t("商户中心启用该提现方式")}</div>
            <div className="text-[12px] text-muted-foreground">
              {t("停用后商户无法新选此方式提现，已有提现申请不受影响。")}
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
          {t("取消")}
        </Button>
        <Button type="submit" size="sm" disabled={submitting}>
          {submitting ? t("保存中…") : isEditing ? t("保存修改") : t("创建提现方式")}
        </Button>
      </div>
    </form>
  )
}
