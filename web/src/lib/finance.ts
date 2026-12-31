import { areAmountsHidden, HIDDEN_AMOUNT } from "./format"
import { normalizePage, request, withQuery, type Page } from "./api"
import { localized, t } from "./i18n"
import type { AccountFieldDef } from "./withdrawal-methods"

export type WithdrawalStatus = "pending" | "approved" | "rejected" | "paid"
export type AdminRechargeStatus = "pending" | "paid" | "failed" | "closed" | "refunded"

export type AccountEntry = {
  key: string
  label: string
  value: string
}

export type Withdrawal = {
  id: string
  merchant_id: string
  merchant_name: string
  merchant_slug: string | null
  owner_email: string
  amount_micros: number
  method: string
  method_name: string
  account_info: AccountEntry[]
  fee_micros: number
  payout_currency: string
  exchange_rate_micros: number
  payout_amount_micros: number
  status: WithdrawalStatus
  reviewed_by: string | null
  reject_reason: string | null
  paid_by: string | null
  payout_ref: string | null
  reviewed_at_ms: number | null
  paid_at_ms: number | null
  created_at_ms: number
}

export type AdminRechargeOrder = {
  id: string
  user_id: string
  user_email: string
  amount_micros: number
  pay_method: string
  pay_method_name: string
  pay_currency: string
  exchange_rate_micros: number
  fee_micros: number
  pay_amount_micros: number
  status: AdminRechargeStatus
  provider_trade_no: string | null
  gateway_channel: string | null
  refund_reason: string | null
  refunded_by: string | null
  expired: boolean
  paid_at_ms: number | null
  refunded_at_ms: number | null
  created_at_ms: number
}

export type FinanceStats = {
  pending_count: number
  pending_micros: number
  approved_count: number
  approved_micros: number
  paid_count: number
  paid_micros: number
  paid_fee_micros: number
  rejected_count: number
  recharge_paid_count: number
  recharge_paid_micros: number
  recharge_pending_count: number
  recharge_refunded_count: number
  recharge_refunded_micros: number
}

export type FinanceListQuery = {
  status?: string
  q?: string
  cursor?: string | null
  page?: number
  limit?: number
}

export type WithdrawalMethodOption = {
  code: string
  name: string
  description: string | null
  account_fields: AccountFieldDef[]
  payout_currency: string
  exchange_rate_micros: number
  fee_bps: number
  fee_fixed_micros: number
  min_amount_micros: number | null
  max_amount_micros: number | null
}

export type MerchantWallet = {
  balance_micros: number
  frozen_micros: number
  earning_total_micros: number
  subsidy_total_micros: number
  withdrawn_total_micros: number
  in_progress_count: number
  writable: boolean
}

export type CreateWithdrawalInput = {
  method: string
  amount_micros: number
  account_info: Record<string, string>
}

const EMPTY_STATS: FinanceStats = {
  pending_count: 0,
  pending_micros: 0,
  approved_count: 0,
  approved_micros: 0,
  paid_count: 0,
  paid_micros: 0,
  paid_fee_micros: 0,
  rejected_count: 0,
  recharge_paid_count: 0,
  recharge_paid_micros: 0,
  recharge_pending_count: 0,
  recharge_refunded_count: 0,
  recharge_refunded_micros: 0,
}

const EMPTY_WALLET: MerchantWallet = {
  balance_micros: 0,
  frozen_micros: 0,
  earning_total_micros: 0,
  subsidy_total_micros: 0,
  withdrawn_total_micros: 0,
  in_progress_count: 0,
  writable: false,
}

function normalizeWithdrawal(item: Withdrawal): Withdrawal {
  return {
    ...item,
    account_info: Array.isArray(item.account_info) ? item.account_info : [],
  }
}

function normalizeWithdrawalPage(page: Partial<Page<Withdrawal>>): Page<Withdrawal> {
  const normalized = normalizePage(page)
  return { ...normalized, items: normalized.items.map(normalizeWithdrawal) }
}

function listQuery(query: FinanceListQuery) {
  return {
    status: query.status === "all" ? undefined : query.status,
    q: query.q?.trim(),
    cursor: query.cursor,
    page: query.page,
    limit: query.limit,
  }
}

export async function getFinanceStats(signal?: AbortSignal): Promise<FinanceStats> {
  const stats = await request<Partial<FinanceStats>>("/api/admin/finance/stats", { signal })
  return { ...EMPTY_STATS, ...stats }
}

export async function listAdminWithdrawals(
  query: FinanceListQuery = {},
  signal?: AbortSignal,
): Promise<Page<Withdrawal>> {
  const page = await request<Partial<Page<Withdrawal>>>(
    withQuery("/api/admin/withdrawals", listQuery(query)),
    { signal },
  )
  return normalizeWithdrawalPage(page)
}

export async function approveWithdrawal(id: string): Promise<Withdrawal> {
  const item = await request<Withdrawal>(
    `/api/admin/withdrawals/${encodeURIComponent(id)}/approve`,
    {
      method: "POST",
    },
  )
  return normalizeWithdrawal(item)
}

export async function rejectWithdrawal(id: string, reason: string): Promise<Withdrawal> {
  const item = await request<Withdrawal>(
    `/api/admin/withdrawals/${encodeURIComponent(id)}/reject`,
    {
      method: "POST",
      body: { reason: reason.trim() },
    },
  )
  return normalizeWithdrawal(item)
}

export async function payWithdrawal(id: string, payoutRef: string): Promise<Withdrawal> {
  const item = await request<Withdrawal>(`/api/admin/withdrawals/${encodeURIComponent(id)}/pay`, {
    method: "POST",
    body: { payout_ref: payoutRef.trim() || null },
  })
  return normalizeWithdrawal(item)
}

export async function listAdminRechargeOrders(
  query: FinanceListQuery = {},
  signal?: AbortSignal,
): Promise<Page<AdminRechargeOrder>> {
  const page = await request<Partial<Page<AdminRechargeOrder>>>(
    withQuery("/api/admin/recharge-orders", listQuery(query)),
    { signal },
  )
  return normalizePage(page)
}

export function refundRechargeOrder(id: string, reason: string): Promise<AdminRechargeOrder> {
  return request<AdminRechargeOrder>(
    `/api/admin/recharge-orders/${encodeURIComponent(id)}/refund`,
    { method: "POST", body: { reason: reason.trim() } },
  )
}

export async function listWithdrawalMethodOptions(
  signal?: AbortSignal,
): Promise<WithdrawalMethodOption[]> {
  const data = await request<{ items?: WithdrawalMethodOption[] }>("/api/withdrawal-methods", {
    signal,
  })
  return (data?.items ?? []).map((item) => ({
    ...item,
    account_fields: item.account_fields ?? [],
  }))
}

export async function getMerchantWallet(signal?: AbortSignal): Promise<MerchantWallet> {
  const wallet = await request<Partial<MerchantWallet>>("/api/merchant/wallet", { signal })
  return { ...EMPTY_WALLET, ...wallet }
}

export async function listMerchantWithdrawals(
  query: FinanceListQuery = {},
  signal?: AbortSignal,
): Promise<Page<Withdrawal>> {
  const page = await request<Partial<Page<Withdrawal>>>(
    withQuery("/api/merchant/withdrawals", listQuery(query)),
    { signal },
  )
  return normalizeWithdrawalPage(page)
}

export async function createWithdrawal(input: CreateWithdrawalInput): Promise<Withdrawal> {
  const item = await request<Withdrawal>("/api/merchant/withdrawals", {
    method: "POST",
    body: input,
  })
  return normalizeWithdrawal(item)
}

export function quoteWithdrawal(
  amountMicros: number,
  method: Pick<WithdrawalMethodOption, "exchange_rate_micros" | "fee_bps" | "fee_fixed_micros">,
): { fee_micros: number; payout_amount_micros: number } | null {
  if (!Number.isFinite(amountMicros) || amountMicros <= 0) return null
  const fee = Math.round((amountMicros * method.fee_bps) / 10_000) + method.fee_fixed_micros
  if (fee >= amountMicros) return null
  const payout = Math.round(((amountMicros - fee) * method.exchange_rate_micros) / 1_000_000)
  if (payout <= 0) return null
  return { fee_micros: fee, payout_amount_micros: payout }
}

export const WITHDRAWAL_STATUS_META: Record<
  WithdrawalStatus,
  { label: string; variant: "warning" | "default" | "destructive" | "success" }
> = localized(() => ({
  pending: { label: t("待审核"), variant: "warning" },
  approved: { label: t("待打款"), variant: "default" },
  paid: { label: t("已打款"), variant: "success" },
  rejected: { label: t("已驳回"), variant: "destructive" },
}))

export const RECHARGE_STATUS_META: Record<
  AdminRechargeStatus,
  {
    label: string
    variant: "warning" | "success" | "destructive" | "secondary" | "outline"
  }
> = localized(() => ({
  pending: { label: t("待支付"), variant: "warning" },
  paid: { label: t("已支付"), variant: "success" },
  failed: { label: t("失败"), variant: "destructive" },
  closed: { label: t("已关闭"), variant: "secondary" },
  refunded: { label: t("已退款"), variant: "outline" },
}))

export function formatMoneyByCurrency(micros: number, currency: string, digits = 2): string {
  if (areAmountsHidden()) return HIDDEN_AMOUNT
  const formatted = (micros / 1_000_000).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  if (currency === "CNY") return `¥${formatted}`
  if (currency === "USD") return `$${formatted}`
  return `${formatted} ${currency}`
}

export function formatRateSnapshot(exchangeRateMicros: number, currency: string): string {
  const clean = (exchangeRateMicros / 1_000_000).toFixed(4).replace(/0+$/, "").replace(/\.$/, "")
  const normalized = clean.includes(".") ? clean : `${clean}.00`
  return `1 USD = ${normalized} ${currency}`
}
