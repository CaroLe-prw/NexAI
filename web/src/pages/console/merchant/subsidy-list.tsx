import { GiftIcon, Loader2Icon } from "lucide-react"
import { useCallback, useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Pagination } from "@/components/ui/pagination"
import { formatMultiplierFromBps } from "@/lib/format"
import { localized, t } from "@/lib/i18n"
import {
  formatSubsidyAmount,
  listMerchantSubsidies,
  SUBSIDY_KIND_LABEL,
  type SubsidyKind,
} from "@/lib/subsidy"
import { formatTimestampSeconds } from "@/lib/usage"
import { usePagedList, type PageRequest } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"

const KIND_OPTIONS: readonly (readonly ["all" | SubsidyKind, string])[] = localized(() => [
  ["all", t("全部")],
  ["probe", SUBSIDY_KIND_LABEL.probe],
  ["pelican", SUBSIDY_KIND_LABEL.pelican],
  ["candy", SUBSIDY_KIND_LABEL.candy],
  ["fingerprint", SUBSIDY_KIND_LABEL.fingerprint],
])

function TokenCount({ reported, billed }: { reported: number; billed: number }) {
  return (
    <>
      {reported.toLocaleString("en-US")}
      {billed < reported && (
        <div className="text-[11px] text-warning">{t("计 {{total}}", { total: billed.toLocaleString("en-US") })}</div>
      )}
    </>
  )
}

export function SubsidyList() {
  const [kind, setKind] = useState<"all" | SubsidyKind>("all")
  const [amount, setAmount] = useState<number | null>(null)
  const load = useCallback(
    async (request: PageRequest, signal?: AbortSignal) => {
      const page = await listMerchantSubsidies(
        { status: kind === "all" ? undefined : kind, ...request },
        signal,
      )
      if (!signal?.aborted) setAmount(page.total_amount_micros)
      return page
    },
    [kind],
  )
  const list = usePagedList(load, true, t("检测补贴加载失败"))
  return (
    <div className="rounded-2xl border bg-card shadow-2xs">
      <div className="flex flex-col gap-3 border-b px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">{t("检测补贴")}</h2>
            <Badge variant="outline">{t("{{total}} 条", { total: list.total.toLocaleString("en-US") })}</Badge>
            {amount !== null && (
              <Badge variant="success" className="font-mono">
                {t("合计 {{subsidyAmount}}", { subsidyAmount: formatSubsidyAmount(amount) })}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("平台每次检测消耗的用量按你的倍率全额补贴，一次请求一条，实时入账；明细保留 90 天")}
          </p>
        </div>
        <div className="inline-flex flex-wrap self-start rounded-xl border bg-muted/40 p-0.5 text-xs">
          {KIND_OPTIONS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setKind(key)}
              className={cn(
                "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                kind === key
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {list.items.length === 0 ? (
        <div className="p-10 text-center text-xs text-muted-foreground">
          {list.loading ? (
            <Loader2Icon className="mx-auto size-5 animate-spin" />
          ) : list.error ? (
            <>
              <div className="text-sm font-semibold text-destructive">{list.error}</div>
              <Button size="xs" variant="outline" className="mt-3" onClick={list.reload}>
                {t("重试")}
              </Button>
            </>
          ) : (
            <>
              <GiftIcon className="mx-auto size-7 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-semibold text-foreground">{t("暂无检测补贴")}</div>
              <p className="mt-1">{t("平台检测成功后会在这里逐条显示。")}</p>
            </>
          )}
        </div>
      ) : (
        <div className={cn(list.loading && "opacity-60")}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">{t("时间")}</th>
                  <th className="px-4 py-3 font-medium">{t("类型")}</th>
                  <th className="px-4 py-3 font-medium">{t("渠道")}</th>
                  <th className="px-4 py-3 font-medium">{t("模型 / 上游模型名")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("输入")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("输出")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("倍率")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("补贴")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {list.items.map((entry) => (
                  <tr key={entry.id} className="transition-colors hover:bg-muted/25">
                    <td className="px-4 py-3 font-mono whitespace-nowrap">
                      {formatTimestampSeconds(entry.created_at_ms)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline">{SUBSIDY_KIND_LABEL[entry.kind] ?? entry.kind}</Badge>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">{entry.channel_name}</td>
                    <td className="px-4 py-3 font-mono">
                      <div className="text-foreground">{entry.base_model_id}</div>
                      {entry.upstream_model !== entry.base_model_id && (
                        <div className="text-[11px] text-muted-foreground">
                          → {entry.upstream_model}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono">
                      <TokenCount reported={entry.input_tokens} billed={entry.billed_input_tokens} />
                    </td>
                    <td className="px-4 py-3 text-right font-mono">
                      <TokenCount
                        reported={entry.output_tokens}
                        billed={entry.billed_output_tokens}
                      />
                    </td>
                    <td className="px-4 py-3 text-right font-mono">
                      {formatMultiplierFromBps(entry.multiplier_bps)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold whitespace-nowrap text-success">
                      +{formatSubsidyAmount(entry.amount_micros)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination list={list} />
        </div>
      )}
    </div>
  )
}
