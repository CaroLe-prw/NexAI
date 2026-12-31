import type { User } from "@/providers/auth-context"

import { normalizePage, request, withQuery, type Page } from "./api"
import { LIST_SEPARATOR, localized, t } from "./i18n"

export type AdminModule =
  | "overview"
  | "models"
  | "merchants"
  | "quality"
  | "users"
  | "finance"
  | "notices"
  | "settings"
  | "logs"

export type AdminAccess = { is_super: boolean; modules: AdminModule[] }

export const ADMIN_MODULES: readonly {
  key: AdminModule
  label: string
  path: string
  hint: string
  risky?: boolean
}[] = localized(() => [
  { key: "overview", label: t("运营总览"), path: "/console/admin", hint: t("查看平台收入和用量统计") },
  {
    key: "models",
    label: t("模型与定价"),
    path: "/console/admin/models",
    hint: t("修改模型、价格和分时规则"),
  },
  {
    key: "merchants",
    label: t("商户与供给"),
    path: "/console/admin/merchants",
    hint: t("审核、封禁商户，改抽成，下架报价"),
  },
  {
    key: "quality",
    label: t("质量检测"),
    path: "/console/admin/quality",
    hint: t("修改检测规则和间隔"),
  },
  {
    key: "users",
    label: t("用户与钱包"),
    path: "/console/admin/users",
    hint: t("可以给用户加减余额、禁用账号"),
    risky: true,
  },
  {
    key: "finance",
    label: t("财务审核"),
    path: "/console/admin/finance",
    hint: t("可以审核提现、确认打款和退款"),
    risky: true,
  },
  { key: "notices", label: t("通知管理"), path: "/console/admin/notices", hint: t("给用户发布公告") },
  {
    key: "settings",
    label: t("系统设置"),
    path: "/console/admin/payment-config",
    hint: t("可以改收款网关、充提方式、补贴和返利"),
    risky: true,
  },
  {
    key: "logs",
    label: t("全局调用日志"),
    path: "/console/admin/logs",
    hint: t("查看所有用户的调用记录"),
  },
])

type Viewer = Pick<User, "role" | "admin"> | null | undefined

export function isSuperAdmin(user: Viewer): boolean {
  if (user?.role !== "admin") return false
  return user.admin === undefined || user.admin?.is_super === true
}

export function canAdmin(user: Viewer, module: AdminModule): boolean {
  if (user?.role !== "admin") return false
  return isSuperAdmin(user) || (user.admin?.modules ?? []).includes(module)
}

export function canOpenAdminPath(user: Viewer, path: string): boolean {
  const clean = path.replace(/\/+$/, "")
  const module = ADMIN_MODULES.find((item) => item.path === clean)
  return module ? canAdmin(user, module.key) : isSuperAdmin(user)
}

export function adminHomePath(user: Viewer): string | null {
  return ADMIN_MODULES.find((item) => canAdmin(user, item.key))?.path ?? null
}

export function moduleLabels(modules: readonly AdminModule[]): string {
  return modules
    .map((key) => ADMIN_MODULES.find((item) => item.key === key)?.label ?? key)
    .join(LIST_SEPARATOR)
}

export type AdminGrant = AdminAccess & {
  user_id: string
  email: string
  display_name: string | null
  status: "active" | "disabled"
  granted_by_email: string | null
  is_self: boolean
  created_at_ms: number
  updated_at_ms: number
  last_login_at_ms: number | null
}

export type AdminGrantLog = AdminAccess & {
  id: number
  operator_email: string
  target_email: string
  action: "granted" | "updated" | "revoked"
  created_at_ms: number
}

const ENDPOINT = "/api/admin/admins"

export async function listAdmins(signal?: AbortSignal): Promise<AdminGrant[]> {
  const data = await request<{ items?: AdminGrant[] }>(ENDPOINT, { signal })
  return (data?.items ?? []).map((item) => ({ ...item, modules: item.modules ?? [] }))
}

export async function listAdminGrantLogs(
  query: { page?: number; limit?: number },
  signal?: AbortSignal,
) {
  const page = normalizePage(
    await request<Partial<Page<AdminGrantLog>>>(withQuery(`${ENDPOINT}/logs`, query), { signal }),
  )
  return { ...page, items: page.items.map((item) => ({ ...item, modules: item.modules ?? [] })) }
}

export function saveAdmin(userId: string, input: AdminAccess & { password: string }) {
  return request<AdminGrant>(`${ENDPOINT}/${encodeURIComponent(userId)}`, {
    method: "PUT",
    body: input,
  })
}

export function revokeAdmin(userId: string, password: string) {
  return request<{ user_id: string }>(`${ENDPOINT}/${encodeURIComponent(userId)}/revoke`, {
    method: "POST",
    body: { password },
  })
}
