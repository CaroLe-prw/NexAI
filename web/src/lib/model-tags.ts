import { request } from "./api"

export type TagCategory = "capability" | "modality" | "feature"

export type ModelTag = {
  id: string
  name: string
  category: TagCategory
  sort_order: number
}

export type ModelTagView = ModelTag & {
  usage_count: number
}

export type TagInput = Omit<ModelTag, "id">

export function listTags(signal?: AbortSignal) {
  return request<{ items: ModelTagView[] }>("/api/admin/tags", { signal })
}

export function createTag(tag: ModelTag) {
  return request<ModelTagView>("/api/admin/tags", { method: "POST", body: tag })
}

export function updateTag(id: string, input: TagInput) {
  return request<ModelTagView>(`/api/admin/tags/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: input,
  })
}

export function deleteTag(id: string) {
  return request<{ id: string }>(`/api/admin/tags/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
}
