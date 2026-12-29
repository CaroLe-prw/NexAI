declare global {
  interface Window {
    __NEXAI_CONFIG__?: { gatewayUrl?: string }
  }
}

export const GATEWAY_ORIGIN = (
  window.__NEXAI_CONFIG__?.gatewayUrl?.trim() || "https://api.gollm.cc"
).replace(/\/+$/, "")
