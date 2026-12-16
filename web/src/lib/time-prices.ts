import { request } from "./api"

export type ModelTimePrice = {
  id: string
  base_model_id: string
  name: string
  start_time: string
  end_time: string
  timezone: string
  input_multiplier_bps: number
  output_multiplier_bps: number
  is_active: boolean
  created_at_ms: number
  updated_at_ms: number
}

export type TimePriceInput = Omit<ModelTimePrice, "id" | "is_active" | "created_at_ms" | "updated_at_ms">

export const TIME_PRICE_TIMEZONES = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Kolkata",
  "Asia/Dubai",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "Australia/Sydney",
  "UTC",
] as const

export const DEFAULT_TIME_PRICE_TIMEZONE = "Asia/Shanghai"

export const ALL_TIME_PRICE_TIMEZONES: readonly string[] = (() => {
  const seen = new Set<string>(TIME_PRICE_TIMEZONES)
  const extra: string[] = []
  if (typeof Intl !== "undefined" && typeof Intl.supportedValuesOf === "function") {
    for (const tz of Intl.supportedValuesOf("timeZone")) {
      if (!seen.has(tz)) {
        seen.add(tz)
        extra.push(tz)
      }
    }
    extra.sort((a, b) => a.localeCompare(b))
  }
  return [...TIME_PRICE_TIMEZONES, ...extra]
})()

function timePricePath(id: string) {
  return `/api/admin/time-prices/${encodeURIComponent(id)}`
}

export function listTimePrices(signal?: AbortSignal) {
  return request<{ items: ModelTimePrice[] }>("/api/admin/time-prices", { signal })
}

export function createTimePrice(input: TimePriceInput) {
  return request<ModelTimePrice>("/api/admin/time-prices", { method: "POST", body: input })
}

export function updateTimePrice(id: string, input: TimePriceInput) {
  return request<ModelTimePrice>(timePricePath(id), { method: "PUT", body: input })
}

export function setTimePriceActive(id: string, isActive: boolean) {
  return request<ModelTimePrice>(`${timePricePath(id)}/active`, {
    method: "PATCH",
    body: { is_active: isActive },
  })
}

export function deleteTimePrice(id: string) {
  return request<{ id: string }>(timePricePath(id), { method: "DELETE" })
}
