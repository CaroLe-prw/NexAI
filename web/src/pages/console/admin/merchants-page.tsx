import {
  AlertTriangleIcon,
  BanIcon,
  CheckCircle2Icon,
  CheckIcon,
  NetworkIcon,
  PercentIcon,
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

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  formatMultiplierFromBps,
  formatPercentFromBps,
  formatUnitPrice,
  formatUsdFromMicros,
  percentInputToBps,
} from "@/lib/format"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import {
  useAdminMock,
  type ChannelStatus,
  type ListingRecord,
  type ListingStatus,
  type MerchantRecord,
  type MerchantStatus,
} from "./admin-mock-context"

type SupplyTab = "merchants" | "listings" | "channels"

const REJECT_PRESETS = [
  "平台仅接受官方 API / 企业云配额 / 自建开源算力，严禁网页逆向渠道。",
  "提供的联系邮箱或算力资质说明不完整，请补充上游配额证明后重新提交。",
  "申报的商户标识 slug 含有误导性官方品牌词，请更换后重新申请。",
]

const MERCHANT_STATUS_META: Record<
  MerchantStatus,
  { label: string; variant: "warning" | "success" | "destructive" | "secondary" }
> = {
  pending: { label: "待审核", variant: "warning" },
  approved: { label: "已认证", variant: "success" },
  suspended: { label: "已封禁", variant: "destructive" },
  rejected: { label: "已驳回", variant: "secondary" },
}

export function AdminMerchantsPage() {
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()
  const {
    baseModels,
    refreshBaseModels,
    merchants,
    channels,
    listings,
    approveMerchant,
    rejectMerchant,
    updateMerchantFee,
    setMerchantSuspended,
    setListingBanned,
    probeChannel,
  } = useAdminMock()

  useEffect(() => {
    const controller = new AbortController()
    void refreshBaseModels(controller.signal)
    return () => controller.abort()
  }, [refreshBaseModels])

  const rawTab = searchParams.get("tab")
  const tab: SupplyTab =
    rawTab === "listings" || rawTab === "channels" ? rawTab : "merchants"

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
  const [feePercentInput, setFeePercentInput] = useState("5.0")

  // 驳回申请弹窗
  const [rejectTarget, setRejectTarget] = useState<MerchantRecord | null>(null)
  const [rejectReason, setRejectReason] = useState("")

  // 封禁 / 解封商户确认弹框
  const [suspendTarget, setSuspendTarget] = useState<{
    merchant: MerchantRecord
    suspend: boolean
  } | null>(null)

  // 强制下架 / 解除下架报价确认弹框
  const [banListingTarget, setBanListingTarget] = useState<{
    listing: ListingRecord
    ban: boolean
  } | null>(null)

  const merchantMap = new Map(merchants.map((m) => [m.id, m]))
  const modelMap = new Map(baseModels.map((m) => [m.id, m]))
  const channelMap = new Map(channels.map((c) => [c.id, c]))

  const pendingCount = merchants.filter((m) => m.status === "pending").length
  const unhealthyCount = channels.filter((c) => c.status === "unhealthy").length

  const filteredMerchants = merchants.filter((m) => {
    if (merchantFilter !== "all" && m.status !== merchantFilter) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (
      m.name.toLowerCase().includes(q) ||
      m.slug.toLowerCase().includes(q) ||
      m.owner_email.toLowerCase().includes(q)
    )
  })

  const filteredListings = listings.filter((l) => {
    if (listingFilter !== "all" && l.status !== listingFilter) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    const m = merchantMap.get(l.merchant_id)
    return (
      l.base_model_id.toLowerCase().includes(q) ||
      l.upstream_model.toLowerCase().includes(q) ||
      (m?.name.toLowerCase().includes(q) ?? false) ||
      (m?.slug.toLowerCase().includes(q) ?? false)
    )
  })

  const filteredChannels = channels.filter((c) => {
    if (channelFilter !== "all" && c.status !== channelFilter) return false
    const q = search.trim().toLowerCase()
    if (!q) return true
    const m = merchantMap.get(c.merchant_id)
    return (
      c.name.toLowerCase().includes(q) ||
      c.protocol.toLowerCase().includes(q) ||
      c.base_url.toLowerCase().includes(q) ||
      (m?.name.toLowerCase().includes(q) ?? false)
    )
  })

  function openFeeModal(merchant: MerchantRecord, mode: "approve" | "edit-fee") {
    setFeeModalTarget({ merchant, mode })
    setFeePercentInput(((merchant.fee_bps / 10_000) * 100).toFixed(2))
  }

  function handleFeeSubmit(e: FormEvent) {
    e.preventDefault()
    if (!feeModalTarget) return
    const bps = percentInputToBps(feePercentInput)
    if (bps === null) {
      toast.error("抽成比例须在 0% ~ 100% 之间", "比例无效")
      return
    }
    const { merchant, mode } = feeModalTarget
    if (mode === "approve") {
      approveMerchant(merchant.id, bps)
      toast.success(
        `「${merchant.name} (${merchant.slug}/)」已通过入驻，抽成比例 ${formatPercentFromBps(bps)}`,
        "商户审核通过",
      )
    } else {
      updateMerchantFee(merchant.id, bps)
      toast.success(
        `「${merchant.name}」平台抽成已更新为 ${formatPercentFromBps(bps)} (${bps} bps)`,
        "抽成比例已修改",
      )
    }
    setFeeModalTarget(null)
  }

  function handleRejectSubmit(e: FormEvent) {
    e.preventDefault()
    if (!rejectTarget) return
    const clean = rejectReason.trim()
    if (!clean) {
      toast.error("请填写驳回原因以便商户知悉整改方向", "原因为空")
      return
    }
    rejectMerchant(rejectTarget.id, clean)
    toast.success(`已驳回「${rejectTarget.name}」的入驻申请`, "申请已驳回")
    setRejectTarget(null)
  }

  const previewFeeBps = percentInputToBps(feePercentInput)

  return (
    <div className="space-y-5">
      {/* 页头 */}
      <div>
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">商户与算力供给监管</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          审核算力供应商资质、差异化设置平台抽成（fee_bps）、巡检在售模型倍率与上游渠道健康度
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
            <span>商户入驻与抽成</span>
            {pendingCount > 0 && (
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                  tab === "merchants"
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-warning/15 text-warning",
                )}
              >
                {pendingCount} 待审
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
            <span>在售报价监管</span>
            <span
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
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
            <span>上游渠道巡检</span>
            {unhealthyCount > 0 && (
              <span
                className={cn(
                  "rounded-md px-1.5 py-0.5 font-mono text-[10px]",
                  tab === "channels"
                    ? "bg-primary-foreground/20 text-primary-foreground"
                    : "bg-destructive/15 text-destructive",
                )}
              >
                {unhealthyCount} 熔断
              </span>
            )}
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索商户名、slug、模型或渠道…"
            className="h-9 bg-card pl-8.5 text-xs"
          />
        </div>
      </div>

      {/* Tab 1: 商户入驻与抽成 */}
      {tab === "merchants" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", `全部 (${merchants.length})`],
                ["pending", `待审核 (${pendingCount})`],
                [
                  "approved",
                  `已认证 (${merchants.filter((m) => m.status === "approved").length})`,
                ],
                [
                  "suspended",
                  `已封禁 (${merchants.filter((m) => m.status === "suspended").length})`,
                ],
                [
                  "rejected",
                  `已驳回 (${merchants.filter((m) => m.status === "rejected").length})`,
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
            {filteredMerchants.map((m) => {
              const statusMeta = MERCHANT_STATUS_META[m.status]
              const mListings = listings.filter((l) => l.merchant_id === m.id)
              const mChannels = channels.filter((c) => c.merchant_id === m.id)
              return (
                <div
                  key={m.id}
                  className="rounded-2xl border bg-card p-4 shadow-2xs transition-colors hover:border-border/80"
                >
                  <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-foreground">{m.name}</span>
                        <code className="rounded-md border bg-muted px-2 py-0.5 font-mono text-xs text-foreground">
                          {m.slug}/
                        </code>
                        <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                        <Badge variant="outline" className="font-mono">
                          抽成 {formatPercentFromBps(m.fee_bps)} ({m.fee_bps} bps)
                        </Badge>
                      </div>

                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {m.description}
                      </p>

                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-muted-foreground">
                        <span>归属账号：{m.owner_email}</span>
                        <span>商务联系：{m.contact_email}</span>
                        <span>申请时间：{m.created_at}</span>
                        {m.reviewed_at && <span>最近审核：{m.reviewed_at}</span>}
                      </div>

                      {m.reject_reason && (
                        <div className="flex items-start gap-2 rounded-xl border border-destructive/25 bg-destructive/6 px-3 py-2 text-xs text-destructive">
                          <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0" />
                          <span>
                            {m.status === "suspended" ? "封禁原因：" : "驳回原因："}
                            {m.reject_reason}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-col items-start justify-between gap-3 border-t pt-3 lg:items-end lg:border-t-0 lg:pt-0">
                      {m.status === "approved" && (
                        <div className="flex items-center gap-4 text-xs">
                          <div className="text-left lg:text-right">
                            <div className="text-[11px] text-muted-foreground">今日成交 GMV</div>
                            <div className="font-mono font-semibold">
                              {formatUsdFromMicros(m.today_gmv_micros)}
                            </div>
                          </div>
                          <div className="text-left lg:text-right">
                            <div className="text-[11px] text-muted-foreground">待提现收益</div>
                            <div className="font-mono font-semibold text-success">
                              {formatUsdFromMicros(m.balance_micros)}
                            </div>
                          </div>
                          <div className="text-left lg:text-right">
                            <div className="text-[11px] text-muted-foreground">渠道 / 报价</div>
                            <div className="font-mono font-semibold">
                              {mChannels.length} / {mListings.length}
                            </div>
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
                              审核通过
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
                              驳回申请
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
                              调整抽成
                            </Button>
                            <Button
                              size="xs"
                              variant="destructive"
                              onClick={() => setSuspendTarget({ merchant: m, suspend: true })}
                            >
                              <BanIcon />
                              封禁商户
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
                            解除封禁
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Tab 2: 在售报价监管 */}
      {tab === "listings" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", "全部报价"],
                ["active", "在售中"],
                ["paused", "商户暂停"],
                ["banned", "平台强制下架"],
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
              </button>
            ))}
          </div>

          <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-muted-foreground">
                    <th className="px-5 py-3 font-medium">所属商户</th>
                    <th className="px-4 py-3 font-medium">标准模型 / 上游映射</th>
                    <th className="px-4 py-3 font-medium">绑定渠道</th>
                    <th className="px-4 py-3 font-medium">商户倍率 (折算输入/输出)</th>
                    <th className="px-4 py-3 font-medium">路由权重 / 限流</th>
                    <th className="px-4 py-3 font-medium">今日请求 / TTFT</th>
                    <th className="px-4 py-3 font-medium">状态</th>
                    <th className="px-5 py-3 text-right font-medium">监管操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredListings.map((item) => {
                    const merchant = merchantMap.get(item.merchant_id)
                    const model = modelMap.get(item.base_model_id)
                    const channel = channelMap.get(item.channel_id)
                    const effIn = model
                      ? Math.round((model.input_price_micros * item.multiplier_bps) / 10_000)
                      : null
                    const effOut = model
                      ? Math.round((model.output_price_micros * item.multiplier_bps) / 10_000)
                      : null

                    return (
                      <tr key={item.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-5 py-3.5">
                          <div className="font-semibold text-foreground">
                            {merchant?.name ?? "未知商户"}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {merchant?.slug}/
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="font-medium text-foreground">{item.base_model_id}</div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            → {item.upstream_model}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                "size-2 rounded-full",
                                channel?.status === "active"
                                  ? "bg-success"
                                  : channel?.status === "unhealthy"
                                    ? "bg-destructive"
                                    : "bg-muted-foreground",
                              )}
                            />
                            <span className="font-mono text-[11px]">
                              {channel?.name ?? item.channel_id}
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1.5">
                            <Badge variant="success" className="font-mono">
                              {formatMultiplierFromBps(item.multiplier_bps)}
                            </Badge>
                            {effIn !== null && effOut !== null && (
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {formatUnitPrice(effIn)} / {formatUnitPrice(effOut)}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 font-mono text-[11px]">
                          <div>权重 {item.weight}</div>
                          <div className="text-muted-foreground">
                            {item.rpm_limit ? `${item.rpm_limit} RPM` : "不限 RPM"}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 font-mono">
                          <div>{item.today_requests.toLocaleString("en-US")}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {item.avg_ttft_ms}ms
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          {item.status === "active" && <Badge variant="success">在售</Badge>}
                          {item.status === "paused" && <Badge variant="secondary">商户暂停</Badge>}
                          {item.status === "banned" && (
                            <Badge variant="destructive">平台下架</Badge>
                          )}
                        </td>

                        <td className="px-5 py-3.5 text-right">
                          {item.status !== "banned" ? (
                            <Button
                              size="xs"
                              variant="destructive"
                              onClick={() => setBanListingTarget({ listing: item, ban: true })}
                            >
                              <BanIcon />
                              强制下架
                            </Button>
                          ) : (
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => setBanListingTarget({ listing: item, ban: false })}
                            >
                              <Undo2Icon />
                              解除下架
                            </Button>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: 上游渠道巡检 */}
      {tab === "channels" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", "全部渠道"],
                  ["active", "健康在线"],
                  ["unhealthy", "自动熔断"],
                  ["disabled", "已停用"],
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

            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <ShieldCheckIcon className="size-3.5 text-success" />
              上游密钥均以 AES-256-GCM 密文存储，管理后台仅展示脱敏前缀
            </span>
          </div>

          <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-muted-foreground">
                    <th className="px-5 py-3 font-medium">渠道名称 / 所属商户</th>
                    <th className="px-4 py-3 font-medium">协议 & 接口地址</th>
                    <th className="px-4 py-3 font-medium">脱敏密钥</th>
                    <th className="px-4 py-3 font-medium">RPM 上限</th>
                    <th className="px-4 py-3 font-medium">状态 / 异常详情</th>
                    <th className="px-4 py-3 font-medium">测速延迟</th>
                    <th className="px-5 py-3 text-right font-medium">探针操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredChannels.map((ch) => {
                    const merchant = merchantMap.get(ch.merchant_id)
                    return (
                      <tr key={ch.id} className="transition-colors hover:bg-muted/30">
                        <td className="px-5 py-3.5">
                          <div className="font-mono font-semibold text-foreground">{ch.name}</div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {merchant?.name ?? "未知商户"} ({merchant?.slug}/)
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <Badge variant="outline" className="font-mono uppercase">
                            {ch.protocol}
                          </Badge>
                          <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                            {ch.base_url}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 font-mono text-[11px] text-muted-foreground">
                          {ch.api_key_hint}
                        </td>

                        <td className="px-4 py-3.5 font-mono">
                          {ch.rpm_limit ? `${ch.rpm_limit.toLocaleString("en-US")}` : "不限"}
                        </td>

                        <td className="px-4 py-3.5">
                          {ch.status === "active" && (
                            <Badge variant="success">
                              <CheckCircle2Icon />
                              正常
                            </Badge>
                          )}
                          {ch.status === "unhealthy" && (
                            <div className="space-y-1">
                              <Badge variant="destructive">
                                <AlertTriangleIcon />
                                自动熔断
                              </Badge>
                              {ch.last_error && (
                                <div className="max-w-xs text-[11px] text-destructive">
                                  {ch.last_error}
                                </div>
                              )}
                            </div>
                          )}
                          {ch.status === "disabled" && <Badge variant="secondary">已停用</Badge>}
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
                          <div className="text-[11px] text-muted-foreground">
                            {ch.last_checked_at}
                          </div>
                        </td>

                        <td className="px-5 py-3.5 text-right">
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={ch.status === "disabled"}
                            onClick={() => {
                              probeChannel(ch.id)
                              toast.success(`渠道「${ch.name}」连通性探针检测正常`, "测速完成")
                            }}
                          >
                            <RefreshCwIcon />
                            立即测速
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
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
                    ? `审核通过 · ${feeModalTarget.merchant.name}`
                    : `调整平台抽成 · ${feeModalTarget.merchant.name}`}
                </DialogTitle>
                <DialogDescription>
                  {feeModalTarget.mode === "approve"
                    ? `通过后该商户即可使用前缀 ${feeModalTarget.merchant.slug}/ 配置上游渠道并上架模型报价。`
                    : "修改后对新产生的网关请求立即生效，已结算的历史账单不受影响。"}
                </DialogDescription>
              </div>

              <form onSubmit={handleFeeSubmit} className="mt-4 space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="fee-pct">平台抽成比例 (%)</Label>
                  <Input
                    id="fee-pct"
                    value={feePercentInput}
                    onChange={(e) => setFeePercentInput(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>平台默认标准抽成为 5.00% (500 bps)</span>
                    <span className="font-mono">
                      {previewFeeBps !== null ? `= ${previewFeeBps} bps` : "比例无效"}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {["3.00", "4.00", "5.00", "8.00"].map((preset) => (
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
                    取消
                  </Button>
                  <Button type="submit">
                    {feeModalTarget.mode === "approve" ? "确认通过入驻" : "保存抽成比例"}
                  </Button>
                </div>
              </form>
            </>
          )}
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
                <DialogTitle>驳回入驻申请 · {rejectTarget.name}</DialogTitle>
                <DialogDescription>
                  驳回原因将展示在商户申请页，商户修改资料后可重新提交审核。
                </DialogDescription>
              </div>

              <form onSubmit={handleRejectSubmit} className="mt-4 space-y-3.5">
                <div className="space-y-1.5">
                  <Label htmlFor="reject-reason">驳回原因 *</Label>
                  <textarea
                    id="reject-reason"
                    rows={3}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="请说明不通过的具体原因…"
                    className="w-full rounded-xl border border-input bg-background p-3 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] text-muted-foreground">常用驳回原因模板：</div>
                  <div className="space-y-1.5">
                    {REJECT_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setRejectReason(preset)}
                        className="block w-full rounded-lg border bg-muted/40 px-2.5 py-1.5 text-left text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button type="button" variant="outline" onClick={() => setRejectTarget(null)}>
                    取消
                  </Button>
                  <Button type="submit" variant="destructive">
                    确认驳回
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
            ? `确认封禁商户「${suspendTarget.merchant.name}」？`
            : `确认解除「${suspendTarget?.merchant.name}」封禁？`
        }
        description={
          suspendTarget?.suspend
            ? "封禁后该商户名下所有在售报价将立即从网关路由池强制下架，不再承接任何新请求；已入账收益钱包将被冻结提现。"
            : "解除封禁后商户账号恢复认证状态，但此前下架的报价需商户自行重新开启上架。"
        }
        confirmLabel={suspendTarget?.suspend ? "确认封禁" : "确认解封"}
        tone={suspendTarget?.suspend ? "destructive" : "default"}
        onConfirm={() => {
          if (!suspendTarget) return
          setMerchantSuspended(
            suspendTarget.merchant.id,
            suspendTarget.suspend,
            suspendTarget.suspend ? "管理员后台人工执行合规封禁" : undefined,
          )
          toast.success(
            suspendTarget.suspend
              ? `已封禁商户「${suspendTarget.merchant.name}」并下架其在售报价`
              : `已解除商户「${suspendTarget.merchant.name}」的封禁状态`,
            suspendTarget.suspend ? "商户已封禁" : "商户已恢复",
          )
        }}
      />

      {/* 强制下架/解除下架报价确认弹框 */}
      <ConfirmDialog
        open={Boolean(banListingTarget)}
        onOpenChange={(open) => {
          if (!open) setBanListingTarget(null)
        }}
        title={
          banListingTarget?.ban
            ? "确认强制下架该模型报价？"
            : "确认解除该模型报价的平台下架限制？"
        }
        description={
          banListingTarget?.ban
            ? `强制下架后，该商户的 ${banListingTarget.listing.base_model_id} 报价将标记为 banned 并立即移出网关选路池，商户无法自行恢复。`
            : "解除平台下架后，报价将回到「商户暂停」状态，由商户确认渠道正常后重新开启在售。"
        }
        confirmLabel={banListingTarget?.ban ? "强制下架" : "解除下架"}
        tone={banListingTarget?.ban ? "destructive" : "default"}
        onConfirm={() => {
          if (!banListingTarget) return
          setListingBanned(banListingTarget.listing.id, banListingTarget.ban)
          toast.success(
            banListingTarget.ban
              ? `已强制下架 ${banListingTarget.listing.base_model_id} 报价`
              : `已解除 ${banListingTarget.listing.base_model_id} 的下架限制`,
            banListingTarget.ban ? "报价已强制下架" : "已解除下架",
          )
        }}
      />
    </div>
  )
}
