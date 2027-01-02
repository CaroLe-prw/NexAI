import {
  AlertTriangleIcon,
  BanIcon,
  CheckIcon,
  ChevronDownIcon,
  EllipsisIcon,
  PercentIcon,
  Undo2Icon,
  XCircleIcon,
} from "lucide-react"
import { useState } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu"
import { formatPercentFromBps, formatTimestampMinutes } from "@/lib/format"
import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

import type { MerchantRecord } from "./admin-mock-context"

export function MerchantRow({
  merchant: m,
  status,
  onApprove,
  onReject,
  onEditFee,
  onSuspend,
}: {
  merchant: MerchantRecord
  status: { label: string; variant: "warning" | "success" | "destructive" | "secondary" }
  onApprove: () => void
  onReject: () => void
  onEditFee: () => void
  onSuspend: (suspend: boolean) => void
}) {
  const [toggled, setToggled] = useState<boolean | null>(null)
  const open = toggled ?? m.status === "pending"
  const operating = m.status === "approved" || m.status === "suspended"

  return (
    <div className="px-4 py-3.5">
      <div className="grid grid-cols-2 items-center gap-x-5 gap-y-3 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_6rem_8rem_17rem]">
        <div className="min-w-0 max-xl:col-span-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold text-foreground">{m.name}</span>
            {m.slug && (
              <code className="rounded-md border bg-muted px-1.5 py-0.5 font-mono text-[12px] text-foreground">
                {m.slug}
              </code>
            )}
            {m.status !== "approved" && <Badge variant={status.variant}>{status.label}</Badge>}
          </div>
        </div>

        <div className="truncate font-mono text-[12px] text-muted-foreground max-xl:col-span-2">
          {m.owner_email}
        </div>

        <div className="text-xs">
          <span className="text-muted-foreground">{t("抽成")} </span>
          <span className="font-mono font-semibold text-foreground">
            {formatPercentFromBps(m.fee_bps)}
          </span>
        </div>

        <div className="text-xs text-muted-foreground">
          {operating
            ? t("{{channels}} 渠道 · {{listings}} 报价", {
                channels: m.channel_count,
                listings: m.listing_count,
              })
            : "—"}
        </div>

        <div className="col-span-2 flex flex-wrap items-center gap-2 xl:col-span-1 xl:justify-end">
          {m.status === "pending" && (
            <>
              <Button size="xs" onClick={onApprove}>
                <CheckIcon />
                {t("审核通过", { context: "action" })}
              </Button>
              <Button
                size="xs"
                variant="outline"
                className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                onClick={onReject}
              >
                <XCircleIcon />
                {t("驳回申请")}
              </Button>
            </>
          )}
          {m.status === "suspended" && (
            <Button size="xs" variant="outline" onClick={() => onSuspend(false)}>
              <Undo2Icon />
              {t("解除封禁")}
            </Button>
          )}
          <Button
            size="xs"
            variant="outline"
            aria-expanded={open}
            onClick={() => setToggled(!open)}
          >
            {open ? t("收起") : t("详情")}
            <ChevronDownIcon className={cn("transition-transform", open && "rotate-180")} />
          </Button>
          {m.status === "approved" && (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={t("「{{name}}」的更多操作", { name: m.name })}
                  >
                    <EllipsisIcon />
                    {t("更多")}
                  </Button>
                }
              />
              <MenuContent>
                <MenuItem onClick={onEditFee}>
                  <PercentIcon />
                  {t("调整抽成")}
                </MenuItem>
                <MenuItem tone="destructive" onClick={() => onSuspend(true)}>
                  <BanIcon />
                  {t("封禁商户")}
                </MenuItem>
              </MenuContent>
            </Menu>
          )}
        </div>
      </div>

      {m.reject_reason && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/6 px-3 py-2 text-xs text-destructive">
          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {m.status === "suspended" ? t("封禁原因：") : t("驳回原因：")}
            {m.reject_reason}
          </span>
        </div>
      )}

      {open && (
        <div className="mt-3 space-y-2 rounded-xl border bg-muted/20 px-3.5 py-3 text-xs">
          <p className="leading-relaxed whitespace-pre-wrap text-foreground">
            {m.description || t("未填写算力资质说明")}
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-muted-foreground">
            <span>
              {t("商务联系：")}
              {m.contact_email || "—"}
            </span>
            <span>{t("申请时间：{{time}}", { time: formatTimestampMinutes(m.created_at_ms) })}</span>
            {m.reviewed_at_ms !== null && (
              <span>
                {t("最近审核：{{time}}", { time: formatTimestampMinutes(m.reviewed_at_ms) })}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
