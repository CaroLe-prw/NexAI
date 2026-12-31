import { Loader2Icon, PencilIcon, UserMinusIcon, UserPlusIcon } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { Link } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Pagination } from "@/components/ui/pagination"
import {
  listAdminGrantLogs,
  listAdmins,
  moduleLabels,
  type AdminGrant,
  type AdminGrantLog,
} from "@/lib/admin-access"
import { errorMessage } from "@/lib/api"
import { formatTimestampMinutes } from "@/lib/format"
import { isAbortError, usePagedList, type PageRequest } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"

import { AdminGrantDialog, AdminRevokeDialog } from "./admin-grant-dialog"

const ACTION_META: Record<
  AdminGrantLog["action"],
  { label: string; variant: "success" | "default" | "destructive" }
> = {
  granted: { label: "设为管理员", variant: "success" },
  updated: { label: "修改权限", variant: "default" },
  revoked: { label: "移除", variant: "destructive" },
}

export function AdminsPage() {
  const [admins, setAdmins] = useState<AdminGrant[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [editing, setEditing] = useState<AdminGrant | null>(null)
  const [revoking, setRevoking] = useState<AdminGrant | null>(null)
  const loadLogs = useCallback(
    (page: PageRequest, signal?: AbortSignal) => listAdminGrantLogs(page, signal),
    [],
  )
  const logs = usePagedList(loadLogs, true, "变更记录加载失败")

  useEffect(() => {
    const controller = new AbortController()
    listAdmins(controller.signal)
      .then((items) => {
        setAdmins(items)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!isAbortError(cause)) setError(errorMessage(cause, "管理员列表加载失败"))
      })
    return () => controller.abort()
  }, [reloadToken])

  function refresh() {
    setEditing(null)
    setRevoking(null)
    setReloadToken((n) => n + 1)
    logs.reload()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">管理员</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            超级管理员拥有全部权限；普通管理员只能使用勾选的模块。权限变更立即生效
          </p>
        </div>
        <Button size="sm" render={<Link to="/console/admin/users" />}>
          <UserPlusIcon />
          去用户列表添加
        </Button>
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
        {!admins || error ? (
          <div className="p-10 text-center text-xs text-muted-foreground">
            {error ? (
              <>
                <div className="text-sm font-semibold text-destructive">{error}</div>
                <Button
                  size="xs"
                  variant="outline"
                  className="mt-3"
                  onClick={() => setReloadToken((n) => n + 1)}
                >
                  重试
                </Button>
              </>
            ) : (
              <Loader2Icon className="mx-auto size-5 animate-spin" />
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-xs">
              <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">账号</th>
                  <th className="px-4 py-3 font-medium">类型</th>
                  <th className="px-4 py-3 font-medium">可用模块</th>
                  <th className="px-4 py-3 font-medium">授权人 / 时间</th>
                  <th className="px-4 py-3 font-medium">最近登录</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {admins.map((admin) => (
                  <tr key={admin.user_id} className="transition-colors hover:bg-muted/25">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 font-semibold">
                        {admin.email}
                        {admin.is_self && <Badge variant="outline">你</Badge>}
                        {admin.status !== "active" && <Badge variant="destructive">已禁用</Badge>}
                      </div>
                      {admin.display_name && (
                        <div className="mt-0.5 text-muted-foreground">{admin.display_name}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={admin.is_super ? "default" : "secondary"}>
                        {admin.is_super ? "超级管理员" : "普通管理员"}
                      </Badge>
                    </td>
                    <td className="max-w-72 px-4 py-3 leading-relaxed text-muted-foreground">
                      {admin.is_super ? "全部" : moduleLabels(admin.modules)}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      <div>{admin.granted_by_email ?? "—"}</div>
                      <div className="mt-0.5 font-mono">
                        {formatTimestampMinutes(admin.updated_at_ms)}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono whitespace-nowrap text-muted-foreground">
                      {formatTimestampMinutes(admin.last_login_at_ms)}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {admin.is_self ? (
                        <span className="text-muted-foreground">不能修改自己</span>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={admin.status !== "active"}
                            title={admin.status !== "active" ? "账号已禁用，请先启用" : undefined}
                            onClick={() => setEditing(admin)}
                          >
                            <PencilIcon />
                            改权限
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setRevoking(admin)}
                          >
                            <UserMinusIcon />
                            移除
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-2xl border bg-card shadow-2xs">
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <h2 className="text-sm font-semibold">变更记录</h2>
          <Badge variant="outline">{logs.total}</Badge>
        </div>
        {logs.items.length === 0 ? (
          <div className="p-8 text-center text-xs text-muted-foreground">
            {logs.loading ? (
              <Loader2Icon className="mx-auto size-5 animate-spin" />
            ) : (
              (logs.error ?? "还没有变更记录")
            )}
          </div>
        ) : (
          <div className={cn(logs.loading && "opacity-60")}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                  <tr>
                    <th className="px-4 py-3 font-medium">时间</th>
                    <th className="px-4 py-3 font-medium">操作人</th>
                    <th className="px-4 py-3 font-medium">动作</th>
                    <th className="px-4 py-3 font-medium">对象</th>
                    <th className="px-4 py-3 font-medium">权限</th>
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
                          {log.action === "revoked" && "原权限："}
                          {log.is_super ? "超级管理员" : moduleLabels(log.modules)}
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

      {editing && (
        <AdminGrantDialog
          target={{ user_id: editing.user_id, email: editing.email, access: editing }}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      {revoking && (
        <AdminRevokeDialog
          target={revoking}
          onClose={() => setRevoking(null)}
          onRevoked={refresh}
        />
      )}
    </div>
  )
}
