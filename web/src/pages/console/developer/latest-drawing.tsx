import { useEffect, useRef, useState } from "react"

import { t } from "@/lib/i18n"
import { merchantCode, svgDataUrl, type MarketMerchant } from "@/lib/market"
import { loadDrawing } from "@/lib/market-drawings"
import { cn } from "@/lib/utils"

import { useMarketGuest } from "./market-guest"

const PRELOAD_MARGIN = "300px"

export function LatestDrawing({
  drawingId,
  merchant,
}: {
  drawingId: number
  merchant: Pick<MarketMerchant, "slug">
}) {
  const guest = useMarketGuest() !== null
  const holder = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [drawing, setDrawing] = useState<{ svg: string | null } | null>(null)

  useEffect(() => {
    const element = holder.current
    if (!element) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setVisible(true)
        observer.disconnect()
      },
      { rootMargin: PRELOAD_MARGIN },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    loadDrawing(drawingId, guest).then(
      (svg) => {
        if (!cancelled) setDrawing({ svg })
      },
      () => {
        if (!cancelled) setDrawing({ svg: null })
      },
    )
    return () => {
      cancelled = true
    }
  }, [visible, drawingId, guest])

  return (
    <span ref={holder} className="block size-full">
      {drawing?.svg ? (
        <img
          src={svgDataUrl(drawing.svg)}
          alt={t("{{merchantCode}} 最新绘图检测", { merchantCode: merchantCode(merchant) })}
          className="size-full object-cover"
        />
      ) : (
        <span className={cn("block size-full bg-muted", !drawing && "animate-pulse")} />
      )}
    </span>
  )
}
