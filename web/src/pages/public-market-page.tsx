import { Loader2Icon } from "lucide-react"
import { useCallback, useState } from "react"
import { Navigate } from "react-router"

import { MarketGuestContext, marketChannelPath } from "@/pages/console/developer/market-guest"
import { MarketPage } from "@/pages/console/developer/market-page"
import { useAuth } from "@/providers/auth-context"

import { t } from "@/lib/i18n"

export function PublicMarketPage() {
  const { user, status, openAuthDialog } = useAuth()
  const [wantedChannel, setWantedChannel] = useState<string>()
  const requireLogin = useCallback(
    (channelId?: string) => {
      setWantedChannel(channelId)
      openAuthDialog("register", marketChannelPath(channelId))
    },
    [openAuthDialog],
  )

  if (status === "loading") {
    return <Loader2Icon className="mx-auto my-24 size-6 animate-spin text-muted-foreground" />
  }
  if (user) return <Navigate to={marketChannelPath(wantedChannel)} replace />
  return (
    <MarketGuestContext value={requireLogin}>
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-6 sm:px-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("模型广场")}</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("各商户的实时价格、成功率和速度都可以直接看，使用时再登录")}
          </p>
        </div>
        <MarketPage />
      </div>
    </MarketGuestContext>
  )
}
