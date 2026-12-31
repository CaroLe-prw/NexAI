import { Combobox } from "@base-ui/react/combobox"
import { CheckIcon, ChevronDownIcon, SearchIcon, XIcon } from "lucide-react"
import { Fragment, useMemo, useState, type ReactNode } from "react"

import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export type SearchableSelectOption = {
  value: string
  label: string
  /** 额外参与搜索匹配的关键词（如厂商、模型 ID 等） */
  keywords?: string[]
  /** 列表项与触发器渲染内容，默认展示 label */
  render?: ReactNode
  /** 仅触发器展示的自定义内容，默认回退到 render / label */
  triggerRender?: ReactNode
  /** 未输入搜索词时在该项下方显示分割线 */
  separatorAfter?: boolean
}

function matchesOption(item: SearchableSelectOption, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return true
  if (item.label.toLowerCase().includes(q)) return true
  if (item.value.toLowerCase().includes(q)) return true
  return item.keywords?.some((kw) => kw.toLowerCase().includes(q)) ?? false
}

export function SearchableSelect({
  id,
  value,
  onValueChange,
  options,
  placeholder = t("请选择"),
  searchPlaceholder = t("输入关键词搜索…"),
  emptyText = t("无匹配选项"),
  ariaLabel,
  disabled = false,
  allowCustom = false,
  renderCustomOption,
  className,
  contentClassName,
  align = "start",
}: {
  id?: string
  value: string
  onValueChange: (value: string) => void
  options: SearchableSelectOption[]
  placeholder?: string
  searchPlaceholder?: string
  emptyText?: string
  ariaLabel?: string
  disabled?: boolean
  allowCustom?: boolean
  renderCustomOption?: (query: string) => ReactNode
  className?: string
  contentClassName?: string
  align?: "start" | "center" | "end"
}) {
  const [query, setQuery] = useState("")
  const trimmedQuery = query.trim()

  const effectiveOptions = useMemo(() => {
    if (!allowCustom || !trimmedQuery) return options
    const exists = options.some(
      (opt) =>
        opt.value.toLowerCase() === trimmedQuery.toLowerCase() ||
        opt.label.toLowerCase() === trimmedQuery.toLowerCase(),
    )
    if (exists) return options
    return [
      ...options,
      {
        value: trimmedQuery,
        label: trimmedQuery,
        render: renderCustomOption ? (
          renderCustomOption(trimmedQuery)
        ) : (
          <span className="truncate text-primary">{t("使用「{{trimmedQuery}}」", { trimmedQuery })}</span>
        ),
      },
    ]
  }, [allowCustom, options, renderCustomOption, trimmedQuery])

  const selectedOption = useMemo(
    () => effectiveOptions.find((opt) => opt.value === value) ?? null,
    [effectiveOptions, value],
  )

  return (
    <Combobox.Root
      items={effectiveOptions}
      value={selectedOption}
      inputValue={query}
      onInputValueChange={setQuery}
      onValueChange={(next) => {
        if (next) onValueChange(next.value)
      }}
      onOpenChange={(open) => {
        if (open) setQuery("")
      }}
      onOpenChangeComplete={(open) => {
        if (!open) setQuery("")
      }}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringLabel={(item) => item.label}
      itemToStringValue={(item) => item.value}
      filter={matchesOption}
      disabled={disabled}
      autoHighlight
    >
      <Combobox.Trigger
        id={id}
        aria-label={ariaLabel}
        className={cn(
          "flex h-10 w-full items-center justify-between gap-2 rounded-xl border border-input bg-background px-3 text-xs text-foreground transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20 disabled:pointer-events-none disabled:opacity-50",
          className,
        )}
      >
        <Combobox.Value>
          {(selected: SearchableSelectOption | null) =>
            selected ? (
              <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
                {selected.triggerRender ?? selected.render ?? (
                  <span className="truncate">{selected.label}</span>
                )}
              </span>
            ) : (
              <span className="truncate text-muted-foreground">{placeholder}</span>
            )
          }
        </Combobox.Value>
        <Combobox.Icon className="shrink-0 text-muted-foreground">
          <ChevronDownIcon className="size-3.5" />
        </Combobox.Icon>
      </Combobox.Trigger>

      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} align={align} className="z-[60] outline-none">
          <Combobox.Popup
            className={cn(
              "min-w-(--anchor-width) origin-(--transform-origin) rounded-xl border bg-popover text-popover-foreground shadow-xl outline-none transition-all duration-120 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0",
              contentClassName,
            )}
          >
            <div className="flex items-center border-b px-2.5 py-1.5">
              <SearchIcon className="mr-2 size-3.5 shrink-0 text-muted-foreground" />
              <Combobox.Input
                placeholder={searchPlaceholder}
                className="h-6 w-full bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
              />
              {query && (
                <button
                  type="button"
                  aria-label={t("清空搜索")}
                  onClick={() => setQuery("")}
                  className="ml-1 rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              )}
            </div>

            <Combobox.Empty>
              <span className="block px-3 py-4 text-center text-xs text-muted-foreground">
                {emptyText}
              </span>
            </Combobox.Empty>

            <Combobox.List className="max-h-64 overflow-y-auto overscroll-contain p-1">
              {(item: SearchableSelectOption) => (
                <Fragment key={item.value}>
                  <Combobox.Item
                    value={item}
                    className="relative flex w-full cursor-pointer items-center gap-2 rounded-lg py-1.5 pr-7 pl-2 text-xs outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      {item.render ?? <span className="truncate">{item.label}</span>}
                    </span>
                    <Combobox.ItemIndicator className="absolute right-2 flex size-3.5 items-center justify-center text-primary">
                      <CheckIcon className="size-3.5" />
                    </Combobox.ItemIndicator>
                  </Combobox.Item>
                  {item.separatorAfter && !query.trim() && (
                    <Combobox.Separator className="my-1 h-px bg-border" />
                  )}
                </Fragment>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}
