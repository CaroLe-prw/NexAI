import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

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
      <Label htmlFor={id}>邀请码（选填）</Label>
      <Input
        id={id}
        disabled={disabled}
        autoComplete="off"
        maxLength={16}
        placeholder="没有可以不填"
        value={value}
        onValueChange={onValueChange}
        className="font-mono"
      />
    </div>
  )
}
