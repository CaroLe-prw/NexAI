import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { formatTimestampMinutes } from "@/lib/format"
import { t } from "@/lib/i18n"
import { NOTICE_LEVEL_META, type Notice } from "@/lib/notices"

import { NoticeContent } from "./notice-content"

export function NoticePopup({
  notice,
  onClose,
}: {
  notice: Pick<Notice, "title" | "content" | "level" | "published_at_ms"> | null
  onClose: () => void
}) {
  const [shown, setShown] = useState(notice)
  if (notice && notice !== shown) setShown(notice)
  const meta = shown ? NOTICE_LEVEL_META[shown.level] : undefined

  return (
    <Dialog
      open={notice !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="flex max-h-[85vh] max-w-lg flex-col gap-4">
        {shown && (
          <>
            <div className="space-y-1.5 pr-8">
              <DialogTitle className="break-words">{shown.title}</DialogTitle>
              <DialogDescription render={<div />} className="flex items-center gap-2">
                <Badge variant={meta?.variant}>{meta?.label}</Badge>
                <span className="font-mono">{formatTimestampMinutes(shown.published_at_ms)}</span>
              </DialogDescription>
            </div>
            <NoticeContent text={shown.content} className="min-h-0 overflow-y-auto text-sm" />
            <div className="flex justify-end">
              <Button onClick={onClose}>{t("知道了")}</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
