import { request, withQuery } from "./api"
import { type Language, localized, t } from "./i18n"

export type LegalKind = "terms" | "privacy"

export type LegalDocument = {
  content: string
  language?: Language
  published_at_ms: number
}

export const LEGAL_META: Record<LegalKind, { title: string; path: string }> = localized(() => ({
  terms: { title: t("服务条款"), path: "/terms" },
  privacy: { title: t("隐私政策"), path: "/privacy" },
}))

export const MAX_LEGAL_CHARS = 50_000
export const LEGAL_PLACEHOLDER = "【待"

type LegalView = { document?: LegalDocument | null } | null

export async function getLegalDocument(
  kind: LegalKind,
  options: { language: Language; exact?: boolean },
  signal?: AbortSignal,
): Promise<LegalDocument | null> {
  const data = await request<LegalView>(withQuery(`/api/public/legal/${kind}`, options), {
    signal,
  })
  return data?.document ?? null
}

export async function publishLegalDocument(
  kind: LegalKind,
  language: Language,
  content: string,
): Promise<LegalDocument | null> {
  const data = await request<LegalView>(`/api/admin/legal/${kind}`, {
    method: "PUT",
    body: { content, language },
  })
  return data?.document ?? null
}
