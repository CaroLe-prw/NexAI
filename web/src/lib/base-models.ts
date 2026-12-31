import { request } from "./api"
import type { ImagePrices } from "./image-prices"

export type BaseModel = {
  id: string
  display_name: string
  vendor: string
  description: string
  context_length: number
  input_price_micros: number
  output_price_micros: number
  cache_read_price_micros: number | null
  cache_write_5m_price_micros: number | null
  cache_write_1h_price_micros: number | null
  long_context_enabled: boolean
  long_context_threshold: number | null
  long_context_input_multiplier_bps: number
  long_context_output_multiplier_bps: number
  tag_ids: string[]
  is_active: boolean
  price_source_key: string | null
  image_prices_micros: ImagePrices | null
  created_at_ms: number
  updated_at_ms: number
}

export type BaseModelInput = Omit<BaseModel, "id" | "created_at_ms" | "updated_at_ms">

export type BaseModelDraft = BaseModelInput & { id: string }

export function toBaseModelInput(model: BaseModel): BaseModelInput {
  const { id: _id, created_at_ms: _created, updated_at_ms: _updated, ...input } = model
  return input
}

function modelPath(id: string) {
  return `/api/admin/base-models/${encodeURIComponent(id)}`
}

export function listBaseModels(signal?: AbortSignal) {
  return request<{ items: BaseModel[] }>("/api/admin/base-models", { signal })
}

export function createBaseModel(draft: BaseModelDraft) {
  return request<BaseModel>("/api/admin/base-models", { method: "POST", body: draft })
}

export function updateBaseModel(id: string, input: BaseModelInput) {
  return request<BaseModel>(modelPath(id), { method: "PUT", body: input })
}

export function setBaseModelActive(id: string, isActive: boolean) {
  return request<BaseModel>(`${modelPath(id)}/active`, {
    method: "PATCH",
    body: { is_active: isActive },
  })
}

export function deleteBaseModel(id: string) {
  return request<{ id: string }>(modelPath(id), { method: "DELETE" })
}

export type BatchCreateResult = {
  created: BaseModel[]
  skipped: { id: string; reason: string }[]
}

export function batchCreateBaseModels(items: BaseModelDraft[]) {
  return request<BatchCreateResult>("/api/admin/base-models/batch", {
    method: "POST",
    body: { items },
  })
}
