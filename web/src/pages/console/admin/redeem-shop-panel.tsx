import { Loader2Icon } from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorMessage } from "@/lib/api"
import { getCustomMenus, loadConsoleMenus, parsePageUrl, saveCustomMenus } from "@/lib/custom-menus"
import { t } from "@/lib/i18n"
import { isAbortError } from "@/lib/use-paged-list"
import { useToast } from "@/providers/toast-context"

export function RedeemShopPanel() {
  const { toast } = useToast()
  const [shopUrl, setShopUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    getCustomMenus(controller.signal)
      .then((list) => {
        setShopUrl(list.redeem_shop_url ?? "")
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!isAbortError(cause)) setError(errorMessage(cause, t("设置加载失败")))
      })
    return () => controller.abort()
  }, [reloadToken])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (shopUrl === null || saving) return
    const next = shopUrl.trim()
    if (next && !parsePageUrl(next)) {
      toast.error(t("购买兑换码的店铺地址需以 https:// 开头"), t("保存失败"))
      return
    }
    setSaving(true)
    try {
      const { items } = await getCustomMenus()
      const saved = await saveCustomMenus({ items, redeem_shop_url: next || null })
      setShopUrl(saved.redeem_shop_url ?? "")
      toast.success(t("店铺地址已更新"), t("保存成功"))
      loadConsoleMenus().catch(() => undefined)
    } catch (cause) {
      toast.error(errorMessage(cause), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  if (shopUrl === null) {
    return (
      <div className="rounded-2xl border bg-card p-8 text-center text-xs text-muted-foreground shadow-2xs">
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
    <form
      noValidate
      onSubmit={handleSubmit}
      className="space-y-4 rounded-2xl border bg-card p-5 shadow-2xs"
    >
      <div>
        <h2 className="text-base font-semibold">{t("兑换码店铺")}</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {t("填写后，钱包页的兑换码卡片会显示「购买兑换码」按钮，在新窗口打开店铺；留空则不显示。")}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="redeem-shop-url">{t("购买兑换码的店铺地址")}</Label>
        <Input
          id="redeem-shop-url"
          value={shopUrl}
          onChange={(event) => setShopUrl(event.target.value)}
          placeholder="https://catfk.com/shop/XXXX"
          className="h-9 font-mono text-xs"
        />
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={saving}>
          {saving && <Loader2Icon className="animate-spin" />}
          {t("保存")}
        </Button>
      </div>
    </form>
  )
}
