import { request } from "./api"
import type { GatewayChannel } from "./payment-gateways"

export type PayCurrency = "CNY" | "USD" | "USDT"

export type PaymentMethod = {
  code: string
  name: string
  description: string | null
  pay_currency: PayCurrency
  exchange_rate_micros: number
  fee_bps: number
  fee_fixed_micros: number
  min_amount_micros: number | null
  max_amount_micros: number | null
  is_active: boolean
  sort_order: number
  gateway_id: string | null
  gateway_channel: GatewayChannel | null
  updated_at_ms: number
}

export type PaymentMethodOption = Omit<
  PaymentMethod,
  "is_active" | "updated_at_ms" | "gateway_id" | "gateway_channel"
>

export type PaymentMethodInput = {
  name: string
  description: string | null
  pay_currency: PayCurrency
  exchange_rate_micros: number
  fee_bps: number
  fee_fixed_micros: number
  min_amount_micros: number | null
  max_amount_micros: number | null
  is_active: boolean
  sort_order: number
  gateway_id: string | null
  gateway_channel: GatewayChannel | null
}

function methodPath(code: string) {
  return `/api/admin/payment-methods/${encodeURIComponent(code)}`
}

export async function listPaymentMethods(signal?: AbortSignal) {
  const result = await request<{ items?: PaymentMethod[] }>("/api/admin/payment-methods", {
    signal,
  })
  return (result.items ?? []).map((m) => ({
    ...m,
    gateway_id: m.gateway_id ?? null,
    gateway_channel: m.gateway_channel ?? null,
  }))
}

export function createPaymentMethod(code: string, input: PaymentMethodInput) {
  return request<PaymentMethod>("/api/admin/payment-methods", {
    method: "POST",
    body: { code, ...input },
  })
}

export function updatePaymentMethod(code: string, input: PaymentMethodInput) {
  return request<PaymentMethod>(methodPath(code), { method: "PUT", body: input })
}

export function setPaymentMethodActive(code: string, isActive: boolean) {
  return request<PaymentMethod>(`${methodPath(code)}/active`, {
    method: "PATCH",
    body: { is_active: isActive },
  })
}

export function deletePaymentMethod(code: string) {
  return request<{ code: string }>(methodPath(code), { method: "DELETE" })
}

export async function listPaymentMethodOptions(signal?: AbortSignal) {
  const result = await request<{ items?: PaymentMethodOption[] }>("/api/payment-methods", {
    signal,
  })
  return result.items ?? []
}
