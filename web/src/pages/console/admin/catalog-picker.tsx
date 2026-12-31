import { DatabaseZapIcon, SearchIcon } from "lucide-react"
import { useEffect, useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { errorMessage } from "@/lib/api"
import { formatTokens, formatUnitPrice } from "@/lib/format"
import { t } from "@/lib/i18n"
import { searchCatalog, type CatalogEntry } from "@/lib/model-catalog"
import { cn } from "@/lib/utils"

import { useCatalogProviderOptions } from "./use-catalog-provider-options"

const SEARCH_DEBOUNCE_MS = 250

type SearchState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; items: CatalogEntry[] }

export function CatalogPicker({
  initialQuery,
  selectedKey,
  onPick,
}: {
  initialQuery?: string
  selectedKey: string | null
  onPick: (entry: CatalogEntry) => void
}) {
  const [query, setQuery] = useState(initialQuery ?? "")
  const [provider, setProvider] = useState("")
  const providerOptions = useCatalogProviderOptions()
  const [state, setState] = useState<SearchState>({ kind: "idle" })
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    if (!expanded) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setState({ kind: "loading" })
      searchCatalog({ q: query.trim(), provider: provider || undefined, limit: 30 }, controller.signal)
        .then((result) => setState({ kind: "done", items: result.items }))
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return
          setState({ kind: "error", message: errorMessage(error, t("价格库查询失败")) })
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, provider, expanded])

  return (
    <div className="space-y-2 rounded-xl border border-primary/25 bg-primary/5 p-3.5">
      <div className="flex items-center gap-2">
        <DatabaseZapIcon className="size-4 text-primary" />
        <div className="text-xs font-semibold">{t("从价格库选择模型（自动填入价格）")}</div>
      </div>
      <div className="text-[12px] text-muted-foreground">
        {t("价格库由后台定时从 LiteLLM 拉取；选中后自动填写下方信息，价格库里没有的字段需要手动补齐。")}
      </div>

      <div className="flex gap-1.5">
        <div className="relative flex-1">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onFocus={() => setExpanded(true)}
            onChange={(e) => {
              setQuery(e.target.value)
              setExpanded(true)
            }}
            placeholder={t("搜索模型名，如 claude-sonnet-4-5、gpt-4.1、deepseek")}
            className="h-9 bg-background pl-8 font-mono text-xs"
            aria-label={t("搜索价格库模型")}
          />
        </div>
        <SearchableSelect
          ariaLabel={t("按渠道筛选")}
          value={provider}
          onValueChange={(next) => {
            setProvider(next)
            setExpanded(true)
          }}
          options={providerOptions}
          searchPlaceholder={t("搜索渠道…")}
          emptyText={t("无匹配渠道")}
          className="w-44 shrink-0"
          contentClassName="w-68"
        />
      </div>

      {expanded && (
        <div className="max-h-56 overflow-y-auto rounded-lg border bg-background">
          {state.kind === "loading" && (
            <div className="px-3 py-4 text-center text-xs text-muted-foreground">{t("查询中…")}</div>
          )}
          {state.kind === "error" && (
            <div className="px-3 py-4 text-center text-xs text-destructive">{state.message}</div>
          )}
          {state.kind === "done" && state.items.length === 0 && (
            <div className="px-3 py-4 text-center text-xs text-muted-foreground">
              {t("价格库中没有匹配的模型，请直接在下方手动填写")}
            </div>
          )}
          {state.kind === "done" &&
            state.items.map((entry) => (
              <button
                key={entry.model_key}
                type="button"
                onClick={() => {
                  onPick(entry)
                  setExpanded(false)
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-3 border-b px-3 py-2 text-left last:border-b-0 hover:bg-muted",
                  selectedKey === entry.model_key && "bg-primary/8",
                )}
              >
                <div className="min-w-0">
                  <div className="truncate font-mono text-xs font-medium">{entry.model_key}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                    <Badge variant="outline" className="px-1.5 py-0 text-[11px]">
                      <ProviderIcon provider={entry.provider} className="size-3" />
                      {entry.provider}
                    </Badge>
                    {entry.max_input_tokens !== null && (
                      <span>{t("上下文 {{tokens}}", { tokens: formatTokens(entry.max_input_tokens) })}</span>
                    )}
                    {entry.cache_read_price_micros !== null && <span>{t("· 含缓存价")}</span>}
                    {entry.long_context_threshold !== null && <span>{t("· 长上下文阶梯")}</span>}
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono text-[12px]">
                  <div>{t("入 {{unitPrice}}", { unitPrice: formatUnitPrice(entry.input_price_micros) })}</div>
                  <div className="text-muted-foreground">{t("出 {{unitPrice}}", { unitPrice: formatUnitPrice(entry.output_price_micros) })}</div>
                </div>
              </button>
            ))}
        </div>
      )}
    </div>
  )
}
