import { Link } from "react-router"

import { cn } from "@/lib/utils"

/** NexAI 品牌标识（来自原型的 N 字节点图形） */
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
          d="M8 23V9L24 23V9"
          stroke="currentColor"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="8" cy="23" r="2.2" fill="currentColor" />
        <circle cx="8" cy="9" r="2.2" fill="currentColor" />
        <circle cx="24" cy="23" r="2.2" fill="currentColor" />
        <circle cx="24" cy="9" r="2.2" fill="currentColor" />
        <circle cx="16" cy="16" r="2.5" fill="var(--primary)" stroke="currentColor" strokeWidth="2" />
      </svg>
    </div>
  )
}

export function Logo({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="flex shrink-0 items-center gap-2.5">
      <LogoMark />
      <span className="text-base font-bold tracking-tight">NexAI</span>
    </Link>
  )
}
