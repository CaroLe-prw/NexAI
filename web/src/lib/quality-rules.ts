import { request } from "./api"

export type QualityKind = "candy" | "pelican"
export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh"

export const QUALITY_KIND_META: Record<QualityKind, { label: string; description: string }> = {
  candy: {
    label: "糖果推理题",
    description: "每次随机生成糖果数量并由程序算出正确答案，只比对回答最后一行的「最终答案」，用于发现降智或掉包。",
  },
  pelican: {
    label: "鹈鹕骑自行车 SVG",
    description: "随机场景 + 随机校验码，要求输出带动画的 SVG；检查能否解析、是否有动画、是否写出校验码、是否过于简单，并保存 SVG 供查看。",
  },
}

export const REASONING_EFFORTS: readonly ReasoningEffort[] = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]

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
  updated_at_ms: number
}

export type QualityRuleInput = {
  kind: QualityKind
  tier_id: string | null
  model_ids: string[]
  fallback_any: boolean
  reasoning_effort: ReasoningEffort | null
  enabled: boolean
}

function rulePath(id: string) {
  return `/api/admin/quality-probe-rules/${encodeURIComponent(id)}`
}

export function listQualityRules(signal?: AbortSignal) {
  return request<{ items: QualityRule[] }>("/api/admin/quality-probe-rules", { signal })
}

export function createQualityRule(input: QualityRuleInput) {
  return request<QualityRule>("/api/admin/quality-probe-rules", { method: "POST", body: input })
}

export function updateQualityRule(id: string, input: QualityRuleInput) {
  return request<QualityRule>(rulePath(id), { method: "PUT", body: input })
}

export function deleteQualityRule(id: string) {
  return request<{ id: string }>(rulePath(id), { method: "DELETE" })
}
