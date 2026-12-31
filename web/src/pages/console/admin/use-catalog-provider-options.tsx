import { LayersIcon } from "lucide-react"
import { useEffect, useMemo, useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import type { SearchableSelectOption } from "@/components/ui/searchable-select"
import { t } from "@/lib/i18n"
import { listCatalogProviders, type CatalogProvider } from "@/lib/model-catalog"

export function useCatalogProviderOptions(): SearchableSelectOption[] {
  const [providers, setProviders] = useState<CatalogProvider[]>([])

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

  return useMemo<SearchableSelectOption[]>(
    () => [
      {
        value: "",
        label: t("全部渠道", { context: "source" }),
        separatorAfter: providers.length > 0,
        render: (
          <>
            <LayersIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span>{t("全部渠道", { context: "source" })}</span>
          </>
        ),
        triggerRender: (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <LayersIcon className="size-3.5 shrink-0" />
            <span>{t("全部渠道", { context: "source" })}</span>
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
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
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
}
