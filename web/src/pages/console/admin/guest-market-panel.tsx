import { Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { t } from "@/lib/i18n"
import { getGuestMarketEnabled, setGuestMarketEnabled } from "@/lib/market"
import { isAbortError } from "@/lib/use-paged-list"
import { useToast } from "@/providers/toast-context"

export function GuestMarketPanel() {
  const { toast } = useToast()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    getGuestMarketEnabled(controller.signal)
      .then((next) => {
        setEnabled(next)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!isAbortError(cause)) setError(errorMessage(cause, t("设置加载失败")))
      })
    return () => controller.abort()
  }, [reloadToken])

  async function toggle(next: boolean) {
    setSaving(true)
    try {
      setEnabled(await setGuestMarketEnabled(next))
      toast.success(next ? t("游客可以查看模型广场了") : t("模型广场改为登录后查看"))
    } catch (cause) {
      toast.error(errorMessage(cause), t("操作失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5 rounded-2xl border bg-card p-5 shadow-2xs">
      <div>
        <h2 className="text-base font-semibold">{t("模型广场", { context: "page" })}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{t("公开地址：{{origin}}/market", { origin: window.location.origin })}</p>
      </div>
      {enabled === null ? (
        <div className="py-4 text-center text-xs text-muted-foreground">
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
      ) : (
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium">{t("允许游客查看")}</div>
            <div className="text-xs text-muted-foreground">
              {t("开启后不用登录就能看价格、成功率和速度；商户编号、请求量和检测详情仍要登录。公开的数据可能被别人抓取，发现异常可以随时关闭")}
            </div>
          </div>
          <Switch
            checked={enabled}
            disabled={saving}
            aria-label={t("允许游客查看模型广场")}
            onCheckedChange={(checked: boolean) => void toggle(checked)}
          />
        </div>
      )}
    </div>
  )
}
