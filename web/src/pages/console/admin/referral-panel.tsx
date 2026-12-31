import { Loader2Icon, SearchIcon } from "lucide-react"
import { useCallback, useEffect, useState, type FormEvent } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { microsToUsdInput, percentInputToBps, usdInputToMicros } from "@/lib/format"
import { localized, t } from "@/lib/i18n"
import {
  formatReferralAmount,
  getReferralSettings,
  listAdminReferralRewards,
  updateReferralSettings,
  type ReferralSettings,
  type ReferralSettingsInput,
  type ReferralStatus,
} from "@/lib/referral"
import {
  isAbortError,
  useDebounced,
  usePagedList,
  type PageRequest,
} from "@/lib/use-paged-list"
import { useToast } from "@/providers/toast-context"

import { ReferralRewardTable } from "../referral-reward-table"

type Fields = { rate: string; freeze: string; valid: string; cap: string }

const MAX_FREEZE_HOURS = 8_760
const MAX_VALID_DAYS = 3_650
const MAX_CAP_MICROS = 1_000_000_000_000

const FIELD_META: readonly {
  key: keyof Fields
  label: string
  unit: string
  hint: string
}[] = localized(() => [
  {
    key: "rate",
    label: t("全局返利比例"),
    unit: "%",
    hint: t("按充值到账金额返给邀请人，0-100%。建议不超过平台抽成，否则小号充值可能让平台亏损。"),
  },
  {
    key: "freeze",
    label: t("返利冻结期"),
    unit: t("小时"),
    hint: t("冻结期内不能转入余额，便于处理退款。0 = 不冻结。"),
  },
  {
    key: "valid",
    label: t("返利有效期"),
    unit: t("天"),
    hint: t("被邀请用户注册后多少天内的充值产生返利。0 = 永久有效。"),
  },
  {
    key: "cap",
    label: t("单人返利上限"),
    unit: "USD",
    hint: t("每个被邀请用户最多产生的返利总额。0 = 无上限。"),
  },
])

function toFields(settings: ReferralSettings): Fields {
  return {
    rate: String(settings.rate_bps / 100),
    freeze: String(settings.freeze_hours),
    valid: String(settings.valid_days),
    cap: microsToUsdInput(settings.cap_micros),
  }
}

function wholeNumber(raw: string, max: number): number | null {
  const text = raw.trim()
  if (!/^\d+$/.test(text)) return null
  const value = Number(text)
  return value <= max ? value : null
}

function parseFields(
  fields: Fields,
): Pick<ReferralSettingsInput, "rate_bps" | "freeze_hours" | "valid_days" | "cap_micros"> | string {
  const rate = fields.rate.trim() === "" ? null : percentInputToBps(fields.rate)
  if (rate === null) return t("返利比例需在 0-100% 之间")
  const freeze = wholeNumber(fields.freeze, MAX_FREEZE_HOURS)
  if (freeze === null) return t("冻结期需为 0-{{MAX_FREEZE_HOURS}} 的整数小时", { MAX_FREEZE_HOURS })
  const valid = wholeNumber(fields.valid, MAX_VALID_DAYS)
  if (valid === null) return t("有效期需为 0-{{MAX_VALID_DAYS}} 的整数天", { MAX_VALID_DAYS })
  const cap = usdInputToMicros(fields.cap)
  if (cap === null || cap > MAX_CAP_MICROS) return t("单人返利上限需在 0-1,000,000 美元之间")
  return { rate_bps: rate, freeze_hours: freeze, valid_days: valid, cap_micros: cap }
}

export function ReferralPanel() {
  const { toast } = useToast()
  const [settings, setSettings] = useState<ReferralSettings | null>(null)
  const [fields, setFields] = useState<Fields>({ rate: "", freeze: "", valid: "", cap: "" })
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<"all" | ReferralStatus>("all")
  const [search, setSearch] = useState("")
  const query = useDebounced(search.trim(), 300)
  const load = useCallback(
    (page: PageRequest, signal?: AbortSignal) =>
      listAdminReferralRewards(
        { status: status === "all" ? undefined : status, q: query, ...page },
        signal,
      ),
    [status, query],
  )
  const list = usePagedList(load, true, t("返利明细加载失败"))

  useEffect(() => {
    const controller = new AbortController()
    getReferralSettings(controller.signal)
      .then((next) => {
        setSettings(next)
        setFields(toFields(next))
        setError(null)
      })
      .catch((cause: unknown) => {
        if (!isAbortError(cause)) setError(errorMessage(cause, t("邀请返利设置加载失败")))
      })
    return () => controller.abort()
  }, [reloadToken])

  if (!settings) {
    return (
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
    )
  }

  const current: ReferralSettingsInput = {
    enabled: settings.enabled,
    admin_credit_enabled: settings.admin_credit_enabled,
    rate_bps: settings.rate_bps,
    freeze_hours: settings.freeze_hours,
    valid_days: settings.valid_days,
    cap_micros: settings.cap_micros,
  }

  async function toggle(
    patch: Partial<Pick<ReferralSettingsInput, "enabled" | "admin_credit_enabled">>,
    message: string,
  ) {
    setSaving(true)
    try {
      setSettings(await updateReferralSettings({ ...current, ...patch }))
      toast.success(message)
    } catch (cause) {
      toast.error(errorMessage(cause), t("操作失败"))
    } finally {
      setSaving(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    const parsed = parseFields(fields)
    if (typeof parsed === "string") {
      toast.error(parsed, t("配置有误"))
      return
    }
    setSaving(true)
    try {
      const next = await updateReferralSettings({ ...current, ...parsed })
      setSettings(next)
      setFields(toFields(next))
      toast.success(t("只影响之后的充值，已产生的返利不变"), t("已保存"))
    } catch (cause) {
      toast.error(errorMessage(cause), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <form
        noValidate
        onSubmit={handleSubmit}
        className="space-y-5 rounded-2xl border bg-card p-5 shadow-2xs"
      >
        <div>
          <h2 className="text-base font-semibold">{t("邀请返利")}</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("老用户邀请新用户注册，新用户充值后老用户按比例获得返利额度，可转入余额用于调用，不能提现")}
          </p>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium">{t("启用邀请返利")}</div>
            <div className="text-xs text-muted-foreground">
              {t("关闭后隐藏用户的邀请入口、注册时忽略邀请码、新充值不再返利；已有返利额度仍可转入余额")}
            </div>
          </div>
          <Switch
            checked={settings.enabled}
            disabled={saving}
            aria-label={t("启用邀请返利")}
            onCheckedChange={(checked: boolean) =>
              void toggle({ enabled: checked }, checked ? t("已开启邀请返利") : t("已关闭邀请返利"))
            }
          />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium">{t("管理员充值参与返利")}</div>
            <div className="text-xs text-muted-foreground">
              {t("开启后，在“用户与钱包”里给用户增加消费余额也会产生返利；扣款不参与")}
            </div>
          </div>
          <Switch
            checked={settings.admin_credit_enabled}
            disabled={saving}
            aria-label={t("管理员充值参与返利")}
            onCheckedChange={(checked: boolean) =>
              void toggle(
                { admin_credit_enabled: checked },
                checked ? t("管理员充值已参与返利") : t("管理员充值不再返利"),
              )
            }
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {FIELD_META.map(({ key, label, unit, hint }) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={`referral-${key}`}>{label}</Label>
              <div className="relative">
                <Input
                  id={`referral-${key}`}
                  inputMode="decimal"
                  disabled={saving}
                  value={fields[key]}
                  onValueChange={(value) => setFields((prev) => ({ ...prev, [key]: value }))}
                  className="pr-14 font-mono"
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted-foreground">
                  {unit}
                </span>
              </div>
              <p className="text-[12px] text-muted-foreground">{hint}</p>
            </div>
          ))}
        </div>

        <Button type="submit" size="sm" disabled={saving}>
          {saving && <Loader2Icon className="animate-spin" />}
          {t("保存配置")}
        </Button>
      </form>

      <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 xl:grid-cols-4">
        {(
          [
            [t("今日返利"), formatReferralAmount(settings.today_micros), t("北京时间，不含已扣回")],
            [t("累计返利"), formatReferralAmount(settings.total_micros), t("不含已扣回")],
            [t("未转出额度"), formatReferralAmount(settings.outstanding_micros), t("含冻结中")],
            [t("被邀请用户"), settings.referred_users.toLocaleString("en-US"), t("通过邀请注册的人数")],
          ] as const
        ).map(([label, value, hint]) => (
          <div key={label} className="rounded-2xl border bg-card p-4 shadow-2xs">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-mono text-lg font-bold text-foreground">{value}</dd>
            <dd className="mt-1 text-[11px] text-muted-foreground">{hint}</dd>
          </div>
        ))}
      </dl>

      <ReferralRewardTable
        list={list}
        status={status}
        onStatusChange={setStatus}
        showInviter
        toolbar={
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onValueChange={setSearch}
              maxLength={100}
              placeholder={t("搜索邮箱或订单号...")}
              className="h-8 w-52 pl-8 text-xs"
            />
          </div>
        }
      />
    </div>
  )
}
