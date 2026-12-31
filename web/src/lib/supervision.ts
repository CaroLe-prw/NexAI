import { request } from "./api"
import type { ChannelProtocol, ChannelStatus, ListingStatus } from "./channels"
import type { MerchantStatus } from "./merchants"
import type { ImagePrices } from "./image-prices"

export type AdminListing = {
  id: string
  merchant_id: string
  merchant_name: string
  merchant_slug: string | null
  merchant_status: MerchantStatus
  fee_bps: number
  channel_id: string
  channel_name: string
  channel_status: ChannelStatus
  base_model_id: string
  base_model_name: string
  base_model_vendor: string
  base_model_active: boolean
  input_price_micros: number
  output_price_micros: number
  image_prices_micros?: ImagePrices | null
  is_image?: boolean
  upstream_model: string
  multiplier_bps: number
  rpm_limit: number | null
  status: ListingStatus
  ban_reason: string | null
  banned_at_ms: number | null
  today_requests: number
  avg_ttft_ms: number | null
  updated_at_ms: number
}

export type AdminChannel = {
  id: string
  merchant_id: string
  merchant_name: string
  merchant_slug: string | null
  merchant_status: MerchantStatus
  name: string
  tier_id: string | null
  tier_vendor: string | null
  tier_name: string | null
  protocol: ChannelProtocol
  base_url: string
  api_key_hint: string
  rpm_limit: number | null
  status: ChannelStatus
  last_latency_ms: number | null
  last_error: string | null
  last_checked_at_ms: number | null
  listing_count: number
  active_listing_count: number
}

export function listAdminListings(signal?: AbortSignal) {
  return request<{ items: AdminListing[] }>("/api/admin/listings", { signal })
}

export function setAdminListingBan(id: string, banned: boolean, reason?: string) {
  return request<AdminListing>(`/api/admin/listings/${encodeURIComponent(id)}/ban`, {
    method: "PATCH",
    body: { banned, reason },
  })
}

export function listAdminChannels(signal?: AbortSignal) {
  return request<{ items: AdminChannel[] }>("/api/admin/channels", { signal })
}

export function probeAdminChannel(id: string) {
  return request<AdminChannel>(`/api/admin/channels/${encodeURIComponent(id)}/probe`, {
    method: "POST",
  })
}
