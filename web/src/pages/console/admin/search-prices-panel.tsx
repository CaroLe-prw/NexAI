import { Loader2Icon } from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorMessage } from "@/lib/api"
import { microsToUsdInput, usdInputToMicros } from "@/lib/format"
import { localized, t } from "@/lib/i18n"
import {
  getSearchPrices,
  MAX_SEARCH_PRICE_MICROS,
  saveSearchPrices,
  type SearchPrices,
} from "@/lib/search-prices"
import { isAbortError } from "@/lib/use-paged-list"
import { useToast } from "@/providers/toast-context"

type Field = keyof SearchPrices
type Form = Record<Field, string>

const FIELDS: { key: Field; label: string; placeholder: string; hint: string }[] = localized(() => [
  {
    key: "codex_search_price_micros",
    label: t("Codex 搜索（美元 / 次）"),
    placeholder: "0.01",
    hint: t("Codex 单独调用搜索接口时收取，不再收 Token 费。留空按 $0.01，填 0 免费。"),
  },
  {
    key: "grok_search_price_micros",
    label: t("Grok 搜索（美元 / 次）"),
    placeholder: "0.005",
    hint: t("网页、X 和文档搜索，加在 Token 费上。留空按 $0.005（$5 / 千次），填 0 免费。"),
  },
  {
    key: "gemini_search_price_micros",
    label: t("Gemini 3 谷歌搜索（美元 / 次）"),
    placeholder: t("不收费"),
    hint: t("按搜索词数量计算，加在 Token 费上。留空或填 0 不收费，谷歌官方为 $0.014。"),
  },
  {
    key: "deepseek_search_price_micros",
    label: t("DeepSeek 搜索（美元 / 次）"),
    placeholder: "0.005",
    hint: t("单独调用搜索接口时收取，不收 Token 费。留空按 $0.005（$5 / 千次），填 0 免费。"),
  },
  {
    key: "deepseek_fetch_price_micros",
    label: t("DeepSeek 网页抓取（美元 / 次）"),
    placeholder: "0.005",
    hint: t("单独调用抓取接口时收取，不收 Token 费。留空按 $0.005（$5 / 千次），填 0 免费。"),
  },
])

function toForm(prices: SearchPrices): Form {
  return {
    codex_search_price_micros: microsToUsdInput(prices.codex_search_price_micros),
    grok_search_price_micros: microsToUsdInput(prices.grok_search_price_micros),
    gemini_search_price_micros: microsToUsdInput(prices.gemini_search_price_micros),
    deepseek_search_price_micros: microsToUsdInput(prices.deepseek_search_price_micros),
    deepseek_fetch_price_micros: microsToUsdInput(prices.deepseek_fetch_price_micros),
  }
}

function isValidPrice(input: string): boolean {
  if (!input.trim()) return true
  const micros = usdInputToMicros(input)
  return micros !== null && micros <= MAX_SEARCH_PRICE_MICROS
}

export function SearchPricesPanel() {
  const { toast } = useToast()
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    getSearchPrices(controller.signal)
      .then((prices) => {
        setForm(toForm(prices))
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!isAbortError(cause)) setError(errorMessage(cause, t("设置加载失败")))
      })
    return () => controller.abort()
  }, [reloadToken])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (form === null || saving) return
    if (!FIELDS.every(({ key }) => isValidPrice(form[key]))) {
      toast.error(t("搜索价格需在 $0-$100 之间"), t("保存失败"))
      return
    }
    setSaving(true)
    try {
      const saved = await saveSearchPrices({
        codex_search_price_micros: usdInputToMicros(form.codex_search_price_micros),
        grok_search_price_micros: usdInputToMicros(form.grok_search_price_micros),
        gemini_search_price_micros: usdInputToMicros(form.gemini_search_price_micros),
        deepseek_search_price_micros: usdInputToMicros(form.deepseek_search_price_micros),
        deepseek_fetch_price_micros: usdInputToMicros(form.deepseek_fetch_price_micros),
      })
      setForm(toForm(saved))
      toast.success(t("新价格对之后的调用生效"), t("保存成功"))
    } catch (cause) {
      toast.error(errorMessage(cause), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  if (form === null) {
    return (
      <div className="rounded-2xl border bg-card p-8 text-center text-xs text-muted-foreground shadow-2xs">
        {error ? (
          <>
            <div className="text-sm font-semibold text-destructive">{error}</div>
            <Button
              size="xs"
              variant="outline"
              className="mt-3"
              onClick={() => setReloadToken((n) => n + 1)}
            >
              {t("重试")}
            </Button>
          </>
        ) : (
          <Loader2Icon className="mx-auto size-5 animate-spin" />
        )}
      </div>
    )
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      className="space-y-5 rounded-2xl border bg-card p-5 shadow-2xs"
    >
      <div>
        <h2 className="text-base font-semibold">{t("搜索计费")}</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {t("按次收取的搜索费，会再乘商户倍率，平台照常抽成。失败的搜索不收费。")}
        </p>
      </div>
      {FIELDS.map(({ key, label, placeholder, hint }) => (
        <div key={key} className="space-y-1.5">
          <Label htmlFor={key}>{label}</Label>
          <div className="max-w-60">
            <Input
              id={key}
              inputMode="decimal"
              value={form[key]}
              onChange={(event) => setForm({ ...form, [key]: event.target.value })}
              placeholder={placeholder}
              aria-describedby={`${key}-hint`}
              className="h-9 font-mono text-xs"
            />
          </div>
          <p id={`${key}-hint`} className="text-[12px] text-muted-foreground">
            {hint}
          </p>
        </div>
      ))}
      <div className="flex justify-end">
        <Button type="submit" disabled={saving}>
          {saving && <Loader2Icon className="animate-spin" />}
          {t("保存")}
        </Button>
      </div>
    </form>
  )
}
