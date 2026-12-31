import {
  AlertTriangleIcon,
  BanIcon,
  CheckCircle2Icon,
  CheckIcon,
  LayersIcon,
  NetworkIcon,
  PercentIcon,
  Loader2Icon,
  RefreshCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  StoreIcon,
  TagIcon,
  Undo2Icon,
  XCircleIcon,
} from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"
import { useSearchParams } from "react-router"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Pagination } from "@/components/ui/pagination"
import {
  formatMultiplierFromBps,
  formatPercentFromBps,
  formatTimestampMinutes,
  formatUnitPrice,
  percentInputToBps,
} from "@/lib/format"
import { errorMessage } from "@/lib/api"
import { formatCheckedAt, netMultiplierBps } from "@/lib/channels"
import { localized, t } from "@/lib/i18n"
import { imagePricesText } from "@/lib/image-prices"
import { getNextMerchantSlug } from "@/lib/merchants"
import { localizeBanReason, localizeCheckError } from "@/lib/server-text"
import { usePagedRows } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import {
  MERCHANT_SLUG_PATTERN,
  useAdminMock,
  type ChannelRecord,
  type ChannelStatus,
  type ListingRecord,
  type ListingStatus,
  type MerchantRecord,
  type MerchantStatus,
} from "./admin-mock-context"
import { ChannelTiersPanel } from "./channel-tiers-panel"

type SupplyTab = "merchants" | "listings" | "channels" | "tiers"

const REJECT_PRESETS = localized(() => [
  t("平台仅接受官方 API / 企业云配额 / 自建开源算力，严禁网页逆向渠道。"),
  t("提供的联系邮箱或算力资质说明不完整，请补充上游配额证明后重新提交。"),
])

const BAN_PRESETS = localized(() => [
  t("上游渠道频繁异常或响应质量不达标，已影响用户调用，请排查后联系平台恢复。"),
  t("上游模型映射与标准模型不符，存在以次充好风险，请核实上游模型名。"),
  t("该报价存在违规或异常计费情况，平台已暂停其参与路由。"),
])

const MERCHANT_STATUS_META: Record<
  MerchantStatus,
  { label: string; variant: "warning" | "success" | "destructive" | "secondary" }
> = localized(() => ({
  pending: { label: t("待审核"), variant: "warning" },
  approved: { label: t("已认证"), variant: "success" },
  suspended: { label: t("已封禁"), variant: "destructive" },
  rejected: { label: t("已驳回"), variant: "secondary" },
}))

export function AdminMerchantsPage() {
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const {
    merchants,
    merchantsLoading,
    merchantsError,
    refreshMerchants,
    platformSettings,
    refreshPlatformSettings,
    updateDefaultMerchantFee,
    channels,
    channelsLoading,
    channelsError,
    refreshChannels,
    listings,
    listingsLoading,
    listingsError,
    refreshListings,
    approveMerchant,
    rejectMerchant,
    updateMerchantFee,
    setMerchantSuspended,
    setListingBanned,
    probeChannel,
  } = useAdminMock()

  useEffect(() => {
    const controller = new AbortController()
    void refreshMerchants(controller.signal)
    void refreshPlatformSettings(controller.signal)
    void refreshListings(controller.signal)
    void refreshChannels(controller.signal)
    return () => controller.abort()
  }, [refreshMerchants, refreshPlatformSettings, refreshListings, refreshChannels])

  const platformFeeBps = platformSettings?.default_merchant_fee_bps ?? null

  const rawTab = searchParams.get("tab")
  const tab: SupplyTab =
    rawTab === "listings" || rawTab === "channels" || rawTab === "tiers" ? rawTab : "merchants"

  function switchTab(next: SupplyTab) {
    setSearchParams(next === "merchants" ? {} : { tab: next }, { replace: true })
  }

  const [search, setSearch] = useState("")
  const [merchantFilter, setMerchantFilter] = useState<"all" | MerchantStatus>("all")
  const [listingFilter, setListingFilter] = useState<"all" | ListingStatus>("all")
  const [channelFilter, setChannelFilter] = useState<"all" | ChannelStatus>("all")

  // 审核通过 / 调整抽成弹窗
  const [feeModalTarget, setFeeModalTarget] = useState<{
    merchant: MerchantRecord
    mode: "approve" | "edit-fee"
  } | null>(null)
  const [slugInput, setSlugInput] = useState("")
  const [feePercentInput, setFeePercentInput] = useState("")
  const [platformFeeOpen, setPlatformFeeOpen] = useState(false)
  const [platformFeeInput, setPlatformFeeInput] = useState("")
  const [submitting, setSubmitting] = useState(false)

  // 驳回申请弹窗
  const [rejectTarget, setRejectTarget] = useState<MerchantRecord | null>(null)
  const [rejectReason, setRejectReason] = useState("")

  // 封禁 / 解封商户确认弹框
  const [suspendTarget, setSuspendTarget] = useState<{
    merchant: MerchantRecord
    suspend: boolean
  } | null>(null)

  const [banTarget, setBanTarget] = useState<ListingRecord | null>(null)
  const [banReason, setBanReason] = useState("")
  const [unbanTarget, setUnbanTarget] = useState<ListingRecord | null>(null)
  const [probingId, setProbingId] = useState<string | null>(null)


  const pendingCount = merchants.filter((m) => m.status === "pending").length
  const unhealthyCount = channels.filter((c) => c.status === "unhealthy").length

  const filteredMerchants = merchants.filter((m) => {
    if (merchantFilter !== "all" && m.status !== merchantFilter) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      m.name.toLowerCase().includes(q) ||
      (m.slug ?? "").toLowerCase().includes(q) ||
      m.owner_email.toLowerCase().includes(q) ||
      (m.contact_email ?? "").toLowerCase().includes(q)
    )
  })

  const filteredListings = listings.filter((l) => {
    if (listingFilter !== "all" && l.status !== listingFilter) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      l.base_model_id.toLowerCase().includes(q) ||
      l.upstream_model.toLowerCase().includes(q) ||
      l.channel_name.toLowerCase().includes(q) ||
      l.merchant_name.toLowerCase().includes(q) ||
      (l.merchant_slug ?? "").toLowerCase().includes(q)
    )
  })

  const filteredChannels = channels.filter((c) => {
    if (channelFilter !== "all" && c.status !== channelFilter) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      c.name.toLowerCase().includes(q) ||
      c.protocol.toLowerCase().includes(q) ||
      c.base_url.toLowerCase().includes(q) ||
      c.merchant_name.toLowerCase().includes(q) ||
      (c.merchant_slug ?? "").toLowerCase().includes(q)
    )
  })

  const merchantPages = usePagedRows(
    filteredMerchants,
    JSON.stringify([search.trim(), merchantFilter]),
  )
  const listingPages = usePagedRows(
    filteredListings,
    JSON.stringify([search.trim(), listingFilter]),
  )
  const channelPages = usePagedRows(
    filteredChannels,
    JSON.stringify([search.trim(), channelFilter]),
  )

  function openFeeModal(merchant: MerchantRecord, mode: "approve" | "edit-fee") {
    setFeeModalTarget({ merchant, mode })
    setSlugInput(mode === "approve" ? (merchant.slug ?? "") : "")
    setFeePercentInput(((merchant.fee_bps / 10_000) * 100).toFixed(2))
    if (mode === "approve" && !merchant.slug) {
      getNextMerchantSlug()
        .then(({ slug }) => setSlugInput((current) => current || slug))
        .catch((error: unknown) => toast.error(errorMessage(error, t("获取默认前缀失败")), t("请手动填写")))
    }
  }

  async function handleFeeSubmit(e: FormEvent) {
    e.preventDefault()
    if (!feeModalTarget || submitting) return
    const bps = percentInputToBps(feePercentInput)
    if (bps === null) {
      toast.error(t("抽成比例须在 0% ~ 100% 之间"), t("比例无效"))
      return
    }
    const { merchant, mode } = feeModalTarget
    if (mode === "approve" && !MERCHANT_SLUG_PATTERN.test(slugInput.trim())) {
      toast.error(t("调用前缀需为 3 ~ 32 位字母、数字或连字符（如 S001），且首尾不能为连字符"), t("前缀无效"))
      return
    }
    setSubmitting(true)
    try {
      if (mode === "approve") {
        const saved = await approveMerchant(merchant.id, slugInput, bps)
        toast.success(
          t("「{{name}} ({{value}})」已通过入驻，抽成比例 {{percent}}", { name: saved.name, value: saved.slug ?? "", percent: formatPercentFromBps(bps) }),
          t("商户审核通过"),
        )
      } else {
        await updateMerchantFee(merchant.id, bps)
        toast.success(
          t("「{{name}}」平台抽成已更新为 {{percent}} ({{bps}} bps)", { name: merchant.name, percent: formatPercentFromBps(bps), bps }),
          t("抽成比例已修改"),
        )
      }
      setFeeModalTarget(null)
    } catch (error) {
      toast.error(errorMessage(error), mode === "approve" ? t("无法通过") : t("修改失败"))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleRejectSubmit(e: FormEvent) {
    e.preventDefault()
    if (!rejectTarget || submitting) return
    const clean = rejectReason.trim()
    if (!clean) {
      toast.error(t("请填写驳回原因以便商户知悉整改方向"), t("原因为空"))
      return
    }
    setSubmitting(true)
    try {
      await rejectMerchant(rejectTarget.id, clean)
      toast.success(t("已驳回「{{name}}」的入驻申请", { name: rejectTarget.name }), t("申请已驳回"))
      setRejectTarget(null)
    } catch (error) {
      toast.error(errorMessage(error), t("驳回失败"))
    } finally {
      setSubmitting(false)
    }
  }

  function openPlatformFeeModal() {
    if (platformFeeBps === null) return
    setPlatformFeeInput(((platformFeeBps / 10_000) * 100).toFixed(2))
    setPlatformFeeOpen(true)
  }

  async function handlePlatformFeeSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    const bps = percentInputToBps(platformFeeInput)
    if (bps === null) {
      toast.error(t("抽成比例须在 0% ~ 100% 之间"), t("比例无效"))
      return
    }
    setSubmitting(true)
    try {
      const saved = await updateDefaultMerchantFee(bps)
      toast.success(
        t("平台抽成已改为 {{percent}} ({{bps}} bps)，同步更新 {{affected_merchants}} 家商户", { percent: formatPercentFromBps(bps), bps, affected_merchants: saved.affected_merchants }),
        t("平台抽成已更新"),
      )
      setPlatformFeeOpen(false)
    } catch (error) {
      toast.error(errorMessage(error), t("修改失败"))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleBanSubmit(e: FormEvent) {
    e.preventDefault()
    if (!banTarget || submitting) return
    const clean = banReason.trim()
    if (!clean) {
      toast.error(t("请填写下架原因，商户端会看到该原因"), t("原因为空"))
      return
    }
    if (clean.length > 200) {
      toast.error(t("下架原因不能超过 200 字"), t("原因过长"))
      return
    }
    setSubmitting(true)
    try {
      await setListingBanned(banTarget.id, true, clean)
      toast.success(t("已强制下架「{{merchant_name}}」的 {{base_model_id}} 报价", { merchant_name: banTarget.merchant_name, base_model_id: banTarget.base_model_id }), t("报价已下架"))
      setBanTarget(null)
    } catch (error) {
      toast.error(errorMessage(error), t("下架失败"))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUnbanConfirm(target: ListingRecord) {
    try {
      await setListingBanned(target.id, false)
      toast.success(t("已解除 {{base_model_id}} 的下架限制，报价回到「商户暂停」", { base_model_id: target.base_model_id }), t("已解除下架"))
    } catch (error) {
      toast.error(errorMessage(error), t("解除失败"))
    }
  }

  async function handleProbe(channel: ChannelRecord) {
    setProbingId(channel.id)
    try {
      const saved = await probeChannel(channel.id)
      if (saved.status === "unhealthy") {
        toast.error(localizeCheckError(saved.last_error ?? t("上游不可用")), t("渠道「{{name}}」测速失败", { name: channel.name }))
      } else {
        toast.success(t("渠道「{{name}}」连通正常，延迟 {{value}} ms", { name: channel.name, value: saved.last_latency_ms ?? "—" }), t("测速完成"))
      }
    } catch (error) {
      toast.error(errorMessage(error, t("测速失败，请稍后重试")), t("测速失败"))
    } finally {
      setProbingId(null)
    }
  }

  async function handleSuspendConfirm(target: { merchant: MerchantRecord; suspend: boolean }) {
    try {
      await setMerchantSuspended(
        target.merchant.id,
        target.suspend,
        target.suspend ? t("管理员后台人工执行合规封禁") : undefined,
      )
      toast.success(
        target.suspend
          ? t("已封禁商户「{{name}}」并下架其在售报价", { name: target.merchant.name })
          : t("已解除商户「{{name}}」的封禁状态", { name: target.merchant.name }),
        target.suspend ? t("商户已封禁") : t("商户已恢复"),
      )
    } catch (error) {
      toast.error(errorMessage(error), target.suspend ? t("封禁失败") : t("解封失败"))
    }
  }

  const previewFeeBps = percentInputToBps(feePercentInput)
  const trimmedSlugInput = slugInput.trim()
  const slugFormatValid =
    trimmedSlugInput.length === 0 || MERCHANT_SLUG_PATTERN.test(trimmedSlugInput)

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div>
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("商户与算力供给监管")}</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          {t("审核算力供应商资质、差异化设置平台抽成（fee_bps）、巡检在售模型倍率与上游渠道健康度")}
        </p>
      </div>

      {/* 顶部子标签页 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => switchTab("merchants")}
            className={cn(
              "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "merchants"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <StoreIcon className="size-3.5" />
            <span>{t("商户入驻与抽成")}</span>
            {pendingCount > 0 && (
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                  tab === "merchants"
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-warning/15 text-warning",
                )}
              >
                {t("{{pendingCount}} 待审", { pendingCount })}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => switchTab("listings")}
            className={cn(
              "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "listings"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <TagIcon className="size-3.5" />
            <span>{t("在售报价监管")}</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                tab === "listings" ? "bg-primary-foreground/20" : "bg-muted",
              )}
            >
              {listings.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchTab("channels")}
            className={cn(
              "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "channels"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <NetworkIcon className="size-3.5" />
            <span>{t("上游渠道巡检")}</span>
            {unhealthyCount > 0 && (
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 font-mono text-[11px]",
                  tab === "channels"
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-destructive/15 text-destructive",
                )}
              >
                {t("{{unhealthyCount}} 熔断", { unhealthyCount })}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => switchTab("tiers")}
            className={cn(
              "inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors",
              tab === "tiers"
                ? "bg-primary text-primary-foreground shadow-2xs"
                : "border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <LayersIcon className="size-3.5" />
            <span>{t("渠道类型")}</span>
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("搜索商户名、slug、模型或渠道…")}
            className="h-9 bg-card pl-8.5 text-xs"
          />
        </div>
      </div>

      {/* Tab 1: 商户入驻与抽成 */}
      {tab === "merchants" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-4 py-3 shadow-2xs">
            <div className="flex items-center gap-2.5 text-xs">
              <PercentIcon className="size-4 text-primary" />
              <span className="text-muted-foreground">{t("平台抽成")}</span>
              <span className="font-mono font-semibold text-foreground">
                {platformFeeBps === null
                  ? t("加载中…")
                  : `${formatPercentFromBps(platformFeeBps)} (${platformFeeBps} bps)`}
              </span>
              <span className="hidden text-[12px] text-muted-foreground sm:inline">
                {t("修改后统一覆盖所有商户，新申请也按此比例")}
              </span>
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={platformFeeBps === null}
              onClick={openPlatformFeeModal}
            >
              {t("修改平台抽成")}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", t("全部 ({{count}})", { count: merchants.length })],
                ["pending", t("待审核 ({{pendingCount}})", { pendingCount })],
                [
                  "approved",
                  t("已认证 ({{count}})", { count: merchants.filter((m) => m.status === "approved").length }),
                ],
                [
                  "suspended",
                  t("已封禁 ({{count}})", { count: merchants.filter((m) => m.status === "suspended").length }),
                ],
                [
                  "rejected",
                  t("已驳回 ({{count}})", { count: merchants.filter((m) => m.status === "rejected").length }),
                ],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMerchantFilter(key)}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                  merchantFilter === key
                    ? "border-primary bg-primary/10 text-primary"
                    : "bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {merchantsError && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-destructive/25 bg-destructive/6 px-4 py-3 text-xs text-destructive">
                <span>{merchantsError}</span>
                <Button size="xs" variant="outline" onClick={() => void refreshMerchants()}>
                  <RefreshCwIcon />
                  {t("重试")}
                </Button>
              </div>
            )}
            {!merchantsError && filteredMerchants.length === 0 && (
              <div className="rounded-2xl border border-dashed bg-card px-4 py-10 text-center text-xs text-muted-foreground">
                {merchantsLoading ? t("商户列表加载中…") : t("暂无符合条件的商户")}
              </div>
            )}
            {merchantPages.items.map((m) => {
              const statusMeta = MERCHANT_STATUS_META[m.status]
              return (
                <div
                  key={m.id}
                  className="rounded-2xl border bg-card p-4 shadow-2xs transition-colors hover:border-border/80"
                >
                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-foreground">{m.name}</span>
                        {m.slug ? (
                          <code className="rounded-md border bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                            {m.slug}
                          </code>
                        ) : (
                          m.status === "pending" && (
                            <span className="rounded-md border border-dashed px-2 py-0.5 text-[12px] text-muted-foreground">
                              {t("待分配前缀")}
                            </span>
                          )
                        )}
                        <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                        <Badge variant="outline" className="font-mono">
                          {t("抽成 {{percent}} ({{fee_bps}} bps)", { percent: formatPercentFromBps(m.fee_bps), fee_bps: m.fee_bps })}
                        </Badge>
                      </div>

                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {m.description || t("未填写算力资质说明")}
                      </p>

                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-muted-foreground">
                        <span>{t("归属账号：{{owner_email}}", { owner_email: m.owner_email })}</span>
                        <span>{t("商务联系：")}{m.contact_email || "—"}</span>
                        <span>{t("申请时间：{{time}}", { time: formatTimestampMinutes(m.created_at_ms) })}</span>
                        {m.reviewed_at_ms !== null && (
                          <span>{t("最近审核：{{time}}", { time: formatTimestampMinutes(m.reviewed_at_ms) })}</span>
                        )}
                      </div>

                      {m.reject_reason && (
                        <div className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/6 px-3 py-2 text-xs text-destructive">
                          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                          <span>
                            {m.status === "suspended" ? t("封禁原因：") : t("驳回原因：")}
                            {m.reject_reason}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-col items-start justify-between gap-3 border-t pt-3 lg:items-end lg:border-t-0 lg:pt-0">
                      {(m.status === "approved" || m.status === "suspended") && (
                        <div className="text-left text-xs lg:text-right">
                          <div className="text-[12px] text-muted-foreground">{t("渠道 / 报价")}</div>
                          <div className="font-mono font-semibold">
                            {m.channel_count} / {m.listing_count}
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        {m.status === "pending" && (
                          <>
                            <Button
                              size="sm"
                              onClick={() => openFeeModal(m, "approve")}
                            >
                              <CheckIcon data-icon="inline-start" />
                              {t("审核通过", { context: "action" })}
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => {
                                setRejectTarget(m)
                                setRejectReason("")
                              }}
                            >
                              <XCircleIcon data-icon="inline-start" />
                              {t("驳回申请")}
                            </Button>
                          </>
                        )}

                        {m.status === "approved" && (
                          <>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => openFeeModal(m, "edit-fee")}
                            >
                              <PercentIcon />
                              {t("调整抽成")}
                            </Button>
                            <Button
                              size="xs"
                              variant="destructive"
                              onClick={() => setSuspendTarget({ merchant: m, suspend: true })}
                            >
                              <BanIcon />
                              {t("封禁商户")}
                            </Button>
                          </>
                        )}

                        {m.status === "suspended" && (
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => setSuspendTarget({ merchant: m, suspend: false })}
                          >
                            <Undo2Icon />
                            {t("解除封禁")}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
            {merchantPages.total > 0 && (
              <Pagination
                list={merchantPages}
                unit={t("家")}
                className="rounded-2xl border bg-card shadow-2xs"
              />
            )}
          </div>
        </div>
      )}

      {/* Tab 2: 在售报价监管 */}
      {tab === "listings" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", t("全部报价")],
                ["active", t("在售中")],
                ["paused", t("商户暂停")],
                ["banned", t("平台强制下架")],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setListingFilter(key)}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                  listingFilter === key
                    ? "border-primary bg-primary/10 text-primary"
                    : "bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
                <span className="ml-1 font-mono text-[11px] opacity-70">
                  {key === "all" ? listings.length : listings.filter((l) => l.status === key).length}
                </span>
              </button>
            ))}
            <Button
              size="xs"
              variant="ghost"
              className="ml-auto"
              disabled={listingsLoading}
              onClick={() => void refreshListings()}
            >
              <RefreshCwIcon className={cn(listingsLoading && "animate-spin")} />
              {t("刷新")}
            </Button>
          </div>

          <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-muted-foreground">
                    <th className="px-5 py-3 font-medium">{t("所属商户")}</th>
                    <th className="px-4 py-3 font-medium">{t("标准模型 / 上游映射")}</th>
                    <th className="px-4 py-3 font-medium">{t("绑定渠道")}</th>
                    <th className="px-4 py-3 font-medium">{t("用户倍率 / 商户实得 (折算输入/输出)")}</th>
                    <th className="px-4 py-3 font-medium">{t("限流")}</th>
                    <th className="px-4 py-3 font-medium">{t("今日请求 / TTFT")}</th>
                    <th className="px-4 py-3 font-medium">{t("状态")}</th>
                    <th className="px-5 py-3 text-right font-medium">{t("监管操作")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredListings.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-5 py-10 text-center text-muted-foreground">
                        {listingsLoading ? (
                          <span className="inline-flex items-center gap-2">
                            <Loader2Icon className="size-4 animate-spin" />
                            {t("正在加载在售报价…")}
                          </span>
                        ) : listingsError ? (
                          <span className="text-destructive">{listingsError}</span>
                        ) : listings.length === 0 ? (
                          t("还没有商户上架模型报价")
                        ) : (
                          t("没有符合筛选条件的报价")
                        )}
                      </td>
                    </tr>
                  )}
                  {listingPages.items.map((item) => {
                    const effIn = Math.round((item.input_price_micros * item.multiplier_bps) / 10_000)
                    const effOut = Math.round((item.output_price_micros * item.multiplier_bps) / 10_000)

                    return (
                      <tr key={item.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-5 py-3.5">
                          <div className="font-semibold text-foreground">{item.merchant_name}</div>
                          <div className="font-mono text-[12px] text-muted-foreground">
                            {item.merchant_slug || t("未分配前缀")}
                            {item.merchant_status === "suspended" && (
                              <span className="ml-1 text-destructive">{t("· 已封禁")}</span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1.5 font-medium text-foreground">
                            {item.base_model_id}
                            {!item.base_model_active && (
                              <Badge variant="secondary" className="text-[11px]">
                                {t("模型已停用")}
                              </Badge>
                            )}
                          </div>
                          <div className="font-mono text-[12px] text-muted-foreground">
                            → {item.upstream_model}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                "size-2 rounded-full",
                                item.channel_status === "active"
                                  ? "bg-success"
                                  : item.channel_status === "unhealthy"
                                    ? "bg-destructive"
                                    : "bg-muted-foreground",
                              )}
                            />
                            <span className="font-mono text-[12px]">{item.channel_name}</span>
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1.5">
                            <Badge variant="success" className="font-mono">
                              {item.is_image ? t("按张计价") : formatMultiplierFromBps(item.multiplier_bps)}
                            </Badge>
                            {!item.is_image && (
                              <span className="font-mono text-[12px] text-success">
                                {t("实得 {{multiplier}}", { context: "provider", multiplier: formatMultiplierFromBps(netMultiplierBps(item.multiplier_bps, item.fee_bps)) })}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 font-mono text-[12px] text-muted-foreground">
                            {item.is_image
                              ? t("{{prices}}（每张）", { prices: imagePricesText(item.image_prices_micros ?? []) || "—" })
                              : `${formatUnitPrice(effIn)} / ${formatUnitPrice(effOut)}`}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 font-mono text-[12px]">
                          <div className="text-muted-foreground">
                            {item.rpm_limit ? `${item.rpm_limit} RPM` : t("不限 RPM")}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 font-mono">
                          <div>{item.today_requests.toLocaleString("en-US")}</div>
                          <div className="text-[12px] text-muted-foreground">
                            {item.avg_ttft_ms !== null ? `${item.avg_ttft_ms}ms` : "—"}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          {item.status === "active" && <Badge variant="success">{t("在售")}</Badge>}
                          {item.status === "paused" && <Badge variant="secondary">{t("商户暂停")}</Badge>}
                          {item.status === "banned" && (
                            <div className="space-y-1">
                              <Badge variant="destructive">{t("平台下架")}</Badge>
                              {item.ban_reason && (
                                <div className="max-w-48 text-[12px] text-destructive">
                                  {localizeBanReason(item.ban_reason)}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-5 py-3.5 text-right">
                          {item.status !== "banned" ? (
                            <Button
                              size="xs"
                              variant="destructive"
                              onClick={() => {
                                setBanTarget(item)
                                setBanReason("")
                              }}
                            >
                              <BanIcon />
                              {t("强制下架")}
                            </Button>
                          ) : (
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={item.merchant_status !== "approved"}
                              title={item.merchant_status !== "approved" ? t("商户已被封禁，需先解封商户") : undefined}
                              onClick={() => setUnbanTarget(item)}
                            >
                              <Undo2Icon />
                              {t("解除下架")}
                            </Button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {listingPages.total > 0 && <Pagination list={listingPages} />}
          </div>
        </div>
      )}

      {tab === "tiers" && <ChannelTiersPanel search={search} />}

      {/* Tab 3: 上游渠道巡检 */}
      {tab === "channels" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", t("全部渠道")],
                  ["active", t("健康在线")],
                  ["unhealthy", t("自动熔断")],
                  ["disabled", t("已停用")],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setChannelFilter(key)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                    channelFilter === key
                      ? "border-primary bg-primary/10 text-primary"
                      : "bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <ShieldCheckIcon className="size-3.5 text-success" />
                {t("上游密钥均以 AES-256-GCM 密文存储，管理后台仅展示脱敏前缀")}
              </span>
              <Button
                size="xs"
                variant="ghost"
                disabled={channelsLoading}
                onClick={() => void refreshChannels()}
              >
                <RefreshCwIcon className={cn(channelsLoading && "animate-spin")} />
                {t("刷新")}
              </Button>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-muted-foreground">
                    <th className="px-5 py-3 font-medium">{t("渠道名称 / 所属商户")}</th>
                    <th className="px-4 py-3 font-medium">{t("协议 & 接口地址")}</th>
                    <th className="px-4 py-3 font-medium">{t("脱敏密钥")}</th>
                    <th className="px-4 py-3 font-medium">{t("RPM 上限")}</th>
                    <th className="px-4 py-3 font-medium">{t("状态 / 异常详情")}</th>
                    <th className="px-4 py-3 font-medium">{t("测速延迟")}</th>
                    <th className="px-5 py-3 text-right font-medium">{t("探针操作")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredChannels.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-5 py-10 text-center text-muted-foreground">
                        {channelsLoading ? (
                          <span className="inline-flex items-center gap-2">
                            <Loader2Icon className="size-4 animate-spin" />
                            {t("正在加载上游渠道…")}
                          </span>
                        ) : channelsError ? (
                          <span className="text-destructive">{channelsError}</span>
                        ) : channels.length === 0 ? (
                          t("还没有商户接入上游渠道")
                        ) : (
                          t("没有符合筛选条件的渠道")
                        )}
                      </td>
                    </tr>
                  )}
                  {channelPages.items.map((ch) => {
                    return (
                      <tr key={ch.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-1.5 font-mono font-semibold text-foreground">
                            <ProviderIcon
                              provider={ch.tier_vendor ?? ch.protocol}
                              className="size-3.5 shrink-0"
                            />
                            <span>{ch.name}</span>
                          </div>
                          <div className="mt-0.5 text-[12px] text-muted-foreground">
                            {ch.merchant_name}
                            {ch.merchant_slug ? ` (${ch.merchant_slug})` : ""}
                            <span className="ml-1">{t("· 在售 {{active_listing_count}} / {{listing_count}}", { active_listing_count: ch.active_listing_count, listing_count: ch.listing_count })}</span>
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <Badge variant="outline" className="font-mono uppercase">
                            {ch.protocol}
                          </Badge>
                          <div className="mt-1 font-mono text-[12px] text-muted-foreground">
                            {ch.base_url}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 font-mono text-[12px] text-muted-foreground">
                          {ch.api_key_hint}
                        </td>

                        <td className="px-4 py-3.5 font-mono">
                          {ch.rpm_limit ? `${ch.rpm_limit.toLocaleString("en-US")}` : t("不限")}
                        </td>

                        <td className="px-4 py-3.5">
                          {ch.status === "active" && (
                            <Badge variant="success">
                              <CheckCircle2Icon />
                              {t("正常")}
                            </Badge>
                          )}
                          {ch.status === "unhealthy" && (
                            <div className="space-y-1">
                              <Badge variant="destructive">
                                <AlertTriangleIcon />
                                {t("自动熔断")}
                              </Badge>
                              {ch.last_error && (
                                <div className="max-w-xs text-[12px] text-destructive">
                                  {localizeCheckError(ch.last_error)}
                                </div>
                              )}
                            </div>
                          )}
                          {ch.status === "disabled" && <Badge variant="secondary">{t("已停用")}</Badge>}
                        </td>

                        <td className="px-4 py-3.5 font-mono">
                          <div
                            className={cn(
                              "font-semibold",
                              ch.last_latency_ms !== null && ch.last_latency_ms > 1000
                                ? "text-destructive"
                                : "text-foreground",
                            )}
                          >
                            {ch.last_latency_ms !== null ? `${ch.last_latency_ms}ms` : "—"}
                          </div>
                          <div className="text-[12px] text-muted-foreground">
                            {formatCheckedAt(ch.last_checked_at_ms)}
                          </div>
                        </td>

                        <td className="px-5 py-3.5 text-right">
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={ch.status === "disabled" || probingId === ch.id}
                            onClick={() => void handleProbe(ch)}
                          >
                            {probingId === ch.id ? (
                              <Loader2Icon className="animate-spin" />
                            ) : (
                              <RefreshCwIcon />
                            )}
                            {t("立即测速")}
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {channelPages.total > 0 && <Pagination list={channelPages} />}
          </div>
        </div>
      )}

      {/* 审核通过 / 调整平台抽成比例弹窗 */}
      <Dialog
        open={Boolean(feeModalTarget)}
        onOpenChange={(open) => {
          if (!open) setFeeModalTarget(null)
        }}
      >
        <DialogContent className="max-w-md">
          {feeModalTarget && (
            <>
              <div className="space-y-1 pr-6">
                <DialogTitle>
                  {feeModalTarget.mode === "approve"
                    ? t("审核通过 · {{name}}", { name: feeModalTarget.merchant.name })
                    : t("调整平台抽成 · {{name}}", { name: feeModalTarget.merchant.name })}
                </DialogTitle>
                <DialogDescription>
                  {feeModalTarget.mode === "approve"
                    ? t("为该商户分配唯一调用前缀并核定平台抽成比例，通过后即可配置上游渠道并上架模型报价。")
                    : t("修改后对新产生的网关请求立即生效，已结算的历史账单不受影响。")}
                </DialogDescription>
              </div>

              <form noValidate onSubmit={handleFeeSubmit} className="mt-4 space-y-4">
                {feeModalTarget.mode === "approve" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="approve-slug">
                      {t("分配唯一调用前缀（Slug）")}{" "}<span className="text-destructive">*</span>
                    </Label>
                    <Input
                      id="approve-slug"
                      value={slugInput}
                      onChange={(e) => setSlugInput(e.target.value.replace(/[^A-Za-z0-9-]/g, ""))}
                      placeholder={t("例如：S001")}
                      maxLength={32}
                      aria-invalid={!slugFormatValid}
                      className="h-9 font-mono text-xs"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                      {!slugFormatValid ? (
                        <span className="text-destructive">
                          {t("需为 3 ~ 32 位字母、数字或连字符（如 S001），且首尾不能为连字符")}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">
                          {t("自主申请默认按 S001、S002 顺序分配，也可自定义")}
                        </span>
                      )}
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-foreground">
                        {trimmedSlugInput || "S001"}/claude-3-7-sonnet
                      </span>
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="fee-pct">{t("平台抽成比例 (%)")}</Label>
                  <Input
                    id="fee-pct"
                    value={feePercentInput}
                    onChange={(e) => setFeePercentInput(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                  <div className="flex items-center justify-between text-[12px] text-muted-foreground">
                    <span>
                      {t("平台抽成")}{" "}
                      {platformFeeBps === null
                        ? "—"
                        : `${formatPercentFromBps(platformFeeBps)} (${platformFeeBps} bps)`}
                      {t("，修改平台抽成时会被统一覆盖")}
                    </span>
                    <span className="font-mono">
                      {previewFeeBps !== null ? `= ${previewFeeBps} bps` : t("比例无效")}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {["5.00", "8.00", "10.00", "15.00"].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setFeePercentInput(preset)}
                      className="rounded-lg border bg-muted/50 px-2.5 py-1 font-mono text-xs hover:bg-muted"
                    >
                      {preset}%
                    </button>
                  ))}
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setFeeModalTarget(null)}
                  >
                    {t("取消")}
                  </Button>
                  <Button type="submit" disabled={submitting}>
                    {feeModalTarget.mode === "approve" ? t("确认通过入驻") : t("保存抽成比例")}
                  </Button>
                </div>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* 修改平台抽成弹窗 */}
      <Dialog
        open={platformFeeOpen}
        onOpenChange={(open) => {
          if (!open) setPlatformFeeOpen(false)
        }}
      >
        <DialogContent className="max-w-md">
          <div className="space-y-1 pr-6">
            <DialogTitle>{t("修改平台抽成")}</DialogTitle>
            <DialogDescription>
              {t("保存后所有商户（含单独调整过抽成的商户）将统一改为该比例，新提交的入驻申请也按此比例；已结算的历史账单不受影响。")}
            </DialogDescription>
          </div>

          <form noValidate onSubmit={(e) => void handlePlatformFeeSubmit(e)} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="platform-fee-pct">{t("平台抽成比例 (%)")}</Label>
              <Input
                id="platform-fee-pct"
                value={platformFeeInput}
                onChange={(e) => setPlatformFeeInput(e.target.value)}
                className="h-9 font-mono text-xs"
              />
              <div className="flex items-center justify-between text-[12px] text-muted-foreground">
                <span>{t("将影响 {{count}} 家商户", { count: merchants.length })}</span>
                <span className="font-mono">
                  {percentInputToBps(platformFeeInput) !== null
                    ? `= ${percentInputToBps(platformFeeInput)} bps`
                    : t("比例无效")}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setPlatformFeeOpen(false)}>
                {t("取消")}
              </Button>
              <Button type="submit" variant="destructive" disabled={submitting}>
                {t("确认统一修改")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* 驳回商户入驻弹窗 */}
      <Dialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null)
        }}
      >
        <DialogContent className="max-w-md">
          {rejectTarget && (
            <>
              <div className="space-y-1 pr-6">
                <DialogTitle>{t("驳回入驻申请 · {{name}}", { name: rejectTarget.name })}</DialogTitle>
                <DialogDescription>
                  {t("驳回原因将展示在商户申请页，商户修改资料后可重新提交审核。")}
                </DialogDescription>
              </div>

              <form noValidate onSubmit={handleRejectSubmit} className="mt-4 space-y-3.5">
                <div className="space-y-1.5">
                  <Label htmlFor="reject-reason">{t("驳回原因 *")}</Label>
                  <textarea
                    id="reject-reason"
                    rows={3}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder={t("请说明不通过的具体原因…")}
                    className="w-full rounded-xl border border-input bg-background p-3 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-[12px] text-muted-foreground">{t("常用驳回原因模板：")}</div>
                  <div className="space-y-1.5">
                    {REJECT_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setRejectReason(preset)}
                        className="block w-full rounded-lg border bg-muted/40 px-2.5 py-1.5 text-left text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setRejectTarget(null)}>
                    {t("取消")}
                  </Button>
                  <Button type="submit" variant="destructive" disabled={submitting}>
                    {t("确认驳回")}
                  </Button>
                </div>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* 封禁/解封商户确认弹框 */}
      <ConfirmDialog
        open={Boolean(suspendTarget)}
        onOpenChange={(open) => {
          if (!open) setSuspendTarget(null)
        }}
        title={
          suspendTarget?.suspend
            ? t("确认封禁商户「{{name}}」？", { name: suspendTarget.merchant.name })
            : t("确认解除「{{value}}」封禁？", { value: suspendTarget?.merchant.name })
        }
        description={
          suspendTarget?.suspend
            ? t("封禁后该商户名下所有在售报价将立即从网关路由池强制下架，不再承接任何新请求；已入账收益钱包将被冻结提现。")
            : t("解除封禁后商户账号恢复认证状态，但此前下架的报价需商户自行重新开启上架。")
        }
        confirmLabel={suspendTarget?.suspend ? t("确认封禁") : t("确认解封")}
        tone={suspendTarget?.suspend ? "destructive" : "default"}
        onConfirm={() => {
          if (!suspendTarget) return
          void handleSuspendConfirm(suspendTarget)
        }}
      />

      <Dialog
        open={Boolean(banTarget)}
        onOpenChange={(open) => {
          if (!open) setBanTarget(null)
        }}
      >
        <DialogContent className="max-w-md">
          {banTarget && (
            <>
              <div className="space-y-1 pr-6">
                <DialogTitle>{t("强制下架报价 · {{base_model_id}}", { base_model_id: banTarget.base_model_id })}</DialogTitle>
                <DialogDescription>
                  {t("「{{merchant_name}}」在渠道 {{channel_name}} 上的该报价将立即移出网关选路池，商户无法自行恢复；下架原因会展示在商户端。", { merchant_name: banTarget.merchant_name, channel_name: banTarget.channel_name })}
                </DialogDescription>
              </div>

              <form noValidate onSubmit={handleBanSubmit} className="mt-4 space-y-3.5">
                <div className="space-y-1.5">
                  <Label htmlFor="ban-reason">{t("下架原因 *")}</Label>
                  <textarea
                    id="ban-reason"
                    rows={3}
                    maxLength={200}
                    value={banReason}
                    onChange={(e) => setBanReason(e.target.value)}
                    placeholder={t("请说明下架原因，商户会看到…")}
                    className="w-full rounded-xl border border-input bg-background p-3 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-[12px] text-muted-foreground">{t("常用下架原因：")}</div>
                  <div className="space-y-1.5">
                    {BAN_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setBanReason(preset)}
                        className="block w-full rounded-lg border bg-muted/40 px-2.5 py-1.5 text-left text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setBanTarget(null)}>
                    {t("取消")}
                  </Button>
                  <Button type="submit" variant="destructive" disabled={submitting}>
                    {submitting && <Loader2Icon className="animate-spin" />}
                    {t("确认下架")}
                  </Button>
                </div>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(unbanTarget)}
        onOpenChange={(open) => {
          if (!open) setUnbanTarget(null)
        }}
        title={t("确认解除该模型报价的平台下架？")}
        description={
          unbanTarget
            ? t("解除后「{{merchant_name}}」的 {{base_model_id}} 报价将回到「商户暂停」状态，由商户确认渠道正常后重新开启在售。", { merchant_name: unbanTarget.merchant_name, base_model_id: unbanTarget.base_model_id })
            : ""
        }
        confirmLabel={t("解除下架")}
        onConfirm={() => {
          if (!unbanTarget) return
          void handleUnbanConfirm(unbanTarget)
        }}
      />
    </div>
  )
}
