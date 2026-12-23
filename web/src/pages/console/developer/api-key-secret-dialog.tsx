import { AlertTriangleIcon, CheckIcon, CopyIcon, KeyRoundIcon, TerminalIcon } from "lucide-react"
import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { buildIntegrationSnippet, type SnippetProtocol } from "./api-keys-shared"

const PROTOCOL_LANG: Record<SnippetProtocol, string> = {
  curl: "bash",
  openai: "python",
  anthropic: "shell",
}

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
  const [copiedSnippet, setCopiedSnippet] = useState(false)
  const [protocol, setProtocol] = useState<SnippetProtocol>("curl")

  async function handleCopyKey() {
    try {
      await navigator.clipboard.writeText(plaintextKey)
      setCopiedKey(true)
      toast.success("完整 API Key 已复制到剪贴板")
      window.setTimeout(() => setCopiedKey(false), 2000)
    } catch {
      toast.error("复制失败，请手动选中密钥文本复制")
    }
  }

  const snippet = buildIntegrationSnippet(protocol, plaintextKey)

  async function handleCopySnippet() {
    try {
      await navigator.clipboard.writeText(snippet)
      setCopiedSnippet(true)
      toast.success("接入代码片段已复制")
      window.setTimeout(() => setCopiedSnippet(false), 2000)
    } catch {
      toast.error("复制失败，请手动复制代码片段")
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
            <DialogTitle>API Key 已创建</DialogTitle>
            <Badge variant="success" className="text-[12px]">
              仅展示一次
            </Badge>
          </div>
          <DialogDescription>
            密钥名称：<span className="font-medium text-foreground">{keyName}</span>
          </DialogDescription>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs leading-relaxed">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="text-foreground">
            请立即复制并妥善保存此密钥。出于安全考虑，系统数据库仅保存 SHA-256 哈希，关闭窗口后将无法再次查看完整明文。
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 rounded-xl border bg-muted/40 p-2.5 pl-3.5">
            <code className="min-w-0 flex-1 break-all font-mono text-xs font-medium text-foreground select-all">
              {plaintextKey}
            </code>
            <Button size="sm" variant={copiedKey ? "secondary" : "default"} onClick={() => void handleCopyKey()}>
              {copiedKey ? <CheckIcon /> : <CopyIcon />}
              {copiedKey ? "已复制" : "复制密钥"}
            </Button>
          </div>
        </div>

        <div className="space-y-2 rounded-xl border bg-background p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <TerminalIcon className="size-3.5 text-primary" />
              <span>立即验证调用</span>
            </div>
            <div className="flex items-center gap-1">
              {(
                [
                  ["curl", "cURL"],
                  ["openai", "OpenAI Python"],
                  ["anthropic", "Claude Code"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setProtocol(key)}
                  className={cn(
                    "cursor-pointer rounded-md border px-2 py-0.5 text-[12px] font-medium transition-colors",
                    protocol === key
                      ? "border-primary bg-primary/10 text-primary"
                      : "bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border bg-muted/35">
            <div className="flex items-center justify-between border-b bg-muted/45 px-3 py-1.5">
              <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                {PROTOCOL_LANG[protocol]}
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="bg-card"
                onClick={() => void handleCopySnippet()}
              >
                {copiedSnippet ? <CheckIcon /> : <CopyIcon />}
                {copiedSnippet ? "已复制" : "复制"}
              </Button>
            </div>
            <pre className="p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-all text-foreground">
              <code>{snippet}</code>
            </pre>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <Button onClick={() => onOpenChange(false)}>我已保存密钥，完成</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
