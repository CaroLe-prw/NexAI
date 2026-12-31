import { createContext, useContext } from "react"

export type RequireLogin = (channelId?: string) => void

export const MarketGuestContext = createContext<RequireLogin | null>(null)

export function useMarketGuest(): RequireLogin | null {
  return useContext(MarketGuestContext)
}

export function marketChannelPath(channelId?: string): string {
  return channelId ? `/console/market?channel=${encodeURIComponent(channelId)}` : "/console/market"
}
