import {
  CompassIcon,
  CreditCardIcon,
  GiftIcon,
  GlobeIcon,
  HandCoinsIcon,
  KeyRoundIcon,
  MailIcon,
  PanelLeftIcon,
  ScaleIcon,
  SearchIcon,
  ShieldCheckIcon,
  TicketIcon,
  UsersRoundIcon,
  type LucideIcon,
} from "lucide-react"
import { useState } from "react"
import { useSearchParams } from "react-router"

import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { isSuperAdmin } from "@/lib/admin-access"
import { localized, t } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { useAuth } from "@/providers/auth-context"

import { ApiEndpointsPanel } from "./api-endpoints-panel"
import { CustomMenusPanel } from "./custom-menus-panel"
import { EmailSettingsPanel } from "./email-settings-panel"
import { GuestMarketPanel } from "./guest-market-panel"
import { LegalPanel } from "./legal-panel"
import { OAuthProvidersPanel } from "./oauth-providers-panel"
import { PaymentConfigPanel } from "./payment-config-panel"
import { ProbeSubsidyPanel } from "./probe-subsidy-panel"
import { RedeemShopPanel } from "./redeem-shop-panel"
import { ReferralPanel } from "./referral-panel"
import { SearchPricesPanel } from "./search-prices-panel"

type SettingsTab =
  | "gateway"
  | "payment"
  | "withdrawal"
  | "redeem"
  | "search"
  | "endpoints"
  | "menus"
  | "market"
  | "legal"
  | "oauth"
  | "email"
  | "referral"
  | "subsidy"

type SettingsItem = {
  tab: SettingsTab
  label: string
  hint: string
  icon: LucideIcon
  superOnly?: boolean
}

const GROUPS: { title: string; items: SettingsItem[] }[] = localized(() => [
  {
    title: t("支付"),
    items: [
      { tab: "gateway", label: t("支付网关"), hint: t("易支付商户号、密钥和回调地址"), icon: KeyRoundIcon },
      { tab: "payment", label: t("充值方式", { context: "settings" }), hint: t("用户充值的渠道、汇率、手续费和限额"), icon: CreditCardIcon },
      { tab: "withdrawal", label: t("提现方式", { context: "settings" }), hint: t("商户提现的渠道、汇率、手续费和收款信息"), icon: HandCoinsIcon },
      { tab: "redeem", label: t("兑换码店铺"), hint: t("钱包页「购买兑换码」的链接"), icon: TicketIcon },
      { tab: "search", label: t("搜索计费"), hint: t("Codex、Grok 和 Gemini 联网搜索的每次价格"), icon: SearchIcon },
    ],
  },
  {
    title: t("站点"),
    items: [
      { tab: "endpoints", label: t("API 端点"), hint: t("展示给用户的接口地址"), icon: GlobeIcon },
      { tab: "menus", label: t("自定义菜单"), hint: t("侧边栏里的外部页面"), icon: PanelLeftIcon },
      { tab: "market", label: t("游客访问"), hint: t("不登录能否查看模型广场"), icon: CompassIcon },
      { tab: "legal", label: t("协议内容"), hint: t("服务条款和隐私政策"), icon: ScaleIcon, superOnly: true },
    ],
  },
  {
    title: t("登录与邮件"),
    items: [
      { tab: "oauth", label: t("第三方登录"), hint: t("GitHub、Google 等账号登录"), icon: ShieldCheckIcon, superOnly: true },
      { tab: "email", label: t("邮件设置"), hint: t("验证码和通知邮件的发送服务"), icon: MailIcon, superOnly: true },
    ],
  },
  {
    title: t("运营活动"),
    items: [
      { tab: "referral", label: t("邀请返利"), hint: t("邀请好友充值的返利比例"), icon: UsersRoundIcon },
      { tab: "subsidy", label: t("检测补贴"), hint: t("补贴商户的检测费用"), icon: GiftIcon },
    ],
  },
])

function SettingsContent({ tab }: { tab: SettingsTab }) {
  switch (tab) {
    case "gateway":
    case "payment":
    case "withdrawal":
      return <PaymentConfigPanel section={tab} />
    case "redeem":
      return <RedeemShopPanel />
    case "search":
      return <SearchPricesPanel />
    case "endpoints":
      return <ApiEndpointsPanel />
    case "menus":
      return <CustomMenusPanel />
    case "market":
      return <GuestMarketPanel />
    case "legal":
      return <LegalPanel />
    case "oauth":
      return <OAuthProvidersPanel />
    case "email":
      return <EmailSettingsPanel />
    case "referral":
      return <ReferralPanel />
    case "subsidy":
      return <ProbeSubsidyPanel />
  }
}

export function AdminSettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [search, setSearch] = useState("")
  const isSuper = isSuperAdmin(useAuth().user)

  const groups = GROUPS.map((group) => ({
    title: group.title,
    items: group.items.filter((item) => isSuper || !item.superOnly),
  })).filter((group) => group.items.length > 0)
  const items = groups.flatMap((group) => group.items)
  const active = items.find((item) => item.tab === searchParams.get("tab")) ?? items[0]

  const query = search.trim().toLowerCase()
  const visibleGroups = groups
    .map((group) => ({
      title: group.title,
      items: group.items.filter((item) =>
        `${group.title} ${item.label} ${item.hint}`.toLowerCase().includes(query),
      ),
    }))
    .filter((group) => group.items.length > 0)

  function open(tab: SettingsTab) {
    setSearchParams({ tab }, { replace: true })
  }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("系统设置")}</h1>

      <div className="lg:hidden">
        <Select value={active.tab} onValueChange={(tab) => tab && open(tab)}>
          <SelectTrigger aria-label={t("选择设置项")}>
            <SelectValue>{() => active.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.tab} value={item.tab}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label={t("系统设置")} className="sticky top-20 hidden space-y-4 lg:block">
          <div className="relative">
            <SearchIcon className="absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                const first = visibleGroups[0]?.items[0]
                if (event.key === "Enter" && !event.nativeEvent.isComposing && query && first) {
                  open(first.tab)
                }
              }}
              placeholder={t("搜索设置…")}
              aria-label={t("搜索设置…")}
              className="h-9 pl-8.5 text-xs"
            />
          </div>
          {visibleGroups.map((group) => (
            <div key={group.title}>
              <div className="mb-1 px-2.5 text-[12px] font-semibold text-muted-foreground">
                {group.title}
              </div>
              {group.items.map(({ tab, label, hint, icon: Icon }) => (
                <button
                  key={tab}
                  type="button"
                  aria-current={tab === active.tab ? "page" : undefined}
                  onClick={() => open(tab)}
                  className={cn(
                    "flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors",
                    tab === active.tab
                      ? "bg-primary/10 text-primary dark:bg-primary/15"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="min-w-0">
                    {label}
                    {query && (
                      <span className="mt-0.5 block font-normal text-muted-foreground">{hint}</span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          ))}
          {visibleGroups.length === 0 && (
            <p className="px-2.5 text-xs text-muted-foreground">{t("没有匹配的设置")}</p>
          )}
        </nav>

        <div className="min-w-0">
          <SettingsContent tab={active.tab} />
        </div>
      </div>
    </div>
  )
}
