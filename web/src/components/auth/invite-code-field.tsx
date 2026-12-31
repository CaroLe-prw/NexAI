import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

import { t } from "@/lib/i18n"

export function InviteCodeField({
  id,
  value,
  disabled,
  onValueChange,
}: {
  id: string
  value: string
  disabled: boolean
  onValueChange: (value: string) => void
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t("邀请码（选填）")}</Label>
      <Input
        id={id}
        disabled={disabled}
        autoComplete="off"
        maxLength={16}
        placeholder={t("没有可以不填")}
        value={value}
        onValueChange={onValueChange}
        className="font-mono"
      />
    </div>
  )
}
