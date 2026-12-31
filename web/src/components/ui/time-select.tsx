import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

import { t } from "@/lib/i18n"

const range = (length: number) => Array.from({ length }, (_, i) => String(i).padStart(2, "0"))
const HOURS = range(24)
const MINUTES = range(60)
const END_OF_DAY_HOUR = "24"

export function TimeSelect({
  id,
  value,
  onValueChange,
  allowEndOfDay = false,
  "aria-label": ariaLabel,
}: {
  id?: string
  value: string
  onValueChange: (value: string) => void
  allowEndOfDay?: boolean
  "aria-label": string
}) {
  const [hour = "00", minute = "00"] = value.split(":")
  return (
    <div className="flex items-center gap-1.5">
      <TimePart
        id={id}
        label={t("{{ariaLabel}}：小时", { ariaLabel })}
        options={allowEndOfDay ? [...HOURS, END_OF_DAY_HOUR] : HOURS}
        value={hour}
        onChange={(next) =>
          onValueChange(`${next}:${next === END_OF_DAY_HOUR ? "00" : minute}`)
        }
      />
      <span className="font-mono text-xs text-muted-foreground">:</span>
      <TimePart
        label={t("{{ariaLabel}}：分钟", { ariaLabel })}
        options={hour === END_OF_DAY_HOUR ? ["00"] : MINUTES}
        value={minute}
        onChange={(next) => onValueChange(`${hour}:${next}`)}
      />
    </div>
  )
}

function TimePart({
  id,
  label,
  options,
  value,
  onChange,
}: {
  id?: string
  label: string
  options: string[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        if (next) onChange(next)
      }}
    >
      <SelectTrigger id={id} aria-label={label} className="h-9 min-w-0 flex-1 font-mono">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option} value={option} className="font-mono">
            {option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
