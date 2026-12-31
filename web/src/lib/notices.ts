import { normalizePage, request, withQuery, type Page } from "./api"
import { localized, t } from "./i18n"

export type NoticeLevel = "info" | "important" | "urgent"
export type NoticeDisplay = "bell" | "popup" | "banner"
export type NoticeAudience = "all" | "merchants" | "admins"
export type NoticeStatus = "live" | "scheduled" | "expired" | "disabled"

export type Notice = {
  id: number
  title: string
  content: string
  level: NoticeLevel
  display: NoticeDisplay
  revision: number
  is_read: boolean
  published_at_ms: number
}

export type NoticeInput = {
  title: string
  content: string
  level: NoticeLevel
  display: NoticeDisplay
  audience: NoticeAudience
  is_active: boolean
  starts_at_ms: number | null
  ends_at_ms: number | null
}

export type AdminNotice = NoticeInput & {
  id: number
  status: NoticeStatus
  read_count: number
  created_at_ms: number
  updated_at_ms: number
}

type BadgeVariant = "default" | "secondary" | "outline" | "success" | "warning" | "destructive"

export const NOTICE_LEVEL_META: Record<
  NoticeLevel,
  { label: string; variant: BadgeVariant; bannerClass: string }
> = localized(() => ({
  info: {
    label: t("普通"),
    variant: "default",
    bannerClass: "border-primary/25 bg-primary/8 text-primary",
  },
  important: {
    label: t("重要"),
    variant: "warning",
    bannerClass: "border-warning/30 bg-warning/10 text-warning",
  },
  urgent: {
    label: t("紧急"),
    variant: "destructive",
    bannerClass: "border-destructive/30 bg-destructive/10 text-destructive",
  },
}))

export const NOTICE_DISPLAY_LABEL: Record<NoticeDisplay, string> = localized(() => ({
  bell: t("仅铃铛"),
  popup: t("弹窗"),
  banner: t("顶部横幅"),
}))

export const NOTICE_AUDIENCE_LABEL: Record<NoticeAudience, string> = localized(() => ({
  all: t("全部用户"),
  merchants: t("仅商户"),
  admins: t("仅管理员"),
}))

export const NOTICE_STATUS_META: Record<NoticeStatus, { label: string; variant: BadgeVariant }> = localized(() => ({
  live: { label: t("生效中"), variant: "success" },
  scheduled: { label: t("待生效"), variant: "warning" },
  expired: { label: t("已过期"), variant: "secondary" },
  disabled: { label: t("已停用"), variant: "outline" },
}))

export const MAX_NOTICE_TITLE_CHARS = 100
export const MAX_NOTICE_CONTENT_CHARS = 5_000

const CHANGED_EVENT = "nexai:notices-changed"
const ADMIN_PATH = "/api/admin/notices"

export function announceNoticesChanged() {
  window.dispatchEvent(new Event(CHANGED_EVENT))
}

export function onNoticesChanged(listener: () => void): () => void {
  window.addEventListener(CHANGED_EVENT, listener)
  return () => window.removeEventListener(CHANGED_EVENT, listener)
}

export async function listNotices(signal?: AbortSignal): Promise<Notice[]> {
  const data = await request<{ items?: Notice[] }>("/api/notices", { signal })
  return data?.items ?? []
}

export function markNoticesRead(notices: Notice[]) {
  return request<{ marked: number }>("/api/notices/read", {
    method: "POST",
    body: { items: notices.map(({ id, revision }) => ({ id, revision })) },
  })
}

export async function listAdminNotices(
  query: { status?: NoticeStatus; q?: string; page?: number; limit?: number },
  signal?: AbortSignal,
) {
  return normalizePage(
    await request<Partial<Page<AdminNotice>>>(withQuery(ADMIN_PATH, query), { signal }),
  )
}

export function createNotice(input: NoticeInput) {
  return request<AdminNotice>(ADMIN_PATH, { method: "POST", body: input })
}

export function updateNotice(id: number, input: NoticeInput, remind: boolean) {
  return request<AdminNotice>(`${ADMIN_PATH}/${id}`, { method: "PUT", body: { ...input, remind } })
}

export function setNoticeActive(id: number, isActive: boolean) {
  return request<AdminNotice>(`${ADMIN_PATH}/${id}/active`, {
    method: "PATCH",
    body: { is_active: isActive },
  })
}

export function deleteNotice(id: number) {
  return request<{ id: number }>(`${ADMIN_PATH}/${id}`, { method: "DELETE" })
}
