import { Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { LegalContent } from "@/components/legal-content"
import { Button } from "@/components/ui/button"
import { language, t } from "@/lib/i18n"
import { errorMessage } from "@/lib/api"
import { formatTimestampMinutes } from "@/lib/format"
import { getLegalDocument, LEGAL_META, type LegalDocument, type LegalKind } from "@/lib/legal"
import { isAbortError } from "@/lib/use-paged-list"

export function LegalPage({ kind }: { kind: LegalKind }) {
  const [document, setDocument] = useState<LegalDocument | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  useEffect(() => {
    window.scrollTo(0, 0)
    const controller = new AbortController()
    getLegalDocument(kind, { language }, controller.signal)
      .then((next) => {
        setDocument(next)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!isAbortError(cause)) setError(errorMessage(cause, t("内容加载失败")))
      })
    return () => controller.abort()
  }, [kind, reloadToken])

  return (
    <article className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      {document ? (
        <>
          <LegalContent text={document.content} />
          <p className="mt-8 border-t pt-4 text-xs text-muted-foreground">
            {t("最近更新：{{time}}", { time: formatTimestampMinutes(document.published_at_ms) })}
          </p>
        </>
      ) : (
        <div className="py-16 text-center text-sm text-muted-foreground">
          {error ? (
            <>
              <p className="text-destructive">{error}</p>
              <Button
                size="sm"
                variant="outline"
                className="mt-4"
                onClick={() => setReloadToken((n) => n + 1)}
              >
                {t("重试")}
              </Button>
            </>
          ) : document === null ? (
            <>
              <h1 className="text-2xl font-bold text-foreground">{LEGAL_META[kind].title}</h1>
              <p className="mt-3">{t("内容整理中，请稍后再来查看。")}</p>
            </>
          ) : (
            <Loader2Icon className="mx-auto size-6 animate-spin" />
          )}
        </div>
      )}
    </article>
  )
}
