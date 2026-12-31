import { ChevronLeftIcon, ChevronRightIcon, Loader2Icon, XIcon } from "lucide-react"
import { Fragment, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"

import { CLAUSE_SEPARATOR, t } from "@/lib/i18n"
import { localizeReason } from "@/lib/quality-reasons"
import { errorMessage } from "@/lib/api"
import { listQualityProbes, MODEL_SOURCE_LABEL, svgDataUrl, type QualityProbe } from "@/lib/market"
import { cn } from "@/lib/utils"

const HISTORY_LIMIT = 96

function pad(n: number) {
  return String(n).padStart(2, "0")
}

function dayLabel(ms: number) {
  const d = new Date(ms)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function clockLabel(ms: number) {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function tileLabel(probe: QualityProbe) {
  if (probe.svg) return null
  if (probe.verdict === "error") {
    if (probe.truncated) return t("未写完")
    return probe.reasons.some((r) => r.includes("超过")) ? t("超时") : t("失败")
  }
  return t("无图")
}

function caption(probe: QualityProbe) {
  if (probe.verdict === "passed") return t("检测通过 · SVG 可解析、有动画、含本次校验码")
  if (probe.verdict === "failed") return t("未通过 · {{list}}", { list: probe.reasons.map(localizeReason).join(CLAUSE_SEPARATOR) })
  return t("未完成 · {{value}}", { value: probe.reasons[0] ? localizeReason(probe.reasons[0]) : t("上游未正常响应") })
}

export function PelicanLightbox({
  open,
  onClose,
  channelId,
  title,
}: {
  open: boolean
  onClose: () => void
  channelId: string
  title: string
}) {
  if (!open) return null
  return createPortal(
    <LightboxBody channelId={channelId} title={title} onClose={onClose} />,
    document.body,
  )
}

function LightboxBody({
  channelId,
  title,
  onClose,
}: {
  channelId: string
  title: string
  onClose: () => void
}) {
  const [items, setItems] = useState<QualityProbe[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [index, setIndex] = useState(0)
  const stripRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    listQualityProbes(channelId, "pelican", HISTORY_LIMIT, controller.signal)
      .then((res) => {
        setItems(res.items)
        const firstWithSvg = res.items.findIndex((item) => item.svg)
        setIndex(firstWithSvg >= 0 ? firstWithSvg : 0)
        setError(null)
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return
        setError(errorMessage(err, t("加载绘图记录失败")))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [channelId])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose()
      if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1))
      if (e.key === "ArrowRight") setIndex((i) => Math.min(items.length - 1, i + 1))
    }
    window.addEventListener("keydown", onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      window.removeEventListener("keydown", onKey)
      document.body.style.overflow = previousOverflow
    }
  }, [items.length, onClose])

  useEffect(() => {
    const strip = stripRef.current
    const active = strip?.querySelector<HTMLElement>(`[data-index="${index}"]`)
    active?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" })
  }, [index])

  const current = items[index] ?? null
  const newest = items[0]
  const oldest = items[items.length - 1]
  const days =
    newest && oldest
      ? Math.max(1, Math.ceil((newest.created_at_ms - oldest.created_at_ms) / 86_400_000))
      : 0

  return (
    <div
      className="fixed inset-0 z-[100] flex flex-col bg-black/90 text-white"
      role="dialog"
      aria-modal="true"
      aria-label={t("{{title}} 绘图记录", { title })}
    >
      <div className="flex shrink-0 items-center justify-between px-5 py-3 text-sm">
        <div className="flex items-baseline gap-2">
          <span className="font-semibold">{title}</span>
          <span className="text-white/60">
            {days > 0 ? t("近 {{days}} 天的绘图记录", { days }) : t("绘图记录")}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          aria-label={t("关闭")}
        >
          <XIcon className="size-5" />
        </button>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center px-16">
        {loading ? (
          <Loader2Icon className="size-6 animate-spin text-white/60" />
        ) : error ? (
          <div className="text-sm text-red-300">{error}</div>
        ) : !current ? (
          <div className="text-sm text-white/60">{t("暂无绘图检测记录")}</div>
        ) : current.svg ? (
          <img
            key={current.id}
            src={svgDataUrl(current.svg)}
            alt={t("绘图 {{dayLabel}} {{clockLabel}}", { dayLabel: dayLabel(current.created_at_ms), clockLabel: clockLabel(current.created_at_ms) })}
            className="max-h-full max-w-full rounded-xl bg-white object-contain shadow-2xl"
          />
        ) : (
          <div className="flex aspect-[3/2] h-1/2 max-w-full flex-col items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-6 text-center">
            <div className="text-2xl font-semibold text-white/80">{tileLabel(current)}</div>
            <div className="max-w-xl text-xs text-white/60">{current.reasons.map(localizeReason).join(CLAUSE_SEPARATOR)}</div>
          </div>
        )}

        {items.length > 1 && (
          <>
            <button
              type="button"
              disabled={index === 0}
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              className="absolute top-1/2 left-4 -translate-y-1/2 rounded-full bg-white/10 p-2 transition-colors hover:bg-white/20 disabled:opacity-30"
              aria-label={t("较新一张")}
            >
              <ChevronLeftIcon className="size-5" />
            </button>
            <button
              type="button"
              disabled={index >= items.length - 1}
              onClick={() => setIndex((i) => Math.min(items.length - 1, i + 1))}
              className="absolute top-1/2 right-4 -translate-y-1/2 rounded-full bg-white/10 p-2 transition-colors hover:bg-white/20 disabled:opacity-30"
              aria-label={t("较早一张")}
            >
              <ChevronRightIcon className="size-5" />
            </button>
          </>
        )}
      </div>

      {current && (
        <div className="shrink-0 space-y-1 px-5 pt-3 text-center">
          <div
            className={cn(
              "text-sm",
              current.verdict === "passed"
                ? "text-white"
                : current.verdict === "failed"
                  ? "text-red-300"
                  : "text-amber-300",
            )}
          >
            {caption(current)}
          </div>
          <div className="font-mono text-xs text-white/60">
            {dayLabel(current.created_at_ms)} {clockLabel(current.created_at_ms)} ·{" "}
            {current.base_model_id}{t("（{{source}}）", { source: MODEL_SOURCE_LABEL[current.model_source] })}
            {current.scene ? ` · ${current.scene}` : ""} · {index + 1} / {items.length}
            {items.length >= HISTORY_LIMIT ? "+" : ""}
          </div>
        </div>
      )}

      <div ref={stripRef} className="flex shrink-0 items-end gap-2 overflow-x-auto px-5 pt-3 pb-4">
        {items.map((item, i) => {
          const newDay = i === 0 || dayLabel(items[i - 1].created_at_ms) !== dayLabel(item.created_at_ms)
          const label = tileLabel(item)
          return (
            <Fragment key={item.id}>
              {newDay && (
                <div className="flex h-14 shrink-0 items-center px-1 font-mono text-[12px] text-white/50">
                  {dayLabel(item.created_at_ms)}
                </div>
              )}
              <button
                type="button"
                data-index={i}
                onClick={() => setIndex(i)}
                className="flex shrink-0 flex-col items-center gap-1"
              >
                <span
                  className={cn(
                    "flex h-14 w-20 items-center justify-center overflow-hidden rounded-md border-2 bg-white/5 text-[12px] text-white/60 transition-all",
                    i === index ? "border-white" : "border-transparent opacity-70 hover:opacity-100",
                    item.verdict === "failed" && i !== index && "border-red-400/60",
                  )}
                >
                  {item.svg ? (
                    <img
                      src={svgDataUrl(item.svg)}
                      alt=""
                      className="size-full bg-white object-cover"
                      loading="lazy"
                    />
                  ) : (
                    label
                  )}
                </span>
                <span
                  className={cn(
                    "font-mono text-[11px]",
                    i === index ? "text-white" : "text-white/50",
                  )}
                >
                  {clockLabel(item.created_at_ms)}
                </span>
              </button>
            </Fragment>
          )
        })}
      </div>
    </div>
  )
}
