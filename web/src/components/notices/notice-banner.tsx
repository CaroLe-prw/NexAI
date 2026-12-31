import { MegaphoneIcon, XIcon } from "lucide-react"

import { t } from "@/lib/i18n"
import { NOTICE_LEVEL_META, type Notice } from "@/lib/notices"
import { cn } from "@/lib/utils"

import { NoticeContent } from "./notice-content"

export function NoticeBanner({
  notice,
  onClose,
}: {
  notice: Pick<Notice, "title" | "content" | "level">
  onClose?: () => void
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 border-b px-4 py-2.5 text-xs sm:px-6",
        NOTICE_LEVEL_META[notice.level]?.bannerClass,
      )}
    >
      <MegaphoneIcon className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold break-words">{notice.title}</div>
        <NoticeContent
          text={notice.content}
          className="mt-0.5 max-h-24 overflow-y-auto text-foreground/80"
        />
      </div>
      {onClose && (
        <button
          type="button"
          aria-label={t("关闭通知")}
          onClick={onClose}
          className="shrink-0 cursor-pointer rounded-md p-0.5 hover:bg-foreground/10"
        >
          <XIcon className="size-3.5" />
        </button>
      )}
    </div>
  )
}
