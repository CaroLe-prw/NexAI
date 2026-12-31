import { request } from "./api"
import type {
  ApiKeyDraft,
  ApiKeyRecord,
  ApiKeyRouting,
  ApiKeyStatus,
  MerchantDispatchStrategy,
  SelectableModelOption,
  SmartRoutingPreset,
} from "@/pages/console/developer/api-keys-shared"

type ApiRouting = {
  mode: "smart" | "channels"
  smart: {
    preset: SmartRoutingPreset
    min_multiplier_bps: number | null
    max_multiplier_bps: number | null
    min_cache_hit_bps: number | null
    min_success_rate_bps: number | null
    max_ttft_ms: number | null
    session_cache_margin_bps: number | null
    session_success_margin_bps: number | null
  }
  channels: {
    dispatch_strategy: MerchantDispatchStrategy
    max_acceptable_multiplier_bps: number | null
    auto_fallback: boolean
    fallback_min_multiplier_bps: number | null
    bindings: { channel_id: string; weight: number }[]
  }
  max_image_price_micros?: number | null
}

type ApiKeyView = {
  id: string
  name: string
  key_prefix: string
  can_reveal?: boolean
  monthly_limit_micros: number | null
  monthly_spent_micros: number
  monthly_requests: number
  allowed_models: string[] | null
  ip_whitelist?: string[]
  ip_blacklist?: string[]
  allow_balance_query: boolean
  status: ApiKeyStatus
  routing: ApiRouting
  last_used_at_ms: number | null
  expires_at_ms: number | null
  created_at_ms: number
  updated_at_ms: number
}

type ApiKeyInput = {
  name: string
  monthly_limit_micros: number | null
  allowed_models: string[] | null
  ip_whitelist: string[]
  ip_blacklist: string[]
  allow_balance_query: boolean
  expires_at_ms: number | null
  routing: ApiRouting
}

function fromBps(bps: number | null | undefined, scale: number): number | null {
  return bps === null || bps === undefined ? null : bps / scale
}

function toBps(value: number | null, scale: number): number | null {
  return value === null || Number.isNaN(value) ? null : Math.round(value * scale)
}

function toRouting(api: ApiRouting | undefined): ApiKeyRouting {
  const smart = api?.smart
  const channels = api?.channels
  return {
    mode: api?.mode === "channels" ? "merchants" : "smart",
    smart: {
      preset: smart?.preset ?? "recommended",
      min_multiplier: fromBps(smart?.min_multiplier_bps, 10_000),
      max_multiplier: fromBps(smart?.max_multiplier_bps, 10_000),
      min_cache_hit_pct: fromBps(smart?.min_cache_hit_bps, 100),
      min_success_rate_pct: fromBps(smart?.min_success_rate_bps, 100),
      max_ttft_s: fromBps(smart?.max_ttft_ms, 1000),
      session_cache_margin_pct: fromBps(smart?.session_cache_margin_bps, 100),
      session_success_margin_pct: fromBps(smart?.session_success_margin_bps, 100),
    },
    merchants: {
      bindings: (channels?.bindings ?? []).map((b) => ({
        channel_id: b.channel_id,
        weight: b.weight,
      })),
      dispatch_strategy: channels?.dispatch_strategy ?? "session_first",
      max_acceptable_multiplier: fromBps(channels?.max_acceptable_multiplier_bps, 10_000),
      auto_fallback: channels?.auto_fallback ?? false,
      fallback_min_multiplier: fromBps(channels?.fallback_min_multiplier_bps, 10_000),
    },
    max_image_price_micros: api?.max_image_price_micros ?? null,
  }
}

function toApiRouting(routing: ApiKeyRouting): ApiRouting {
  const { smart, merchants } = routing
  return {
    mode: routing.mode === "merchants" ? "channels" : "smart",
    smart: {
      preset: smart.preset,
      min_multiplier_bps: toBps(smart.min_multiplier, 10_000),
      max_multiplier_bps: toBps(smart.max_multiplier, 10_000),
      min_cache_hit_bps: toBps(smart.min_cache_hit_pct, 100),
      min_success_rate_bps: toBps(smart.min_success_rate_pct, 100),
      max_ttft_ms: toBps(smart.max_ttft_s, 1000),
      session_cache_margin_bps: toBps(smart.session_cache_margin_pct, 100),
      session_success_margin_bps: toBps(smart.session_success_margin_pct, 100),
    },
    channels: {
      dispatch_strategy: merchants.dispatch_strategy,
      max_acceptable_multiplier_bps: toBps(merchants.max_acceptable_multiplier, 10_000),
      auto_fallback: merchants.auto_fallback,
      fallback_min_multiplier_bps: toBps(merchants.fallback_min_multiplier, 10_000),
      bindings: merchants.bindings.map((b) => ({ channel_id: b.channel_id, weight: b.weight })),
    },
    max_image_price_micros: routing.max_image_price_micros,
  }
}

function toRecord(view: ApiKeyView): ApiKeyRecord {
  return {
    id: view.id,
    name: view.name,
    key_prefix: view.key_prefix,
    can_reveal: view.can_reveal ?? false,
    monthly_limit_micros: view.monthly_limit_micros ?? null,
    monthly_spent_micros: view.monthly_spent_micros ?? 0,
    monthly_requests: view.monthly_requests ?? 0,
    allowed_models: view.allowed_models ?? null,
    ip_whitelist: view.ip_whitelist ?? [],
    ip_blacklist: view.ip_blacklist ?? [],
    allow_balance_query: view.allow_balance_query ?? true,
    status: view.status,
    routing: toRouting(view.routing),
    last_used_at_ms: view.last_used_at_ms ?? null,
    expires_at_ms: view.expires_at_ms ?? null,
    created_at_ms: view.created_at_ms,
    updated_at_ms: view.updated_at_ms,
  }
}

function toInput(draft: ApiKeyDraft): ApiKeyInput {
  return {
    name: draft.name,
    monthly_limit_micros: draft.monthly_limit_micros,
    allowed_models: draft.allowed_models,
    ip_whitelist: draft.ip_whitelist,
    ip_blacklist: draft.ip_blacklist,
    allow_balance_query: draft.allow_balance_query,
    expires_at_ms: draft.expires_at_ms,
    routing: toApiRouting(draft.routing),
  }
}

function keyPath(id: string, action?: string) {
  const base = `/api/keys/${encodeURIComponent(id)}`
  return action ? `${base}/${action}` : base
}

export async function listApiKeys(signal?: AbortSignal): Promise<ApiKeyRecord[]> {
  const res = await request<{ items: ApiKeyView[] }>("/api/keys", { signal })
  return (res.items ?? []).map(toRecord)
}

export async function createApiKey(
  draft: ApiKeyDraft,
): Promise<{ key: ApiKeyRecord; plaintext: string }> {
  const res = await request<{ key: ApiKeyView; plaintext: string }>("/api/keys", {
    method: "POST",
    body: toInput(draft),
  })
  return { key: toRecord(res.key), plaintext: res.plaintext }
}

export async function updateApiKey(id: string, draft: ApiKeyDraft): Promise<ApiKeyRecord> {
  return toRecord(await request<ApiKeyView>(keyPath(id), { method: "PUT", body: toInput(draft) }))
}

export async function setApiKeyStatus(
  id: string,
  status: "active" | "disabled",
): Promise<ApiKeyRecord> {
  return toRecord(
    await request<ApiKeyView>(keyPath(id, "status"), { method: "PATCH", body: { status } }),
  )
}

export async function revokeApiKey(id: string): Promise<ApiKeyRecord> {
  return toRecord(await request<ApiKeyView>(keyPath(id, "revoke"), { method: "POST" }))
}

export async function revealApiKey(id: string): Promise<string> {
  const res = await request<{ plaintext: string }>(keyPath(id, "reveal"), { method: "POST" })
  return res.plaintext
}

export function deleteApiKey(id: string) {
  return request<{ id: string }>(keyPath(id), { method: "DELETE" })
}

export async function listModelOptions(signal?: AbortSignal): Promise<SelectableModelOption[]> {
  const res = await request<{ items: SelectableModelOption[] }>("/api/models", { signal })
  return res.items ?? []
}
