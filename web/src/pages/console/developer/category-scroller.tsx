import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { t } from "@/lib/i18n"
import type { VendorCategory } from "@/lib/market"
import { cn } from "@/lib/utils"

type CategoryItem = Pick<VendorCategory, "key" | "label" | "vendor" | "total">

const SCROLL_RATIO = 0.7

export function CategoryScroller({
  items,
  value,
  onValueChange,
}: {
  items: CategoryItem[]
  value: string
  onValueChange: (key: string) => void
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const itemKeys = items.map((item) => `${item.key}:${item.total}`).join()

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const measure = () => {
      const left = scroller.scrollLeft > 1
      const right = scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1
      setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    scroller.addEventListener("scroll", measure, { passive: true })
    return () => {
      observer.disconnect()
      scroller.removeEventListener("scroll", measure)
    }
  }, [itemKeys])

  function scrollBy(direction: -1 | 1) {
    const scroller = scrollerRef.current
    scroller?.scrollBy({
      left: direction * scroller.clientWidth * SCROLL_RATIO,
      behavior: "smooth",
    })
  }

  return (
    <div className="flex items-center gap-1.5">
      {(edges.left || edges.right) && (
        <ScrollButton direction={-1} disabled={!edges.left} onClick={() => scrollBy(-1)} />
      )}
      <div
        ref={scrollerRef}
        role="group"
        aria-label={t("按模型分类筛选")}
        className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={value === item.key}
            onClick={(event) => {
              onValueChange(item.key)
              event.currentTarget.scrollIntoView({
                behavior: "smooth",
                block: "nearest",
                inline: "center",
              })
            }}
            className={cn(
              "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors",
              value === item.key
                ? "border-primary bg-primary/10 text-primary"
                : "bg-background text-muted-foreground hover:text-foreground",
            )}
          >
            {item.vendor && <ProviderIcon provider={item.vendor} className="size-3.5 shrink-0" />}
            <span>{item.label}</span>
            <span className="font-mono text-[11px] opacity-75">{item.total}</span>
          </button>
        ))}
      </div>
      {(edges.left || edges.right) && (
        <ScrollButton direction={1} disabled={!edges.right} onClick={() => scrollBy(1)} />
      )}
    </div>
  )
}

function ScrollButton({
  direction,
  disabled,
  onClick,
}: {
  direction: -1 | 1
  disabled: boolean
  onClick: () => void
}) {
  const Icon = direction < 0 ? ChevronLeftIcon : ChevronRightIcon
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={direction < 0 ? t("向左滑动") : t("向右滑动")}
      className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border bg-background text-muted-foreground transition-colors hover:text-foreground disabled:cursor-default disabled:opacity-35"
    >
      <Icon className="size-3.5" />
    </button>
  )
}
