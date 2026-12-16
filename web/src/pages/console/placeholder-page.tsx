import { ArrowLeftIcon, CheckCircle2Icon, ConstructionIcon } from "lucide-react"
import { Link } from "react-router"

import { Badge } from "@/components/ui/badge"

export function ConsolePlaceholderPage({
  scope,
  title,
  summary,
  tables,
  features,
}: {
  scope: "平台管理 · 下一批绘制" | "开发者工作台 · 待绘制" | "商户中心 · 待绘制"
  title: string
  summary: string
  tables: string[]
  features: string[]
}) {
  return (
    <div className="mx-auto max-w-2xl py-8">
      <div className="rounded-2xl border bg-card p-6 shadow-2xs sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Badge variant="default">
            <ConstructionIcon />
            {scope}
          </Badge>
          <div className="flex flex-wrap gap-1.5">
            {tables.map((tbl) => (
              <code
                key={tbl}
                className="rounded-md border bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
              >
                {tbl}
              </code>
            ))}
          </div>
        </div>

        <h1 className="mt-4 text-xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{summary}</p>

        <div className="mt-5 space-y-2 rounded-xl border bg-background p-4">
          <div className="text-xs font-semibold text-foreground">本页已规划功能点（对应数据库表结构）</div>
          <ul className="space-y-2 pt-1 text-xs text-muted-foreground">
            {features.map((feat) => (
              <li key={feat} className="flex items-start gap-2">
                <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                <span>{feat}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3 text-xs">
          <Link
            to="/console/admin"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 font-medium text-primary-foreground transition-colors hover:bg-primary/85"
          >
            <ArrowLeftIcon className="size-3.5" />
            返回 Admin 运营总览
          </Link>
          <span className="text-muted-foreground">
            第一批核心页面确认风格后，可随时继续绘制此模块
          </span>
        </div>
      </div>
    </div>
  )
}
