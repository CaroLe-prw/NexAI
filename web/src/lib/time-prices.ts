import { request } from "./api"

import { LIST_SEPARATOR, localized, t } from "@/lib/i18n"

export type TimeWindow = {
  start_time: string
  end_time: string
}

export type ModelTimePrice = {
  id: string
  base_model_id: string
  name: string
  windows: TimeWindow[]
  weekdays: number[]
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

export const WEEKDAYS = localized(() => [
  { value: 1, label: t("一") },
  { value: 2, label: t("二") },
  { value: 3, label: t("三") },
  { value: 4, label: t("四") },
  { value: 5, label: t("五") },
  { value: 6, label: t("六") },
  { value: 7, label: t("日") },
] as const)

export const WEEKDAY_PRESETS = localized(() => [
  { label: t("每天"), days: [1, 2, 3, 4, 5, 6, 7] },
  { label: t("周一至周五"), days: [1, 2, 3, 4, 5] },
  { label: t("周末"), days: [6, 7] },
] as const)

export function sameWeekdays(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((day) => b.includes(day))
}

export function formatWeekdays(days: readonly number[]): string {
  const preset = WEEKDAY_PRESETS.find((item) => sameWeekdays(item.days, days))
  if (preset) return preset.label
  return t("周{{list}}", { list: WEEKDAYS.filter((day) => days.includes(day.value))
    .map((day) => day.label)
    .join(LIST_SEPARATOR) })
}

export const MAX_TIME_WINDOWS = 8

export const FULL_DAY_WINDOW: TimeWindow = { start_time: "00:00", end_time: "24:00" }

const MINUTES_PER_DAY = 1440

export function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0
  return Math.min(MINUTES_PER_DAY, Math.max(0, h * 60 + m))
}

function formatMinutes(minutes: number): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
}

export function toMinuteSegments({ start_time, end_time }: TimeWindow): Array<[number, number]> {
  const s = parseMinutes(start_time)
  const e = parseMinutes(end_time)
  if (s === e) return []
  return s < e ? [[s, e]] : [[0, e], [s, MINUTES_PER_DAY]]
}

export function windowsOverlap(a: TimeWindow, b: TimeWindow): boolean {
  const others = toMinuteSegments(b)
  return toMinuteSegments(a).some(([as, ae]) =>
    others.some(([bs, be]) => Math.max(as, bs) < Math.min(ae, be)),
  )
}

export function formatTimeWindow(window: TimeWindow): string {
  return `${window.start_time}~${window.end_time}`
}

export function formatTimeWindows(windows: readonly TimeWindow[]): string {
  return windows.map(formatTimeWindow).join(LIST_SEPARATOR)
}

export function validateTimeWindows(windows: readonly TimeWindow[]): string | null {
  if (windows.length === 0) return t("请至少添加一个时间段")
  if (windows.length > MAX_TIME_WINDOWS) return t("最多添加 {{MAX_TIME_WINDOWS}} 个时间段", { MAX_TIME_WINDOWS })
  for (const [i, window] of windows.entries()) {
    if (window.start_time === window.end_time) return t("第 {{value}} 个时间段的开始与结束时间不能相同", { value: i + 1 })
    const overlap = windows.slice(0, i).findIndex((other) => windowsOverlap(window, other))
    if (overlap >= 0) return t("第 {{value}} 个与第 {{value2}} 个时间段重叠", { value: overlap + 1, value2: i + 1 })
  }
  return null
}

export function nextTimeWindow(windows: readonly TimeWindow[]): TimeWindow | null {
  const gaps: Array<[number, number]> = []
  let cursor = 0
  for (const [s, e] of windows.flatMap(toMinuteSegments).sort((a, b) => a[0] - b[0])) {
    if (s > cursor) gaps.push([cursor, s])
    cursor = Math.max(cursor, e)
  }
  if (cursor < MINUTES_PER_DAY) gaps.push([cursor, MINUTES_PER_DAY])
  const last = windows.at(-1)
  const lastEnd = last ? parseMinutes(last.end_time) % MINUTES_PER_DAY : 0
  const gap = gaps.find(([s]) => s >= lastEnd) ?? gaps[0]
  if (!gap) return null
  return {
    start_time: formatMinutes(gap[0]),
    end_time: formatMinutes(Math.min(gap[1], gap[0] + 60)),
  }
}

function withDefaults(item: ModelTimePrice): ModelTimePrice {
  return {
    ...item,
    windows: item.windows ?? [],
    weekdays: item.weekdays ?? [...WEEKDAY_PRESETS[0].days],
  }
}

export async function listTimePrices(signal?: AbortSignal) {
  const data = await request<{ items?: ModelTimePrice[] }>("/api/admin/time-prices", { signal })
  return {
    items: (data?.items ?? []).map(withDefaults),
  }
}

export async function createTimePrice(input: TimePriceInput) {
  return withDefaults(
    await request<ModelTimePrice>("/api/admin/time-prices", { method: "POST", body: input }),
  )
}

export async function updateTimePrice(id: string, input: TimePriceInput) {
  return withDefaults(
    await request<ModelTimePrice>(timePricePath(id), { method: "PUT", body: input }),
  )
}

export async function setTimePriceActive(id: string, isActive: boolean) {
  return withDefaults(
    await request<ModelTimePrice>(`${timePricePath(id)}/active`, {
      method: "PATCH",
      body: { is_active: isActive },
    }),
  )
}

export function deleteTimePrice(id: string) {
  return request<{ id: string }>(timePricePath(id), { method: "DELETE" })
}
