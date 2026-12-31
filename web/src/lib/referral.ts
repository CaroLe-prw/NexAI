import { normalizePage, request, withQuery, type Page } from "./api"
import { formatUsdFromMicros } from "./format"
import { localized, t } from "./i18n"

export type ReferralStatus = "available" | "frozen" | "transferred" | "reversed"
export type ReferralSource = "recharge_order" | "adjustment"

export type ReferralOverview = {
  enabled: boolean
  invite_code: string | null
  rate_bps: number
  freeze_hours: number
  valid_days: number
  cap_micros: number
  invitees: number
  available_micros: number
  frozen_micros: number
  total_micros: number
}

export type ReferralReward = {
  id: number
  invitee_email: string
  source: ReferralSource
  base_micros: number
  rate_bps: number
  amount_micros: number
  status: ReferralStatus
  available_at_ms: number
  created_at_ms: number
}

export type AdminReferralReward = ReferralReward & {
  inviter_email: string
  source_ref: string
}

export type ReferralSettingsInput = {
  enabled: boolean
  admin_credit_enabled: boolean
  rate_bps: number
  freeze_hours: number
  valid_days: number
  cap_micros: number
}

export type ReferralSettings = ReferralSettingsInput & {
  referred_users: number
  today_micros: number
  total_micros: number
  outstanding_micros: number
}

export type ReferralListQuery = {
  status?: ReferralStatus
  q?: string
  page?: number
  limit?: number
}

export const REFERRAL_PATH = "/console/referral"

export const REFERRAL_STATUS_OPTIONS: readonly (readonly ["all" | ReferralStatus, string])[] = localized(() => [
  ["all", t("全部")],
  ["available", t("可转入")],
  ["frozen", t("冻结中")],
  ["transferred", t("已转出")],
  ["reversed", t("已扣回")],
])

export const REFERRAL_STATUS_META: Record<
  ReferralStatus,
  { label: string; variant: "success" | "warning" | "secondary" | "destructive" }
> = localized(() => ({
  available: { label: t("可转入"), variant: "success" },
  frozen: { label: t("冻结中"), variant: "warning" },
  transferred: { label: t("已转出"), variant: "secondary" },
  reversed: { label: t("已扣回"), variant: "destructive" },
}))

export const REFERRAL_SOURCE_LABEL: Record<ReferralSource, string> = localized(() => ({
  recharge_order: t("在线充值"),
  adjustment: t("管理员充值"),
}))

const INVITE_PARAM = "ref"
const INVITE_KEY = "nexai.invite"
const INVITE_TTL_MS = 30 * 24 * 60 * 60 * 1000
const INVITE_PATTERN = /^[2-9A-HJ-NP-Z]{8}$/

export function captureInviteCode(): boolean {
  const url = new URL(window.location.href)
  const raw = url.searchParams.get(INVITE_PARAM)
  if (raw === null) return false
  url.searchParams.delete(INVITE_PARAM)
  window.history.replaceState(window.history.state, "", url)
  return saveInviteCode(raw)
}

export function saveInviteCode(raw: string): boolean {
  const code = raw.trim().toUpperCase()
  if (!INVITE_PATTERN.test(code)) {
    if (!code) clearInviteCode()
    return false
  }
  try {
    localStorage.setItem(INVITE_KEY, JSON.stringify({ code, at: Date.now() }))
  } catch {
    return false
  }
  return true
}

export function getInviteCode(): string {
  try {
    const saved = JSON.parse(localStorage.getItem(INVITE_KEY) ?? "null") as {
      code?: unknown
      at?: unknown
    } | null
    if (typeof saved?.code !== "string" || typeof saved.at !== "number") return ""
    return Date.now() - saved.at < INVITE_TTL_MS ? saved.code : ""
  } catch {
    return ""
  }
}

export function clearInviteCode() {
  try {
    localStorage.removeItem(INVITE_KEY)
  } catch {
    return
  }
}

export function inviteLink(code: string): string {
  return `${window.location.origin}/?${INVITE_PARAM}=${code}`
}

export function formatReferralAmount(micros: number): string {
  return formatUsdFromMicros(micros, micros % 10_000 === 0 ? 2 : 4)
}

export async function getReferralEntry(signal?: AbortSignal): Promise<boolean> {
  const data = await request<{ visible?: boolean }>("/api/referral/entry", { signal })
  return data?.visible ?? false
}

export function getReferralOverview(signal?: AbortSignal) {
  return request<ReferralOverview>("/api/referral", { signal })
}

export async function listReferralRewards(query: ReferralListQuery, signal?: AbortSignal) {
  return normalizePage(
    await request<Partial<Page<ReferralReward>>>(withQuery("/api/referral/rewards", query), {
      signal,
    }),
  )
}

export function transferReferral() {
  return request<{ amount_micros: number; balance_micros: number }>("/api/referral/transfer", {
    method: "POST",
  })
}

export function getReferralSettings(signal?: AbortSignal) {
  return request<ReferralSettings>("/api/admin/referral", { signal })
}

export function updateReferralSettings(input: ReferralSettingsInput) {
  return request<ReferralSettings>("/api/admin/referral", { method: "PUT", body: input })
}

export async function listAdminReferralRewards(query: ReferralListQuery, signal?: AbortSignal) {
  return normalizePage(
    await request<Partial<Page<AdminReferralReward>>>(
      withQuery("/api/admin/referral/rewards", query),
      { signal },
    ),
  )
}
