import { CreditCardIcon, ExternalLinkIcon, Loader2Icon, TicketIcon } from "lucide-react"
import { useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorMessage } from "@/lib/api"
import { useConsoleMenus } from "@/lib/custom-menus"
import { formatUsdFromMicros } from "@/lib/format"
import { t } from "@/lib/i18n"
import { redeemCode } from "@/lib/redeem-codes"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

export type TopUpMode = "online" | "redeem"

export function TopUpModeTabs({
  value,
  onValueChange,
}: {
  value: TopUpMode
  onValueChange: (value: TopUpMode) => void
}) {
  return (
    <div
      role="group"
      aria-label={t("充值方式")}
      className="inline-flex rounded-xl border bg-muted/40 p-0.5"
    >
      {(
        [
          ["online", t("在线支付"), CreditCardIcon],
          ["redeem", t("兑换码"), TicketIcon],
        ] as const
      ).map(([mode, label, Icon]) => (
        <button
          key={mode}
          type="button"
          aria-pressed={value === mode}
          onClick={() => onValueChange(mode)}
          className={cn(
            "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
            value === mode
              ? "bg-card text-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Icon className="size-3.5" />
          {label}
        </button>
      ))}
    </div>
  )
}

export function RedeemCard({
  onModeChange,
  onRedeemed,
}: {
  onModeChange: (mode: TopUpMode) => void
  onRedeemed: () => void
}) {
  const { toast } = useToast()
  const shopUrl = useConsoleMenus()?.redeem_shop_url
  const [code, setCode] = useState("")
  const [saving, setSaving] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    if (!code.trim()) {
      toast.error(t("请输入兑换码"), t("兑换失败"))
      return
    }
    setSaving(true)
    try {
      const result = await redeemCode(code.trim())
      setCode("")
      toast.success(
        t("{{amount}} 已到账，当前余额 {{balance}}", {
          amount: formatUsdFromMicros(result.amount_micros),
          balance: formatUsdFromMicros(result.balance_micros),
        }),
        t("兑换成功"),
      )
      onRedeemed()
    } catch (error) {
      toast.error(errorMessage(error), t("兑换失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      className="flex flex-col gap-5 rounded-2xl border bg-card p-5 shadow-2xs xl:col-span-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TicketIcon className="size-4 text-primary" />
          <h2 className="text-sm font-bold text-foreground">{t("兑换码充值")}</h2>
        </div>
        <TopUpModeTabs value="redeem" onValueChange={onModeChange} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="redeem-code">{t("兑换码")}</Label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id="redeem-code"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder="GOLLM-XXXX-XXXX-XXXX-XXXX"
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            className="h-11 flex-1 font-mono text-sm tracking-wide"
          />
          <Button type="submit" className="h-11 px-6" disabled={saving}>
            {saving && <Loader2Icon className="animate-spin" />}
            {t("立即兑换")}
          </Button>
        </div>
      </div>

      {shopUrl && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-primary/5 px-4 py-3">
          <span className="text-xs text-muted-foreground">
            {t("还没有兑换码？购买后回到这里输入即可到账。")}
          </span>
          <a
            href={shopUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border bg-card px-3 text-xs font-medium transition-colors hover:bg-muted"
          >
            <ExternalLinkIcon className="size-3.5" />
            {t("购买兑换码")}
          </a>
        </div>
      )}

      <ul className="list-disc space-y-1.5 rounded-xl border bg-muted/20 py-3 pr-4 pl-8 text-[12px] leading-relaxed text-muted-foreground">
        <li>{t("兑换后立即计入消费钱包，面额为美元。")}</li>
        <li>{t("每个兑换码只能使用一次，不分大小写。")}</li>
        <li>{t("连续输错 10 次后需等待 15 分钟。")}</li>
      </ul>
    </form>
  )
}
