import { Loader2Icon, MegaphoneIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react"
import { useCallback, useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/ui/pagination"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { formatTimestampMinutes } from "@/lib/format"
import { localized, t } from "@/lib/i18n"
import {
  announceNoticesChanged,
  deleteNotice,
  listAdminNotices,
  NOTICE_AUDIENCE_LABEL,
  NOTICE_DISPLAY_LABEL,
  NOTICE_LEVEL_META,
  NOTICE_STATUS_META,
  setNoticeActive,
  type AdminNotice,
  type NoticeStatus,
} from "@/lib/notices"
import { useDebounced, usePagedList, type PageRequest } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { NoticeFormDialog } from "./notice-form-dialog"

const STATUS_OPTIONS: readonly (readonly ["all" | NoticeStatus, string])[] = localized(() => [
  ["all", t("全部")],
  ["live", t("生效中")],
  ["scheduled", t("待生效")],
  ["expired", t("已过期")],
  ["disabled", t("已停用")],
])

export function AdminNoticesPage() {
  const { toast } = useToast()
  const [status, setStatus] = useState<"all" | NoticeStatus>("all")
  const [search, setSearch] = useState("")
  const [editing, setEditing] = useState<{ notice: AdminNotice | null } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AdminNotice | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const query = useDebounced(search.trim(), 300)
  const load = useCallback(
    (page: PageRequest, signal?: AbortSignal) =>
      listAdminNotices(
        { status: status === "all" ? undefined : status, q: query, ...page },
        signal,
      ),
    [status, query],
  )
  const list = usePagedList(load, true, t("通知加载失败"))

  function refresh() {
    list.reload()
    announceNoticesChanged()
  }

  async function handleToggle(notice: AdminNotice, active: boolean) {
    setBusyId(notice.id)
    try {
      await setNoticeActive(notice.id, active)
      toast.success(active ? t("通知已启用") : t("通知已停用，用户不会再看到"))
      refresh()
    } catch (error) {
      toast.error(errorMessage(error), t("操作失败"))
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(notice: AdminNotice) {
    try {
      await deleteNotice(notice.id)
      toast.success(t("通知已删除"))
      refresh()
    } catch (error) {
      toast.error(errorMessage(error), t("删除失败"))
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("通知管理")}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("给用户发布公告，可以只放铃铛，也可以弹窗或在控制台顶部显示横幅")}
          </p>
        </div>
        <Button size="sm" onClick={() => setEditing({ notice: null })}>
          <PlusIcon />
          {t("新增通知")}
        </Button>
      </div>

      <div className="rounded-2xl border bg-card shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <div className="relative w-full sm:w-72">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onValueChange={setSearch}
              maxLength={100}
              placeholder={t("搜索标题或内容...")}
              className="h-9 pl-8 text-xs"
            />
          </div>
          <div className="inline-flex flex-wrap rounded-xl border bg-muted/40 p-0.5 text-xs">
            {STATUS_OPTIONS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatus(key)}
                className={cn(
                  "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                  status === key
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {list.items.length === 0 ? (
          <div className="p-10 text-center text-xs text-muted-foreground">
            {list.loading ? (
              <Loader2Icon className="mx-auto size-5 animate-spin" />
            ) : list.error ? (
              <>
                <div className="text-sm font-semibold text-destructive">{list.error}</div>
                <Button size="xs" variant="outline" className="mt-3" onClick={list.reload}>
                  {t("重试")}
                </Button>
              </>
            ) : (
              <>
                <MegaphoneIcon className="mx-auto size-7 text-muted-foreground/60" />
                <div className="mt-3 text-sm font-semibold text-foreground">
                  {query || status !== "all" ? t("没有符合条件的通知") : t("还没有通知")}
                </div>
              </>
            )}
          </div>
        ) : (
          <div className={cn(list.loading && "opacity-60")}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-left text-xs">
                <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">{t("标题 / 内容")}</th>
                    <th className="px-4 py-3 font-medium">{t("级别")}</th>
                    <th className="px-4 py-3 font-medium">{t("展示方式")}</th>
                    <th className="px-4 py-3 font-medium">{t("发给谁")}</th>
                    <th className="px-4 py-3 font-medium">{t("生效时间")}</th>
                    <th className="px-4 py-3 text-right font-medium">{t("已读人数")}</th>
                    <th className="px-4 py-3 font-medium">{t("状态")}</th>
                    <th className="px-4 py-3 font-medium">{t("启用")}</th>
                    <th className="px-4 py-3 text-right font-medium">{t("操作")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {list.items.map((notice) => {
                    const level = NOTICE_LEVEL_META[notice.level]
                    const state = NOTICE_STATUS_META[notice.status]
                    return (
                      <tr key={notice.id} className="transition-colors hover:bg-muted/25">
                        <td className="max-w-72 px-4 py-3">
                          <div className="truncate font-semibold" title={notice.title}>
                            {notice.title}
                          </div>
                          <div className="mt-0.5 truncate text-muted-foreground">
                            {notice.content}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={level?.variant}>{level?.label ?? notice.level}</Badge>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {NOTICE_DISPLAY_LABEL[notice.display] ?? notice.display}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {NOTICE_AUDIENCE_LABEL[notice.audience] ?? notice.audience}
                        </td>
                        <td className="px-4 py-3 font-mono whitespace-nowrap text-muted-foreground">
                          <div>
                            {formatTimestampMinutes(notice.starts_at_ms ?? notice.created_at_ms)}
                          </div>
                          <div>
                            {t("至")}{" "}
                            {notice.ends_at_ms === null
                              ? t("长期")
                              : formatTimestampMinutes(notice.ends_at_ms)}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono">
                          {notice.read_count.toLocaleString("en-US")}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={state?.variant}>{state?.label ?? notice.status}</Badge>
                        </td>
                        <td className="px-4 py-3">
                          <Switch
                            checked={notice.is_active}
                            disabled={busyId === notice.id}
                            aria-label={t("启用 {{title}}", { title: notice.title })}
                            onCheckedChange={(checked: boolean) =>
                              void handleToggle(notice, checked)
                            }
                          />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button size="xs" variant="outline" onClick={() => setEditing({ notice })}>
                              <PencilIcon />
                              {t("编辑")}
                            </Button>
                            <Button
                              size="xs"
                              variant="ghost"
                              aria-label={t("删除 {{title}}", { title: notice.title })}
                              onClick={() => setDeleteTarget(notice)}
                            >
                              <Trash2Icon className="text-muted-foreground" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <Pagination list={list} />
          </div>
        )}
      </div>

      {editing && (
        <NoticeFormDialog
          notice={editing.notice}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            refresh()
          }}
        />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={t("删除这条通知？")}
        description={t("「{{value}}」删除后不能恢复，已读记录也会一起删除。只是不想让用户看到的话，可以改为停用。", { value: deleteTarget?.title ?? "" })}
        confirmLabel={t("确认删除")}
        tone="destructive"
        onConfirm={() => {
          if (deleteTarget) void handleDelete(deleteTarget)
        }}
      />
    </div>
  )
}
