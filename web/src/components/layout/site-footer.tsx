import { Link } from "react-router"

import { DOCS_PATH } from "@/lib/docs-path"
import { t } from "@/lib/i18n"
import { LEGAL_META } from "@/lib/legal"

export function SiteFooter() {
  return (
    <footer className="border-t bg-sidebar">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 py-8 text-xs text-muted-foreground sm:flex-row sm:px-6">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground">GoLLM</span>
          <span>·</span>
          <span>{t("多商户 AI 模型聚合网关")}</span>
        </div>
        <nav aria-label={t("文档与协议")} className="flex items-center gap-4">
          <Link to={DOCS_PATH} className="hover:text-foreground hover:underline">
            {t("使用文档")}
          </Link>
          {Object.values(LEGAL_META).map(({ title, path }) => (
            <Link key={path} to={path} className="hover:text-foreground hover:underline">
              {title}
            </Link>
          ))}
        </nav>
      </div>
    </footer>
  )
}
