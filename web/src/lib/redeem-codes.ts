import { normalizePage, request, withQuery, type Page } from "./api"
import { csvCell } from "./csv"
import type { PageRequest } from "./use-paged-list"

import { localized, t } from "@/lib/i18n"

export type RedeemCodeStatus = "unused" | "used" | "expired" | "voided"

export const MAX_REDEEM_BATCH = 500
export const MAX_REDEEM_AMOUNT_MICROS = 10_000_000_000
export const MAX_REDEEM_MEMO_CHARS = 100

export const REDEEM_STATUS_META: Record<
  RedeemCodeStatus,
  { label: string; variant: "success" | "secondary" | "warning" | "outline" }
> = localized(() => ({
  unused: { label: t("未使用"), variant: "success" },
  used: { label: t("已使用"), variant: "outline" },
  expired: { label: t("已过期"), variant: "warning" },
  voided: { label: t("已作废"), variant: "secondary" },
}))

export type RedeemCode = {
  id: string
  batch_id: string
  code_hint: string
  amount_micros: number
  memo: string | null
  status: RedeemCodeStatus
  created_by: string
  used_by: string | null
  expires_at_ms: number | null
  used_at_ms: number | null
  voided_at_ms: number | null
  created_at_ms: number
}

export type PlainRedeemCode = {
  code: string
  amount_micros: number
  status: RedeemCodeStatus
}

export type RedeemBatchInput = {
  amount_micros: number
  count: number
  expires_at_ms: number | null
  memo: string | null
}

const ADMIN_PATH = "/api/admin/redeem-codes"

function codePath(id: string, action: string) {
  return `${ADMIN_PATH}/${encodeURIComponent(id)}/${action}`
}

export function redeemCode(code: string) {
  return request<{ amount_micros: number; balance_micros: number }>("/api/wallet/redeem", {
    method: "POST",
    body: { code },
  })
}

export async function listRedeemCodes(
  query: { status: "all" | RedeemCodeStatus; q: string } & PageRequest,
  signal?: AbortSignal,
) {
  const page = await request<Partial<Page<RedeemCode>>>(
    withQuery(ADMIN_PATH, { ...query, q: query.q.trim() }),
    { signal },
  )
  return normalizePage(page)
}

export async function createRedeemCodes(input: RedeemBatchInput): Promise<PlainRedeemCode[]> {
  const data = await request<{ items?: PlainRedeemCode[] }>(ADMIN_PATH, {
    method: "POST",
    body: input,
  })
  return data?.items ?? []
}

export function revealRedeemCode(id: string) {
  return request<PlainRedeemCode>(codePath(id, "reveal"), { method: "POST" })
}

export async function revealRedeemBatch(batchId: string): Promise<PlainRedeemCode[]> {
  const data = await request<{ items?: PlainRedeemCode[] }>(
    `${ADMIN_PATH}/batches/${encodeURIComponent(batchId)}/reveal`,
    { method: "POST" },
  )
  return data?.items ?? []
}

export function voidRedeemCode(id: string) {
  return request<RedeemCode>(codePath(id, "void"), { method: "POST" })
}

export function downloadRedeemCodes(codes: PlainRedeemCode[]) {
  const rows = codes.map((item) =>
    [item.code, item.amount_micros / 1_000_000, item.status].map(csvCell).join(","),
  )
  const csv = `\uFEFFcode,amount_usd,status\n${rows.join("\n")}`
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }))
  const link = document.createElement("a")
  link.href = url
  link.download = `gollm-redeem-codes-${codes.length}.csv`
  link.click()
  URL.revokeObjectURL(url)
}
