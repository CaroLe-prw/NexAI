import i18next from "i18next"

import type { MessageKey } from "@/locales/en"

export type { MessageKey }

export type Language = "zh" | "en"

export const LANGUAGES: readonly { key: Language; label: string }[] = [
  { key: "zh", label: "中文" },
  { key: "en", label: "English" },
]

const STORAGE_KEY = "nexai.lang"
const UNSYNCED_KEY = "nexai.lang-unsynced"
const HTML_LANG: Record<Language, string> = { zh: "zh-CN", en: "en" }

function savedLanguage(): Language | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return LANGUAGES.find((item) => item.key === saved)?.key ?? null
  } catch {
    return null
  }
}

function browserLanguage(): Language {
  const preferred = navigator.languages?.[0] ?? navigator.language ?? ""
  return preferred.toLowerCase().startsWith("zh") ? "zh" : "en"
}

export const language: Language = savedLanguage() ?? browserLanguage()

export const isEnglish = language === "en"

export const LIST_SEPARATOR = isEnglish ? ", " : "、"

export const CLAUSE_SEPARATOR = isEnglish ? "; " : "；"

export async function loadLanguage() {
  const translation = isEnglish ? await englishMessages() : {}
  await i18next.init({
    lng: language,
    fallbackLng: false,
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
    resources: { [language]: { translation } },
  })
  document.documentElement.lang = HTML_LANG[language]
  document.title = t("GoLLM — 多商户 AI 模型聚合平台")
}

async function englishMessages() {
  const [{ en }, { serverErrors }] = await Promise.all([
    import("@/locales/en"),
    import("@/locales/en-errors"),
  ])
  const errors = Object.entries(serverErrors).map(([code, text]) => [errorKey(code), text])
  return { ...en, ...Object.fromEntries(errors) }
}

function errorKey(code: number | string): string {
  return `error.${code}`
}

export function serverMessage(code: number, original: string): string {
  const key = errorKey(code)
  return i18next.exists(key) ? i18next.t(key) : original
}

export function switchLanguage(next: Language) {
  if (next === language) return
  try {
    localStorage.setItem(STORAGE_KEY, next)
    localStorage.setItem(UNSYNCED_KEY, "1")
  } catch {
    return
  }
  window.location.reload()
}

export function hasUnsyncedLanguage(): boolean {
  try {
    return localStorage.getItem(UNSYNCED_KEY) !== null
  } catch {
    return false
  }
}

export function markLanguageSynced() {
  try {
    localStorage.removeItem(UNSYNCED_KEY)
  } catch {
    return
  }
}

export function adoptLanguage(next: Language) {
  if (next === language) return
  try {
    localStorage.setItem(STORAGE_KEY, next)
    if (localStorage.getItem(STORAGE_KEY) !== next) return
  } catch {
    return
  }
  window.location.reload()
}

export function t(key: MessageKey, values?: Record<string, unknown>): string {
  return i18next.t(key, values ?? {})
}
