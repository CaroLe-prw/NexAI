import { Popover } from "@base-ui/react/popover"
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { useState } from "react"

import { localized, t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const WEEKDAYS = localized(() => [t("一"), t("二"), t("三"), t("四"), t("五"), t("六"), t("日")])

function toValue(year: number, month: number, day: number): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${year}-${pad(month + 1)}-${pad(day)}`
}

function monthOf(value: string): { year: number; month: number } {
  const [year, month] = value.split("-").map(Number)
  if (year && month) return { year, month: month - 1 }
  const now = new Date()
  return { year: now.getFullYear(), month: now.getMonth() }
}

export function DateSelect({
  value,
  min,
  onValueChange,
  "aria-label": ariaLabel,
  className,
}: {
  value: string
  min?: string
  onValueChange: (value: string) => void
  "aria-label": string
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [view, setView] = useState(() => monthOf(value))
  const leading = (new Date(view.year, view.month, 1).getDay() + 6) % 7
  const dayCount = new Date(view.year, view.month + 1, 0).getDate()
  const minMonth = min?.slice(0, 7)
  const canGoBack = !minMonth || toValue(view.year, view.month, 1).slice(0, 7) > minMonth

  function shiftMonth(delta: number) {
    const next = new Date(view.year, view.month + delta, 1)
    setView({ year: next.getFullYear(), month: next.getMonth() })
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setView(monthOf(value))
        setOpen(next)
      }}
    >
      <Popover.Trigger
        aria-label={`${ariaLabel}${t("：")}${value || t("未选择")}`}
        className={cn(
          "inline-flex h-8 items-center justify-between gap-2 rounded-lg border border-input bg-background px-2.5 font-mono text-xs text-foreground transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20",
          className,
        )}
      >
        {value || t("选择日期")}
        <CalendarIcon className="size-3.5 text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="start" className="z-[60] outline-none">
          <Popover.Popup
            data-slot="date-select-content"
            className="w-64 rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl outline-none"
          >
            <div className="mb-2 flex items-center justify-between">
              <button
                type="button"
                aria-label={t("上个月")}
                disabled={!canGoBack}
                onClick={() => shiftMonth(-1)}
                className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
              >
                <ChevronLeftIcon className="size-4" />
              </button>
              <span className="text-xs font-semibold" aria-live="polite">
                {t("{{year}} 年 {{value}} 月", { year: view.year, value: view.month + 1 })}
              </span>
              <button
                type="button"
                aria-label={t("下个月")}
                onClick={() => shiftMonth(1)}
                className="flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ChevronRightIcon className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
              {WEEKDAYS.map((weekday) => (
                <span key={weekday} className="py-1 text-[11px] text-muted-foreground">
                  {weekday}
                </span>
              ))}
              {Array.from({ length: dayCount }, (_, index) => {
                const date = toValue(view.year, view.month, index + 1)
                const selected = date === value
                return (
                  <button
                    key={date}
                    type="button"
                    aria-label={date}
                    aria-pressed={selected}
                    disabled={min !== undefined && date < min}
                    style={index === 0 ? { gridColumnStart: leading + 1 } : undefined}
                    onClick={() => {
                      onValueChange(date)
                      setOpen(false)
                    }}
                    className={cn(
                      "flex h-8 items-center justify-center rounded-lg font-mono transition-colors disabled:pointer-events-none disabled:opacity-30",
                      selected ? "bg-primary text-primary-foreground" : "hover:bg-accent",
                    )}
                  >
                    {index + 1}
                  </button>
                )
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
