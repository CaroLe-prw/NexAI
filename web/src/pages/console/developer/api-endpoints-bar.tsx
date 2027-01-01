import { CheckIcon, CopyIcon } from "lucide-react"
import { useState } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { useApiEndpoints } from "@/lib/api-endpoints"
import { t } from "@/lib/i18n"
import { GATEWAY_ORIGIN } from "@/lib/runtime-config"
import { useToast } from "@/providers/toast-context"

export function ApiEndpointsBar() {
  const { toast } = useToast()
  const configured = useApiEndpoints()
  const [copied, setCopied] = useState<string | null>(null)
  const endpoints =
    configured && configured.length > 0
      ? configured
      : [{ name: t("默认地址"), url: GATEWAY_ORIGIN }]

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(text)
      window.setTimeout(() => setCopied(null), 1800)
      toast.success(t("已复制：{{text}}", { text }))
    } catch {
      toast.error(t("复制失败，请手动复制"))
    }
  }

  return (
    <section
      aria-label={t("API 端点")}
      className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card px-4 py-3 shadow-2xs"
    >
      <span className="mr-1 text-xs font-semibold text-foreground">{t("API 端点")}</span>
      {endpoints.map(({ name, url }) => {
        const baseUrl = `${url}/v1`
        return (
          <div
            key={url}
            className="flex max-w-full flex-wrap items-center rounded-xl border bg-muted/30 text-xs"
          >
            <span className="shrink-0 border-r px-2.5 py-1.5 font-medium text-foreground">
              {name}
            </span>
            <button
              type="button"
              title={t("复制，用于 OpenAI 兼容客户端")}
              onClick={() => void copy(baseUrl)}
              className="flex min-w-0 cursor-pointer items-center gap-1.5 px-2.5 py-1.5 font-mono text-muted-foreground transition-colors hover:text-foreground"
            >
              <span className="break-all">{baseUrl}</span>
              {copied === baseUrl ? (
                <CheckIcon className="size-3.5 shrink-0 text-success" />
              ) : (
                <CopyIcon className="size-3.5 shrink-0" />
              )}
            </button>
            {[
              {
                label: "Claude Code",
                provider: "Claude",
                text: url,
                title: t("复制不带 /v1 的地址，用于 Claude Code"),
              },
              {
                label: "Gemini",
                provider: "Gemini",
                text: `${url}/v1beta`,
                title: t("复制以 /v1beta 结尾的地址，用于 Gemini 接口"),
              },
            ].map(({ label, provider, text, title }) => (
              <button
                key={label}
                type="button"
                title={title}
                onClick={() => void copy(text)}
                className="flex shrink-0 cursor-pointer items-center gap-1.5 border-l px-2.5 py-1.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                {copied === text ? (
                  <CheckIcon className="size-3.5 text-success" />
                ) : (
                  <ProviderIcon provider={provider} className="size-3.5" />
                )}
                {label}
              </button>
            ))}
          </div>
        )
      })}
    </section>
  )
}
