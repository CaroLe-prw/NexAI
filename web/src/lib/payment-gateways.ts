import { request } from "./api"
import { localized, t } from "./i18n"

export type GatewaySignType = "md5" | "rsa" | "hmac"

export type GatewayVariant = "epay" | "epusdt"

export type GatewayChannel = string

export const GATEWAY_VARIANTS: { value: GatewayVariant; label: string; hint: string }[] = localized(() => [
  { value: "epay", label: t("标准易支付"), hint: t("彩虹易支付等，支付宝 / 微信 / QQ 钱包，人民币结算") },
  { value: "epusdt", label: "EPUSDT", hint: t("加密货币收款，原生 GMPay 接口，HMAC-SHA256 签名") },
])

const EPAY_CHANNELS: { value: GatewayChannel; label: string }[] = localized(() => [
  { value: "alipay", label: t("支付宝") },
  { value: "wxpay", label: t("微信支付") },
  { value: "qqpay", label: t("QQ 钱包") },
])

const EPUSDT_CHANNELS: { value: GatewayChannel; label: string }[] = localized(() => [
  { value: "usdt.tron", label: "USDT · TRON (TRC-20)" },
  { value: "usdt.binance", label: "USDT · BSC (BEP-20)" },
  { value: "usdt.ethereum", label: "USDT · Ethereum (ERC-20)" },
  { value: "usdt.polygon", label: "USDT · Polygon" },
  { value: "usdt.solana", label: "USDT · Solana" },
  { value: "usdc.ethereum", label: "USDC · Ethereum" },
  { value: "usdc.solana", label: "USDC · Solana" },
  { value: "auto", label: t("由用户在 EPUSDT 收银台自选币种与网络") },
])

export function channelsFor(variant: GatewayVariant | undefined) {
  return variant === "epusdt" ? EPUSDT_CHANNELS : EPAY_CHANNELS
}

export function channelLabel(channel: string | null | undefined, variant?: GatewayVariant) {
  if (!channel) return "—"
  const pool = variant ? channelsFor(variant) : [...EPAY_CHANNELS, ...EPUSDT_CHANNELS]
  return pool.find((c) => c.value === channel)?.label ?? channel.toUpperCase()
}

export function currencyAllowed(variant: GatewayVariant | undefined, currency: string) {
  return variant === "epusdt" ? ["CNY", "USD", "USDT"].includes(currency) : currency === "CNY"
}

export type PaymentGateway = {
  id: string
  name: string
  provider: "epay"
  variant: GatewayVariant
  api_base_url: string
  pid: string
  sign_type: GatewaySignType
  secret_hint: string
  platform_public_key: string | null
  return_url: string | null
  is_active: boolean
  method_count: number
  notify_url: string | null
  updated_at_ms: number
}

export type PaymentGatewayInput = {
  name: string
  variant: GatewayVariant
  api_base_url: string
  pid: string
  sign_type: GatewaySignType
  secret: string | null
  platform_public_key: string | null
  notify_url: string
  return_url: string
  is_active: boolean
}

export const NOTIFY_PATH = "/api/payments/epay/notify"

export const EPUSDT_NOTIFY_PATH = "/api/payments/epusdt/notify"

export function notifyPathFor(variant: GatewayVariant) {
  return variant === "epusdt" ? EPUSDT_NOTIFY_PATH : NOTIFY_PATH
}

function gatewayPath(id: string) {
  return `/api/admin/payment-gateways/${encodeURIComponent(id)}`
}

export async function listPaymentGateways(signal?: AbortSignal) {
  const result = await request<{ items?: PaymentGateway[] }>("/api/admin/payment-gateways", {
    signal,
  })
  return (result.items ?? []).map((g) => ({ ...g, variant: g.variant ?? "epay" }))
}

export function createPaymentGateway(input: PaymentGatewayInput) {
  return request<PaymentGateway>("/api/admin/payment-gateways", { method: "POST", body: input })
}

export function updatePaymentGateway(id: string, input: PaymentGatewayInput) {
  return request<PaymentGateway>(gatewayPath(id), { method: "PUT", body: input })
}

export function setPaymentGatewayActive(id: string, isActive: boolean) {
  return request<PaymentGateway>(`${gatewayPath(id)}/active`, {
    method: "PATCH",
    body: { is_active: isActive },
  })
}

export function deletePaymentGateway(id: string) {
  return request<{ id: string }>(gatewayPath(id), { method: "DELETE" })
}
