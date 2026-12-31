import { request } from "./api"
import { language } from "./i18n"

export type AuthFeatures = {
  email_enabled: boolean
  password_reset_enabled: boolean
  referral_enabled: boolean
}

export async function getAuthFeatures(signal?: AbortSignal): Promise<AuthFeatures> {
  const data = await request<Partial<AuthFeatures>>("/api/auth/features", { signal })
  const emailEnabled = data?.email_enabled ?? false
  return {
    email_enabled: emailEnabled,
    password_reset_enabled: data?.password_reset_enabled ?? emailEnabled,
    referral_enabled: data?.referral_enabled ?? false,
  }
}

export function sendRegisterCode(email: string) {
  return request<unknown>("/api/auth/register/code", {
    method: "POST",
    body: { email, language },
  })
}

export function registerWithCode(
  email: string,
  password: string,
  code: string,
  inviteCode: string,
) {
  return request<{ email: string }>("/api/auth/register", {
    method: "POST",
    body: { email, password, code, invite_code: inviteCode, language },
  })
}

export function forgotPassword(email: string) {
  return request<unknown>("/api/auth/password/forgot", {
    method: "POST",
    body: { email, language },
  })
}

export function resetPassword(token: string, password: string) {
  return request<unknown>("/api/auth/password/reset", {
    method: "POST",
    body: { token, password },
  })
}

export function setFirstPassword(newPassword: string) {
  return request<unknown>("/api/auth/password/set", {
    method: "POST",
    body: { new_password: newPassword },
  })
}

export function changePassword(currentPassword: string, newPassword: string) {
  return request<unknown>("/api/auth/password/change", {
    method: "POST",
    body: { current_password: currentPassword, new_password: newPassword },
  })
}

export type EmailSettings = {
  enabled: boolean
  host: string | null
  port: number | null
  tls_mode: "tls" | "starttls" | "none"
  username: string | null
  password_hint: string | null
  has_password: boolean
  from_name: string | null
  from_address: string | null
  site_url: string | null
  code_ttl_minutes: number
  reset_ttl_minutes: number
  code_subject: string | null
  code_body: string | null
  reset_subject: string | null
  reset_body: string | null
  code_subject_en: string | null
  code_body_en: string | null
  reset_subject_en: string | null
  reset_body_en: string | null
  defaults: EmailTemplateDefaults
  updated_at_ms: number
}

export type EmailTemplateDefaults = {
  code_subject: string
  code_body: string
  reset_subject: string
  reset_body: string
  code_subject_en: string
  code_body_en: string
  reset_subject_en: string
  reset_body_en: string
}

export type EmailSettingsInput = {
  host: string
  port: number
  tls_mode: "tls" | "starttls" | "none"
  username: string
  password: string | null
  from_name: string | null
  from_address: string
  site_url: string
  code_ttl_minutes: number
  reset_ttl_minutes: number
  code_subject: string | null
  code_body: string | null
  reset_subject: string | null
  reset_body: string | null
  code_subject_en: string | null
  code_body_en: string | null
  reset_subject_en: string | null
  reset_body_en: string | null
}

export function getAdminEmailSettings(signal?: AbortSignal) {
  return request<EmailSettings>("/api/admin/email-settings", { signal })
}

export function updateEmailSettings(input: EmailSettingsInput) {
  return request<EmailSettings>("/api/admin/email-settings", {
    method: "PUT",
    body: input,
  })
}

export function setEmailSettingsEnabled(enabled: boolean) {
  return request<EmailSettings>("/api/admin/email-settings/enabled", {
    method: "PATCH",
    body: { enabled },
  })
}

export function sendTestEmail(to: string) {
  return request<{ to: string }>("/api/admin/email-settings/test", {
    method: "POST",
    body: { to },
  })
}
