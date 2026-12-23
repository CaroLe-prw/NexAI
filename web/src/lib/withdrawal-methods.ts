import { request } from "./api"
import type { PayCurrency } from "./payment-methods"

export type AccountFieldDef = {
  key: string
  label: string
  placeholder?: string
  required: boolean
}

export type WithdrawalMethod = {
  code: string
  name: string
  description: string | null
  account_fields: AccountFieldDef[]
  payout_currency: PayCurrency
  exchange_rate_micros: number
  fee_bps: number
  fee_fixed_micros: number
  min_amount_micros: number | null
  max_amount_micros: number | null
  is_active: boolean
  sort_order: number
  updated_at_ms: number
}

export type WithdrawalMethodInput = Omit<WithdrawalMethod, "code" | "updated_at_ms">

function methodPath(code: string) {
  return `/api/admin/withdrawal-methods/${encodeURIComponent(code)}`
}

function normalize(method: WithdrawalMethod): WithdrawalMethod {
  return { ...method, account_fields: method.account_fields ?? [] }
}

export async function listWithdrawalMethods(signal?: AbortSignal) {
  const result = await request<{ items?: WithdrawalMethod[] }>("/api/admin/withdrawal-methods", {
    signal,
  })
  return (result.items ?? []).map(normalize)
}

export async function createWithdrawalMethod(code: string, input: WithdrawalMethodInput) {
  const saved = await request<WithdrawalMethod>("/api/admin/withdrawal-methods", {
    method: "POST",
    body: { code, ...input },
  })
  return normalize(saved)
}

export async function updateWithdrawalMethod(code: string, input: WithdrawalMethodInput) {
  const saved = await request<WithdrawalMethod>(methodPath(code), { method: "PUT", body: input })
  return normalize(saved)
}

export async function setWithdrawalMethodActive(code: string, isActive: boolean) {
  const saved = await request<WithdrawalMethod>(`${methodPath(code)}/active`, {
    method: "PATCH",
    body: { is_active: isActive },
  })
  return normalize(saved)
}

export function deleteWithdrawalMethod(code: string) {
  return request<{ code: string }>(methodPath(code), { method: "DELETE" })
}
