import { CheckIcon, CopyIcon, EyeIcon, Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { errorMessage } from "@/lib/api"
import { formatTimestampMinutes } from "@/lib/format"
import { t } from "@/lib/i18n"
import {
  createShareLink,
  getShareStatus,
  revokeShareLink,
  SHARE_DAYS,
  shareUrl,
  type ShareStatus,
} from "@/lib/share-link"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

export function ShareLinkCard() {
  const { toast } = useToast()
  const [status, setStatus] = useState<ShareStatus | null>(null)
  const [days, setDays] = useState<number>(7)
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState<"replace" | "revoke" | null>(null)
  const active = status?.active ?? null

  useEffect(() => {
    const controller = new AbortController()
    getShareStatus(controller.signal)
      .then(setStatus)
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        toast.error(errorMessage(error), t("只读链接状态加载失败"))
      })
    return () => controller.abort()
  }, [toast])

  async function generate() {
    setBusy(true)
    try {
      const created = await createShareLink(days)
      setUrl(shareUrl(created.token))
      setStatus(await getShareStatus())
      toast.success(t("请复制后发给对方，离开本页后不再显示"), t("只读链接已生成"))
    } catch (error) {
      toast.error(errorMessage(error), t("生成失败"))
    } finally {
      setBusy(false)
    }
  }

  async function revoke() {
    setBusy(true)
    try {
      setStatus(await revokeShareLink())
      setUrl(null)
      toast.success(t("对方已无法继续查看"), t("只读链接已作废"))
    } catch (error) {
      toast.error(errorMessage(error), t("作废失败"))
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error(t("浏览器不允许自动复制，请手动选中复制"), t("复制失败"))
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-2xs sm:p-6">
      <div>
        <h2 className="text-sm font-semibold">{t("只读访问链接")}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t("对方打开链接即可查看你能看到的所有页面，不能做任何修改；邮箱、IP、密钥、收款账号、余额、收入和用量都会被隐藏。")}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background p-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <EyeIcon className="size-5 shrink-0 text-muted-foreground" />
          <div>
            <div className="flex items-center gap-2 text-sm font-medium">
              {t("当前链接")}
              <Badge variant={active ? "success" : "outline"}>{active ? t("可用") : t("未生成")}</Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {active
                ? t("有效期至 {{time}}，拿到链接的人都能查看", { time: formatTimestampMinutes(active.expires_at_ms) })
                : t("同一时间只有一个有效链接，重新生成会让旧链接失效")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
            {SHARE_DAYS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={days === option}
                onClick={() => setDays(option)}
                className={cn(
                  "cursor-pointer rounded-lg px-2.5 py-1 font-medium transition-colors",
                  days === option
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t("{{option}} 天", { option })}
              </button>
            ))}
          </div>
          <Button
            size="sm"
            disabled={busy || status === null}
            onClick={() => (active ? setConfirming("replace") : void generate())}
          >
            {busy && <Loader2Icon className="animate-spin" />}
            {active ? t("重新生成") : t("生成链接")}
          </Button>
          {active && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              className="text-destructive hover:text-destructive"
              onClick={() => setConfirming("revoke")}
            >
              {t("作废")}
            </Button>
          )}
        </div>
      </div>

      {url && (
        <div className="flex items-center gap-2">
          <Input
            readOnly
            aria-label={t("只读访问链接")}
            value={url}
            onFocus={(event) => event.target.select()}
            className="font-mono text-xs"
          />
          <Button variant="outline" onClick={() => void copy()}>
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? t("已复制") : t("复制")}
          </Button>
        </div>
      )}

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null)
        }}
        title={confirming === "revoke" ? t("作废只读链接？") : t("重新生成只读链接？")}
        description={t("正在使用当前链接的人会立即无法查看。")}
        confirmLabel={confirming === "revoke" ? t("确认作废") : t("重新生成")}
        tone="destructive"
        onConfirm={() => {
          const action = confirming
          setConfirming(null)
          void (action === "revoke" ? revoke() : generate())
        }}
      />
    </section>
  )
}
