import { request } from "./api"
import type { OAuthProviderKey } from "./oauth"

export type LinkedAccount = {
  id: string
  account_name: string | null
  created_at_ms: number
}

export type LoginMethod = {
  provider: OAuthProviderKey
  name: string
  enabled: boolean
  accounts: LinkedAccount[]
}

export type Account = {
  id: string
  email: string
  display_name: string | null
  role: "user" | "admin"
  has_password: boolean
  created_at_ms: number
  last_login_at_ms: number | null
  login_methods: LoginMethod[]
}

export const ACCOUNT_PATH = "/console/account"
export const MAX_DISPLAY_NAME_CHARS = 50

function normalize(account: Account): Account {
  return {
    ...account,
    login_methods: (account.login_methods ?? []).map((method) => ({
      ...method,
      accounts: method.accounts ?? [],
    })),
  }
}

export async function getAccount(signal?: AbortSignal) {
  return normalize(await request<Account>("/api/account", { signal }))
}

export async function updateAccount(input: { display_name: string | null }) {
  return normalize(await request<Account>("/api/account", { method: "PATCH", body: input }))
}

export function startOAuthLink(provider: OAuthProviderKey) {
  return request<{ url: string }>(`/api/account/oauth/${provider}/link`, { method: "POST" })
}

export function confirmOAuthLink(ticket: string) {
  return request<{ provider_name: string }>("/api/account/oauth/confirm", {
    method: "POST",
    body: { ticket },
  })
}

export function unlinkOAuthAccount(id: string) {
  return request<null>(`/api/account/oauth/accounts/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
}
