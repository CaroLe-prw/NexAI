import { CheckSquareIcon, Loader2Icon, SearchIcon, SquareIcon, XIcon } from "lucide-react"
import { useEffect, useMemo, useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { SearchableSelect } from "@/components/ui/searchable-select"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { batchCreateBaseModels, type BaseModelDraft } from "@/lib/base-models"
import { formatTokens, formatUnitPrice } from "@/lib/format"
import { CLAUSE_SEPARATOR, t } from "@/lib/i18n"
import {
  catalogEntryToDraft,
  DEFAULT_CONTEXT_LENGTH,
  isDatedSnapshot,
  preferCatalogEntry,
  searchCatalog,
  suggestModelId,
  type CatalogEntry,
} from "@/lib/model-catalog"
import { localizeImportReason } from "@/lib/server-text"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { useCatalogProviderOptions } from "./use-catalog-provider-options"

const SEARCH_DEBOUNCE_MS = 250
const QUERY_LIMIT = 200
const PROVIDER_LIMIT = 1000
const BATCH_CHUNK = 500

type SearchState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "done"; items: CatalogEntry[] }

export function CatalogBatchImportDialog({
  open,
  onOpenChange,
  existingIds,
  availableTagIds,
  onImported,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  existingIds: string[]
  availableTagIds: string[]
  onImported: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
        {open && (
          <BatchImportBody
            existingIds={existingIds}
            availableTagIds={availableTagIds}
            onClose={() => onOpenChange(false)}
            onImported={onImported}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function BatchImportBody({
  existingIds,
  availableTagIds,
  onClose,
  onImported,
}: {
  existingIds: string[]
  availableTagIds: string[]
  onClose: () => void
  onImported: () => void
}) {
  const { toast } = useToast()
  const providerOptions = useCatalogProviderOptions()
  const existing = useMemo(() => new Set(existingIds), [existingIds])

  const [query, setQuery] = useState("")
  const [provider, setProvider] = useState("")
  const [hideDated, setHideDated] = useState(true)
  const [isActive, setIsActive] = useState(true)
  const [state, setState] = useState<SearchState>({ kind: "idle" })
  const [selected, setSelected] = useState<Map<string, CatalogEntry>>(() => new Map())
  const [importing, setImporting] = useState(false)

  const canSearch = query.trim() !== "" || provider !== ""

  useEffect(() => {
    if (!canSearch) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setState({ kind: "loading" })
      searchCatalog(
        {
          q: query.trim(),
          provider: provider || undefined,
          limit: provider ? PROVIDER_LIMIT : QUERY_LIMIT,
        },
        controller.signal,
      )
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
  }, [query, provider, canSearch])

  const visible = useMemo(() => {
    if (!canSearch || state.kind !== "done") return []
    const byId = new Map<string, CatalogEntry>()
    for (const entry of state.items) {
      if (hideDated && isDatedSnapshot(entry.model_key)) continue
      const id = suggestModelId(entry.model_key)
      if (!id) continue
      const current = byId.get(id)
      byId.set(id, current ? preferCatalogEntry(current, entry) : entry)
    }
    return [...byId.entries()]
      .map(([id, entry]) => ({ id, entry, exists: existing.has(id) }))
      .sort((a, b) => a.id.localeCompare(b.id))
  }, [state, hideDated, existing, canSearch])

  const selectableVisible = visible.filter((row) => !row.exists)
  const visibleSelectedCount = selectableVisible.filter((row) => selected.has(row.id)).length
  const missingContextCount = [...selected.values()].filter(
    (entry) => entry.max_input_tokens === null || entry.max_input_tokens <= 0,
  ).length

  function toggle(id: string, entry: CatalogEntry, checked: boolean) {
    setSelected((prev) => {
      const next = new Map(prev)
      if (checked) next.set(id, entry)
      else next.delete(id)
      return next
    })
  }

  function selectVisible(checked: boolean) {
    setSelected((prev) => {
      const next = new Map(prev)
      for (const row of selectableVisible) {
        if (checked) next.set(row.id, row.entry)
        else next.delete(row.id)
      }
      return next
    })
  }

  async function handleImport() {
    if (selected.size === 0 || importing) return
    const drafts: BaseModelDraft[] = [...selected.values()].map((entry) =>
      catalogEntryToDraft(entry, availableTagIds, isActive),
    )
    setImporting(true)
    let createdCount = 0
    const skipped: { id: string; reason: string }[] = []
    try {
      for (let i = 0; i < drafts.length; i += BATCH_CHUNK) {
        const result = await batchCreateBaseModels(drafts.slice(i, i + BATCH_CHUNK))
        createdCount += result.created.length
        skipped.push(...result.skipped)
      }
    } catch (error) {
      toast.error(errorMessage(error, t("批量导入失败，请稍后重试")), t("导入失败"))
      if (createdCount > 0) onImported()
      setImporting(false)
      return
    }
    setImporting(false)
    onImported()
    onClose()
    toast.success(
      t("成功导入 {{count}} 个标准模型{{value}}", { count: createdCount, value: isActive ? t("（已启用）") : t("（未启用）") }),
      t("批量导入完成"),
    )
    if (skipped.length > 0) {
      const sample = skipped
        .slice(0, 5)
        .map((s) => t("{{label}}：{{value}}", { label: s.id, value: localizeImportReason(s.reason) }))
        .join(CLAUSE_SEPARATOR)
      toast.error(t("{{count}} 个未导入。{{sample}}{{value}}", { count: skipped.length, sample, value: skipped.length > 5 ? "…" : "" }), t("部分跳过"))
    }
  }

  return (
    <>
      <div className="shrink-0 border-b px-6 py-4 pr-12">
        <DialogTitle>{t("从价格库批量导入标准模型")}</DialogTitle>
        <DialogDescription className="mt-1">
          {t("搜索或选择渠道后勾选模型，一次导入多个。ID、名称、厂商、价格、缓存价、长上下文与能力标签按价格库自动生成，导入后可再单独编辑。")}
        </DialogDescription>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-5">
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("搜索模型名，如 gpt-6、claude-sonnet、deepseek")}
              className="h-9 pl-8 font-mono text-xs"
              aria-label={t("搜索价格库模型")}
            />
          </div>
          <SearchableSelect
            ariaLabel={t("按渠道筛选")}
            value={provider}
            onValueChange={setProvider}
            options={providerOptions}
            searchPlaceholder={t("搜索渠道…")}
            emptyText={t("无匹配渠道")}
            className="w-full shrink-0 sm:w-52"
            contentClassName="w-68"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-[12px] text-muted-foreground">
            <Switch checked={hideDated} onCheckedChange={setHideDated} aria-label={t("隐藏日期快照版本")} />
            {t("隐藏日期快照版本（如 gpt-5-2025-08-07）")}
          </label>
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] text-muted-foreground">
              {t("当前结果 {{count}} 个，已勾选 {{visibleSelectedCount}}", { count: visible.length, visibleSelectedCount })}
            </span>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={selectableVisible.length === 0}
              onClick={() => selectVisible(true)}
            >
              <CheckSquareIcon />
              {t("全选当前结果")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={visibleSelectedCount === 0}
              onClick={() => selectVisible(false)}
            >
              <SquareIcon />
              {t("取消当前结果")}
            </Button>
          </div>
        </div>

        <div className="max-h-[46vh] overflow-y-auto rounded-xl border bg-background">
          {!canSearch && (
            <div className="px-3 py-10 text-center text-xs text-muted-foreground">
              {t("输入关键词，或在右侧选择一个渠道（如 openai）列出该渠道下的全部模型")}
            </div>
          )}
          {canSearch && state.kind === "loading" && (
            <div className="flex items-center justify-center gap-2 px-3 py-10 text-xs text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" />
              {t("查询中…")}
            </div>
          )}
          {canSearch && state.kind === "error" && (
            <div className="px-3 py-10 text-center text-xs text-destructive">{state.message}</div>
          )}
          {canSearch && state.kind === "done" && visible.length === 0 && (
            <div className="px-3 py-10 text-center text-xs text-muted-foreground">
              {t("价格库中没有匹配的模型")}
            </div>
          )}
          {canSearch &&
            state.kind === "done" &&
            visible.map(({ id, entry, exists }) => {
              const checked = selected.has(id)
              const missingContext = entry.max_input_tokens === null || entry.max_input_tokens <= 0
              return (
                <label
                  key={id}
                  className={cn(
                    "flex items-center gap-3 border-b px-3 py-2 last:border-b-0",
                    exists ? "cursor-not-allowed opacity-55" : "cursor-pointer hover:bg-muted/50",
                    checked && "bg-primary/6",
                  )}
                >
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 accent-primary"
                    checked={checked}
                    disabled={exists}
                    onChange={(e) => toggle(id, entry, e.target.checked)}
                    aria-label={t("选择 {{model_key}}", { model_key: entry.model_key })}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-mono text-xs font-medium">{id}</span>
                      {entry.model_key !== id && (
                        <span className="truncate font-mono text-[11px] text-muted-foreground">
                          ← {entry.model_key}
                        </span>
                      )}
                      {exists && <Badge variant="secondary">{t("已存在")}</Badge>}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                      <Badge variant="outline" className="px-1.5 py-0 text-[11px]">
                        <ProviderIcon provider={entry.provider} className="size-3" />
                        {entry.provider}
                      </Badge>
                      {missingContext ? (
                        <span className="text-warning">
                          {t("缺上下文长度，将填 {{tokens}}", { tokens: formatTokens(DEFAULT_CONTEXT_LENGTH) })}
                        </span>
                      ) : (
                        <span>{t("上下文 {{tokens}}", { tokens: formatTokens(entry.max_input_tokens ?? 0) })}</span>
                      )}
                      {entry.cache_read_price_micros !== null && <span>{t("· 含缓存价")}</span>}
                      {entry.long_context_threshold !== null && <span>{t("· 长上下文阶梯")}</span>}
                      {entry.mode === "responses" && <span>{t("· 仅 Responses API")}</span>}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono text-[12px]">
                    <div>{t("入 {{unitPrice}}", { unitPrice: formatUnitPrice(entry.input_price_micros) })}</div>
                    <div className="text-muted-foreground">
                      {t("出 {{unitPrice}}", { unitPrice: formatUnitPrice(entry.output_price_micros) })}
                    </div>
                  </div>
                </label>
              )
            })}
        </div>

        {selected.size > 0 && (
          <div className="rounded-xl border bg-muted/30 px-3 py-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[12px] text-muted-foreground">
              <span>
                {t("已选 {{count}} 个（切换搜索或渠道不会丢失）", { count: selected.size })}
                {missingContextCount > 0 && t("，其中 {{count}} 个缺上下文长度将填 {{tokens}}", { count: missingContextCount, tokens: formatTokens(DEFAULT_CONTEXT_LENGTH) })}
              </span>
              <Button type="button" size="xs" variant="ghost" onClick={() => setSelected(new Map())}>
                {t("清空已选")}
              </Button>
            </div>
            <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
              {[...selected.keys()].map((id) => (
                <Badge key={id} variant="outline" className="gap-1 font-mono text-[11px]">
                  {id}
                  <button
                    type="button"
                    onClick={() => setSelected((prev) => {
                      const next = new Map(prev)
                      next.delete(id)
                      return next
                    })}
                    aria-label={t("移除 {{id}}", { id })}
                  >
                    <XIcon className="size-3" />
                  </button>
                </Badge>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t bg-muted/20 px-6 py-3.5">
        <label className="flex items-center gap-2 text-xs">
          <Switch checked={isActive} onCheckedChange={setIsActive} aria-label={t("导入后立即启用")} />
          {t("导入后立即启用（商户端立刻可见）")}
        </label>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={importing}>
            {t("取消")}
          </Button>
          <Button type="button" disabled={selected.size === 0 || importing} onClick={() => void handleImport()}>
            {importing && <Loader2Icon className="animate-spin" />}
            {t("导入 {{count}} 个模型", { count: selected.size })}
          </Button>
        </div>
      </div>
    </>
  )
}
