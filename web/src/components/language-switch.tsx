import { LanguagesIcon } from "lucide-react"

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { language, LANGUAGES, switchLanguage, t } from "@/lib/i18n"
import { useToast } from "@/providers/toast-context"

export function LanguageSwitch() {
  const { toast } = useToast()
  return (
    <Select
      value={language}
      onValueChange={(next) => {
        if (!next) return
        switchLanguage(next).catch(() => {
          toast.error(t("请检查网络，或刷新页面后重试"), t("语言切换失败"))
        })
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
