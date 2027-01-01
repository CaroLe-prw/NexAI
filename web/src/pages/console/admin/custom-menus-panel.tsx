import { ArrowDownIcon, ArrowUpIcon, Loader2Icon, PlusIcon, Trash2Icon, UploadIcon } from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"

import { MenuIcon } from "@/components/menu-icon"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import {
  getCustomMenus,
  loadConsoleMenus,
  MAX_CUSTOM_MENUS,
  MAX_MENU_ICON_BYTES,
  MAX_MENU_NAME_CHARS,
  parsePageUrl,
  saveCustomMenus,
  type CustomMenuInput,
  type CustomMenuList,
  type MenuAudience,
  type MenuOpenMode,
} from "@/lib/custom-menus"
import { localized, t } from "@/lib/i18n"
import { isAbortError } from "@/lib/use-paged-list"
import { useToast } from "@/providers/toast-context"

type Row = CustomMenuInput & { key: number }

const AUDIENCE_LABEL: Record<MenuAudience, string> = localized(() => ({
  all: t("所有登录用户"),
  merchant: t("仅商户"),
  admin: t("仅管理员"),
}))

const OPEN_MODE_LABEL: Record<MenuOpenMode, string> = localized(() => ({
  embed: t("内嵌页面"),
  window: t("新窗口打开"),
}))

let rowSeq = 0

function toRow(menu: CustomMenuInput): Row {
  rowSeq += 1
  return { ...menu, key: rowSeq }
}

const EMPTY_MENU: CustomMenuInput = {
  id: null,
  name: "",
  url: "",
  audience: "all",
  open_mode: "embed",
  hide_open_button: false,
  icon_svg: null,
}

export function CustomMenusPanel() {
  const { toast } = useToast()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [shopUrl, setShopUrl] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [saving, setSaving] = useState(false)

  function apply(list: CustomMenuList) {
    setRows(list.items.map(toRow))
    setShopUrl(list.redeem_shop_url ?? "")
  }

  useEffect(() => {
    const controller = new AbortController()
    getCustomMenus(controller.signal)
      .then((list) => {
        apply(list)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!isAbortError(cause)) setError(errorMessage(cause, t("设置加载失败")))
      })
    return () => controller.abort()
  }, [reloadToken])

  function patch(key: number, change: Partial<CustomMenuInput>) {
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

  async function handleIcon(key: number, file: File | undefined) {
    if (!file) return
    const svg = file.size <= MAX_MENU_ICON_BYTES ? (await file.text()).trim() : ""
    if (!/<svg[\s>]/.test(svg) || !svg.endsWith("</svg>")) {
      toast.error(t("请选择不超过 20 KB 的 SVG 文件"), t("图标无效"))
      return
    }
    patch(key, { icon_svg: svg })
  }

  function validate(list: Row[]): string | null {
    for (const [index, row] of list.entries()) {
      const position = index + 1
      const length = [...row.name.trim()].length
      if (length < 1 || length > MAX_MENU_NAME_CHARS) {
        return t("第 {{position}} 项的菜单名称需为 1-{{max}} 个字", {
          position,
          max: MAX_MENU_NAME_CHARS,
        })
      }
      if (!parsePageUrl(row.url)) {
        return t("第 {{position}} 项的页面地址需以 https:// 开头", { position })
      }
    }
    if (shopUrl.trim() && !parsePageUrl(shopUrl)) {
      return t("购买兑换码的店铺地址需以 https:// 开头")
    }
    return null
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!rows || saving) return
    const problem = validate(rows)
    if (problem) {
      toast.error(problem, t("保存失败"))
      return
    }
    setSaving(true)
    try {
      apply(
        await saveCustomMenus({
          items: rows.map(({ key: _key, ...menu }) => menu),
          redeem_shop_url: shopUrl.trim() || null,
        }),
      )
      toast.success(t("自定义菜单已更新"), t("保存成功"))
      loadConsoleMenus().catch(() => undefined)
    } catch (cause) {
      toast.error(errorMessage(cause), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  if (rows === null) {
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
    <form noValidate onSubmit={handleSubmit} className="space-y-4">
      <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-2xs">
        <div>
          <h2 className="text-base font-semibold">{t("自定义菜单")}</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {t("在控制台侧边栏添加外部页面。发卡店铺、支付类页面请选「新窗口打开」，内嵌时登录和付款容易失败；目标网站禁止被嵌入时，内嵌会显示空白。")}
          </p>
        </div>

        {rows.map((row, index) => (
          <div key={row.key} className="space-y-3 rounded-xl border bg-muted/20 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 text-xs font-semibold">
                <MenuIcon svg={row.icon_svg} className="size-4 shrink-0" />
                <span className="truncate">
                  {row.name.trim() || t("菜单项 {{position}}", { position: index + 1 })}
                </span>
              </span>
              <div className="flex shrink-0 items-center gap-0.5">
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
                  aria-label={t("删除菜单项 {{position}}", { position: index + 1 })}
                >
                  <Trash2Icon className="text-muted-foreground" />
                </Button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor={`menu-name-${row.key}`}>{t("菜单名称")}</Label>
                <Input
                  id={`menu-name-${row.key}`}
                  value={row.name}
                  onChange={(event) => patch(row.key, { name: event.target.value })}
                  placeholder={t("如 生图中心")}
                  className="h-9 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t("可见角色")}</Label>
                <Select
                  value={row.audience}
                  onValueChange={(audience) => {
                    if (audience) patch(row.key, { audience })
                  }}
                >
                  <SelectTrigger aria-label={t("可见角色")}>
                    <SelectValue>
                      {(value: MenuAudience | null) => (value ? AUDIENCE_LABEL[value] : "")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(AUDIENCE_LABEL) as MenuAudience[]).map((value) => (
                      <SelectItem key={value} value={value}>
                        {AUDIENCE_LABEL[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t("打开方式")}</Label>
                <Select
                  value={row.open_mode}
                  onValueChange={(open_mode) => {
                    if (open_mode) patch(row.key, { open_mode })
                  }}
                >
                  <SelectTrigger aria-label={t("打开方式")}>
                    <SelectValue>
                      {(value: MenuOpenMode | null) => (value ? OPEN_MODE_LABEL[value] : "")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(OPEN_MODE_LABEL) as MenuOpenMode[]).map((value) => (
                      <SelectItem key={value} value={value}>
                        {OPEN_MODE_LABEL[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor={`menu-url-${row.key}`}>{t("页面地址")}</Label>
              <Input
                id={`menu-url-${row.key}`}
                value={row.url}
                onChange={(event) => patch(row.key, { url: event.target.value })}
                placeholder="https://example.com/"
                className="h-9 font-mono text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border bg-card px-2.5 text-xs font-medium transition-colors focus-within:ring-3 focus-within:ring-ring/20 hover:bg-muted">
                  <UploadIcon className="size-3.5" />
                  {t("上传 SVG 图标")}
                  <input
                    type="file"
                    accept=".svg,image/svg+xml"
                    className="sr-only"
                    onChange={(event) => {
                      void handleIcon(row.key, event.target.files?.[0])
                      event.target.value = ""
                    }}
                  />
                </label>
                {row.icon_svg && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => patch(row.key, { icon_svg: null })}
                  >
                    {t("恢复默认图标")}
                  </Button>
                )}
              </div>
              {row.open_mode === "embed" && (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <Switch
                    checked={row.hide_open_button}
                    onCheckedChange={(hide_open_button: boolean) =>
                      patch(row.key, { hide_open_button })
                    }
                    aria-label={t("隐藏「新窗口打开」按钮")}
                  />
                  {t("隐藏「新窗口打开」按钮")}
                </label>
              )}
            </div>
          </div>
        ))}

        <button
          type="button"
          disabled={rows.length >= MAX_CUSTOM_MENUS}
          onClick={() => setRows([...rows, toRow(EMPTY_MENU)])}
          className="flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed py-3 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
        >
          <PlusIcon className="size-3.5" />
          {t("添加菜单项")}
        </button>
      </section>

      <section className="space-y-2 rounded-2xl border bg-card p-5 shadow-2xs">
        <Label htmlFor="redeem-shop-url" className="text-sm font-semibold">
          {t("购买兑换码的店铺地址")}
        </Label>
        <p className="text-xs text-muted-foreground">
          {t("填写后，钱包页的兑换码卡片会显示「购买兑换码」按钮，在新窗口打开店铺；留空则不显示。")}
        </p>
        <Input
          id="redeem-shop-url"
          value={shopUrl}
          onChange={(event) => setShopUrl(event.target.value)}
          placeholder="https://catfk.com/shop/XXXX"
          className="h-9 font-mono text-xs"
        />
      </section>

      <div className="flex justify-end">
        <Button type="submit" disabled={saving}>
          {saving && <Loader2Icon className="animate-spin" />}
          {t("保存")}
        </Button>
      </div>
    </form>
  )
}
