import { Loader2Icon } from "lucide-react"
import { useCallback } from "react"

import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Pagination } from "@/components/ui/pagination"
import { listAdminGrantLogs, moduleLabels, type AdminGrantLog } from "@/lib/admin-access"
import { formatTimestampMinutes } from "@/lib/format"
import { localized, t } from "@/lib/i18n"
import { usePagedList, type PageRequest } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"

const ACTION_META: Record<
  AdminGrantLog["action"],
  { label: string; variant: "success" | "default" | "destructive" }
> = localized(() => ({
  granted: { label: t("设为管理员"), variant: "success" },
  updated: { label: t("修改权限"), variant: "default" },
  revoked: { label: t("移除"), variant: "destructive" },
}))

export function AdminGrantLogsDialog({ onClose }: { onClose: () => void }) {
  const loadLogs = useCallback(
    (page: PageRequest, signal?: AbortSignal) => listAdminGrantLogs(page, signal),
    [],
  )
  const logs = usePagedList(loadLogs, true, t("变更记录加载失败"))

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[90vh] max-w-4xl flex-col gap-0 overflow-hidden p-0">
        <div className="space-y-1 border-b px-6 py-5 pr-14">
          <DialogTitle>{t("权限变更记录")}</DialogTitle>
          <DialogDescription>{t("谁在什么时候设置、修改或移除了管理员")}</DialogDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
        {logs.items.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground">
            {logs.loading ? (
              <Loader2Icon className="mx-auto size-5 animate-spin" />
            ) : (
              (logs.error ?? t("还没有变更记录"))
            )}
          </div>
        ) : (
          <div className={cn(logs.loading && "opacity-60")}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">{t("时间")}</th>
                    <th className="px-4 py-3 font-medium">{t("操作人")}</th>
                    <th className="px-4 py-3 font-medium">{t("动作")}</th>
                    <th className="px-4 py-3 font-medium">{t("对象")}</th>
                    <th className="px-4 py-3 font-medium">{t("权限")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {logs.items.map((log) => {
                    const meta = ACTION_META[log.action]
                    return (
                      <tr key={log.id}>
                        <td className="px-4 py-3 font-mono whitespace-nowrap">
                          {formatTimestampMinutes(log.created_at_ms)}
                        </td>
                        <td className="px-4 py-3">{log.operator_email}</td>
                        <td className="px-4 py-3">
                          <Badge variant={meta?.variant}>{meta?.label ?? log.action}</Badge>
                        </td>
                        <td className="px-4 py-3">{log.target_email}</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {log.action === "revoked" && t("原权限：")}
                          {log.is_super ? t("超级管理员") : moduleLabels(log.modules)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <Pagination list={logs} />
          </div>
        )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
