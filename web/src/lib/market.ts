import { request } from "./api"
import type { ChannelProtocol, TimePriceMode } from "./channels"
import { formatTokens } from "./format"
import type { TagCategory } from "./model-tags"
import type { ImagePrices } from "./image-prices"

import { CLAUSE_SEPARATOR, localized, t } from "@/lib/i18n"

export type MarketWindow = "2h" | "6h" | "12h" | "24h" | "7d"
export type MarketHealth = "healthy" | "fluctuating" | "degraded" | "unknown"
export const MARKET_HEALTH_META: Record<
  MarketHealth,
  { label: string; dotClass: string; textClass: string }
> = localized(() => ({
  healthy: { label: t("正常"), dotClass: "bg-success", textClass: "text-success" },
  fluctuating: { label: t("偶发波动"), dotClass: "bg-warning", textClass: "text-warning" },
  degraded: { label: t("需要关注"), dotClass: "bg-destructive", textClass: "text-destructive" },
  unknown: {
    label: t("暂无数据"),
    dotClass: "bg-muted-foreground/40",
    textClass: "text-muted-foreground",
  },
}))

export const MODEL_AVAILABILITY_LABEL: Record<string, string> = localized(() => ({
  true: t("可用：最近一次监测成功"),
  false: t("不可用：最近一次监测失败"),
  null: t("暂无监测数据"),
}))

export type MarketSlotState = "ok" | "warn" | "err" | "none"

export type MarketTimelineSlot = {
  state: MarketSlotState
  passed: number
  total: number
  failed_models: string[]
}

export const MARKET_WINDOWS: readonly MarketWindow[] = ["2h", "6h", "12h", "24h", "7d"]

export type MarketTag = {
  id: string
  name: string
  category: TagCategory
}

export type MarketTimePrice = {
  name: string
  timezone: string
  weekdays: number[]
  start_times: string[]
  end_times: string[]
  input_multiplier_bps: number
  output_multiplier_bps: number
  in_effect: boolean
}

export type FingerprintVerdict =
  | "match"
  | "near"
  | "doubtful"
  | "mismatch"
  | "failed"
  | "unsupported"
  | "disabled"

export type MarketFingerprint = {
  verdict: FingerprintVerdict
  rounds: number
  first_count: number
  latest_rank: number | null
  top_model: string | null
  top_probability: number | null
  error: string | null
  checked_at_ms: number
}

export type MarketImagePriceChange = {
  to_prices_micros: ImagePrices
  effective_at_ms: number
}

export type MarketListing = {
  id: string
  base_model_id: string
  base_model_name: string
  vendor: string
  context_length: number | null
  input_price_micros: number
  output_price_micros: number
  cache_read_price_micros: number | null
  is_image: boolean
  image_prices_micros: ImagePrices | null
  image_price_change: MarketImagePriceChange | null
  tag_ids: string[]
  tier_vendor: string | null
  tier_name: string | null
  protocol: ChannelProtocol
  multiplier_bps: number
  rpm_limit: number | null
  time_price_mode: TimePriceMode
  time_input_bps: number
  time_output_bps: number
  time_prices: MarketTimePrice[]
  injected_probe: number | null
  injected_user: number | null
  injected_user_samples: number
  fingerprint: MarketFingerprint | null
  long_context_threshold?: number | null
  long_context_input_bps?: number | null
  long_context_output_bps?: number | null
  available: boolean | null
  avg_ttft_ms: number | null
  today_requests: number
}

export type MarketQualityKind = "candy" | "pelican"
export type MarketQualityVerdict = "passed" | "failed" | "error"
export type MarketModelSource = "primary" | "fallback" | "any"

export type MarketQualityLast = {
  id: number
  verdict: MarketQualityVerdict
  reasons: string[]
  base_model_id: string
  model_source: MarketModelSource
  answer: number | null
  expected_answer: number | null
  has_svg: boolean
  created_at_ms: number
}

export type MarketQualityStat = {
  kind: MarketQualityKind
  passed: number
  failed: number
  errors: number
  last: MarketQualityLast | null
}

export type QualityProbe = {
  id: number
  kind: MarketQualityKind
  verdict: MarketQualityVerdict
  reasons: string[]
  base_model_id: string
  model_source: MarketModelSource
  reasoning_effort: string | null
  scene: string | null
  expected_answer: number | null
  answer: number | null
  prompt: string
  output: string | null
  svg: string | null
  svg_elements: number | null
  truncated: boolean
  ttft_ms: number | null
  latency_ms: number | null
  completion_tokens: number | null
  created_at_ms: number
}

export const QUALITY_KIND_LABEL: Record<MarketQualityKind, string> = localized(() => ({
  pelican: t("绘图 SVG"),
  candy: t("糖果题"),
}))

export const MODEL_SOURCE_LABEL: Record<MarketModelSource, string> = localized(() => ({
  primary: t("首选模型"),
  fallback: t("兜底模型"),
  any: t("任选在售模型"),
}))

export type MarketLatestPelican = {
  id: number
  verdict: MarketQualityVerdict
  base_model_id: string
  svg: string
  created_at_ms: number
}

export const RECENT_PELICAN_LIMIT = 24

export type MarketRecentPelican = {
  verdict: MarketQualityVerdict
  reasons: string[]
  base_model_id: string
  created_at_ms: number
}

export type MarketMultiplierChange = {
  to_bps: number
  effective_at_ms: number
}

export type MarketMerchant = {
  id: string
  merchant_id: string
  channel_label: string
  protocol: ChannelProtocol
  slug: string | null
  description: string | null
  primary_vendor: string
  tier_badges: string[]
  health: MarketHealth
  success_rate_pct: number | null
  cache_hit_pct: number | null
  avg_total_latency_ms: number | null
  avg_ttft_ms: number | null
  tps: number | null
  probe_passed: number
  probe_total: number
  recent_success_pct: number | null
  latest_round_passed: boolean | null
  latest_pelican: MarketLatestPelican | null
  multiplier_change: MarketMultiplierChange | null
  timeline: MarketTimelineSlot[]
  recent_pelicans: MarketRecentPelican[]
  quality: MarketQualityStat[]
  quality_kinds: MarketQualityKind[]
  request_based: boolean
  listings: MarketListing[]
}

export type LongContextSurcharge = {
  label: string
  detail: string
}

export function longContextSurcharge(listings: MarketListing[]): LongContextSurcharge | null {
  const rules = new Map<string, number>()
  for (const listing of listings) {
    const threshold = listing.long_context_threshold
    const input = listing.long_context_input_bps
    const output = listing.long_context_output_bps
    if (threshold == null || input == null || output == null) continue
    if (input <= 10_000 && output <= 10_000) continue
    const detail = t("输入超过 {{tokens}} 后，整次请求按输入 {{value}}x、输出 {{value2}}x 计费", { tokens: formatTokens(threshold), value: input / 10_000, value2: output / 10_000 })
    rules.set(detail, Math.max(input, output))
  }
  if (rules.size === 0) return null
  const highest = Math.max(...rules.values()) / 10_000
  return {
    label: t("长上下文 {{value}}{{highest}}x", { value: rules.size > 1 ? t("最高 ") : "", highest }),
    detail: [...rules.keys()].join(CLAUSE_SEPARATOR),
  }
}

export function merchantCode(merchant: Pick<MarketMerchant, "slug">): string {
  return merchant.slug || t("认证商户")
}

export type MarketSummary = {
  merchant_total: number
  healthy: number
  fluctuating: number
  degraded: number
  unknown: number
  abnormal_channels: number
  abnormal_groups?: { vendor: string; channels: number }[]
  probe_channels_passed: number
  probe_channels_total: number
}

export type MarketVendorOrder = {
  vendor: string
  sort_order: number
}

export type MarketView = {
  window: MarketWindow
  generated_at_ms: number
  refreshing: boolean
  window_start_ms: number
  slot_seconds: number
  summary: MarketSummary
  tags: MarketTag[]
  vendor_orders: MarketVendorOrder[]
  merchants: MarketMerchant[]
}

function normalizeTimeline(slots: MarketTimelineSlot[] | undefined): MarketTimelineSlot[] {
  return (slots ?? []).map((slot) => ({ ...slot, failed_models: slot.failed_models ?? [] }))
}

const RECENT_MARKET_MS = 10 * 60_000

const recentMarkets = new Map<string, { view: MarketView; loadedAt: number }>()

function recentMarketKey(window: MarketWindow, guest: boolean): string {
  return `${guest ? "guest" : "member"}:${window}`
}

export function recentMarket(window: MarketWindow, guest: boolean): MarketView | null {
  const recent = recentMarkets.get(recentMarketKey(window, guest))
  return recent && Date.now() - recent.loadedAt < RECENT_MARKET_MS ? recent.view : null
}

export async function getMarket(
  window: MarketWindow,
  signal?: AbortSignal,
  guest = false,
): Promise<MarketView> {
  const view = await fetchMarket(window, signal, guest)
  recentMarkets.set(recentMarketKey(window, guest), { view, loadedAt: Date.now() })
  return view
}

async function fetchMarket(
  window: MarketWindow,
  signal: AbortSignal | undefined,
  guest: boolean,
): Promise<MarketView> {
  const view = await request<MarketView>(
    `${guest ? "/api/public/market" : "/api/market/merchants"}?window=${encodeURIComponent(window)}`,
    { signal },
  )
  return {
    ...view,
    refreshing: view.refreshing ?? false,
    tags: view.tags ?? [],
    vendor_orders: view.vendor_orders ?? [],
    merchants: (view.merchants ?? []).map((merchant) => ({
      ...merchant,
      tier_badges: merchant.tier_badges ?? [],
      timeline: normalizeTimeline(merchant.timeline),
      recent_pelicans: (merchant.recent_pelicans ?? []).map((probe) => ({
        ...probe,
        reasons: probe.reasons ?? [],
      })),
      quality: merchant.quality ?? [],
      quality_kinds: merchant.quality_kinds ?? [],
      request_based: merchant.request_based ?? false,
      listings: (merchant.listings ?? []).map((l) => ({
        ...l,
        available: l.available ?? null,
        is_image: l.is_image ?? false,
        image_prices_micros: l.image_prices_micros ?? null,
        image_price_change: l.image_price_change ?? null,
        time_price_mode: l.time_price_mode ?? "platform",
        time_input_bps: l.time_input_bps ?? 10_000,
        time_output_bps: l.time_output_bps ?? 10_000,
        time_prices: l.time_prices ?? [],
        injected_probe: l.injected_probe ?? null,
        injected_user: l.injected_user ?? null,
        injected_user_samples: l.injected_user_samples ?? 0,
        fingerprint: l.fingerprint ?? null,
      })),
      latest_pelican: merchant.latest_pelican ?? null,
      multiplier_change: merchant.multiplier_change ?? null,
    })),
  }
}

const GUEST_SETTINGS_PATH = "/api/admin/guest-market"

export async function getGuestMarketEnabled(signal?: AbortSignal): Promise<boolean> {
  const data = await request<{ enabled?: boolean }>(GUEST_SETTINGS_PATH, { signal })
  return data?.enabled ?? false
}

export async function setGuestMarketEnabled(enabled: boolean): Promise<boolean> {
  const data = await request<{ enabled?: boolean }>(GUEST_SETTINGS_PATH, {
    method: "PUT",
    body: { enabled },
  })
  return data?.enabled ?? enabled
}

export function listQualityProbes(
  channelId: string,
  kind: MarketQualityKind,
  limit = 12,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({ kind, limit: String(limit) })
  return request<{ items: QualityProbe[] }>(
    `/api/market/channels/${encodeURIComponent(channelId)}/quality-probes?${params.toString()}`,
    { signal },
  )
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export function effectivePriceMicros(
  baseMicros: number,
  multiplierBps: number,
  timeBps = 10_000,
): number {
  return Math.round((baseMicros * multiplierBps * timeBps) / 100_000_000)
}

export const MIN_INJECTED_TOKENS = 50

export function listingInjection(listing: MarketListing): number | null {
  const { injected_probe: probe, injected_user: user } = listing
  if (probe === null) return user
  return user === null ? probe : Math.max(probe, user)
}

export function lowestImagePriceMicros(listings: MarketListing[]): number | null {
  const prices = listings
    .flatMap((l) => l.image_prices_micros ?? [])
    .filter((price) => price !== null)
  return prices.length > 0 ? Math.min(...prices) : null
}

export function merchantSortPrice(merchant: MarketMerchant, modelFilter = "all"): number {
  const listings = merchant.listings.filter(
    (l) => modelFilter === "all" || l.base_model_id === modelFilter,
  )
  if (listings.length === 0) return 0
  const tokenListings = listings.filter((l) => !l.is_image)
  if (tokenListings.length === 0) {
    return lowestImagePriceMicros(listings) ?? Number.MAX_SAFE_INTEGER
  }
  return Math.min(
    ...tokenListings.map((l) => (l.multiplier_bps * (l.time_input_bps + l.time_output_bps)) / 20_000),
  )
}

export type VendorCategory = {
  key: string
  label: string
  vendor: string
  isImage: boolean
  available: number
  total: number
}

function vendorKey(vendor: string): string {
  return `vendor:${vendor.trim().toLowerCase()}`
}

export function listingGroup(listing: MarketListing): string {
  const vendor = listing.vendor.trim()
  return listing.is_image ? `${vendor}-Image` : vendor
}

function groupLabel(listing: MarketListing): string {
  return listing.is_image && /^(?:xai|grok)$/i.test(listing.vendor.trim())
    ? "Grok-Image"
    : listingGroup(listing)
}

export function vendorCategories(
  merchants: MarketMerchant[],
  orders: MarketVendorOrder[],
): VendorCategory[] {
  const orderOf = new Map(orders.map((o) => [vendorKey(o.vendor), o.sort_order]))
  const rank = (key: string) => orderOf.get(key) ?? Number.MAX_SAFE_INTEGER
  const categories = new Map<string, VendorCategory>()
  for (const merchant of merchants) {
    const groups = new Map<string, MarketListing[]>()
    for (const listing of merchant.listings) {
      const key = vendorKey(listingGroup(listing))
      groups.set(key, [...(groups.get(key) ?? []), listing])
    }
    for (const [key, listings] of groups) {
      const [first] = listings
      const category = categories.get(key) ?? {
        key,
        label: groupLabel(first),
        vendor: first.vendor.trim(),
        isImage: first.is_image,
        available: 0,
        total: 0,
      }
      category.total += 1
      if (listings.some((l) => l.available === true)) category.available += 1
      categories.set(key, category)
    }
  }
  return [...categories.values()].sort(
    (a, b) =>
      rank(a.key) - rank(b.key) || b.total - a.total || a.label.localeCompare(b.label),
  )
}

export function abnormalChannelsOf(summary: MarketSummary | undefined, key: string): number {
  return (summary?.abnormal_groups ?? [])
    .filter((group) => vendorKey(group.vendor) === key)
    .reduce((sum, group) => sum + group.channels, 0)
}

export function merchantsOfVendor(merchants: MarketMerchant[], key: string): MarketMerchant[] {
  return merchants.flatMap((merchant) => {
    const listings = merchant.listings.filter((l) => vendorKey(listingGroup(l)) === key)
    return listings.length > 0
      ? [{ ...merchant, listings, primary_vendor: listings[0].vendor }]
      : []
  })
}

export type MerchantSection = VendorCategory & { merchants: MarketMerchant[] }

export function merchantSections(
  merchants: MarketMerchant[],
  categories: VendorCategory[],
): MerchantSection[] {
  const placed = new Set<string>()
  return categories.flatMap((category) => {
    const members = merchants.filter(
      (merchant) =>
        !placed.has(merchant.id) &&
        merchant.listings.some((l) => vendorKey(listingGroup(l)) === category.key),
    )
    for (const member of members) placed.add(member.id)
    return members.length > 0 ? [{ ...category, merchants: members }] : []
  })
}

export function merchantMultiplierRange(merchant: MarketMerchant): {
  minBps: number
  maxBps: number
  avgBps: number
} {
  const values = merchant.listings.filter((l) => !l.is_image).map((l) => l.multiplier_bps)
  if (values.length === 0) return { minBps: 0, maxBps: 0, avgBps: 0 }
  const sum = values.reduce((s, v) => s + v, 0)
  return {
    minBps: Math.min(...values),
    maxBps: Math.max(...values),
    avgBps: Math.round(sum / values.length),
  }
}
