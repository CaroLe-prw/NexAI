import { useMemo } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { SearchableSelect, type SearchableSelectOption } from "@/components/ui/searchable-select"

import { t } from "@/lib/i18n"

const VENDOR_PRESETS = [
  "Anthropic",
  "OpenAI",
  "Gemini",
  "DeepSeek",
  "Qwen",
  "Meta",
  "Mistral",
  "xAI",
  "Moonshot",
  "Zhipu",
  "MiniMax",
]

export function VendorSelect({
  id,
  value,
  onValueChange,
  placeholder = t("选择或输入模型厂商"),
}: {
  id?: string
  value: string
  onValueChange: (value: string) => void
  placeholder?: string
}) {
  const options = useMemo<SearchableSelectOption[]>(() => {
    const trimmed = value.trim()
    const list =
      trimmed && !VENDOR_PRESETS.includes(trimmed) ? [trimmed, ...VENDOR_PRESETS] : VENDOR_PRESETS
    return list.map((v) => ({
      value: v,
      label: v,
      render: (
        <>
          <ProviderIcon provider={v} className="size-4 shrink-0" />
          <span className="truncate">{v}</span>
        </>
      ),
      triggerRender: (
        <span className="flex min-w-0 items-center gap-1.5">
          <ProviderIcon provider={v} className="size-4 shrink-0" />
          <span className="truncate">{v}</span>
        </span>
      ),
    }))
  }, [value])

  return (
    <SearchableSelect
      id={id}
      value={value}
      onValueChange={onValueChange}
      options={options}
      placeholder={placeholder}
      searchPlaceholder={t("搜索或输入新厂商…")}
      emptyText={t("输入厂商名以自定义")}
      allowCustom
      renderCustomOption={(q) => (
        <>
          <ProviderIcon provider={q} className="size-4 shrink-0" />
          <span className="truncate text-primary">{t("使用自定义厂商「{{q}}」", { q })}</span>
        </>
      )}
    />
  )
}
