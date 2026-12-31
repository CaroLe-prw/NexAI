import { ExternalLinkIcon, Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { LegalContent } from "@/components/legal-content"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { errorMessage } from "@/lib/api"
import { formatTimestampMinutes } from "@/lib/format"
import { LANGUAGES, type Language } from "@/lib/i18n"
import { t } from "@/lib/i18n"
import {
  getLegalDocument,
  LEGAL_META,
  LEGAL_PLACEHOLDER,
  MAX_LEGAL_CHARS,
  publishLegalDocument,
  type LegalDocument,
  type LegalKind,
} from "@/lib/legal"
import { LEGAL_DRAFTS } from "@/lib/legal-drafts"
import { isAbortError } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

export function LegalPanel() {
  const [kind, setKind] = useState<LegalKind>("terms")
  const [language, setLanguage] = useState<Language>("zh")
  return (
    <div className="space-y-4 rounded-2xl border bg-card p-5 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{t("协议内容")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("显示在登录框和网站底部。初稿不是法律意见，发布前请逐条核对，最好请律师看一遍")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
            {LANGUAGES.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={language === key}
                onClick={() => setLanguage(key)}
                className={cn(
                  "cursor-pointer rounded-lg px-3 py-1.5 font-medium transition-colors",
                  language === key
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-xs">
          {(Object.keys(LEGAL_META) as LegalKind[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={kind === key}
              onClick={() => setKind(key)}
              className={cn(
                "cursor-pointer rounded-lg px-3 py-1.5 font-medium transition-colors",
                kind === key
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {LEGAL_META[key].title}
            </button>
          ))}
        </div>
        </div>
      </div>
      <LegalEditor key={`${kind}-${language}`} kind={kind} language={language} />
    </div>
  )
}

function LegalEditor({ kind, language }: { kind: LegalKind; language: Language }) {
  const { toast } = useToast()
  const [published, setPublished] = useState<LegalDocument | null | undefined>(undefined)
  const [content, setContent] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [previewing, setPreviewing] = useState(false)
  const [saving, setSaving] = useState(false)
  const meta = LEGAL_META[kind]

  useEffect(() => {
    const controller = new AbortController()
    getLegalDocument(kind, { language, exact: true }, controller.signal)
      .then((next) => {
        setPublished(next)
        setContent(next?.content ?? LEGAL_DRAFTS[language][kind])
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!isAbortError(cause)) setError(errorMessage(cause, t("协议内容加载失败")))
      })
    return () => controller.abort()
  }, [kind, language, reloadToken])

  if (published === undefined) {
    return (
      <div className="py-10 text-center text-xs text-muted-foreground">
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

  const changed = content.trim() !== (published?.content ?? "")

  async function publish() {
    if (saving) return
    if (!content.trim()) {
      toast.error(t("内容不能为空"), t("无法发布"))
      return
    }
    if (content.includes(LEGAL_PLACEHOLDER)) {
      toast.error(t("还有【待填写】的内容没有补上"), t("无法发布"))
      return
    }
    setSaving(true)
    try {
      const next = await publishLegalDocument(kind, language, content)
      setPublished(next)
      if (next) setContent(next.content)
      toast.success(t("{{title}}已对外生效", { title: meta.title }), t("发布成功"))
    } catch (cause) {
      toast.error(errorMessage(cause), t("发布失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {published ? (
          <>
            <Badge variant="success">{t("已发布")}</Badge>
            <span>{t("{{time}} 更新", { time: formatTimestampMinutes(published.published_at_ms) })}</span>
            {changed && <Badge variant="warning">{t("有未发布的修改")}</Badge>}
          </>
        ) : (
          <>
            <Badge variant="warning">{t("未发布")}</Badge>
            <span>
              {language === "zh"
                ? t("下面是初稿，用户现在看到的是“内容整理中”")
                : t("下面是英文初稿，发布前英文用户看到的是中文版")}
            </span>
          </>
        )}
        <a
          href={meta.path}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-primary hover:underline"
        >
          {t("查看公开页面")}
          <ExternalLinkIcon className="size-3" />
        </a>
      </div>

      {previewing ? (
        <div className="max-h-[60vh] overflow-y-auto rounded-xl border bg-background p-5">
          <LegalContent text={content} />
        </div>
      ) : (
        <textarea
          aria-label={t("{{title}}内容", { title: meta.title })}
          rows={24}
          maxLength={MAX_LEGAL_CHARS}
          disabled={saving}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          className="w-full rounded-xl border border-input bg-background p-3.5 text-[13px] leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[12px] text-muted-foreground">
          {t("“# ”开头是大标题，“## ”是小标题，“- ”是列表，网址和邮箱会自动变成链接")}
        </span>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setPreviewing((value) => !value)}>
            {previewing ? t("继续编辑") : t("预览")}
          </Button>
          <Button disabled={saving || !changed} onClick={() => void publish()}>
            {saving && <Loader2Icon className="animate-spin" />}
            {t("发布")}
          </Button>
        </div>
      </div>
    </div>
  )
}
