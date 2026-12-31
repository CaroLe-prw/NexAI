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

function savedUnsynced(): boolean {
  try {
    return localStorage.getItem(UNSYNCED_KEY) !== null
  } catch {
    return false
  }
}

function browserLanguage(): Language {
  const preferred = navigator.languages?.[0] ?? navigator.language ?? ""
  return preferred.toLowerCase().startsWith("zh") ? "zh" : "en"
}

export let language: Language = savedLanguage() ?? browserLanguage()

export let LIST_SEPARATOR = ""

export let CLAUSE_SEPARATOR = ""

let unsynced = savedUnsynced()

const refreshers: (() => void)[] = []
const listeners = new Set<() => void>()
let latestRequest = 0

export function localized<T extends object>(build: () => T): T {
  const value = build()
  refreshers.push(() => Object.assign(value, build()))
  return value
}

export function onLanguageChange(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function currentLanguage(): Language {
  return language
}

export async function loadLanguage() {
  await i18next.init({
    lng: language,
    fallbackLng: false,
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
    resources: { [language]: { translation: await messagesFor(language) } },
  })
  applyLanguage(language)
}

function applyLanguage(next: Language) {
  language = next
  LIST_SEPARATOR = next === "en" ? ", " : "、"
  CLAUSE_SEPARATOR = next === "en" ? "; " : "；"
  document.documentElement.lang = HTML_LANG[next]
  document.title = t("GoLLM — 多商户 AI 模型聚合平台")
  for (const refresh of refreshers) refresh()
}

async function changeLanguage(next: Language): Promise<boolean> {
  const request = ++latestRequest
  if (next === language) return false
  if (!i18next.hasResourceBundle(next, "translation")) {
    const messages = await messagesFor(next)
    if (request !== latestRequest) return false
    i18next.addResourceBundle(next, "translation", messages)
  }
  await i18next.changeLanguage(next)
  if (request !== latestRequest) {
    await i18next.changeLanguage(language)
    return false
  }
  applyLanguage(next)
  return true
}

function notifyLanguageChange() {
  for (const listener of listeners) listener()
}

async function messagesFor(target: Language) {
  return target === "en" ? englishMessages() : {}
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

export async function switchLanguage(next: Language) {
  if (!(await changeLanguage(next))) return
  saveLanguage(next)
  markLanguageUnsynced()
  notifyLanguageChange()
}

export async function adoptLanguage(next: Language) {
  if (!(await changeLanguage(next))) return
  saveLanguage(next)
  notifyLanguageChange()
}

function saveLanguage(next: Language) {
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    return
  }
}

export function hasUnsyncedLanguage(): boolean {
  return unsynced
}

export function markLanguageUnsynced() {
  unsynced = true
  try {
    localStorage.setItem(UNSYNCED_KEY, "1")
  } catch {
    return
  }
}

export function markLanguageSynced() {
  unsynced = false
  try {
    localStorage.removeItem(UNSYNCED_KEY)
  } catch {
    return
  }
}

export function t(key: MessageKey, values?: Record<string, unknown>): string {
  return i18next.t(key, values ?? {})
}
