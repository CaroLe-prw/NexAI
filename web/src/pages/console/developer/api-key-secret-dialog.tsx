import { AlertTriangleIcon, CheckIcon, CopyIcon, KeyRoundIcon } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { useToast } from "@/providers/toast-context"
import { t } from "@/lib/i18n"

export function ApiKeySecretDialog({
  open,
  onOpenChange,
  keyName,
  plaintextKey,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  keyName: string
  plaintextKey: string
}) {
  const { toast } = useToast()
  const [copiedKey, setCopiedKey] = useState(false)

  async function handleCopyKey() {
    try {
      await navigator.clipboard.writeText(plaintextKey)
      setCopiedKey(true)
      toast.success(t("完整 API Key 已复制到剪贴板"))
      window.setTimeout(() => setCopiedKey(false), 2000)
    } catch {
      toast.error(t("复制失败，请手动选中密钥文本复制"))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl space-y-4">
        <div className="space-y-1.5 pr-6">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary/12 text-primary">
              <KeyRoundIcon className="size-4" />
            </span>
            <DialogTitle>{t("API Key 已创建")}</DialogTitle>
          </div>
          <DialogDescription>
            {t("密钥名称：")}<span className="font-medium text-foreground">{keyName}</span>
          </DialogDescription>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs leading-relaxed">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="text-foreground">
            {t("持有此密钥的人可以直接消费你的余额，请妥善保管。密钥已加密保存，之后可在密钥列表中随时复制，吊销后不可再复制。")}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 rounded-xl border bg-muted/40 p-2.5 pl-3.5">
            <code className="min-w-0 flex-1 break-all font-mono text-xs font-medium text-foreground select-all">
              {plaintextKey}
            </code>
            <Button size="sm" variant={copiedKey ? "secondary" : "default"} onClick={() => void handleCopyKey()}>
              {copiedKey ? <CheckIcon /> : <CopyIcon />}
              {copiedKey ? t("已复制") : t("复制密钥")}
            </Button>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <Button onClick={() => onOpenChange(false)}>{t("完成")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
