import { normalizePage, request, withQuery, type Page } from "./api"
import type { LedgerKind } from "./wallet"

export type UserRole = "user" | "admin"
export type UserStatus = "active" | "disabled"
export type WalletKind = "consumer" | "merchant"
export type LedgerGroup =
  | "adjustment"
  | "recharge"
  | "usage"
  | "earning"
  | "subsidy"
  | "referral"
  | "refund"
  | "withdraw"

export type AdminWallet = {
  id: string
  kind: WalletKind
  balance_micros: number
  frozen_micros: number
  updated_at_ms: number
}

export type AdminUser = {
  id: string
  email: string
  display_name: string | null
  role: UserRole
  status: UserStatus
  last_login_at_ms: number | null
  created_at_ms: number
  oauth_providers: string[]
  active_sessions: number
  merchant_name: string | null
  merchant_slug: string | null
  consumer_wallet: AdminWallet | null
  merchant_wallet: AdminWallet | null
}

export type AdminLedgerEntry = {
  id: number
  wallet_id: string
  user_id: string
  user_email: string
  wallet_kind: WalletKind
  kind: LedgerKind
  amount_micros: number
  balance_after_micros: number
  ref_type: string | null
  ref_id: string | null
  memo: string | null
  operator_email: string | null
  created_at_ms: number
}

export type AdminUserStats = {
  total: number
  active: number
  disabled: number
  admins: number
  merchants: number
  negative_balance: number
  consumer_total_micros: number
  merchant_total_micros: number
  merchant_frozen_micros: number
  adjustment_count: number
  adjustment_net_micros: number
  online_sessions: number
}

export type AdminUserQuery = {
  role?: UserRole
  status?: UserStatus
  merchant_only?: boolean
  negative_only?: boolean
  q?: string
  cursor?: string | null
  page?: number
  limit?: number
}

export type AdminLedgerQuery = {
  user_id?: string
  wallet_kind?: WalletKind
  group?: LedgerGroup
  q?: string
  cursor?: string | null
  page?: number
  limit?: number
}

export type WalletAdjustmentInput = {
  user_id: string
  wallet_kind: WalletKind
  amount_micros: number
  ref_id: string
  memo: string
}

export type WalletAdjustmentResult = {
  entry: AdminLedgerEntry
  balance_micros: number
}

const EMPTY_STATS: AdminUserStats = {
  total: 0,
  active: 0,
  disabled: 0,
  admins: 0,
  merchants: 0,
  negative_balance: 0,
  consumer_total_micros: 0,
  merchant_total_micros: 0,
  merchant_frozen_micros: 0,
  adjustment_count: 0,
  adjustment_net_micros: 0,
  online_sessions: 0,
}

function normalizeUser(user: AdminUser): AdminUser {
  return {
    ...user,
    oauth_providers: user.oauth_providers ?? [],
    active_sessions: user.active_sessions ?? 0,
    consumer_wallet: user.consumer_wallet ?? null,
    merchant_wallet: user.merchant_wallet ?? null,
  }
}

function userPath(id: string) {
  return `/api/admin/users/${encodeURIComponent(id)}`
}

export async function listAdminUsers(
  query: AdminUserQuery = {},
  signal?: AbortSignal,
): Promise<Page<AdminUser>> {
  const page = await request<Partial<Page<AdminUser>>>(
    withQuery("/api/admin/users", { ...query, q: query.q?.trim() }),
    { signal },
  )
  const normalized = normalizePage(page)
  return { ...normalized, items: normalized.items.map(normalizeUser) }
}

export async function getAdminUser(id: string, signal?: AbortSignal) {
  return normalizeUser(await request<AdminUser>(userPath(id), { signal }))
}

export async function getAdminUserStats(signal?: AbortSignal): Promise<AdminUserStats> {
  const stats = await request<Partial<AdminUserStats>>("/api/admin/users/stats", { signal })
  return { ...EMPTY_STATS, ...stats }
}

export async function listAdminLedger(
  query: AdminLedgerQuery = {},
  signal?: AbortSignal,
): Promise<Page<AdminLedgerEntry>> {
  const page = await request<Partial<Page<AdminLedgerEntry>>>(
    withQuery("/api/admin/ledger", { ...query, q: query.q?.trim() }),
    { signal },
  )
  return normalizePage(page)
}

export function updateAdminUserStatus(id: string, status: UserStatus) {
  return request<{ id: string; status: UserStatus; revoked_sessions: number }>(
    `${userPath(id)}/status`,
    { method: "PUT", body: { status } },
  )
}

export function revokeAdminUserSessions(id: string) {
  return request<{ id: string; revoked_sessions: number }>(`${userPath(id)}/sessions/revoke`, {
    method: "POST",
  })
}

export function createWalletAdjustment(input: WalletAdjustmentInput) {
  return request<WalletAdjustmentResult>("/api/admin/wallet-adjustments", {
    method: "POST",
    body: input,
  })
}
