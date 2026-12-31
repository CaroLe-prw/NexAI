import { LanguagesIcon } from "lucide-react"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { language, LANGUAGES, switchLanguage, t } from "@/lib/i18n"

export function LanguageSwitch() {
  return (
    <Select
      value={language}
      onValueChange={(next) => {
        if (next) switchLanguage(next)
      }}
    >
      <SelectTrigger
        aria-label={t("切换语言")}
        className="h-8 w-auto shrink-0 rounded-lg bg-card px-2 text-xs sm:px-2.5 [&>span:last-child]:hidden sm:[&>span:last-child]:inline"
      >
        <LanguagesIcon className="size-3.5" />
        <SelectValue className="hidden sm:flex">
          {LANGUAGES.find((item) => item.key === language)?.label}
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="end">
        {LANGUAGES.map(({ key, label }) => (
          <SelectItem key={key} value={key}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
