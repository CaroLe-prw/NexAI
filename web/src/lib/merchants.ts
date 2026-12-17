import { request } from "./api"

export type MerchantStatus = "pending" | "approved" | "rejected" | "suspended"

export type Merchant = {
  id: string
  slug: string | null
  name: string
  description: string | null
  contact_email: string | null
  status: MerchantStatus
  fee_bps: number
  reject_reason: string | null
  owner_email: string
  channel_count: number
  listing_count: number
  created_at_ms: number
  reviewed_at_ms: number | null
}

export type MerchantApplicationInput = {
  name: string
  description: string
  contact_email: string
}

export const MERCHANT_SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{1,30}[A-Za-z0-9]$/

function merchantPath(id: string, action: string) {
  return `/api/admin/merchants/${encodeURIComponent(id)}/${action}`
}

export function getMyMerchantApplication(signal?: AbortSignal) {
  return request<Merchant | null>("/api/merchant/application", { signal })
}

export function submitMerchantApplication(input: MerchantApplicationInput) {
  return request<Merchant>("/api/merchant/application", { method: "POST", body: input })
}

export function listMerchants(signal?: AbortSignal) {
  return request<{ items: Merchant[] }>("/api/admin/merchants", { signal })
}

export function getNextMerchantSlug(signal?: AbortSignal) {
  return request<{ slug: string }>("/api/admin/merchants/next-slug", { signal })
}

export function approveMerchant(id: string, slug: string, feeBps: number) {
  return request<Merchant>(merchantPath(id, "approve"), {
    method: "POST",
    body: { slug, fee_bps: feeBps },
  })
}

export function rejectMerchant(id: string, reason: string) {
  return request<Merchant>(merchantPath(id, "reject"), { method: "POST", body: { reason } })
}

export function updateMerchantFee(id: string, feeBps: number) {
  return request<Merchant>(merchantPath(id, "fee"), {
    method: "PATCH",
    body: { fee_bps: feeBps },
  })
}

export function setMerchantSuspended(id: string, suspended: boolean, reason?: string) {
  return request<Merchant>(merchantPath(id, "suspension"), {
    method: "PATCH",
    body: { suspended, reason: reason ?? null },
  })
}
