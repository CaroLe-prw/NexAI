import { Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { t } from "@/lib/i18n"
import { getSubsidySettings, updateSubsidySettings, type SubsidySettings } from "@/lib/subsidy"
import { formatMicroUsdSmart } from "@/lib/usage"
import { useToast } from "@/providers/toast-context"

export function ProbeSubsidyPanel() {
  const { toast } = useToast()
  const [settings, setSettings] = useState<SubsidySettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    getSubsidySettings(controller.signal)
      .then((next) => {
        setSettings(next)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return
        setError(errorMessage(cause, t("检测补贴设置加载失败")))
      })
    return () => controller.abort()
  }, [reloadToken])

  async function toggle(enabled: boolean) {
    setSaving(true)
    try {
      setSettings(await updateSubsidySettings(enabled))
      toast.success(enabled ? t("已开启检测补贴") : t("已关闭检测补贴，之后的检测不再补贴"))
    } catch (cause) {
      toast.error(errorMessage(cause), t("操作失败"))
    } finally {
      setSaving(false)
    }
  }

  if (!settings) {
    return (
      <div className="rounded-2xl border bg-card p-10 text-center text-xs text-muted-foreground">
        {error ? (
          <>
            <div className="text-sm font-semibold text-destructive">{error}</div>
            <Button
              size="xs"
              variant="outline"
              className="mt-3"
              onClick={() => setReloadToken((n) => n + 1)}
            >
              {t("重试")}
            </Button>
          </>
        ) : (
          <Loader2Icon className="mx-auto size-5 animate-spin" />
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5 rounded-2xl border bg-card p-5 shadow-2xs">
      <div>
        <h2 className="text-base font-semibold">{t("检测补贴")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("平台主动检测会消耗商户的上游用量，开启后由平台按商户倍率全额补贴到商户收益钱包，商户可以提现")}
        </p>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium">{t("启用检测补贴")}</div>
          <div className="text-xs text-muted-foreground">
            {t("包括可用性探测、绘图、糖果题和定期指纹；上架检测由商户发起，不补贴")}
          </div>
        </div>
        <Switch
          checked={settings.enabled}
          disabled={saving}
          aria-label={t("启用检测补贴")}
          onCheckedChange={(checked: boolean) => void toggle(checked)}
        />
      </div>

      <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
        {(
          [
            [t("今日补贴"), settings.today_micros, t("每次检测完成后立即入账")],
            [t("昨日补贴"), settings.yesterday_micros, t("北京时间 0 点到 24 点")],
            [t("近 30 天补贴"), settings.last_30d_micros, t("含今天")],
          ] as const
        ).map(([label, micros, hint]) => (
          <div key={label} className="rounded-xl border bg-background p-3.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-mono text-lg font-bold text-foreground">
              {formatMicroUsdSmart(micros)}
            </dd>
            <dd className="mt-1 text-[11px] text-muted-foreground">{hint}</dd>
          </div>
        ))}
      </dl>

      <p className="text-[12px] text-muted-foreground">
        {t("单次请求计入补贴的上限：探测输入 1,000、输出按探测设定的上限；其他检测输入 4,000、输出 32,000 tokens。绘图最耗用量，可在「质量检测」里调大间隔来减少支出。")}
      </p>
    </div>
  )
}
