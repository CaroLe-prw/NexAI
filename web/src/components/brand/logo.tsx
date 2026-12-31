import { Link } from "react-router"

import { cn } from "@/lib/utils"

/** GoLLM 品牌标识（来自原型的 G 字节点图形） */
export function LogoMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground",
        className
      )}
    >
      <svg className="size-[62%]" viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <path
          d="M22.9 10.2A9 9 0 1 0 25 16H16"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="22.9" cy="10.2" r="2.2" fill="currentColor" />
        <circle cx="16" cy="16" r="2.5" fill="var(--primary)" stroke="currentColor" strokeWidth="2" />
      </svg>
    </div>
  )
}

export function Logo({ to = "/", compact = false }: { to?: string; compact?: boolean }) {
  return (
    <Link to={to} className="flex shrink-0 items-center gap-2.5">
      <LogoMark />
      <span
        className={cn("text-base font-bold tracking-tight", compact && "sr-only sm:not-sr-only")}
      >
        GoLLM
      </span>
    </Link>
  )
}
