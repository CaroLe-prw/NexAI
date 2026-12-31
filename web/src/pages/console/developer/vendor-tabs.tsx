import { CheckCircle2Icon, ImageIcon } from "lucide-react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { t } from "@/lib/i18n"
import { IMAGE_CATEGORY_KEY, type VendorCategory } from "@/lib/market"
import { cn } from "@/lib/utils"

export function CategoryIcon({
  category,
  className,
}: {
  category: Pick<VendorCategory, "key" | "vendor">
  className?: string
}) {
  return category.key === IMAGE_CATEGORY_KEY ? (
    <ImageIcon className={cn("text-primary", className)} />
  ) : (
    <ProviderIcon provider={category.vendor} className={className} />
  )
}

export function VendorTabs({
  categories,
  value,
  onValueChange,
}: {
  categories: VendorCategory[]
  value: string
  onValueChange: (value: string) => void
}) {
  return (
    <div role="group" aria-label={t("按厂商分类")} className="flex gap-3 overflow-x-auto pb-2">
      {categories.map((category) => {
        const selected = category.key === value
        return (
          <button
            key={category.key}
            type="button"
            aria-pressed={selected}
            onClick={() => onValueChange(category.key)}
            className={cn(
              "flex w-48 shrink-0 items-center justify-between gap-3 rounded-2xl border-2 bg-card px-3.5 py-3 text-left shadow-2xs outline-none transition-colors focus-visible:border-primary",
              selected ? "border-foreground" : "border-border hover:border-foreground/30",
            )}
          >
            <span className="min-w-0 space-y-1.5">
              <span className="block truncate text-sm font-semibold text-foreground">
                {category.vendor}
              </span>
              <span className="flex items-center gap-1 text-[12px] whitespace-nowrap text-muted-foreground">
                <CheckCircle2Icon
                  className={cn(
                    "size-3.5 shrink-0",
                    category.available > 0 ? "text-success" : "text-muted-foreground/50",
                  )}
                />
                {t("{{available}}可用/共{{total}}", { available: category.available, total: category.total })}
              </span>
            </span>
            <span className="flex size-11 shrink-0 items-center justify-center rounded-full border bg-background">
              <CategoryIcon category={category} className="size-6" />
            </span>
          </button>
        )
      })}
    </div>
  )
}
