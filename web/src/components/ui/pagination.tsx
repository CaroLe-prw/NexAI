import { ChevronLeftIcon, ChevronRightIcon, Loader2Icon } from "lucide-react"
import { useRef } from "react"

import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { t } from "@/lib/i18n"
import { PAGE_SIZE_OPTIONS } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"

type PagedList = {
  total: number
  error: string | null
  loading: boolean
  page: number
  pageSize: number
  setPage: (page: number) => void
  setPageSize: (size: number) => void
  reload: () => void
}

function pageNumbers(current: number, last: number): (number | "start" | "end")[] {
  const pages = [1, current - 1, current, current + 1, last].filter((p) => p >= 1 && p <= last)
  const unique = [...new Set(pages)].sort((a, b) => a - b)
  const result: (number | "start" | "end")[] = []
  for (const page of unique) {
    const previous = result.at(-1)
    if (typeof previous === "number" && page - previous === 2) result.push(previous + 1)
    else if (typeof previous === "number" && page - previous > 2) {
      result.push(previous === 1 ? "start" : "end")
    }
    result.push(page)
  }
  return result
}

export function Pagination({
  list,
  unit = t("条"),
  className,
}: {
  list: PagedList
  unit?: string
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { total, page, pageSize, loading, error } = list
  const last = Math.max(1, Math.ceil(total / pageSize))

  function scrollToTop() {
    const container = ref.current?.parentElement
    if (!container) return
    container.style.scrollMarginTop = "4.5rem"
    if (container.getBoundingClientRect().top < 72) container.scrollIntoView({ block: "start" })
  }

  function goTo(next: number) {
    if (next === page || next < 1 || next > last) return
    list.setPage(next)
    scrollToTop()
  }

  return (
    <div
      ref={ref}
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-2.5 text-[12px] text-muted-foreground",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {t("共 {{total}} {{unit}} · 第 {{page}} / {{last}} 页", { total: total.toLocaleString("en-US"), unit, page, last })}
        </span>
        {loading && <Loader2Icon className="size-3.5 animate-spin" />}
        {!loading && error && (
          <span className="inline-flex items-center gap-2 text-destructive">
            {error}
            <Button size="xs" variant="outline" onClick={list.reload}>
              {t("重试")}
            </Button>
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={pageSize}
          onValueChange={(next) => {
            if (next === null || next === pageSize) return
            list.setPageSize(next)
            scrollToTop()
          }}
        >
          <SelectTrigger aria-label={t("每页条数")} className="h-7 w-auto rounded-lg px-2 text-[12px]">
            <SelectValue>{(value: number | null) => t("每页 {{value}} {{unit}}", { value: value ?? pageSize, unit })}</SelectValue>
          </SelectTrigger>
          <SelectContent align="end">
            {PAGE_SIZE_OPTIONS.map((size) => (
              <SelectItem key={size} value={size}>
                {t("每页 {{size}} {{unit}}", { size, unit })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {last > 1 && (
          <nav aria-label={t("分页")} className="flex items-center gap-1">
            <Button size="xs" variant="outline" disabled={page <= 1} onClick={() => goTo(page - 1)}>
              <ChevronLeftIcon />
              {t("上一页")}
            </Button>
            <div className="hidden items-center gap-1 sm:flex">
              {pageNumbers(page, last).map((item) =>
                typeof item === "number" ? (
                  <Button
                    key={item}
                    size="xs"
                    variant={item === page ? "default" : "ghost"}
                    aria-label={t("第 {{item}} 页", { item })}
                    aria-current={item === page ? "page" : undefined}
                    className="min-w-7 font-mono"
                    onClick={() => goTo(item)}
                  >
                    {item}
                  </Button>
                ) : (
                  <span key={item} aria-hidden className="px-1">
                    …
                  </span>
                ),
              )}
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={page >= last}
              onClick={() => goTo(page + 1)}
            >
              {t("下一页")}
              <ChevronRightIcon />
            </Button>
          </nav>
        )}
      </div>
    </div>
  )
}
