import { request } from "./api"

export type PlatformSettings = {
  default_merchant_fee_bps: number
  updated_at_ms: number
}

export type UpdatedPlatformSettings = PlatformSettings & {
  affected_merchants: number
}

export function getPlatformSettings(signal?: AbortSignal) {
  return request<PlatformSettings>("/api/platform-settings", { signal })
}

export function updatePlatformSettings(defaultMerchantFeeBps: number) {
  return request<UpdatedPlatformSettings>("/api/admin/platform-settings", {
    method: "PUT",
    body: { default_merchant_fee_bps: defaultMerchantFeeBps },
  })
}
