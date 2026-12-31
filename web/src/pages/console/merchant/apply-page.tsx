import {
  AlertTriangleIcon,
  ArrowRightIcon,
  BanIcon,
  CheckCircle2Icon,
  ClockIcon,
  CopyIcon,
  MailIcon,
  NetworkIcon,
  PencilIcon,
  ShieldCheckIcon,
  StoreIcon,
} from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"
import { Link } from "react-router"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { errorMessage } from "@/lib/api"
import { formatPercentFromBps, formatTimestampMinutes } from "@/lib/format"
import { useAdminMock, type MerchantRecord } from "@/pages/console/admin/admin-mock-context"
import { useToast } from "@/providers/toast-context"
import { t } from "@/lib/i18n"

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function MerchantApplyPage() {
  const { toast } = useToast()
  const {
    myMerchant,
    myMerchantLoaded,
    submitMerchantApplication,
    refreshPlatformSettings,
  } = useAdminMock()

  useEffect(() => {
    const controller = new AbortController()
    void refreshPlatformSettings(controller.signal)
    return () => controller.abort()
  }, [refreshPlatformSettings])

  const [editingPending, setEditingPending] = useState(false)
  const [name, setName] = useState("")
  const [contactEmail, setContactEmail] = useState("")
  const [description, setDescription] = useState("")
  const [agreed, setAgreed] = useState(false)
  const [seededId, setSeededId] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // 当已有商户记录（如被驳回后进入修改、或切换预览）时，同步填充表单初值
  if (myMerchant && seededId !== `${myMerchant.id}:${myMerchant.status}`) {
    setSeededId(`${myMerchant.id}:${myMerchant.status}`)
    setName(myMerchant.name)
    setContactEmail(myMerchant.contact_email ?? "")
    setDescription(myMerchant.description ?? "")
    setAgreed(true)
    setEditingPending(false)
  } else if (!myMerchant && seededId !== null) {
    setSeededId(null)
    setName("")
    setContactEmail("")
    setDescription("")
    setAgreed(false)
    setEditingPending(false)
  }

  const showForm =
    (myMerchantLoaded && !myMerchant) ||
    myMerchant?.status === "rejected" ||
    (myMerchant?.status === "pending" && editingPending)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return

    const trimmedName = name.trim()
    const trimmedEmail = contactEmail.trim()
    const trimmedDesc = description.trim()

    if (trimmedName.length < 2 || trimmedName.length > 40) {
      toast.error(t("商户名称长度需在 2 ~ 40 个字符之间"), t("请检查商户名称"))
      return
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      toast.error(t("请填写有效的联系邮箱，用于接收审核与告警通知"), t("邮箱格式有误"))
      return
    }
    if (trimmedDesc.length < 10 || trimmedDesc.length > 1000) {
      toast.error(t("算力资质与上游通道说明需在 10 ~ 1000 字之间"), t("说明长度不符"))
      return
    }
    if (!agreed) {
      toast.error(t("请先阅读并勾选平台合规算力承诺"), t("未勾选承诺"))
      return
    }

    setSubmitting(true)
    try {
      const saved = await submitMerchantApplication({
        name: trimmedName,
        contact_email: trimmedEmail,
        description: trimmedDesc,
      })
      setEditingPending(false)
      setSeededId(`${saved.id}:${saved.status}`)
      toast.success(t("平台管理员审核通过后将为您开通「商户中心」权限"), t("入驻申请已提交"))
    } catch (error) {
      toast.error(errorMessage(error), t("提交失败"))
    } finally {
      setSubmitting(false)
    }
  }

  async function copyPrefixExample(targetSlug: string) {
    const sample = `${targetSlug}/claude-3-7-sonnet`
    try {
      await navigator.clipboard.writeText(sample)
      toast.success(t("已复制示例模型名：{{sample}}", { sample }))
    } catch {
      toast.error(t("浏览器未授予剪贴板权限，请手动复制"))
    }
  }

  return (
    <div className="space-y-6">
      {/* 顶部标题 */}
      <div>
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">
          {myMerchant?.status === "approved" || myMerchant?.status === "suspended"
            ? t("商户资质与入驻信息")
            : t("商户入驻申请")}
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("开通商户身份后即可接入自有上游渠道、设置自定义模型倍率并参与全平台智能路由与实时分账。")}
        </p>
      </div>

      {!myMerchantLoaded && (
        <div className="rounded-2xl border border-dashed bg-card px-4 py-10 text-center text-xs text-muted-foreground">
          {t("入驻信息加载中…")}
        </div>
      )}

      {/* 状态横幅区 */}
      {myMerchant?.status === "pending" && (
        <PendingBanner
          merchant={myMerchant}
          editing={editingPending}
          onToggleEdit={() => setEditingPending((v) => !v)}
        />
      )}

      {myMerchant?.status === "rejected" && <RejectedBanner merchant={myMerchant} />}

      {myMerchant?.status === "approved" && (
        <ApprovedOverview merchant={myMerchant} onCopyPrefix={copyPrefixExample} />
      )}

      {myMerchant?.status === "suspended" && <SuspendedOverview merchant={myMerchant} />}

      {/* 申请 / 修改表单 + 右侧规范引导 */}
      {showForm && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <form
            noValidate
            onSubmit={(e) => void handleSubmit(e)}
            className="space-y-5 rounded-2xl border bg-card p-5 shadow-2xs sm:p-6 lg:col-span-2"
          >
            <div className="flex items-center justify-between border-b pb-4">
              <div>
                <h2 className="text-sm font-semibold">
                  {myMerchant?.status === "rejected"
                    ? t("修改入驻资料并重提")
                    : myMerchant?.status === "pending"
                      ? t("更新待审资料")
                      : t("填写入驻资料")}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t("每个平台账号最多开通一个商户主体，审核通过后由平台统一分配专属调用前缀。")}
                </p>
              </div>
              <Badge variant="outline" className="hidden sm:inline-flex">
                <StoreIcon />
                merchants
              </Badge>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="merchant-name">
                  {t("商户名称")}{" "}<span className="text-destructive">*</span>
                </Label>
                <Input
                  id="merchant-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t("例如：极速云算力 / Nebula Compute")}
                  maxLength={40}
                />
                <p className="text-[12px] text-muted-foreground">
                  {t("展示在模型广场与开发者的商户报价列表中（2 ~ 40 字）。")}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="merchant-email">
                  {t("联系邮箱")}{" "}<span className="text-destructive">*</span>
                </Label>
                <Input
                  id="merchant-email"
                  type="email"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  placeholder="noc@your-domain.com"
                />
                <p className="text-[12px] text-muted-foreground">
                  {t("用于接收审核结果、上游节点健康告警与财务通知。")}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="merchant-desc">
                {t("算力资质与上游通道说明")}{" "}<span className="text-destructive">*</span>
              </Label>
              <textarea
                id="merchant-desc"
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t("请描述您的上游算力来源（例如：AWS Bedrock 美东企业配额 / OpenAI Tier-5 官方账号池 / 自有 8×H800 集群）、预计稳定并发（RPM/TPM）及所在地区。")}
                className="w-full min-w-0 rounded-xl border border-input bg-background px-3.5 py-2.5 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
              />
              <p className="text-[12px] text-muted-foreground">
                {t("清晰的配额与节点说明可加快人工审核速度，严禁接入网页逆向或非授权抓取接口。")}
              </p>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border bg-muted/35 p-3.5 text-xs">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                className="mt-0.5 size-4 rounded border-input accent-primary"
              />
              <span className="leading-relaxed text-muted-foreground">
                {t("我承诺所接入的上游渠道均具备合法合规算力来源（官方 API / 企业云配额 / 自建推理集群），不使用网页逆向或盗刷账号，并接受平台在渠道异常或违规时下架报价的监管规则。")}
              </span>
            </label>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
              {myMerchant?.status === "pending" && (
                <Button type="button" variant="outline" onClick={() => setEditingPending(false)}>
                  {t("取消修改")}
                </Button>
              )}
              <Button type="submit" disabled={submitting}>
                {myMerchant?.status === "rejected"
                  ? t("修改并重新提交审核")
                  : myMerchant?.status === "pending"
                    ? t("保存并更新申请")
                    : t("提交商户入驻申请")}
              </Button>
            </div>
          </form>

          <GuideSidebar />
        </div>
      )}

      {/* 待审状态且未展开编辑时，展示已提交详情 + 右侧指引 */}
      {myMerchant?.status === "pending" && !editingPending && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-4 rounded-2xl border bg-card p-5 shadow-2xs sm:p-6 lg:col-span-2">
            <div className="flex items-center justify-between border-b pb-3.5">
              <h2 className="text-sm font-semibold">{t("已提交的申请资料")}</h2>
              <span className="font-mono text-[12px] text-muted-foreground">
                {t("提交于 {{time}}", { time: formatTimestampMinutes(myMerchant.created_at_ms) })}
              </span>
            </div>
            <MerchantInfoGrid merchant={myMerchant} onCopyPrefix={copyPrefixExample} />
          </div>
          <GuideSidebar />
        </div>
      )}
    </div>
  )
}

function PendingBanner({
  merchant,
  editing,
  onToggleEdit,
}: {
  merchant: MerchantRecord
  editing: boolean
  onToggleEdit: () => void
}) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-warning/30 bg-warning/8 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-warning/15 text-warning">
          <ClockIcon className="size-4.5" />
        </div>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{t("入驻申请审核中")}</span>
            <Badge variant="warning">{t("待审核")}</Badge>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {t("您申报的商户「{{name}}」正在等待平台管理员审核，通过后将为您分配专属调用前缀、核定抽成比例并解锁「商户中心」。", { name: merchant.name })}
          </p>
        </div>
      </div>

      <Button
        variant="outline"
        size="sm"
        className="shrink-0 bg-card"
        onClick={onToggleEdit}
      >
        <PencilIcon className="size-3.5" />
        {editing ? t("收起编辑") : t("修改申请资料")}
      </Button>
    </div>
  )
}

function RejectedBanner({ merchant }: { merchant: MerchantRecord }) {
  return (
    <div className="rounded-2xl border border-destructive/30 bg-destructive/8 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-destructive/15 text-destructive">
          <AlertTriangleIcon className="size-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">{t("入驻申请未通过")}</span>
            <Badge variant="destructive">{t("已驳回")}</Badge>
            {merchant.reviewed_at_ms !== null && (
              <span className="font-mono text-[12px] text-muted-foreground">
                {t("审核于 {{time}}", { time: formatTimestampMinutes(merchant.reviewed_at_ms) })}
              </span>
            )}
          </div>
          <div className="mt-2 rounded-xl border border-destructive/20 bg-background/85 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
            <span className="font-semibold text-destructive">{t("驳回原因：")}</span>
            {merchant.reject_reason || t("资料暂不符合平台入驻要求，请完善后重新提交。")}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("请在下方直接修改商户信息与算力说明，重新提交后将再次进入平台审核队列。")}
          </p>
        </div>
      </div>
    </div>
  )
}

function ApprovedOverview({
  merchant,
  onCopyPrefix,
}: {
  merchant: MerchantRecord
  onCopyPrefix: (slug: string) => void
}) {
  const netShareBps = 10_000 - merchant.fee_bps

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 rounded-2xl border border-success/30 bg-success/8 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-success/15 text-success">
            <CheckCircle2Icon className="size-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-bold">{merchant.name}</span>
              <Badge variant="success">{t("已认证商户")}</Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("您的商户资格已激活，现可在「商户中心」接入上游渠道并设置模型倍率。")}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            to="/console/merchant/channels"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/85"
          >
            <NetworkIcon className="size-3.5" />
            {t("配置渠道与报价")}
            <ArrowRightIcon className="size-3.5" />
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="text-xs text-muted-foreground">{t("专属调用前缀")}</div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <code className="truncate font-mono text-base font-bold text-foreground">
              {merchant.slug || t("待分配")}
            </code>
            {merchant.slug && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => onCopyPrefix(merchant.slug!)}
              >
                <CopyIcon />
                {t("复制示例")}
              </Button>
            )}
          </div>
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            {t("开发者指定此前缀时请求将定向路由至您名下通道")}
          </p>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="text-xs text-muted-foreground">{t("平台核定抽成")}</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-xl font-bold tabular-nums">
              {formatPercentFromBps(merchant.fee_bps)}
            </span>
            <span className="font-mono text-[12px] text-muted-foreground">
              ({merchant.fee_bps} bps)
            </span>
          </div>
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            {t("每笔调用实时按此比例扣除平台服务费")}
          </p>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="text-xs text-muted-foreground">{t("商户净入账比例")}</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-xl font-bold text-success tabular-nums">
              {formatPercentFromBps(netShareBps)}
            </span>
            <span className="text-[12px] text-muted-foreground">{t("实时进收益钱包")}</span>
          </div>
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            {t("开发者实付 cost_micros = 商户净收益 + 平台抽成")}
          </p>
        </div>
      </div>

      <div className="rounded-2xl border bg-card p-5 shadow-2xs sm:p-6">
        <h2 className="mb-4 text-sm font-semibold">{t("商户登记档案")}</h2>
        <MerchantInfoGrid merchant={merchant} onCopyPrefix={onCopyPrefix} />
      </div>
    </div>
  )
}

function SuspendedOverview({ merchant }: { merchant: MerchantRecord }) {
  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-destructive/35 bg-destructive/8 p-5">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-destructive/15 text-destructive">
            <BanIcon className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-bold">{merchant.name}</span>
              <Badge variant="destructive">{t("已封禁")}</Badge>
            </div>
            <div className="mt-2 rounded-xl border border-destructive/20 bg-background/85 px-3.5 py-2.5 text-xs leading-relaxed text-foreground">
              <span className="font-semibold text-destructive">{t("封禁说明：")}</span>
              {merchant.reject_reason ||
                t("该商户已被平台暂停接单权限，名下在售模型已强制从网关路由池下架。")}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              {t("封禁期间无法接单或发起提现；如需申诉或整改解封，请使用登记联系邮箱联系平台运营。")}
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border bg-card p-5 shadow-2xs sm:p-6">
        <h2 className="mb-4 text-sm font-semibold">{t("商户登记档案")}</h2>
        <MerchantInfoGrid merchant={merchant} />
      </div>
    </div>
  )
}

function MerchantInfoGrid({
  merchant,
  onCopyPrefix,
}: {
  merchant: MerchantRecord
  onCopyPrefix?: (slug: string) => void
}) {
  return (
    <dl className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
      <div className="rounded-xl border bg-background p-3.5">
        <dt className="text-muted-foreground">{t("商户名称")}</dt>
        <dd className="mt-1 font-semibold text-foreground">{merchant.name}</dd>
      </div>
      <div className="rounded-xl border bg-background p-3.5">
        <dt className="text-muted-foreground">{t("唯一调用前缀")}</dt>
        <dd className="mt-1 flex items-center justify-between gap-2">
          {merchant.slug ? (
            <>
              <code className="font-mono font-semibold text-foreground">{merchant.slug}</code>
              {onCopyPrefix && (
                <button
                  type="button"
                  onClick={() => onCopyPrefix(merchant.slug!)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline"
                >
                  <CopyIcon className="size-3" />
                  {t("复制调用示例")}
                </button>
              )}
            </>
          ) : (
            <span className="text-muted-foreground">{t("审核通过后由平台统一分配")}</span>
          )}
        </dd>
      </div>
      <div className="rounded-xl border bg-background p-3.5">
        <dt className="text-muted-foreground">{t("联系邮箱")}</dt>
        <dd className="mt-1 flex items-center gap-1.5 font-medium text-foreground">
          <MailIcon className="size-3.5 text-muted-foreground" />
          {merchant.contact_email || "—"}
        </dd>
      </div>
      <div className="rounded-xl border bg-background p-3.5">
        <dt className="text-muted-foreground">{t("所属平台账号")}</dt>
        <dd className="mt-1 font-mono text-foreground">{merchant.owner_email}</dd>
      </div>
      <div className="rounded-xl border bg-background p-3.5 sm:col-span-2">
        <dt className="text-muted-foreground">{t("算力资质与节点说明")}</dt>
        <dd className="mt-1.5 leading-relaxed text-foreground">{merchant.description || "—"}</dd>
      </div>
    </dl>
  )
}

function GuideSidebar() {
  const { platformSettings } = useAdminMock()
  const feeBps = platformSettings?.default_merchant_fee_bps ?? null
  return (
    <aside className="space-y-4">
      <div className="rounded-2xl border bg-card p-5 shadow-2xs">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheckIcon className="size-4 text-primary" />
          <span>{t("入驻流程与分账规则")}</span>
        </div>
        <ol className="mt-4 space-y-3.5 text-xs">
          <li className="flex gap-2.5">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/12 font-mono text-[12px] font-bold text-primary">
              1
            </span>
            <div>
              <div className="font-medium text-foreground">{t("提交入驻资质")}</div>
              <p className="mt-0.5 leading-relaxed text-muted-foreground">
                {t("填写入驻商户名称、联系邮箱，并说明上游算力来源与并发规模。")}
              </p>
            </div>
          </li>
          <li className="flex gap-2.5">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/12 font-mono text-[12px] font-bold text-primary">
              2
            </span>
            <div>
              <div className="font-medium text-foreground">{t("平台审核并分配前缀与抽成")}</div>
              <p className="mt-0.5 leading-relaxed text-muted-foreground">
                {feeBps === null
                  ? t("平台抽成按平台统一配置，审核通过后由平台统一分配专属调用前缀（如 S001）。")
                  : t("平台抽成 {{percent}}（{{feeBps}} bps），审核通过后由平台统一分配专属调用前缀（如 S001）。", { percent: formatPercentFromBps(feeBps), feeBps })}
              </p>
            </div>
          </li>
          <li className="flex gap-2.5">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/12 font-mono text-[12px] font-bold text-primary">
              3
            </span>
            <div>
              <div className="font-medium text-foreground">{t("配置渠道并上架模型")}</div>
              <p className="mt-0.5 leading-relaxed text-muted-foreground">
                {t("通过后解锁「商户中心」，接入 OpenAI / Anthropic / Gemini 通道并自主设置 0.001x ~ 5.00x 倍率。")}
              </p>
            </div>
          </li>
        </ol>
      </div>

      <div className="rounded-2xl border bg-muted/40 p-4 text-xs leading-relaxed text-muted-foreground">
        <div className="font-semibold text-foreground">{t("准入合规提醒")}</div>
        <ul className="mt-2 list-disc space-y-1.5 pl-4">
          <li>{t("支持官方企业 API、云厂商配额（Bedrock / Vertex / Azure）及自建开源集群。")}</li>
          <li>{t("严禁接入任何网页逆向接口或黑产账号池，一经发现将封禁商户并冻结待结算余额。")}</li>
          <li>{t("唯一调用前缀由平台统一分配，认证生效后将作为固定路由标识使用。")}</li>
        </ul>
      </div>
    </aside>
  )
}
