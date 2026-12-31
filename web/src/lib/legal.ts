import { request } from "./api"

export type LegalKind = "terms" | "privacy"

export type LegalDocument = { content: string; published_at_ms: number }

export const LEGAL_META: Record<LegalKind, { title: string; path: string }> = {
  terms: { title: "服务条款", path: "/terms" },
  privacy: { title: "隐私政策", path: "/privacy" },
}

export const MAX_LEGAL_CHARS = 50_000
export const LEGAL_PLACEHOLDER = "【待"

type LegalView = { document?: LegalDocument | null } | null

export async function getLegalDocument(
  kind: LegalKind,
  signal?: AbortSignal,
): Promise<LegalDocument | null> {
  const data = await request<LegalView>(`/api/public/legal/${kind}`, { signal })
  return data?.document ?? null
}

export async function publishLegalDocument(
  kind: LegalKind,
  content: string,
): Promise<LegalDocument | null> {
  const data = await request<LegalView>(`/api/admin/legal/${kind}`, {
    method: "PUT",
    body: { content },
  })
  return data?.document ?? null
}
