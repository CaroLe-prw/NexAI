import { ExternalLinkIcon, Loader2Icon, RefreshCwIcon } from "lucide-react"
import { useState } from "react"
import { useParams } from "react-router"

import { Button } from "@/components/ui/button"
import { useConsoleMenus, type CustomMenu } from "@/lib/custom-menus"
import { t } from "@/lib/i18n"

const SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"

export function CustomPage() {
  const { id } = useParams()
  const menus = useConsoleMenus()
  const menu = menus?.items.find((item) => item.id === id)

  if (!menus) {
    return <Loader2Icon className="mx-auto mt-24 size-6 animate-spin text-muted-foreground" />
  }
  if (!menu) {
    return (
      <div className="mx-auto my-16 max-w-md rounded-2xl border bg-card p-6 text-center shadow-xs">
        <div className="text-base font-bold">{t("页面不存在")}</div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t("该菜单已被移除，或当前账号没有查看权限。")}
        </p>
      </div>
    )
  }
  return <MenuPage key={menu.id} menu={menu} />
}

function OpenInWindow({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-7 items-center gap-1.5 rounded-lg border bg-card px-2.5 text-xs font-medium transition-colors hover:bg-muted"
    >
      <ExternalLinkIcon className="size-3.5" />
      {t("新窗口打开")}
    </a>
  )
}

function MenuPage({ menu }: { menu: CustomMenu }) {
  const [reloadKey, setReloadKey] = useState(0)
  const [loaded, setLoaded] = useState(false)

  if (menu.open_mode === "window") {
    return (
      <div className="mx-auto my-16 max-w-md space-y-4 rounded-2xl border bg-card p-6 text-center shadow-xs">
        <div className="text-base font-bold">{menu.name}</div>
        <OpenInWindow url={menu.url} />
      </div>
    )
  }

  return (
    <div className="-m-4 flex h-[calc(100dvh-3.5rem)] flex-col sm:-m-6 lg:-m-8">
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b bg-card px-4">
        <span className="truncate text-xs text-muted-foreground">
          {menu.hide_open_button ? menu.name : t("页面空白或无法登录时，请点击右侧「新窗口打开」")}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            size="xs"
            variant="outline"
            className="h-7"
            onClick={() => {
              setLoaded(false)
              setReloadKey((key) => key + 1)
            }}
          >
            <RefreshCwIcon />
            {t("刷新")}
          </Button>
          {!menu.hide_open_button && <OpenInWindow url={menu.url} />}
        </div>
      </div>
      <div className="relative min-h-0 flex-1 bg-white">
        {!loaded && (
          <Loader2Icon className="absolute top-16 left-1/2 size-6 -translate-x-1/2 animate-spin text-muted-foreground" />
        )}
        <iframe
          key={reloadKey}
          src={menu.url}
          title={menu.name}
          sandbox={SANDBOX}
          allow="clipboard-write; fullscreen"
          referrerPolicy="strict-origin"
          onLoad={() => setLoaded(true)}
          className="relative size-full border-0"
        />
      </div>
    </div>
  )
}
