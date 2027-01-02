import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { localized, t } from "@/lib/i18n"
import type { FingerprintVerdict, MarketFingerprint, MarketListing } from "@/lib/market"
import { cn } from "@/lib/utils"

const DUBIAS_URL = "https://github.com/Ikaleio/dubias"

const VERDICT_META: Record<
  FingerprintVerdict,
  {
    label: string
    textClass: string
    variant: "success" | "warning" | "destructive" | "secondary" | "outline"
  }
> = localized(() => ({
  mismatch: { label: t("不符"), textClass: "text-destructive", variant: "destructive" },
  doubtful: { label: t("存疑"), textClass: "text-muted-foreground", variant: "secondary" },
  near: { label: t("相近"), textClass: "text-warning", variant: "warning" },
  match: { label: t("符合"), textClass: "text-success", variant: "success" },
  failed: { label: t("未完成"), textClass: "text-muted-foreground", variant: "outline" },
  unsupported: { label: t("未收录"), textClass: "text-muted-foreground", variant: "outline" },
  disabled: { label: t("已关闭", { context: "fingerprint" }), textClass: "text-muted-foreground", variant: "outline" },
}))

const CONCLUSIVE: readonly FingerprintVerdict[] = ["mismatch", "doubtful", "near", "match"]

function evidence(fingerprint: MarketFingerprint | null) {
  if (!fingerprint) return t("等待首轮检测")
  if (fingerprint.verdict === "disabled") return t("商户关闭了这个模型的指纹检测")
  if (fingerprint.verdict === "unsupported") return t("参考库没有收录该型号，不检测")
  if (fingerprint.verdict === "failed") return fingerprint.error ?? t("检测未完成，稍后自动重试")
  return t("最像 {{top_model}}（{{percent}}%） · 所售型号排第 {{latest_rank}} · {{rounds}} 轮里 {{first_count}} 轮排第一", { top_model: fingerprint.top_model, percent: Math.round((fingerprint.top_probability ?? 0) * 100), latest_rank: fingerprint.latest_rank, rounds: fingerprint.rounds, first_count: fingerprint.first_count })
}

function summarize(listings: MarketListing[]) {
  const verdicts = listings.flatMap((l) => (l.fingerprint ? [l.fingerprint.verdict] : []))
  const conclusive = verdicts.filter((v) => CONCLUSIVE.includes(v))
  const worst = CONCLUSIVE.find((v) => conclusive.includes(v))
  if (worst) {
    const count = conclusive.filter((v) => v === worst).length
    return {
      text: `${VERDICT_META[worst].label} ${count}/${conclusive.length}`,
      className: VERDICT_META[worst].textClass,
    }
  }
  const pending = verdicts.length < listings.length
  const rest = verdicts.includes("failed") ? "failed" : verdicts[0]
  return {
    text: pending || !rest ? "—" : VERDICT_META[rest].label,
    className: "text-muted-foreground",
  }
}

export function FingerprintRow({ listings }: { listings: MarketListing[] }) {
  const summary = summarize(listings)
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-muted-foreground">{t("指纹")}</span>
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              tabIndex={0}
              className={cn("cursor-default font-mono font-semibold", summary.className)}
            />
          }
        >
          {summary.text}
        </TooltipTrigger>
        <TooltipContent className="max-w-sm space-y-1 text-xs">
          {listings.map((listing) => (
            <div key={listing.id}>
              <span className="font-mono">{listing.base_model_id}</span>
              {listing.fingerprint &&
                t("【{{verdict}}】", { verdict: VERDICT_META[listing.fingerprint.verdict].label })}{" "}
              <span className="text-muted-foreground">{evidence(listing.fingerprint)}</span>
            </div>
          ))}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

export function FingerprintSection({
  listings,
  formatTime,
}: {
  listings: MarketListing[]
  formatTime: (ms: number) => string
}) {
  return (
    <section className="space-y-2.5">
      <h3 className="text-xs font-semibold text-foreground">{t("模型指纹（最近 3 轮）")}</h3>
      <div className="divide-y rounded-xl border bg-card">
        {listings.map((listing) => {
          const fingerprint = listing.fingerprint
          const meta = fingerprint ? VERDICT_META[fingerprint.verdict] : null
          return (
            <div key={listing.id} className="space-y-1 px-3.5 py-2.5 text-[12px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-semibold text-foreground">
                  {listing.base_model_id}
                </span>
                <Badge variant={meta?.variant ?? "outline"} className="text-[11px]">
                  {meta?.label ?? t("等待检测")}
                </Badge>
                {fingerprint && fingerprint.verdict !== "disabled" && (
                  <span className="ml-auto font-mono text-[11px] text-muted-foreground">
                    {t("最新一轮 {{time}}", { time: formatTime(fingerprint.checked_at_ms) })}
                  </span>
                )}
              </div>
              <div className="break-words text-muted-foreground">{evidence(fingerprint)}</div>
            </div>
          )
        })}
      </div>
      <details className="text-[12px] text-muted-foreground">
        <summary className="cursor-pointer">{t("怎么判定")}</summary>
        <div className="mt-1.5 space-y-1 leading-relaxed">
          <p>
            {t("每轮让模型写三段约 300 个数字，用开源的")}{" "}
            <a
              href={DUBIAS_URL}
              target="_blank"
              rel="noreferrer"
              className="text-primary hover:underline"
            >
              Dubias
            </a>{" "}{t("方法和参考库比对排名，结论看最近 3 轮。")}
          </p>
          <p>{t("符合：最新一轮排第 1，且多数轮次排第 1。")}</p>
          <p>{t("相近：最新一轮排第 2 或第 3，同系列的相近版本常互换名次。")}</p>
          <p>{t("存疑：最新一轮排在第 3 名以后，或各轮结果不一致。")}</p>
          <p>{t("不符：连续 3 轮都认成同一个别的型号，且置信度都不低于 75%。")}</p>
          <p>{t("排名只认得参考库里的型号，结果是证据而不是定论；gpt-6.1-sol 与 gpt-6-astra 无法区分。")}</p>
        </div>
      </details>
    </section>
  )
}
