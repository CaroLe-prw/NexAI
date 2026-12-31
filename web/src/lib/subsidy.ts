import { normalizePage, request, withQuery, type Page } from "./api"
import { formatUsdFromMicros } from "./format"
import { localized, t } from "./i18n"

export type SubsidyKind = "probe" | "pelican" | "candy" | "fingerprint"

export const SUBSIDY_KIND_LABEL: Record<SubsidyKind, string> = localized(() => ({
  probe: t("探测"),
  pelican: t("绘图"),
  candy: t("糖果题"),
  fingerprint: t("指纹"),
}))

export type SubsidyEntry = {
  id: number
  channel_name: string
  base_model_id: string
  upstream_model: string
  kind: SubsidyKind
  input_tokens: number
  output_tokens: number
  billed_input_tokens: number
  billed_output_tokens: number
  multiplier_bps: number
  amount_micros: number
  created_at_ms: number
}

export type SubsidySettings = {
  enabled: boolean
  today_micros: number
  yesterday_micros: number
  last_30d_micros: number
}

export function formatSubsidyAmount(micros: number): string {
  return formatUsdFromMicros(micros, 6)
}

const SETTINGS_PATH = "/api/admin/probe-subsidy"

export async function listMerchantSubsidies(
  query: { status?: SubsidyKind; page?: number; limit?: number },
  signal?: AbortSignal,
) {
  const data = await request<Partial<Page<SubsidyEntry> & { total_amount_micros: number }>>(
    withQuery("/api/merchant/subsidies", query),
    { signal },
  )
  return { ...normalizePage(data), total_amount_micros: data?.total_amount_micros ?? null }
}

export function getSubsidySettings(signal?: AbortSignal) {
  return request<SubsidySettings>(SETTINGS_PATH, { signal })
}

export function updateSubsidySettings(enabled: boolean) {
  return request<SubsidySettings>(SETTINGS_PATH, { method: "PUT", body: { enabled } })
}
