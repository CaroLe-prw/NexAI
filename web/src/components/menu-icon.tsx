import { AppWindowIcon } from "lucide-react"

import { svgDataUrl } from "@/lib/market"
import { cn } from "@/lib/utils"

export function MenuIcon({ svg, className }: { svg: string | null; className?: string }) {
  if (!svg) return <AppWindowIcon className={className} />
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block bg-current", className)}
      style={{ mask: `url("${svgDataUrl(svg)}") center / contain no-repeat` }}
    />
  )
}
