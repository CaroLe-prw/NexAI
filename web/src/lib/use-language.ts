import { useSyncExternalStore } from "react"

import { currentLanguage, onLanguageChange } from "./i18n"

export function useLanguage() {
  return useSyncExternalStore(onLanguageChange, currentLanguage)
}
