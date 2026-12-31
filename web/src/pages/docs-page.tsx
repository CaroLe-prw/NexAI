import { ArrowLeftIcon, ArrowRightIcon, ChevronDownIcon, LayoutGridIcon, Loader2Icon } from "lucide-react"
import { useEffect, useState } from "react"
import { Link, Navigate, useNavigate, useParams } from "react-router"

import { DocContent } from "@/components/doc-content"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  DOC_CATEGORIES,
  docPath,
  loadDoc,
  type DocArticle,
  type DocCategory,
} from "@/lib/docs"
import { DOCS_PATH } from "@/lib/docs-path"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export function DocsPage() {
  const { slug } = useParams()
  const articles = DOC_CATEGORIES.flatMap((category) => category.articles)
  const position = articles.findIndex((article) => article.slug === slug)
  const article = articles[position]
  const category = DOC_CATEGORIES.find((item) => article && item.articles.includes(article))

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [slug])

  if (slug && !article) return <Navigate to={DOCS_PATH} replace />

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-5 px-4 py-6 sm:px-6 lg:flex-row lg:gap-8 lg:py-10">
      <MobileDocsNav slug={slug} />
      <DocsSidebar key={category?.key} slug={slug} activeKey={category?.key} />
      <div className="min-w-0 flex-1">
        {article && category ? (
          <ArticleView
            key={article.slug}
            article={article}
            category={category}
            previous={articles[position - 1]}
            next={articles[position + 1]}
          />
        ) : (
          <DocsOverview />
        )}
      </div>
    </div>
  )
}

function MobileDocsNav({ slug }: { slug: string | undefined }) {
  const navigate = useNavigate()
  const articles = DOC_CATEGORIES.flatMap((category) => category.articles)
  return (
    <div className="lg:hidden">
      <Select
        value={slug ?? "overview"}
        onValueChange={(next) => {
          if (next) navigate(next === "overview" ? DOCS_PATH : docPath(next))
        }}
      >
        <SelectTrigger aria-label={t("文档目录")}>
          <SelectValue>
            {(value: string | null) =>
              articles.find((article) => article.slug === value)?.title ?? t("文档总览")
            }
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="overview">{t("文档总览")}</SelectItem>
          {DOC_CATEGORIES.flatMap((category) =>
            category.articles.map((article) => (
              <SelectItem key={article.slug} value={article.slug}>
                <span className="text-muted-foreground">{category.title}</span>
                <span>{article.title}</span>
              </SelectItem>
            )),
          )}
        </SelectContent>
      </Select>
    </div>
  )
}

function DocsSidebar({
  slug,
  activeKey,
}: {
  slug: string | undefined
  activeKey: string | undefined
}) {
  const [openKeys, setOpenKeys] = useState<string[]>(() => [activeKey ?? DOC_CATEGORIES[0].key])
  const toggle = (key: string) =>
    setOpenKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    )
  return (
    <aside className="hidden w-60 shrink-0 lg:block">
      <nav
        aria-label={t("文档目录")}
        className="sticky top-24 max-h-[calc(100vh-7rem)] space-y-1 overflow-y-auto"
      >
        <Link
          to={DOCS_PATH}
          aria-current={slug ? undefined : "page"}
          className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary"
        >
          <LayoutGridIcon className="size-4" />
          {t("文档总览")}
        </Link>
        {DOC_CATEGORIES.map(({ key, title, icon: Icon, articles }) => {
          const open = openKeys.includes(key)
          return (
            <div key={key}>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggle(key)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors hover:bg-muted hover:text-foreground",
                  key === activeKey ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <Icon className="size-4" />
                <span className="flex-1">{title}</span>
                <ChevronDownIcon
                  className={cn("size-3.5 transition-transform", open && "rotate-180")}
                />
              </button>
              {open && (
                <div className="my-1 ml-5 space-y-0.5 border-l pl-2.5">
                  {articles.map((article) => (
                    <Link
                      key={article.slug}
                      to={docPath(article.slug)}
                      aria-current={article.slug === slug ? "page" : undefined}
                      className="block rounded-lg px-2.5 py-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:bg-primary/10 aria-[current=page]:font-medium aria-[current=page]:text-primary"
                    >
                      {article.title}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </nav>
    </aside>
  )
}

function DocsOverview() {
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("使用文档")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("从创建密钥到接入代码、核对账单，按需查阅。")}
        </p>
      </div>
      {DOC_CATEGORIES.map(({ key, title, icon: Icon, articles }) => (
        <section key={key} className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Icon className="size-4 text-primary" />
            {title}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {articles.map((article) => (
              <Link
                key={article.slug}
                to={docPath(article.slug)}
                className="rounded-2xl border bg-card p-4 shadow-2xs transition-colors hover:border-primary/50"
              >
                <span className="block text-sm font-semibold text-foreground">{article.title}</span>
                <span className="mt-1 block text-[13px] leading-relaxed text-muted-foreground">
                  {article.summary}
                </span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

function ArticleView({
  article,
  category,
  previous,
  next,
}: {
  article: DocArticle
  category: DocCategory
  previous: DocArticle | undefined
  next: DocArticle | undefined
}) {
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    loadDoc(article.slug)
      .then((loaded) => {
        if (active) setText(loaded)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [article.slug, attempt])

  return (
    <div className="space-y-4">
      <nav
        aria-label={t("当前位置")}
        className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
      >
        <Link to={DOCS_PATH} className="hover:text-foreground">
          {t("使用文档")}
        </Link>
        <span>/</span>
        <span>{category.title}</span>
        <span>/</span>
        <span className="text-foreground">{article.title}</span>
      </nav>

      <article className="rounded-2xl border bg-card px-5 py-7 shadow-2xs sm:px-9 sm:py-9">
        <header className="mb-7 space-y-2">
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {article.title}
          </h1>
          <p className="text-sm text-muted-foreground">{article.summary}</p>
        </header>
        {text !== null ? (
          <DocContent text={text} />
        ) : failed ? (
          <div className="py-12 text-center text-sm">
            <p className="text-destructive">{t("内容加载失败")}</p>
            <Button
              size="sm"
              variant="outline"
              className="mt-4"
              onClick={() => {
                setFailed(false)
                setAttempt((count) => count + 1)
              }}
            >
              {t("重试")}
            </Button>
          </div>
        ) : (
          <Loader2Icon className="mx-auto my-12 size-6 animate-spin text-muted-foreground" />
        )}
      </article>

      <nav aria-label={t("相邻文章")} className="grid gap-3 sm:grid-cols-2">
        {previous && (
          <Link
            to={docPath(previous.slug)}
            className="flex items-center gap-3 rounded-2xl border bg-card px-4 py-3 transition-colors hover:border-primary/50"
          >
            <ArrowLeftIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <span className="block text-[12px] text-muted-foreground">{t("上一篇")}</span>
              <span className="block truncate text-sm font-medium">{previous.title}</span>
            </span>
          </Link>
        )}
        {next && (
          <Link
            to={docPath(next.slug)}
            className="flex items-center justify-end gap-3 rounded-2xl border bg-card px-4 py-3 text-right transition-colors hover:border-primary/50 sm:col-start-2"
          >
            <span className="min-w-0">
              <span className="block text-[12px] text-muted-foreground">{t("下一篇")}</span>
              <span className="block truncate text-sm font-medium">{next.title}</span>
            </span>
            <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        )}
      </nav>
    </div>
  )
}
