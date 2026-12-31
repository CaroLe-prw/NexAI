import { request } from "./api"
import { localized, t } from "./i18n"

export type QualityKind = "candy" | "pelican"
export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh"

export const QUALITY_KIND_META: Record<QualityKind, { label: string; description: string }> = localized(() => ({
  candy: {
    label: t("糖果推理题"),
    description: t("每次随机生成糖果数量并由程序算出正确答案，只比对回答最后一行的「最终答案」，用于发现降智或掉包。"),
  },
  pelican: {
    label: t("动物绘图 SVG"),
    description: t("随机动物、交通工具与场景 + 随机校验码，要求输出带动画的 SVG；检查能否解析、是否有动画、是否写出校验码、是否过于简单，并保存 SVG 供查看。"),
  },
}))

export const REASONING_EFFORTS: readonly ReasoningEffort[] = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]

export const DEFAULT_INTERVAL_SECS = 300
export const MIN_INTERVAL_MINUTES = 1
export const MAX_INTERVAL_MINUTES = 1440

export type QualityRule = {
  id: string
  kind: QualityKind
  tier_id: string | null
  tier_vendor: string | null
  tier_name: string | null
  model_ids: string[]
  fallback_any: boolean
  reasoning_effort: ReasoningEffort | null
  enabled: boolean
  interval_secs: number
  last_run_at_ms: number | null
  updated_at_ms: number
}

export type QualityRuleInput = {
  kind: QualityKind
  tier_id: string | null
  model_ids: string[]
  fallback_any: boolean
  reasoning_effort: ReasoningEffort | null
  enabled: boolean
  interval_secs: number
}

function normalizeRule(rule: QualityRule): QualityRule {
  return {
    ...rule,
    model_ids: rule.model_ids ?? [],
    interval_secs: rule.interval_secs ?? DEFAULT_INTERVAL_SECS,
    last_run_at_ms: rule.last_run_at_ms ?? null,
  }
}

export function formatInterval(secs: number): string {
  if (secs % 3600 === 0) return t("每 {{value}} 小时", { value: secs / 3600 })
  if (secs % 60 === 0) return t("每 {{value}} 分钟", { value: secs / 60 })
  return t("每 {{secs}} 秒", { secs })
}

function rulePath(id: string) {
  return `/api/admin/quality-probe-rules/${encodeURIComponent(id)}`
}

export async function listQualityRules(signal?: AbortSignal) {
  const data = await request<{ items: QualityRule[] }>("/api/admin/quality-probe-rules", { signal })
  return { items: (data.items ?? []).map(normalizeRule) }
}

export async function createQualityRule(input: QualityRuleInput) {
  return normalizeRule(
    await request<QualityRule>("/api/admin/quality-probe-rules", { method: "POST", body: input }),
  )
}

export async function updateQualityRule(id: string, input: QualityRuleInput) {
  return normalizeRule(await request<QualityRule>(rulePath(id), { method: "PUT", body: input }))
}

export function deleteQualityRule(id: string) {
  return request<{ id: string }>(rulePath(id), { method: "DELETE" })
}
