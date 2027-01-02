import type { ChannelProtocol } from "./channels"
import type { MarketListing, MarketMerchant } from "./market"

type KeyScope = {
  allowed_models: string[] | null
  routing: {
    mode: "smart" | "merchants"
    merchants: { bindings: { channel_id: string }[]; auto_fallback: boolean }
  }
}

export function keyListings(
  channels: MarketMerchant[],
  key: KeyScope,
  protocol: ChannelProtocol,
  isImage: boolean,
): MarketListing[] {
  const { mode, merchants } = key.routing
  const bound =
    mode === "merchants" && !merchants.auto_fallback
      ? new Set(merchants.bindings.map((binding) => binding.channel_id))
      : null
  const allowed = key.allowed_models?.length ? new Set(key.allowed_models) : null
  return channels
    .filter((channel) => !bound || bound.has(channel.id))
    .flatMap((channel) => channel.listings)
    .filter(
      (listing) =>
        listing.protocol === protocol &&
        listing.is_image === isImage &&
        (!allowed || allowed.has(listing.base_model_id)),
    )
}

export function newestModels(listings: MarketListing[]): string[] {
  return [...new Set(listings.map((listing) => listing.base_model_id))].sort((a, b) =>
    b.localeCompare(a, "en", { numeric: true }),
  )
}

export function preferredCodexModel(newestFirst: string[]): string | undefined {
  return (
    newestFirst.find((id) => /^gpt-[\d.]+-sol$/.test(id)) ??
    newestFirst.find((id) => /^gpt-[\d.]+$/.test(id)) ??
    newestFirst.find((id) => id.startsWith("gpt-")) ??
    newestFirst[0]
  )
}
