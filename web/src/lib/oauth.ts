import { request } from "./api"

import { language, localized, t } from "@/lib/i18n"

export type OAuthProviderKey = "github" | "google" | "linuxdo"

export type PublicOAuthProvider = {
  provider: OAuthProviderKey
  name: string
}

export type AdminOAuthProvider = {
  provider: OAuthProviderKey
  name: string
  enabled: boolean
  client_id: string | null
  secret_hint: string | null
  has_secret: boolean
  redirect_url: string | null
  callback_path: string
  updated_at_ms: number
}

export type OAuthProviderInput = {
  client_id: string
  client_secret: string | null
  redirect_url: string
}

export const OAUTH_ERROR_MESSAGES: Record<string, string> = localized(() => ({
  cancelled: t("已取消登录"),
  invalid_request: t("登录请求不完整，请重试"),
  invalid_state: t("登录已过期或被中断，请重试"),
  provider_disabled: t("该登录方式已停用"),
  token_exchange_failed: t("第三方平台拒绝了授权，请检查 Client ID 和密钥"),
  userinfo_failed: t("获取第三方账号信息失败，请重试"),
  account_disabled: t("账号已被禁用，请联系管理员"),
  internal: t("登录失败，请稍后重试"),
}))

export const OAUTH_LINK_ERROR_MESSAGES: Record<string, string> = localized(() => ({
  ...OAUTH_ERROR_MESSAGES,
  cancelled: t("已取消绑定"),
  internal: t("绑定失败，请稍后重试"),
}))

export function oauthLinkErrorMessage(code: string): string {
  return OAUTH_LINK_ERROR_MESSAGES[code] ?? OAUTH_LINK_ERROR_MESSAGES.internal
}

export function oauthErrorMessage(code: string | null): string {
  if (!code) return OAUTH_ERROR_MESSAGES.internal
  return OAUTH_ERROR_MESSAGES[code] ?? OAUTH_ERROR_MESSAGES.internal
}

export async function listPublicOAuthProviders(signal?: AbortSignal): Promise<PublicOAuthProvider[]> {
  const data = await request<{ items?: PublicOAuthProvider[] }>("/api/auth/oauth/providers", { signal })
  return data?.items ?? []
}

export function exchangeOAuthTicket(ticket: string) {
  return request<{ token: string; expires_in: number; user: unknown }>("/api/auth/oauth/exchange", {
    method: "POST",
    body: { ticket },
  })
}

export type PendingOAuthSignup = {
  provider_name: string
  email: string | null
}

export function getPendingOAuthSignup(ticket: string) {
  return request<PendingOAuthSignup>("/api/auth/oauth/pending", { method: "POST", body: { ticket } })
}

export function completeOAuthSignup(input: {
  ticket: string
  email: string
  code: string
  password?: string
  invite_code: string
}) {
  return request<{ token: string }>("/api/auth/oauth/complete", {
    method: "POST",
    body: { ...input, language },
  })
}

export async function listAdminOAuthProviders(signal?: AbortSignal): Promise<AdminOAuthProvider[]> {
  const data = await request<{ items?: AdminOAuthProvider[] }>("/api/admin/oauth-providers", { signal })
  return data?.items ?? []
}

export function updateOAuthProvider(provider: OAuthProviderKey, input: OAuthProviderInput) {
  return request<AdminOAuthProvider>(`/api/admin/oauth-providers/${provider}`, {
    method: "PUT",
    body: input,
  })
}

export function setOAuthProviderEnabled(provider: OAuthProviderKey, enabled: boolean) {
  return request<AdminOAuthProvider>(`/api/admin/oauth-providers/${provider}/enabled`, {
    method: "PATCH",
    body: { enabled },
  })
}
