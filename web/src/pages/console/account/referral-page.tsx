import { CopyIcon, Loader2Icon, WalletIcon } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { errorMessage } from "@/lib/api"
import { formatPercentFromBps } from "@/lib/format"
import { t } from "@/lib/i18n"
import {
  formatReferralAmount,
  getReferralOverview,
  inviteLink,
  listReferralRewards,
  transferReferral,
  type ReferralOverview,
  type ReferralStatus,
} from "@/lib/referral"
import { isAbortError, usePagedList, type PageRequest } from "@/lib/use-paged-list"
import { useToast } from "@/providers/toast-context"

import { ReferralRewardTable } from "../referral-reward-table"

function rules(view: ReferralOverview): string[] {
  return [
    t("好友通过你的链接注册后，每次充值到账你可得到账金额的 {{percent}}，不含支付手续费。", { percent: formatPercentFromBps(view.rate_bps) }),
    view.valid_days > 0
      ? t("好友注册后 {{valid_days}} 天内的充值有返利。", { valid_days: view.valid_days })
      : t("好友的充值长期有返利。"),
    ...(view.cap_micros > 0
      ? [t("每位好友最多产生 {{referralAmount}} 返利。", { referralAmount: formatReferralAmount(view.cap_micros) })]
      : []),
    view.freeze_hours > 0
      ? t("返利到账 {{freeze_hours}} 小时后可以转入余额。", { freeze_hours: view.freeze_hours })
      : t("返利到账后可以立即转入余额。"),
    t("转入余额后可用于调用模型，不能提现；好友充值退款时，对应返利会扣回。"),
  ]
}

export function ReferralPage() {
  const { toast } = useToast()
  const [view, setView] = useState<ReferralOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [transferring, setTransferring] = useState(false)
  const [status, setStatus] = useState<"all" | ReferralStatus>("all")
  const load = useCallback(
    (page: PageRequest, signal?: AbortSignal) =>
      listReferralRewards({ status: status === "all" ? undefined : status, ...page }, signal),
    [status],
  )
  const list = usePagedList(load, true, t("返利明细加载失败"))

  useEffect(() => {
    const controller = new AbortController()
    getReferralOverview(controller.signal)
      .then((next) => {
        setView(next)
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!isAbortError(cause)) setError(errorMessage(cause, t("邀请返利加载失败")))
      })
    return () => controller.abort()
  }, [reloadToken])

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t("{{label}}已复制", { label }))
    } catch {
      toast.error(t("浏览器不允许复制，请手动选中复制"), t("复制失败"))
    }
  }

  async function transfer() {
    if (transferring) return
    setTransferring(true)
    try {
      const result = await transferReferral()
      toast.success(t("{{referralAmount}} 已转入余额", { referralAmount: formatReferralAmount(result.amount_micros) }), t("转入成功"))
    } catch (cause) {
      toast.error(errorMessage(cause, t("转入失败，请重试")), t("转入失败"))
    } finally {
      setTransferring(false)
      setReloadToken((n) => n + 1)
      list.reload()
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold tracking-tight">{t("邀请返利")}</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("邀请好友注册，好友充值后你按比例获得返利")}
        </p>
      </div>

      {!view ? (
        <div className="rounded-2xl border bg-card p-10 text-center text-xs text-muted-foreground">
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
        <>
          <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border bg-card p-4 shadow-2xs">
              <dt className="text-muted-foreground">{t("可转入余额")}</dt>
              <dd className="mt-2 flex items-center justify-between gap-2">
                <span className="font-mono text-2xl font-bold text-foreground">
                  {formatReferralAmount(view.available_micros)}
                </span>
                <Button
                  size="sm"
                  disabled={transferring || view.available_micros <= 0}
                  onClick={() => void transfer()}
                >
                  {transferring ? <Loader2Icon className="animate-spin" /> : <WalletIcon />}
                  {t("转入余额")}
                </Button>
              </dd>
            </div>
            {(
              [
                [t("冻结中"), formatReferralAmount(view.frozen_micros)],
                [t("累计返利"), formatReferralAmount(view.total_micros)],
                [t("已邀请人数"), view.invitees.toLocaleString("en-US")],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="rounded-2xl border bg-card p-4 shadow-2xs">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="mt-2 font-mono text-2xl font-bold text-foreground">{value}</dd>
              </div>
            ))}
          </dl>

          {view.enabled && view.invite_code ? (
            <div className="grid gap-5 rounded-2xl border bg-card p-5 shadow-2xs lg:grid-cols-2">
              <div className="space-y-3">
                {(
                  [
                    [t("邀请链接"), inviteLink(view.invite_code)],
                    [t("邀请码"), view.invite_code],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="space-y-1.5">
                    <div className="text-xs font-medium">{label}</div>
                    <div className="flex items-center gap-2">
                      <code className="min-w-0 flex-1 rounded-xl border bg-background px-3 py-2 font-mono text-xs break-all">
                        {value}
                      </code>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={t("复制{{label}}", { label })}
                        onClick={() => void copy(value, label)}
                      >
                        <CopyIcon />
                        {t("复制")}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
              <div>
                <div className="text-xs font-medium">{t("返利规则")}</div>
                <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs text-muted-foreground">
                  {rules(view).map((rule) => (
                    <li key={rule}>{rule}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed bg-card p-5 text-xs text-muted-foreground">
              {t("邀请返利已关闭，新的充值不再产生返利；已有的返利额度仍可转入余额。")}
            </div>
          )}

          <ReferralRewardTable list={list} status={status} onStatusChange={setStatus} />
        </>
      )}
    </div>
  )
}
