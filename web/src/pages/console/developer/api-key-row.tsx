import {
  BanIcon,
  CalendarClockIcon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  EllipsisIcon,
  Loader2Icon,
  PencilIcon,
  ShieldBanIcon,
  ShieldCheckIcon,
  SquareTerminalIcon,
  Trash2Icon,
} from "lucide-react"
import type { ReactElement } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { formatUsdFromMicros } from "@/lib/format"
import { t } from "@/lib/i18n"
import { merchantCode, type MarketMerchant } from "@/lib/market"
import { cn } from "@/lib/utils"

import {
  formatExpiryDate,
  formatRelativeTime,
  SMART_PRESETS,
  type ApiKeyRecord,
} from "./api-keys-shared"

const DAY_MS = 24 * 60 * 60 * 1000
const EXPIRY_WARNING_DAYS = 7

function CodeListTooltip({
  trigger,
  title,
  items,
}: {
  trigger: ReactElement
  title: string
  items: string[]
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={trigger} />
      <TooltipContent className="max-w-xs">
        <div className="space-y-1">
          <div className="font-semibold">{title}</div>
          <div className="flex flex-wrap gap-1">
            {items.map((item) => (
              <code key={item} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                {item}
              </code>
            ))}
          </div>
        </div>
      </TooltipContent>
    </Tooltip>
  )
}

function routingText(item: ApiKeyRecord, channels: Map<string, MarketMerchant>): string {
  const { mode, smart, merchants } = item.routing
  if (mode === "smart") {
    return smart.preset === "custom" ? t("自定义条件") : SMART_PRESETS[smart.preset].label
  }
  if (merchants.bindings.length === 0) return t("仅自动兜底")
  const balanced = merchants.dispatch_strategy === "load_balance"
  return merchants.bindings
    .map((binding) => {
      const channel = channels.get(binding.channel_id)
      const name = channel
        ? `${merchantCode(channel)} · ${channel.channel_label}`
        : t("线路暂不可用")
      return balanced ? t("{{name}} (权重 {{weight}})", { name, weight: binding.weight }) : name
    })
    .join(balanced ? " · " : " → ")
}

function StatusBadges({ item, nowMs }: { item: ApiKeyRecord; nowMs: number }) {
  const remainingMs = item.expires_at_ms === null ? null : item.expires_at_ms - nowMs
  const daysLeft = remainingMs === null ? null : Math.ceil(remainingMs / DAY_MS)
  return (
    <>
      {item.status === "revoked" && <Badge variant="destructive">{t("已吊销")}</Badge>}
      {item.status === "disabled" && <Badge variant="warning">{t("已禁用")}</Badge>}
      {daysLeft !== null && daysLeft <= 0 ? (
        <Badge variant="destructive">{t("已过期")}</Badge>
      ) : daysLeft !== null && daysLeft <= EXPIRY_WARNING_DAYS ? (
        <Badge variant="warning">
          <CalendarClockIcon />
          {t("{{daysLeft}} 天后过期", { daysLeft })}
        </Badge>
      ) : null}
      {item.ip_whitelist.length > 0 && (
        <CodeListTooltip
          title={t("仅允许以下 IP / 网段调用")}
          items={item.ip_whitelist}
          trigger={
            <Badge variant="outline" className="cursor-default">
              <ShieldCheckIcon />
              {t("IP 白名单 {{count}}", { count: item.ip_whitelist.length })}
            </Badge>
          }
        />
      )}
      {item.ip_blacklist.length > 0 && (
        <CodeListTooltip
          title={t("禁止以下 IP / 网段调用")}
          items={item.ip_blacklist}
          trigger={
            <Badge variant="outline" className="cursor-default">
              <ShieldBanIcon />
              {t("IP 黑名单 {{count}}", { count: item.ip_blacklist.length })}
            </Badge>
          }
        />
      )}
    </>
  )
}

function Spending({ item }: { item: ApiKeyRecord }) {
  const limit = item.monthly_limit_micros
  const pct =
    limit !== null && limit > 0
      ? Math.min(100, (item.monthly_spent_micros / limit) * 100)
      : null
  return (
    <div className="min-w-0 space-y-1">
      <div className="font-mono text-xs">
        <span className="font-semibold text-foreground">
          {formatUsdFromMicros(item.monthly_spent_micros)}
        </span>
        {limit !== null && (
          <span className="text-muted-foreground"> / {formatUsdFromMicros(limit)}</span>
        )}
      </div>
      {pct === null ? (
        <div className="text-[12px] text-muted-foreground">
          {t("本月 {{total}} 次调用", { total: item.monthly_requests.toLocaleString("en-US") })}
        </div>
      ) : (
        <div className="h-1.5 w-full max-w-36 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full rounded-full",
              pct >= 100 ? "bg-destructive" : pct >= 80 ? "bg-warning" : "bg-primary",
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
    </div>
  )
}

export function ApiKeyRow({
  item,
  nowMs,
  channels,
  copying,
  copied,
  onCopy,
  onToggle,
  onUse,
  onImport,
  onEdit,
  onRevoke,
  onRemove,
}: {
  item: ApiKeyRecord
  nowMs: number
  channels: Map<string, MarketMerchant>
  copying: boolean
  copied: boolean
  onCopy: () => void
  onToggle: (enabled: boolean) => void
  onUse: () => void
  onImport: () => void
  onEdit: () => void
  onRevoke: () => void
  onRemove: () => void
}) {
  const isRevoked = item.status === "revoked"
  const isExpired = item.expires_at_ms !== null && item.expires_at_ms <= nowMs
  const models = item.allowed_models ?? []
  const route = routingText(item, channels)
  const noSecret = item.can_reveal
    ? undefined
    : t("该密钥创建时未保存完整内容，请新建密钥替换")

  return (
    <div
      className={cn(
        "grid grid-cols-2 items-center gap-x-5 gap-y-3 px-4 py-3.5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,1.2fr)_minmax(0,0.8fr)_17rem]",
        isRevoked && "bg-muted/20 opacity-80",
      )}
    >
      <div className="min-w-0 space-y-1 max-sm:col-span-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="min-w-0 truncate text-sm font-semibold text-foreground">{item.name}</span>
          <StatusBadges item={item} nowMs={nowMs} />
        </div>
        {item.can_reveal ? (
          <button
            type="button"
            title={t("点击复制完整密钥")}
            aria-label={t("复制「{{name}}」的完整密钥", { name: item.name })}
            disabled={copying}
            onClick={onCopy}
            className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[12px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {item.key_prefix}••••
            {copying ? (
              <Loader2Icon className="size-3 animate-spin" />
            ) : copied ? (
              <CheckIcon className="size-3 text-success" />
            ) : (
              <CopyIcon className="size-3" />
            )}
          </button>
        ) : (
          <span
            title={isRevoked ? t("密钥已吊销，无法复制") : noSecret}
            className="font-mono text-[12px] text-muted-foreground"
          >
            {item.key_prefix}••••
          </span>
        )}
      </div>

      <Spending item={item} />

      <div className="min-w-0 space-y-1 text-xs">
        <div title={route} className="truncate text-foreground">
          {route}
        </div>
        {models.length === 0 ? (
          <div className="text-[12px] text-muted-foreground">{t("全部模型")}</div>
        ) : (
          <CodeListTooltip
            title={t("允许调用的模型")}
            items={models}
            trigger={
              <span className="cursor-default border-b border-dotted border-muted-foreground/60 text-[12px] text-muted-foreground">
                {t("仅 {{count}} 个模型", { count: models.length })}
              </span>
            }
          />
        )}
      </div>

      <div className="min-w-0 space-y-1 text-[12px] text-muted-foreground max-sm:col-span-2 max-sm:flex max-sm:gap-3 max-sm:space-y-0">
        <div title={t("创建于 {{expiryDate}}", { expiryDate: formatExpiryDate(item.created_at_ms) })}>
          {item.last_used_at_ms === null
            ? t("还没用过")
            : t("{{relativeTime}}用过", {
                relativeTime: formatRelativeTime(item.last_used_at_ms, nowMs),
              })}
        </div>
        <div>
          {item.expires_at_ms === null
            ? t("永不过期")
            : t("到期 {{expiryDate}}", { expiryDate: formatExpiryDate(item.expires_at_ms) })}
        </div>
      </div>

      <div className="flex items-center gap-2 col-span-2 xl:col-span-1 xl:justify-end">
        {isRevoked ? (
          <Button
            size="xs"
            variant="ghost"
            className="text-muted-foreground hover:text-destructive"
            onClick={onRemove}
          >
            <Trash2Icon />
            {t("移除")}
          </Button>
        ) : (
          <>
            <Switch
              checked={item.status === "active"}
              disabled={isExpired}
              aria-label={t("切换 {{name}} 启用状态", { name: item.name })}
              onCheckedChange={onToggle}
            />
            <Button size="xs" disabled={!item.can_reveal} title={noSecret} onClick={onUse}>
              <SquareTerminalIcon />
              {t("使用密钥")}
            </Button>
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={t("「{{name}}」的更多操作", { name: item.name })}
                  >
                    <EllipsisIcon />
                    {t("更多")}
                  </Button>
                }
              />
              <MenuContent>
                <MenuItem onClick={onEdit}>
                  <PencilIcon />
                  {t("编辑")}
                </MenuItem>
                <MenuItem disabled={!item.can_reveal} onClick={onImport}>
                  <DownloadIcon />
                  {t("导入 CC Switch")}
                </MenuItem>
                <MenuItem tone="destructive" onClick={onRevoke}>
                  <BanIcon />
                  {t("吊销")}
                </MenuItem>
              </MenuContent>
            </Menu>
          </>
        )}
      </div>
    </div>
  )
}
