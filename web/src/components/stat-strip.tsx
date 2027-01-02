import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

export type Stat = {
  label: string
  value: ReactNode
  note?: ReactNode
  alert?: boolean
}

const COLUMNS: Record<number, string> = {
  4: "xl:grid-cols-4",
  5: "sm:grid-cols-3 xl:grid-cols-5",
}

export function StatStrip({ items }: { items: Stat[] }) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-x-6 gap-y-4 rounded-2xl border bg-card p-5 shadow-2xs",
        COLUMNS[items.length],
      )}
    >
      {items.map(({ label, value, note, alert }) => (
        <div key={label} className="min-w-0">
          <div className="text-xs text-muted-foreground">{label}</div>
          <div className="mt-1 font-mono text-lg font-bold text-foreground">{value}</div>
          {note && (
            <div
              className={cn(
                "mt-0.5 text-[12px]",
                alert ? "font-medium text-destructive" : "text-muted-foreground",
              )}
            >
              {note}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
