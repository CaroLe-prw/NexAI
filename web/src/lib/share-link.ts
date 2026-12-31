import { request } from "./api"

export type ShareStatus = {
  active: { created_at_ms: number; expires_at_ms: number } | null
}

export const SHARE_PATH = "/share"
export const SHARE_DAYS = [1, 7, 30] as const

const ENDPOINT = "/api/admin/share-link"

export async function getShareStatus(signal?: AbortSignal): Promise<ShareStatus> {
  const status = await request<ShareStatus>(ENDPOINT, { signal })
  return { active: status.active ?? null }
}

export function createShareLink(days: number) {
  return request<{ token: string; expires_at_ms: number }>(ENDPOINT, {
    method: "POST",
    body: { days },
  })
}

export function revokeShareLink() {
  return request<ShareStatus>(ENDPOINT, { method: "DELETE" })
}

export function shareUrl(token: string): string {
  return `${window.location.origin}${SHARE_PATH}#${token}`
}
