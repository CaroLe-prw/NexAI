import { ArrowDownIcon, ArrowUpIcon, Loader2Icon, PlusIcon, Trash2Icon } from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { errorMessage } from "@/lib/api"
import {
  fetchApiEndpoints,
  MAX_API_ENDPOINTS,
  MAX_ENDPOINT_NAME_CHARS,
  parseEndpointUrl,
  saveApiEndpoints,
  type ApiEndpoint,
} from "@/lib/api-endpoints"
import { t } from "@/lib/i18n"
import { GATEWAY_ORIGIN } from "@/lib/runtime-config"
import { isAbortError } from "@/lib/use-paged-list"
import { useToast } from "@/providers/toast-context"

type Row = ApiEndpoint & { key: number }

let rowSeq = 0

function toRow(endpoint: ApiEndpoint): Row {
  rowSeq += 1
  return { ...endpoint, key: rowSeq }
}

export function ApiEndpointsPanel() {
  const { toast } = useToast()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetchApiEndpoints(controller.signal)
      .then((items) => {
        setRows(items.map(toRow))
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!isAbortError(cause)) setError(errorMessage(cause, t("设置加载失败")))
      })
    return () => controller.abort()
  }, [reloadToken])

  function patch(key: number, change: Partial<ApiEndpoint>) {
    setRows((prev) => prev?.map((row) => (row.key === key ? { ...row, ...change } : row)) ?? null)
  }

  function move(index: number, delta: -1 | 1) {
    setRows((prev) => {
      if (!prev) return prev
      const next = [...prev]
      ;[next[index], next[index + delta]] = [next[index + delta], next[index]]
      return next
    })
  }

  function validate(list: Row[]): ApiEndpoint[] | string {
    const names = new Set<string>()
    const urls = new Set<string>()
    const items: ApiEndpoint[] = []
    for (const [index, row] of list.entries()) {
      const position = index + 1
      const name = row.name.trim()
      const url = parseEndpointUrl(row.url)
      if (!name || [...name].length > MAX_ENDPOINT_NAME_CHARS) {
        return t("第 {{position}} 条的名称需为 1-{{max}} 个字", { position, max: MAX_ENDPOINT_NAME_CHARS })
      }
      if (!url) {
        return t("第 {{position}} 条的地址需以 https:// 开头，只填域名，不带 /v1", { position })
      }
      if (names.has(name.toLowerCase()) || urls.has(url)) {
        return t("第 {{position}} 条的名称或地址重复", { position })
      }
      names.add(name.toLowerCase())
      urls.add(url)
      items.push({ name, url })
    }
    return items
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!rows || saving) return
    const items = validate(rows)
    if (typeof items === "string") {
      toast.error(items, t("保存失败"))
      return
    }
    setSaving(true)
    try {
      setRows((await saveApiEndpoints(items)).map(toRow))
      toast.success(t("API 端点已更新"), t("保存成功"))
    } catch (cause) {
      toast.error(errorMessage(cause), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5 rounded-2xl border bg-card p-5 shadow-2xs">
      <div>
        <h2 className="text-base font-semibold">{t("API 端点")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("展示在 API 密钥页，供用户复制。第一条为默认地址，也用于使用文档和模型广场的调用示例。添加前请先配好域名解析与反向代理。")}
        </p>
      </div>
      {rows === null ? (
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
        <form noValidate onSubmit={handleSubmit} className="space-y-3">
          {rows.length === 0 && (
            <div className="rounded-xl border border-dashed px-4 py-6 text-center text-xs text-muted-foreground">
              {t("还没有添加端点，当前使用部署配置的地址：{{origin}}", { origin: GATEWAY_ORIGIN })}
            </div>
          )}
          {rows.map((row, index) => (
            <div key={row.key} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <Input
                value={row.name}
                onChange={(e) => patch(row.key, { name: e.target.value })}
                placeholder={t("名称，如 主线路")}
                aria-label={t("第 {{position}} 条端点名称", { position: index + 1 })}
                className="h-9 w-full text-xs sm:w-44"
              />
              <Input
                value={row.url}
                onChange={(e) => patch(row.key, { url: e.target.value })}
                placeholder="https://api.example.com"
                aria-label={t("第 {{position}} 条端点地址", { position: index + 1 })}
                className="h-9 min-w-0 flex-1 font-mono text-xs"
              />
              <div className="flex shrink-0 items-center gap-0.5">
                <span className="w-12 text-center">
                  {index === 0 && <Badge variant="default">{t("默认")}</Badge>}
                </span>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  aria-label={t("上移")}
                >
                  <ArrowUpIcon />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={index === rows.length - 1}
                  onClick={() => move(index, 1)}
                  aria-label={t("下移")}
                >
                  <ArrowDownIcon />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => setRows(rows.filter((item) => item.key !== row.key))}
                  aria-label={t("删除第 {{position}} 条端点", { position: index + 1 })}
                >
                  <Trash2Icon className="text-muted-foreground" />
                </Button>
              </div>
            </div>
          ))}
          <div className="flex items-center justify-between gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={rows.length >= MAX_API_ENDPOINTS}
              onClick={() => setRows([...rows, toRow({ name: "", url: "" })])}
            >
              <PlusIcon />
              {t("添加端点")}
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              {saving && <Loader2Icon className="animate-spin" />}
              {t("保存")}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
