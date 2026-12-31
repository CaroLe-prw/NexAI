import { EyeIcon, Loader2Icon } from "lucide-react"
import { useState, type FormEvent } from "react"

import { NoticeBanner } from "@/components/notices/notice-banner"
import { NoticePopup } from "@/components/notices/notice-popup"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { localized, t } from "@/lib/i18n"
import {
  createNotice,
  MAX_NOTICE_CONTENT_CHARS,
  MAX_NOTICE_TITLE_CHARS,
  NOTICE_AUDIENCE_LABEL,
  NOTICE_DISPLAY_LABEL,
  NOTICE_LEVEL_META,
  updateNotice,
  type AdminNotice,
  type NoticeAudience,
  type NoticeDisplay,
  type NoticeInput,
  type NoticeLevel,
} from "@/lib/notices"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

const LEVEL_OPTIONS = localized(() => (Object.keys(NOTICE_LEVEL_META) as NoticeLevel[]).map(
  (key) => [key, NOTICE_LEVEL_META[key].label] as const,
))
const DISPLAY_OPTIONS = localized(() => Object.entries(NOTICE_DISPLAY_LABEL) as [NoticeDisplay, string][])
const AUDIENCE_OPTIONS = localized(() => Object.entries(NOTICE_AUDIENCE_LABEL) as [NoticeAudience, string][])

function toLocalInput(ms: number | null): string {
  if (ms === null) return ""
  const date = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function fromLocalInput(value: string): number | null {
  if (!value) return null
  const ms = new Date(value).getTime()
  return Number.isNaN(ms) ? null : ms
}

function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly (readonly [T, string])[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="space-y-1.5">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="grid h-10 grid-cols-3 rounded-xl border bg-muted p-1 text-xs font-medium">
        {options.map(([key, text]) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            onClick={() => onChange(key)}
            className={cn(
              "cursor-pointer rounded-lg whitespace-nowrap transition-all",
              value === key
                ? "bg-card font-semibold text-primary shadow-sm ring-1 ring-border dark:bg-white/10 dark:ring-white/15"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  )
}

export function NoticeFormDialog({
  notice,
  onClose,
  onSaved,
}: {
  notice: AdminNotice | null
  onClose: () => void
  onSaved: () => void
}) {
  const { toast } = useToast()
  const [title, setTitle] = useState(notice?.title ?? "")
  const [content, setContent] = useState(notice?.content ?? "")
  const [level, setLevel] = useState<NoticeLevel>(notice?.level ?? "info")
  const [display, setDisplay] = useState<NoticeDisplay>(notice?.display ?? "bell")
  const [audience, setAudience] = useState<NoticeAudience>(notice?.audience ?? "all")
  const [isActive, setIsActive] = useState(notice?.is_active ?? true)
  const [startsAt, setStartsAt] = useState(() => toLocalInput(notice?.starts_at_ms ?? null))
  const [endsAt, setEndsAt] = useState(() => toLocalInput(notice?.ends_at_ms ?? null))
  const [remind, setRemind] = useState(false)
  const [saving, setSaving] = useState(false)
  const [preview, setPreview] = useState<{
    title: string
    content: string
    level: NoticeLevel
    published_at_ms: number
  } | null>(null)

  function readInput(): NoticeInput | null {
    const cleanTitle = title.trim()
    const cleanContent = content.trim()
    if (!cleanTitle || [...cleanTitle].length > MAX_NOTICE_TITLE_CHARS) {
      toast.error(t("标题需为 1-{{MAX_NOTICE_TITLE_CHARS}} 个字", { MAX_NOTICE_TITLE_CHARS }), t("格式不正确"))
      return null
    }
    if (!cleanContent || [...cleanContent].length > MAX_NOTICE_CONTENT_CHARS) {
      toast.error(t("内容需为 1-{{MAX_NOTICE_CONTENT_CHARS}} 个字", { MAX_NOTICE_CONTENT_CHARS }), t("格式不正确"))
      return null
    }
    const starts = fromLocalInput(startsAt)
    const ends = fromLocalInput(endsAt)
    if (starts !== null && ends !== null && ends <= starts) {
      toast.error(t("结束时间需晚于开始时间"), t("时间不正确"))
      return null
    }
    return {
      title: cleanTitle,
      content: cleanContent,
      level,
      display,
      audience,
      is_active: isActive,
      starts_at_ms: starts,
      ends_at_ms: ends,
    }
  }

  function handlePreview() {
    const input = readInput()
    if (!input) return
    setPreview({
      title: input.title,
      content: input.content,
      level: input.level,
      published_at_ms: input.starts_at_ms ?? Date.now(),
    })
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    const input = readInput()
    if (!input) return
    if (input.is_active && input.ends_at_ms !== null && input.ends_at_ms <= Date.now()) {
      toast.error(t("结束时间已经过去，用户不会看到这条通知"), t("时间不正确"))
      return
    }
    setSaving(true)
    try {
      if (notice) await updateNotice(notice.id, input, remind)
      else await createNotice(input)
      toast.success(notice ? t("通知已更新") : t("通知已保存"), t("保存成功"))
      onSaved()
    } catch (error) {
      toast.error(errorMessage(error), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Dialog
        open
        onOpenChange={(open, details) => {
          if (open || saving || preview) return
          const target = details.event?.target
          if (target instanceof Element && target.closest("[data-slot=toast-viewport]")) return
          onClose()
        }}
      >
        <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col gap-0 overflow-hidden p-0">
          <div className="space-y-1 border-b px-6 py-5 pr-14">
            <DialogTitle>{notice ? t("编辑通知") : t("新增通知")}</DialogTitle>
            <DialogDescription>
              {t("内容按纯文本显示，支持换行，网址会自动变成链接；弹窗和横幅也会出现在铃铛里")}
            </DialogDescription>
          </div>
          <form noValidate onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
              <div className="space-y-1.5">
                <Label htmlFor="notice-title">{t("标题")}</Label>
                <Input
                  id="notice-title"
                  value={title}
                  onValueChange={setTitle}
                  maxLength={MAX_NOTICE_TITLE_CHARS}
                  placeholder={t("如：今晚 23:00 系统维护")}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="notice-content">{t("内容")}</Label>
                <textarea
                  id="notice-content"
                  rows={6}
                  maxLength={MAX_NOTICE_CONTENT_CHARS}
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  className="w-full rounded-xl border border-input bg-background p-3 text-[14px] leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <Choice label={t("级别")} options={LEVEL_OPTIONS} value={level} onChange={setLevel} />
                <Choice
                  label={t("展示方式")}
                  options={DISPLAY_OPTIONS}
                  value={display}
                  onChange={setDisplay}
                />
                <Choice
                  label={t("发给谁")}
                  options={AUDIENCE_OPTIONS}
                  value={audience}
                  onChange={setAudience}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="notice-start">{t("开始时间（不填 = 立即生效）")}</Label>
                  <Input
                    id="notice-start"
                    type="datetime-local"
                    value={startsAt}
                    onValueChange={setStartsAt}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="notice-end">{t("结束时间（不填 = 长期有效）")}</Label>
                  <Input
                    id="notice-end"
                    type="datetime-local"
                    value={endsAt}
                    onValueChange={setEndsAt}
                  />
                </div>
              </div>
              <p className="text-[12px] text-muted-foreground">{t("时间按你当前电脑的时区填写。")}</p>
              <label className="flex items-center gap-2 text-xs">
                <Switch checked={isActive} onCheckedChange={setIsActive} aria-label={t("启用通知")} />
                {t("启用（关闭后用户看不到）")}
              </label>
              {notice && (
                <label className="flex items-center gap-2 text-xs">
                  <Switch checked={remind} onCheckedChange={setRemind} aria-label={t("重新提醒所有人")} />
                  {t("重新提醒所有人（已读的人会再次收到，已读人数重新统计）")}
                </label>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 border-t px-6 py-4">
              <Button type="button" variant="outline" onClick={handlePreview}>
                <EyeIcon />
                {t("预览")}
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
                  {t("取消")}
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving && <Loader2Icon className="animate-spin" />}
                  {t("保存")}
                </Button>
              </div>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {display === "banner" ? (
        <Dialog
          open={preview !== null}
          onOpenChange={(open) => {
            if (!open) setPreview(null)
          }}
        >
          <DialogContent className="max-w-3xl space-y-4">
            <DialogTitle>{t("横幅预览")}</DialogTitle>
            {preview && (
              <div className="overflow-hidden rounded-xl border">
                <NoticeBanner notice={preview} onClose={() => setPreview(null)} />
              </div>
            )}
          </DialogContent>
        </Dialog>
      ) : (
        <NoticePopup notice={preview} onClose={() => setPreview(null)} />
      )}
    </>
  )
}
