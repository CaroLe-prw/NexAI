import { normalizePage, request, withQuery, type Page } from "./api"
import type { PayCurrency } from "./payment-methods"

export type { Page }

export type RechargeOrderStatus = "pending" | "paid" | "failed" | "closed" | "refunded"

export type LedgerKind =
  | "recharge"
  | "usage"
  | "earning"
  | "withdraw_freeze"
  | "withdraw_release"
  | "withdraw_paid"
  | "refund"
  | "adjustment"
  | "probe_subsidy"
  | "referral_transfer"
  | "referral_reversal"
  | "redeem"

export type ConsumerWallet = {
  id: string
  balance_micros: number
  frozen_micros: number
  updated_at_ms: number
  spend_30d_micros: number
  paid_total_micros: number
  pending_orders: number
}

export type LedgerQuery = {
  kind?: LedgerKind
  days?: number
  q?: string
  cursor?: string | null
  page?: number
  limit?: number
}

export type RechargeOrderQuery = {
  status?: RechargeOrderStatus
  q?: string
  cursor?: string | null
  page?: number
  limit?: number
}

export type LedgerEntry = {
  id: number
  kind: LedgerKind
  amount_micros: number
  balance_after_micros: number
  ref_type: string | null
  ref_id: string | null
  memo: string | null
  created_at_ms: number
}

export type RechargeOrder = {
  id: string
  amount_micros: number
  pay_method: string
  pay_method_name: string
  pay_currency: PayCurrency
  exchange_rate_micros: number
  fee_micros: number
  pay_amount_micros: number
  status: RechargeOrderStatus
  provider_trade_no: string | null
  paid_at_ms: number | null
  expires_at_ms: number | null
  created_at_ms: number
}

export type RechargeCheckout = {
  order: RechargeOrder
  pay_url: string
}

function orderPath(id: string) {
  return `/api/wallet/recharge-orders/${encodeURIComponent(id)}`
}

export async function getWallet(signal?: AbortSignal): Promise<ConsumerWallet> {
  const wallet = await request<ConsumerWallet>("/api/wallet", { signal })
  return {
    ...wallet,
    spend_30d_micros: wallet.spend_30d_micros ?? 0,
    paid_total_micros: wallet.paid_total_micros ?? 0,
    pending_orders: wallet.pending_orders ?? 0,
  }
}

export async function listLedger(query: LedgerQuery = {}, signal?: AbortSignal) {
  const page = await request<Partial<Page<LedgerEntry>>>(
    withQuery("/api/wallet/ledger", { ...query, q: query.q?.trim() }),
    { signal },
  )
  return normalizePage(page)
}

export async function listRechargeOrders(query: RechargeOrderQuery = {}, signal?: AbortSignal) {
  const page = await request<Partial<Page<RechargeOrder>>>(
    withQuery("/api/wallet/recharge-orders", { ...query, q: query.q?.trim() }),
    { signal },
  )
  return normalizePage(page)
}

export function getRechargeOrder(id: string, signal?: AbortSignal) {
  return request<RechargeOrder>(orderPath(id), { signal })
}

export function createRechargeOrder(payMethod: string, payAmountMicros: number) {
  return request<RechargeCheckout>("/api/wallet/recharge-orders", {
    method: "POST",
    body: { pay_method: payMethod, pay_amount_micros: payAmountMicros },
  })
}

export function resumeRechargeOrder(id: string) {
  return request<RechargeCheckout>(`${orderPath(id)}/pay`, { method: "POST" })
}

export function closeRechargeOrder(id: string) {
  return request<RechargeOrder>(`${orderPath(id)}/close`, { method: "POST" })
}
