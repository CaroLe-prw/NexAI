import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  GaugeIcon,
  Loader2Icon,
  NetworkIcon,
  PencilIcon,
  PlusIcon,
  PowerIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
  ShieldAlertIcon,
  StoreIcon,
  Trash2Icon,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/ui/pagination"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { listMerchantChannelTiers, type ChannelTierOption } from "@/lib/channel-tiers"
import {
  deleteChannel,
  deleteListing,
  formatCheckedAt,
  listChannels,
  netMultiplierBps,
  listMerchantBaseModels,
  probeChannel,
  PROTOCOL_META,
  setChannelStatus,
  testListing,
  updateListing,
  type BaseModelOption,
  type ChannelListing,
  type ChannelStatus,
  type MerchantChannel,
} from "@/lib/channels"
import {
  formatMultiplierFromBps,
  formatPercentFromBps,
} from "@/lib/format"
import { localized, t } from "@/lib/i18n"
import { localizeBanReason, localizeCheckError } from "@/lib/server-text"
import { useReloadAtChange } from "@/lib/use-multiplier-change"
import { usePagedRows } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useAdminMock } from "@/pages/console/admin/admin-mock-context"
import { useToast } from "@/providers/toast-context"

import { ImagePriceChangeBadge, MultiplierChangeBadge } from "../multiplier-change-badge"
import { ChannelFormDialog } from "./channel-form-dialog"
import { ImageListingPrice, ListingPrice } from "./listing-price"

const CHANNEL_STATUS_META: Record<
  ChannelStatus,
  { label: string; variant: "success" | "secondary" | "destructive" }
> = localized(() => ({
  active: { label: t("健康在线"), variant: "success" },
  disabled: { label: t("已停用"), variant: "secondary" },
  unhealthy: { label: t("自动熔断"), variant: "destructive" },
}))

const TEST_POLL_INTERVAL_MS = 3000

export function MerchantChannelsPage() {
  const { toast } = useToast()
  const { myMerchant, myMerchantLoaded } = useAdminMock()

  const [channels, setChannels] = useState<MerchantChannel[]>([])
  const [baseModels, setBaseModels] = useState<BaseModelOption[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [autoDiscover, setAutoDiscover] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [search, setSearch] = useState("")
  const [tiers, setTiers] = useState<ChannelTierOption[]>([])
  const [vendorFilter, setVendorFilter] = useState<string>("all")
  const [statusFilter, setStatusFilter] = useState<"all" | ChannelStatus>("all")

  const [formOpen, setFormOpen] = useState(false)
  const [editingChannel, setEditingChannel] = useState<MerchantChannel | null>(null)
  const [probingId, setProbingId] = useState<string | null>(null)


  const [deleteTarget, setDeleteTarget] = useState<
    | { kind: "channel"; channel: MerchantChannel }
    | { kind: "model"; channelId: string; channelName: string; modelId: string; baseModelId: string }
    | null
  >(null)

  const platformFeeBps = myMerchant?.fee_bps ?? 1000
  const isSuspended = myMerchant?.status === "suspended"
  const canLoad =
    myMerchantLoaded && (myMerchant?.status === "approved" || myMerchant?.status === "suspended")

  const reloadChannels = useCallback(() => setReloadToken((t) => t + 1), [])
  useReloadAtChange(
    channels.flatMap((c) => [
      c.multiplier_effective_at_ms ?? null,
      ...c.models.map((m) => m.image_prices_effective_at_ms ?? null),
    ]),
    reloadChannels,
  )

  const channelsRef = useRef(channels)
  useEffect(() => {
    channelsRef.current = channels
  }, [channels])
  const hasPendingTest = useMemo(
    () => channels.some((c) => c.models.some(isTestPending)),
    [channels],
  )

  useEffect(() => {
    if (!canLoad || !hasPendingTest) return
    const controller = new AbortController()
    const timer = window.setInterval(() => {
      listChannels(controller.signal)
        .then((next) => {
          const pendingBefore = new Set(
            channelsRef.current
              .flatMap((c) => c.models)
              .filter(isTestPending)
              .map((m) => m.id),
          )
          for (const model of next.flatMap((c) => c.models)) {
            if (!pendingBefore.has(model.id) || isTestPending(model)) continue
            if (model.test_status === "passed") {
              toast.success(t("模型 {{base_model_id}} 检测通过，已上架在售", { base_model_id: model.base_model_id }), t("检测通过"))
            } else if (model.test_status === "failed") {
              toast.error(
                localizeCheckError(model.test_error ?? t("上游未正常响应")),
                t("模型 {{base_model_id}} 检测未通过", { base_model_id: model.base_model_id }),
              )
            }
          }
          setChannels(next)
        })
        .catch(() => {})
    }, TEST_POLL_INTERVAL_MS)
    return () => {
      window.clearInterval(timer)
      controller.abort()
    }
  }, [canLoad, hasPendingTest, toast])

  useEffect(() => {
    if (!canLoad) return
    const controller = new AbortController()
    Promise.all([listChannels(controller.signal), listMerchantBaseModels(controller.signal)])
      .then(([nextChannels, nextBaseModels]) => {
        setChannels(nextChannels)
        setBaseModels(nextBaseModels)
        setLoadError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setLoadError(errorMessage(error, t("加载渠道失败，请稍后重试")))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [canLoad, reloadToken])

  useEffect(() => {
    if (!canLoad) return
    const controller = new AbortController()
    listMerchantChannelTiers(controller.signal)
      .then(({ items }) => setTiers(items))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setTiers([])
      })
    return () => controller.abort()
  }, [canLoad, reloadToken])

  const tierVendors = useMemo(() => [...new Set(tiers.map((t) => t.vendor))], [tiers])
  const effectiveVendorFilter = tierVendors.includes(vendorFilter) ? vendorFilter : "all"

  function handleReload() {
    setLoading(true)
    setLoadError(null)
    setReloadToken((n) => n + 1)
  }

  function replaceChannel(next: MerchantChannel) {
    setChannels((prev) => prev.map((c) => (c.id === next.id ? next : c)))
  }

  function replaceListing(next: ChannelListing) {
    setChannels((prev) =>
      prev.map((c) =>
        c.id !== next.channel_id
          ? c
          : { ...c, models: c.models.map((m) => (m.id === next.id ? next : m)) },
      ),
    )
  }

  const filteredChannels = useMemo(() => {
    const q = search.trim().toLowerCase()
    return channels.filter((ch) => {
      if (effectiveVendorFilter !== "all" && ch.tier_vendor !== effectiveVendorFilter) return false
      if (statusFilter !== "all" && channelFilterStatus(ch) !== statusFilter) return false
      if (!q) return true
      return (
        ch.name.toLowerCase().includes(q) ||
        ch.base_url.toLowerCase().includes(q) ||
        ch.models.some(
          (m) =>
            m.base_model_id.toLowerCase().includes(q) ||
            m.upstream_model.toLowerCase().includes(q),
        )
      )
    })
  }, [channels, search, effectiveVendorFilter, statusFilter])
  const channelPages = usePagedRows(
    filteredChannels,
    JSON.stringify([search.trim(), effectiveVendorFilter, statusFilter]),
  )

  const stats = useMemo(() => {
    const activeChannels = channels.filter((c) => c.status === "active").length
    const allModels = channels.flatMap((c) => c.models)
    const activeModels = channels
      .filter((c) => c.status === "active")
      .flatMap((c) => c.models)
      .filter((m) => m.status === "active" && !isSuspended).length
    const latencies = channels
      .map((c) => c.last_latency_ms)
      .filter((v): v is number => v !== null)
    const avgLatency =
      latencies.length > 0
        ? Math.round(latencies.reduce((acc, cur) => acc + cur, 0) / latencies.length)
        : null

    return {
      totalChannels: channels.length,
      activeChannels,
      totalModels: allModels.length,
      activeModels,
      avgLatency,
    }
  }, [channels, isSuspended])

  if (!myMerchantLoaded) {
    return (
      <div className="flex min-h-72 items-center justify-center">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
          {t("正在加载商户资质...")}
        </div>
      </div>
    )
  }

  if (!myMerchant || (myMerchant.status !== "approved" && myMerchant.status !== "suspended")) {
    return (
      <div className="mx-auto max-w-xl py-10">
        <div className="rounded-2xl border bg-card p-6 text-center shadow-2xs sm:p-8">
          <div className="mx-auto flex size-11 items-center justify-center rounded-xl bg-primary/12 text-primary">
            <StoreIcon className="size-5" />
          </div>
          <h1 className="mt-4 text-lg font-bold tracking-tight">{t("需先通过商户入驻认证")}</h1>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            {t("完成商户入驻申请并由平台审核通过后，即可在此接入上游渠道、读取模型并设置价格倍率。")}
          </p>
          <div className="mt-5">
            <Link
              to="/console/merchant/apply"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-primary px-4 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/85"
            >
              {t("前往商户入驻")}
              <ArrowRightIcon className="size-3.5" />
            </Link>
          </div>
        </div>
      </div>
    )
  }

  function openCreateDialog() {
    if (isSuspended) {
      toast.error(t("商户资格已被封禁，暂无法新增渠道"), t("操作受限"))
      return
    }
    setEditingChannel(null)
    setAutoDiscover(false)
    setFormOpen(true)
  }

  function openEditDialog(channel: MerchantChannel, discover = false) {
    if (isSuspended) {
      toast.error(t("商户资格已被封禁，暂无法编辑渠道与报价"), t("操作受限"))
      return
    }
    setEditingChannel(channel)
    setAutoDiscover(discover)
    setFormOpen(true)
  }

  function handleSaveChannel(saved: MerchantChannel, isEdit: boolean) {
    setChannels((prev) =>
      isEdit ? prev.map((c) => (c.id === saved.id ? saved : c)) : [...prev, saved],
    )
    const pendingCount = saved.models.filter(isTestPending).length
    const before = isEdit ? editingChannel?.models.find((m) => !m.is_image)?.multiplier_bps : undefined
    const after = saved.models.find((m) => !m.is_image)?.multiplier_bps
    const hadImageRaise = isEdit && editingChannel?.models.some((m) => m.pending_image_prices_micros)
    if (!hadImageRaise && saved.models.some((m) => m.pending_image_prices_micros)) {
      toast(t("图片涨价已在模型广场预告，约 10 分钟后生效"))
    }
    if (saved.pending_multiplier_bps != null && !editingChannel?.pending_multiplier_bps) {
      toast(
        t("涨价到 {{multiplier}} 已在模型广场预告，约 10 分钟后生效", { multiplier: formatMultiplierFromBps(saved.pending_multiplier_bps) }),
      )
    } else if (before !== undefined && after !== undefined && after < before) {
      toast.success(t("倍率已降为 {{multiplier}}，立即生效", { multiplier: formatMultiplierFromBps(after) }))
    }
    const prefix = isEdit ? t("渠道「{{name}}」已更新", { name: saved.name }) : t("渠道「{{name}}」已创建", { name: saved.name })
    toast.success(
      pendingCount > 0
        ? t("{{prefix}}，{{count}} 个模型检测中，通过后自动上架", { prefix, count: pendingCount })
        : prefix,
      isEdit ? t("保存成功") : t("渠道已接入"),
    )
  }

  async function handleRetestModel(model: ChannelListing) {
    if (isSuspended) {
      toast.error(t("商户资格已被封禁，无法重新上架模型"), t("操作受限"))
      return
    }
    setBusyKey(`listing:${model.id}`)
    try {
      replaceListing(await testListing(model.id))
      toast(t("模型 {{base_model_id}} 已重新提交检测，通过后自动上架", { base_model_id: model.base_model_id }))
    } catch (error) {
      toast.error(errorMessage(error, t("检测失败，请稍后重试")), t("检测失败"))
    } finally {
      setBusyKey(null)
    }
  }

  async function handleProbe(channel: MerchantChannel) {
    setProbingId(channel.id)
    try {
      const next = await probeChannel(channel.id)
      replaceChannel(next)
      if (next.last_error) {
        toast.error(
          next.last_error,
          isBreakerTripped(next)
            ? t("渠道「{{name}}」测速失败，已自动熔断停用", { name: channel.name })
            : t("渠道「{{name}}」测速失败", { name: channel.name }),
        )
      } else {
        toast.success(t("渠道「{{name}}」连通正常，延迟 {{value}} ms", { name: channel.name, value: next.last_latency_ms ?? "—" }), t("测速完成"))
      }
    } catch (error) {
      toast.error(errorMessage(error, t("测速失败，请稍后重试")), t("测速失败"))
    } finally {
      setProbingId(null)
    }
  }

  function handleSyncModels(channel: MerchantChannel) {
    openEditDialog(channel, true)
  }

  async function handleToggleChannelStatus(channel: MerchantChannel) {
    if (isSuspended) {
      toast.error(t("商户资格已被封禁，暂无法启用渠道"), t("操作受限"))
      return
    }
    const nextStatus = channel.status === "disabled" ? "active" : "disabled"
    setBusyKey(`channel:${channel.id}`)
    try {
      replaceChannel(await setChannelStatus(channel.id, nextStatus))
      toast.success(
        nextStatus === "active"
          ? t("渠道「{{name}}」已启用并重新上架；若上游仍异常，下一轮探测会再次自动熔断停用", { name: channel.name })
          : t("渠道「{{name}}」已停用，旗下模型暂停参与路由", { name: channel.name }),
        t("状态已更新"),
      )
    } catch (error) {
      toast.error(errorMessage(error), t("操作失败"))
    } finally {
      setBusyKey(null)
    }
  }

  async function handleToggleModelStatus(model: ChannelListing, active: boolean) {
    if (isSuspended) {
      toast.error(t("商户资格已被封禁，无法重新上架模型"), t("操作受限"))
      return
    }
    setBusyKey(`listing:${model.id}`)
    try {
      const next = await updateListing(model.id, { status: active ? "active" : "paused" })
      replaceListing(next)
      if (isTestPending(next)) {
        toast(t("模型 {{base_model_id}} 检测中，通过后自动上架", { base_model_id: model.base_model_id }))
      } else {
        toast.success(active ? t("模型报价已上架在售") : t("模型报价已暂停路由"), t("状态已更新"))
      }
    } catch (error) {
      toast.error(errorMessage(error), t("操作失败"))
    } finally {
      setBusyKey(null)
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    const target = deleteTarget
    try {
      if (target.kind === "channel") {
        await deleteChannel(target.channel.id)
        setChannels((prev) => prev.filter((c) => c.id !== target.channel.id))
        toast.success(t("已删除上游渠道「{{name}}」", { name: target.channel.name }), t("删除成功"))
      } else {
        await deleteListing(target.modelId)
        setChannels((prev) =>
          prev.map((ch) =>
            ch.id !== target.channelId
              ? ch
              : { ...ch, models: ch.models.filter((m) => m.id !== target.modelId) },
          ),
        )
        toast.success(t("已从「{{channelName}}」移除模型 {{baseModelId}}", { channelName: target.channelName, baseModelId: target.baseModelId }), t("移除成功"))
      }
    } catch (error) {
      toast.error(errorMessage(error), t("删除失败"))
    } finally {
      setDeleteTarget(null)
    }
  }

  return (
    <div className="space-y-6">
      {/* 标题与主操作 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">{t("渠道与报价")}</h1>
            {myMerchant.slug && (
              <Badge variant="outline" className="font-mono">
                {t("前缀 {{slug}}", { slug: myMerchant.slug })}
              </Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("接入上游渠道后自动读取可用模型，直接在渠道下勾选模型并设置 0.001x ~ 5.00x 价格倍率即可参与网关路由。")}
          </p>
        </div>

        <Button onClick={openCreateDialog} disabled={isSuspended}>
          <PlusIcon />
          {t("接入渠道与报价")}
        </Button>
      </div>

      {/* 封禁提示 / 原型预览提示 */}
      {isSuspended ? (
        <div className="flex items-start gap-2.5 rounded-2xl border border-destructive/30 bg-destructive/8 p-4 text-xs">
          <ShieldAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div>
            <div className="font-semibold text-destructive">{t("商户资格已被平台封禁")}</div>
            <p className="mt-0.5 text-muted-foreground">
              {myMerchant.reject_reason ?? t("当前商户所有在售模型已强制下架，渠道与报价暂处于只读状态。")}
            </p>
          </div>
        </div>
      ) : loadError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive">
          <span>{loadError}</span>
          <Button size="xs" variant="outline" onClick={handleReload}>
            <RefreshCwIcon />
            {t("重新加载")}
          </Button>
        </div>
      ) : null}

      {/* 顶部概览卡片 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("已接入渠道")}</span>
            <NetworkIcon className="size-3.5" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight">
            {stats.totalChannels}
          </div>
          <div className="mt-0.5 text-[12px] text-muted-foreground">
            {t("其中 {{activeChannels}} 条健康在线", { activeChannels: stats.activeChannels })}
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("在售模型报价")}</span>
            <ActivityIcon className="size-3.5" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight">
            {stats.activeModels}
          </div>
          <div className="mt-0.5 text-[12px] text-muted-foreground">
            {t("共配置 {{totalModels}} 个模型映射", { totalModels: stats.totalModels })}
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("平台抽成 / 商户实得")}</span>
            <StoreIcon className="size-3.5" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight">
            {formatPercentFromBps(10_000 - platformFeeBps)}
          </div>
          <div className="mt-0.5 text-[12px] text-muted-foreground">
            {t("平台抽成 {{percent}}（{{platformFeeBps}} bps）", { percent: formatPercentFromBps(platformFeeBps), platformFeeBps })}
          </div>
        </div>

        <div className="rounded-2xl border bg-card p-4 shadow-2xs">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t("平均探测延迟")}</span>
            <GaugeIcon className="size-3.5" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold tracking-tight">
            {stats.avgLatency !== null ? `${stats.avgLatency} ms` : "—"}
          </div>
          <div className="mt-0.5 text-[12px] text-muted-foreground">
            {t("支持一键连通性测速")}
          </div>
        </div>
      </div>

      {/* 搜索与筛选 */}
      <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("搜索渠道名、接口地址或模型 ID...")}
            className="h-9 pl-8 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tierVendors.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-1">
                {[
                  ["all", t("全部厂商")],
                  ...tierVendors.map((vendor) => [vendor, vendor]),
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setVendorFilter(key)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                      effectiveVendorFilter === key
                        ? "border-primary bg-primary/10 text-primary"
                        : "bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <span className="hidden h-4 w-px bg-border sm:inline-block" />
            </>
          )}

          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ["all", t("全部状态")],
                ["active", t("在线")],
                ["disabled", t("已停用")],
                ["unhealthy", t("异常")],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                  statusFilter === key
                    ? "border-primary bg-primary/10 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 渠道 + 模型倍率卡片列表 */}
      {loading && channels.length === 0 ? (
        <div className="flex min-h-40 items-center justify-center rounded-2xl border bg-card">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            {t("正在加载渠道与报价...")}
          </div>
        </div>
      ) : filteredChannels.length === 0 ? (
        <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
          <NetworkIcon className="mx-auto size-7 text-muted-foreground/60" />
          <div className="mt-3 text-sm font-semibold">
            {channels.length === 0 ? t("还没有接入任何上游渠道") : t("没有匹配当前筛选条件的渠道")}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {channels.length === 0
              ? t("点击右上方「接入渠道与报价」，填好接口地址与 API Key 即可读取模型并设置倍率。")
              : t("尝试清空搜索关键词或切换协议/状态筛选。")}
          </p>
          {channels.length === 0 && !isSuspended && (
            <Button className="mt-4" onClick={openCreateDialog}>
              <PlusIcon />
              {t("接入第一条渠道")}
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {channelPages.items.map((channel) => {
            const tripped = isBreakerTripped(channel)
            const statusMeta = tripped
              ? { label: t("熔断停用"), variant: "destructive" as const }
              : CHANNEL_STATUS_META[channel.status]
            const protocolMeta = PROTOCOL_META[channel.protocol]
            const activeCount = channel.models.filter(
              (m) => m.status === "active" && !isSuspended,
            ).length

            return (
              <div
                key={channel.id}
                className="overflow-hidden rounded-2xl border bg-card shadow-2xs"
              >
                {/* 渠道头部 */}
                <div className="flex flex-col gap-3 border-b bg-muted/20 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-2 xl:flex-nowrap">
                      <ProviderIcon
                        provider={channel.tier_vendor ?? channel.protocol}
                        className="size-4.5 shrink-0"
                      />
                      <span className="shrink-0 font-mono text-sm font-bold text-foreground">
                        {channel.name}
                      </span>
                      {channel.tier_vendor && (
                        <Badge variant="secondary" className="shrink-0 text-[12px]">
                          {channel.tier_vendor}
                        </Badge>
                      )}
                      {!channel.tier_id && (
                        <Badge variant="warning" className="shrink-0 text-[12px]">
                          {t("未分类，请编辑选择渠道类型")}
                        </Badge>
                      )}
                      {(!channel.tier_vendor ||
                        channel.tier_vendor.toLowerCase() !==
                          protocolMeta.label.toLowerCase()) && (
                        <Badge variant="outline" className="shrink-0 font-mono text-[12px]">
                          {protocolMeta.label}
                        </Badge>
                      )}
                      <Badge variant={statusMeta.variant} className="shrink-0">
                        {statusMeta.label}
                      </Badge>
                      {channel.pending_multiplier_bps != null &&
                        channel.multiplier_effective_at_ms != null && (
                          <MultiplierChangeBadge
                            fromBps={channel.models.find((m) => !m.is_image)?.multiplier_bps ?? 0}
                            toBps={channel.pending_multiplier_bps}
                            effectiveAtMs={channel.multiplier_effective_at_ms}
                          />
                        )}
                      <span className="shrink-0 text-[12px] text-muted-foreground">
                        {t("{{activeCount}}/{{count}} 个模型在售", { activeCount, count: channel.models.length })}
                      </span>
                      {channel.description && (
                        <>
                          <span
                            aria-hidden
                            className="hidden h-3 w-px shrink-0 bg-border xl:inline-block"
                          />
                          <span
                            className="min-w-0 truncate text-[12px] text-muted-foreground"
                            title={channel.description}
                          >
                            {channel.description}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[12px] text-muted-foreground">
                      <span className="truncate">{channel.base_url}</span>
                      <span>Key: {channel.api_key_hint}</span>
                      <span>
                        {channel.rpm_limit ? t("上限 {{total}} RPM", { total: channel.rpm_limit.toLocaleString("en-US") }) : t("不限 RPM")}
                      </span>
                      <span>
                        {t("延迟")}{" "}{channel.last_latency_ms !== null ? `${channel.last_latency_ms} ms` : "—"} ·{" "}
                        {formatCheckedAt(channel.last_checked_at_ms)}
                      </span>
                    </div>

                    {tripped && (
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-destructive">
                        <AlertTriangleIcon className="size-3.5 shrink-0" />
                        <span>
                          {t("{{checkedAt}} 探测成功率过低，已自动熔断停用并从商户广场下架", { checkedAt: formatCheckedAt(channel.breaker_tripped_at_ms) })}
                        </span>
                        {channel.breaker_reason && <span>· {localizeCheckError(channel.breaker_reason)}</span>}
                        <span className="text-muted-foreground">
                          {t("· 请检查上游后点击「启用」恢复")}
                        </span>
                      </div>
                    )}
                    {channel.status === "unhealthy" && channel.last_error && (
                      <div className="flex items-center gap-1.5 text-[12px] text-destructive">
                        <AlertTriangleIcon className="size-3.5 shrink-0" />
                        <span>{channel.last_error}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={isSuspended}
                      onClick={() => handleSyncModels(channel)}
                    >
                      <RefreshCwIcon />
                      {t("读取模型")}
                    </Button>

                    <Button
                      size="xs"
                      variant="outline"
                      disabled={probingId === channel.id || isSuspended}
                      onClick={() => void handleProbe(channel)}
                    >
                      {probingId === channel.id ? (
                        <Loader2Icon className="animate-spin" />
                      ) : (
                        <GaugeIcon />
                      )}
                      {t("测速")}
                    </Button>

                    <Button
                      size="xs"
                      variant="outline"
                      disabled={isSuspended || busyKey === `channel:${channel.id}`}
                      onClick={() => void handleToggleChannelStatus(channel)}
                    >
                      <PowerIcon />
                      {channel.status === "disabled" ? t("启用") : t("停用")}
                    </Button>

                    <Button
                      size="xs"
                      variant="outline"
                      disabled={isSuspended}
                      onClick={() => openEditDialog(channel)}
                    >
                      <PencilIcon />
                      {t("编辑")}
                    </Button>

                    <Button
                      size="xs"
                      variant="destructive"
                      disabled={isSuspended}
                      onClick={() => setDeleteTarget({ kind: "channel", channel })}
                    >
                      <Trash2Icon />
                      {t("删除")}
                    </Button>
                  </div>
                </div>

                {/* 渠道下挂的模型与倍率列表 */}
                {channel.models.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 px-5 py-6 text-center text-xs text-muted-foreground">
                    <span>{t("该渠道尚未配置任何模型报价")}</span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={isSuspended}
                      onClick={() => openEditDialog(channel)}
                    >
                      <PlusIcon />
                      {t("去选择模型并设置倍率")}
                    </Button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b bg-muted/30 text-muted-foreground">
                          <th className="px-5 py-2.5 font-medium">{t("标准模型 / 上游映射")}</th>
                          <th className="px-4 py-2.5 font-medium">{t("用户倍率 / 商户实得")}</th>
                          <th className="px-4 py-2.5 font-medium">{t("折算用户价 / 预计实得 (1M)")}</th>
                          <th className="px-4 py-2.5 font-medium">{t("限流")}</th>
                          <th className="px-4 py-2.5 font-medium">{t("上架状态")}</th>
                          <th className="px-5 py-2.5 text-right font-medium">{t("操作")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {channel.models.map((model) => {
                          const rowBusy = busyKey === `listing:${model.id}`

                          const effectiveStatus = isSuspended ? "banned" : model.status
                          return (
                            <tr
                              key={model.id}
                              className={cn(
                                "transition-colors hover:bg-muted/25",
                                effectiveStatus !== "active" && "opacity-75",
                              )}
                            >
                              <td className="px-5 py-3">
                                <div className="flex items-center gap-2">
                                  <ProviderIcon
                                    provider={model.base_model_vendor || channel.protocol}
                                    className="size-4"
                                  />
                                  <div>
                                    <div className="flex items-center gap-1.5 font-mono font-semibold text-foreground">
                                      {model.base_model_id}
                                      {!model.base_model_active && (
                                        <Badge variant="secondary" className="text-[11px]">
                                          {t("平台已停用")}
                                        </Badge>
                                      )}
                                    </div>
                                    <div className="font-mono text-[12px] text-muted-foreground">
                                      → {model.upstream_model}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              <td className="px-4 py-3">
                                <div className="inline-flex items-center rounded-lg border bg-muted/40 px-2.5 py-1 font-mono text-xs font-semibold text-foreground">
                                  {model.is_image ? t("按张计价") : formatMultiplierFromBps(model.multiplier_bps)}
                                </div>
                                {!model.is_image && (
                                  <div className="mt-1 font-mono text-[11px] text-success">
                                    {t("实得 {{multiplier}}", { multiplier: formatMultiplierFromBps(netMultiplierBps(model.multiplier_bps, platformFeeBps)) })}
                                  </div>
                                )}
                                {model.pending_image_prices_micros &&
                                  model.image_prices_effective_at_ms != null && (
                                    <div className="mt-1">
                                      <ImagePriceChangeBadge
                                        model={model.base_model_id}
                                        from={model.image_prices_micros ?? null}
                                        to={model.pending_image_prices_micros}
                                        effectiveAtMs={model.image_prices_effective_at_ms}
                                      />
                                    </div>
                                  )}
                              </td>

                              <td className="px-4 py-3 font-mono text-[12px]">
                                {model.is_image ? (
                                  model.image_prices_micros ? (
                                    <ImageListingPrice
                                      prices={model.image_prices_micros}
                                      platformFeeBps={platformFeeBps}
                                    />
                                  ) : (
                                    <span className="font-sans text-destructive">
                                      {t("未填写每张价格，请编辑渠道")}
                                    </span>
                                  )
                                ) : (
                                  <ListingPrice
                                    inputPriceMicros={model.input_price_micros}
                                    outputPriceMicros={model.output_price_micros}
                                    multiplierBps={model.multiplier_bps}
                                    platformFeeBps={platformFeeBps}
                                    baseModel={baseModels.find((m) => m.id === model.base_model_id)}
                                    timePriceMode={channel.time_price_mode ?? "platform"}
                                  />
                                )}
                              </td>

                              <td className="px-4 py-3 font-mono text-[12px]">
                                <div className="text-muted-foreground">
                                  {model.rpm_limit
                                    ? `${model.rpm_limit.toLocaleString("en-US")} RPM`
                                    : t("跟随渠道")}
                                </div>
                              </td>

                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2">
                                  <Switch
                                    checked={
                                      effectiveStatus === "active" ||
                                      (!isSuspended && isTestPending(model))
                                    }
                                    disabled={isSuspended || model.status === "banned" || rowBusy}
                                    onCheckedChange={(checked) =>
                                      void handleToggleModelStatus(model, checked)
                                    }
                                    aria-label={t("切换 {{base_model_id}} 上架状态", { base_model_id: model.base_model_id })}
                                  />
                                  {effectiveStatus === "active" && (
                                    <Badge variant="success">{t("在售")}</Badge>
                                  )}
                                  {effectiveStatus === "active" && isTestPending(model) && (
                                    <Badge variant="warning">
                                      <Loader2Icon className="size-3 animate-spin" />
                                      {t("复检中")}
                                    </Badge>
                                  )}
                                  {effectiveStatus === "paused" && isTestFailed(model) && (
                                    <Badge variant="destructive">{t("检测未通过")}</Badge>
                                  )}
                                  {effectiveStatus === "paused" && isTestPending(model) && (
                                    <Badge variant="warning">
                                      <Loader2Icon className="size-3 animate-spin" />
                                      {t("检测中")}
                                    </Badge>
                                  )}
                                  {effectiveStatus === "paused" &&
                                    !isTestFailed(model) &&
                                    !isTestPending(model) && (
                                      <Badge variant="secondary">{t("已暂停")}</Badge>
                                    )}
                                  {rowBusy && (
                                    <Loader2Icon className="size-3.5 animate-spin text-muted-foreground" />
                                  )}
                                  {effectiveStatus === "banned" && (
                                    <Badge variant="destructive">{t("平台下架")}</Badge>
                                  )}
                                </div>
                                {model.status === "banned" && model.ban_reason && (
                                  <div className="mt-1 max-w-56 text-[12px] text-destructive">
                                    {t("下架原因：{{ban_reason}}", { ban_reason: localizeBanReason(model.ban_reason) })}
                                  </div>
                                )}
                                {model.fingerprint_enabled === false && (
                                  <div className="mt-1 text-[11px] text-muted-foreground">
                                    {t("指纹检测已关闭")}
                                  </div>
                                )}
                                {!isSuspended && isTestFailed(model) && (
                                  <div className="mt-1 w-72 space-y-1.5">
                                    <p className="text-[12px] leading-relaxed wrap-anywhere whitespace-normal text-destructive">
                                      {localizeCheckError(model.test_error ?? t("上游未正常响应"))}
                                    </p>
                                    <Button
                                      size="xs"
                                      variant="outline"
                                      disabled={rowBusy}
                                      onClick={() => void handleRetestModel(model)}
                                    >
                                      <RotateCcwIcon />
                                      {t("重新检测")}
                                    </Button>
                                  </div>
                                )}
                              </td>

                              <td className="px-5 py-3 text-right">
                                <Button
                                  size="icon-xs"
                                  variant="ghost"
                                  disabled={isSuspended || model.status === "banned"}
                                  onClick={() =>
                                    setDeleteTarget({
                                      kind: "model",
                                      channelId: channel.id,
                                      channelName: channel.name,
                                      modelId: model.id,
                                      baseModelId: model.base_model_id,
                                    })
                                  }
                                  aria-label={t("移除 {{base_model_id}}", { base_model_id: model.base_model_id })}
                                >
                                  <Trash2Icon className="text-muted-foreground" />
                                </Button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          })}
          <Pagination
            list={channelPages}
            unit={t("条")}
            className="rounded-2xl border bg-card shadow-2xs"
          />
        </div>
      )}

      {/* 统一的添加 / 编辑渠道与模型倍率弹窗 */}
      <ChannelFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editingChannel={editingChannel}
        autoDiscover={autoDiscover}
        baseModels={baseModels}
        platformFeeBps={platformFeeBps}
        onSaved={handleSaveChannel}
        onChannelChange={(channel) => {
          replaceChannel(channel)
          setEditingChannel(channel)
        }}
      />

      {/* 删除确认弹窗 */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={
          deleteTarget?.kind === "channel" ? t("确认删除上游渠道") : t("确认移除该模型报价")
        }
        description={
          deleteTarget?.kind === "channel"
            ? t("删除渠道「{{name}}」后，该渠道下所有在售模型（共 {{count}} 个）都会同步下线。", { name: deleteTarget.channel.name, count: deleteTarget.channel.models.length })
            : deleteTarget?.kind === "model"
              ? t("确认从渠道「{{channelName}}」移除模型 {{baseModelId}} 吗？", { channelName: deleteTarget.channelName, baseModelId: deleteTarget.baseModelId })
              : ""
        }
        confirmLabel={t("确认删除")}
        tone="destructive"
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  )
}

function isTestFailed(model: ChannelListing) {
  return model.status === "paused" && model.test_status === "failed"
}

function isTestPending(model: ChannelListing) {
  return model.status !== "banned" && model.test_status === "pending"
}

function isBreakerTripped(channel: MerchantChannel) {
  return channel.status === "disabled" && channel.breaker_tripped_at_ms !== null
}

function channelFilterStatus(channel: MerchantChannel): ChannelStatus {
  return isBreakerTripped(channel) ? "unhealthy" : channel.status
}
