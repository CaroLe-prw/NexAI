import { request } from "./api"

export type ChannelTier = {
  id: string
  vendor: string
  name: string
  description: string | null
  sort_order: number
  is_active: boolean
  is_image?: boolean
  channel_count: number
  updated_at_ms: number
}

export type ChannelTierOption = {
  id: string
  vendor: string
  name: string
  description: string | null
  is_image?: boolean
}

export type ChannelTierInput = {
  vendor: string
  name: string
  description: string | null
  sort_order: number
  is_active: boolean
  is_image?: boolean
}

function tierPath(id: string) {
  return `/api/admin/channel-tiers/${encodeURIComponent(id)}`
}

export function listChannelTiers(signal?: AbortSignal) {
  return request<{ items: ChannelTier[] }>("/api/admin/channel-tiers", { signal })
}

export function createChannelTier(input: ChannelTierInput) {
  return request<ChannelTier>("/api/admin/channel-tiers", { method: "POST", body: input })
}

export function updateChannelTier(id: string, input: ChannelTierInput) {
  return request<ChannelTier>(tierPath(id), { method: "PUT", body: input })
}

export function setChannelTierActive(id: string, isActive: boolean) {
  return request<ChannelTier>(`${tierPath(id)}/active`, {
    method: "PATCH",
    body: { is_active: isActive },
  })
}

export function deleteChannelTier(id: string) {
  return request<{ id: string }>(tierPath(id), { method: "DELETE" })
}

export function listMerchantChannelTiers(signal?: AbortSignal) {
  return request<{ items: ChannelTierOption[] }>("/api/merchant/channel-tiers", { signal })
}
