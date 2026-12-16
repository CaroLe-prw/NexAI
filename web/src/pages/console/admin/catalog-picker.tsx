import { DatabaseZapIcon, LayersIcon, SearchIcon } from "lucide-react"
import { useEffect, useMemo, useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { SearchableSelect, type SearchableSelectOption } from "@/components/ui/searchable-select"
import { errorMessage } from "@/lib/api"
import { formatTokens, formatUnitPrice } from "@/lib/format"
import {
  listCatalogProviders,
  searchCatalog,
  type CatalogEntry,
  type CatalogProvider,
} from "@/lib/model-catalog"
import { cn } from "@/lib/utils"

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
  const [providers, setProviders] = useState<CatalogProvider[]>([])
  const [state, setState] = useState<SearchState>({ kind: "idle" })
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    listCatalogProviders(controller.signal)
      .then((list) =>
        setProviders(
          [...list].sort((a, b) =>
            a.provider.localeCompare(b.provider, undefined, { sensitivity: "base" }),
          ),
        ),
      )
      .catch(() => setProviders([]))
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!expanded) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setState({ kind: "loading" })
      searchCatalog({ q: query.trim(), provider: provider || undefined, limit: 30 }, controller.signal)
        .then((result) => setState({ kind: "done", items: result.items }))
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return
          setState({ kind: "error", message: errorMessage(error, "价格库查询失败") })
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [query, provider, expanded])

  const providerOptions = useMemo<SearchableSelectOption[]>(
    () => [
      {
        value: "",
        label: "全部渠道",
        separatorAfter: providers.length > 0,
        render: (
          <>
            <LayersIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span>全部渠道</span>
          </>
        ),
        triggerRender: (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <LayersIcon className="size-3.5 shrink-0" />
            <span>全部渠道</span>
          </span>
        ),
      },
      ...providers.map((p) => ({
        value: p.provider,
        label: p.provider,
        render: (
          <>
            <ProviderIcon provider={p.provider} className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate font-mono">{p.provider}</span>
            <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
              ({p.count})
            </span>
          </>
        ),
        triggerRender: (
          <span className="flex min-w-0 items-center gap-1.5">
            <ProviderIcon provider={p.provider} className="size-3.5 shrink-0" />
            <span className="truncate font-mono">{p.provider}</span>
          </span>
        ),
      })),
    ],
    [providers],
  )

  return (
    <div className="space-y-2 rounded-xl border border-primary/25 bg-primary/5 p-3.5">
      <div className="flex items-center gap-2">
        <DatabaseZapIcon className="size-4 text-primary" />
        <div className="text-xs font-semibold">从价格库选择模型（自动填入价格）</div>
      </div>
      <div className="text-[11px] text-muted-foreground">
        价格库由后台定时从 LiteLLM 拉取；选中后自动填写下方信息，价格库里没有的字段需要手动补齐。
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
            placeholder="搜索模型名，如 claude-sonnet-4-5、gpt-4.1、deepseek"
            className="h-9 bg-background pl-8 font-mono text-xs"
            aria-label="搜索价格库模型"
          />
        </div>
        <SearchableSelect
          ariaLabel="按渠道筛选"
          value={provider}
          onValueChange={(next) => {
            setProvider(next)
            setExpanded(true)
          }}
          options={providerOptions}
          searchPlaceholder="搜索渠道…"
          emptyText="无匹配渠道"
          className="w-44 shrink-0"
          contentClassName="w-68"
        />
      </div>

      {expanded && (
        <div className="max-h-56 overflow-y-auto rounded-lg border bg-background">
          {state.kind === "loading" && (
            <div className="px-3 py-4 text-center text-xs text-muted-foreground">查询中…</div>
          )}
          {state.kind === "error" && (
            <div className="px-3 py-4 text-center text-xs text-destructive">{state.message}</div>
          )}
          {state.kind === "done" && state.items.length === 0 && (
            <div className="px-3 py-4 text-center text-xs text-muted-foreground">
              价格库中没有匹配的模型，请直接在下方手动填写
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
                  <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
                    <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                      <ProviderIcon provider={entry.provider} className="size-3" />
                      {entry.provider}
                    </Badge>
                    {entry.max_input_tokens !== null && (
                      <span>上下文 {formatTokens(entry.max_input_tokens)}</span>
                    )}
                    {entry.cache_read_price_micros !== null && <span>· 含缓存价</span>}
                    {entry.long_context_threshold !== null && <span>· 长上下文阶梯</span>}
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono text-[11px]">
                  <div>入 {formatUnitPrice(entry.input_price_micros)}</div>
                  <div className="text-muted-foreground">出 {formatUnitPrice(entry.output_price_micros)}</div>
                </div>
              </button>
            ))}
        </div>
      )}
    </div>
  )
}
