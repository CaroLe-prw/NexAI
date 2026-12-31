import { Popover } from "@base-ui/react/popover"
import { BellIcon } from "lucide-react"
import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { formatTimestampMinutes } from "@/lib/format"
import { t } from "@/lib/i18n"
import { NOTICE_LEVEL_META, type Notice } from "@/lib/notices"
import { cn } from "@/lib/utils"

import { NoticeContent } from "./notice-content"

export function NoticeBell({
  notices,
  onRead,
}: {
  notices: Notice[]
  onRead: (notices: Notice[]) => void
}) {
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const unread = notices.filter((notice) => !notice.is_read)

  return (
    <Popover.Root>
      <Popover.Trigger
        render={
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={unread.length > 0 ? t("通知，{{count}} 条未读", { count: unread.length }) : t("通知")}
            className="relative bg-card"
          />
        }
      >
        <BellIcon className="size-3.5" />
        {unread.length > 0 && (
          <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 font-mono text-[10px] leading-none font-bold text-white">
            {unread.length}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={8} className="z-40 outline-none">
          <Popover.Popup className="w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-xl outline-none">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <Popover.Title className="text-sm font-semibold">{t("通知")}</Popover.Title>
              <Button
                size="xs"
                variant="ghost"
                disabled={unread.length === 0}
                onClick={() => onRead(unread)}
              >
                {t("全部已读")}
              </Button>
            </div>
            {notices.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-muted-foreground">{t("暂无通知")}</div>
            ) : (
              <ul className="max-h-[60vh] divide-y overflow-y-auto overscroll-contain">
                {notices.map((notice) => {
                  const expanded = expandedId === notice.id
                  const meta = NOTICE_LEVEL_META[notice.level]
                  return (
                    <li key={notice.id} className="text-xs">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() => {
                          setExpandedId(expanded ? null : notice.id)
                          onRead([notice])
                        }}
                        className="block w-full cursor-pointer px-4 py-3 text-left transition-colors hover:bg-muted/40"
                      >
                        <span className="flex items-start gap-2">
                          <span
                            aria-label={notice.is_read ? t("已读") : t("未读")}
                            className={cn(
                              "mt-1.5 size-1.5 shrink-0 rounded-full",
                              notice.is_read ? "bg-transparent" : "bg-destructive",
                            )}
                          />
                          <span
                            className={cn(
                              "min-w-0 flex-1 break-words",
                              notice.is_read ? "text-muted-foreground" : "font-semibold",
                            )}
                          >
                            {notice.title}
                          </span>
                          {notice.level !== "info" && (
                            <Badge variant={meta?.variant}>{meta?.label}</Badge>
                          )}
                        </span>
                        {!expanded && (
                          <span className="mt-1 ml-3.5 line-clamp-1 text-muted-foreground">
                            {notice.content}
                          </span>
                        )}
                        <span className="mt-1 ml-3.5 block font-mono text-[11px] text-muted-foreground">
                          {formatTimestampMinutes(notice.published_at_ms)}
                        </span>
                      </button>
                      {expanded && (
                        <NoticeContent text={notice.content} className="pr-4 pb-3.5 pl-7.5" />
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
