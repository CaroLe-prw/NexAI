import { Loader2Icon, UsersRoundIcon } from "lucide-react"
import type { ReactNode } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Pagination } from "@/components/ui/pagination"
import { formatPercentFromBps, formatTimestampMinutes } from "@/lib/format"
import { t } from "@/lib/i18n"
import {
  formatReferralAmount,
  REFERRAL_SOURCE_LABEL,
  REFERRAL_STATUS_META,
  REFERRAL_STATUS_OPTIONS,
  type AdminReferralReward,
  type ReferralReward,
  type ReferralStatus,
} from "@/lib/referral"
import type { usePagedList } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"

type Reward = ReferralReward & Partial<Pick<AdminReferralReward, "inviter_email">>

export function ReferralRewardTable({
  list,
  status,
  onStatusChange,
  showInviter = false,
  toolbar,
}: {
  list: Omit<ReturnType<typeof usePagedList<Reward>>, "replaceItem" | "upsertItem">
  status: "all" | ReferralStatus
  onStatusChange: (status: "all" | ReferralStatus) => void
  showInviter?: boolean
  toolbar?: ReactNode
}) {
  return (
    <div className="rounded-2xl border bg-card shadow-2xs">
      <div className="flex flex-col gap-3 border-b px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold">{t("返利明细")}</h2>
          <Badge variant="outline">{list.total}</Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {toolbar}
          <div className="inline-flex flex-wrap rounded-xl border bg-muted/40 p-0.5 text-xs">
            {REFERRAL_STATUS_OPTIONS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onStatusChange(key)}
                className={cn(
                  "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                  status === key
                    ? "bg-card text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {list.items.length === 0 ? (
        <div className="p-10 text-center text-xs text-muted-foreground">
          {list.loading ? (
            <Loader2Icon className="mx-auto size-5 animate-spin" />
          ) : list.error ? (
            <>
              <div className="text-sm font-semibold text-destructive">{list.error}</div>
              <Button size="xs" variant="outline" className="mt-3" onClick={list.reload}>
                {t("重试")}
              </Button>
            </>
          ) : (
            <>
              <UsersRoundIcon className="mx-auto size-7 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-semibold text-foreground">{t("暂无返利记录")}</div>
              <p className="mt-1">{t("被邀请的用户充值到账后会在这里显示。")}</p>
            </>
          )}
        </div>
      ) : (
        <div className={cn(list.loading && "opacity-60")}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="border-b bg-muted/40 text-[12px] text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">{t("时间")}</th>
                  {showInviter && <th className="px-4 py-3 font-medium">{t("邀请人")}</th>}
                  <th className="px-4 py-3 font-medium">{t("被邀请人")}</th>
                  <th className="px-4 py-3 font-medium">{t("来源")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("到账金额")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("比例")}</th>
                  <th className="px-4 py-3 text-right font-medium">{t("返利")}</th>
                  <th className="px-4 py-3 font-medium">{t("状态")}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {list.items.map((reward) => {
                  const meta = REFERRAL_STATUS_META[reward.status]
                  return (
                    <tr key={reward.id} className="transition-colors hover:bg-muted/25">
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        {formatTimestampMinutes(reward.created_at_ms)}
                      </td>
                      {showInviter && <td className="px-4 py-3">{reward.inviter_email}</td>}
                      <td className="px-4 py-3">{reward.invitee_email}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {REFERRAL_SOURCE_LABEL[reward.source] ?? reward.source}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        {formatReferralAmount(reward.base_micros)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        {formatPercentFromBps(reward.rate_bps)}
                      </td>
                      <td
                        className={cn(
                          "px-4 py-3 text-right font-mono font-bold whitespace-nowrap",
                          reward.status === "reversed"
                            ? "text-muted-foreground line-through"
                            : "text-success",
                        )}
                      >
                        +{formatReferralAmount(reward.amount_micros)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Badge variant={meta?.variant ?? "outline"}>
                          {meta?.label ?? reward.status}
                        </Badge>
                        {reward.status === "frozen" && (
                          <div className="mt-1 text-[11px] text-muted-foreground">
                            {t("{{time}} 解冻", { time: formatTimestampMinutes(reward.available_at_ms) })}
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pagination list={list} />
        </div>
      )}
    </div>
  )
}
