import {
  ActivityIcon,
  BanIcon,
  CalendarClockIcon,
  CheckIcon,
  CoinsIcon,
  CopyIcon,
  GlobeIcon,
  KeyRoundIcon,
  Loader2Icon,
  NetworkIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldBanIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Link, useSearchParams } from "react-router"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/ui/pagination"
import { Switch } from "@/components/ui/switch"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { errorMessage } from "@/lib/api"
import {
  createApiKey,
  deleteApiKey,
  listApiKeys,
  listModelOptions,
  revealApiKey,
  revokeApiKey,
  setApiKeyStatus,
  updateApiKey,
} from "@/lib/api-keys"
import { formatUsdFromMicros } from "@/lib/format"
import { localized, t } from "@/lib/i18n"
import { DOCS_PATH } from "@/lib/docs-path"
import { getMarket, merchantCode, type MarketMerchant, type MarketVendorOrder } from "@/lib/market"
import { usePagedRows } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { ApiKeyFormDialog } from "./api-key-form-dialog"
import { ApiKeySecretDialog } from "./api-key-secret-dialog"
import {
  buildIntegrationSnippet,
  formatExpiryDate,
  formatRelativeTime,
  GATEWAY_BASE_URL,
  SMART_PRESETS,
  type ApiKeyDraft,
  type ApiKeyRecord,
  type ApiKeyStatus,
  type KeyRoutingMode,
  type SelectableModelOption,
  type SnippetProtocol,
} from "./api-keys-shared"

type StatusFilter = "all" | ApiKeyStatus
type PolicyFilter = "all" | "limited" | "whitelist"

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_VISIBLE_MODEL_CHIPS = 3

const STATUS_META: Record<
  ApiKeyStatus,
  { label: string; variant: "success" | "warning" | "destructive" }
> = localized(() => ({
  active: { label: t("启用中"), variant: "success" },
  disabled: { label: t("已禁用"), variant: "warning" },
  revoked: { label: t("已吊销"), variant: "destructive" },
}))

function getExpiryBadge(
  expiresAtMs: number | null,
  nowMs: number,
): { label: string; variant: "outline" | "warning" | "destructive" } | null {
  if (expiresAtMs === null) return null
  const remaining = expiresAtMs - nowMs
  if (remaining <= 0) {
    return { label: t("已过期"), variant: "destructive" }
  }
  const daysLeft = Math.ceil(remaining / DAY_MS)
  if (daysLeft <= 7) {
    return { label: t("{{daysLeft}} 天后过期", { daysLeft }), variant: "warning" }
  }
  return { label: t("有效期至 {{expiryDate}}", { expiryDate: formatExpiryDate(expiresAtMs) }), variant: "outline" }
}

export function ApiKeysPage() {
  const { toast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const paramMode = searchParams.get("mode")
  const paramMerchant = searchParams.get("merchant")
  const hasAutoOpenParams = paramMode === "smart" || Boolean(paramMerchant)

  const [keys, setKeys] = useState<ApiKeyRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [models, setModels] = useState<SelectableModelOption[]>([])
  const [channels, setChannels] = useState<MarketMerchant[]>([])
  const [vendorOrders, setVendorOrders] = useState<MarketVendorOrder[]>([])
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [policyFilter, setPolicyFilter] = useState<PolicyFilter>("all")

  const [guideOpen, setGuideOpen] = useState(false)
  const [guideProtocol, setGuideProtocol] = useState<SnippetProtocol>("curl")
  const [copiedBaseUrl, setCopiedBaseUrl] = useState(false)
  const [copiedGuideSnippet, setCopiedGuideSnippet] = useState(false)
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null)
  const [copyingKeyId, setCopyingKeyId] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(() => hasAutoOpenParams)
  const [initialDialogMode, setInitialDialogMode] = useState<KeyRoutingMode>(() =>
    paramMode === "smart" ? "smart" : "merchants",
  )
  const [initialDialogMerchantId, setInitialDialogMerchantId] = useState<string | null>(
    () => paramMerchant,
  )
  const [editingKey, setEditingKey] = useState<ApiKeyRecord | null>(null)
  const [expandLimits, setExpandLimits] = useState(false)
  const [revokingKey, setRevokingKey] = useState<ApiKeyRecord | null>(null)
  const [revealedSecret, setRevealedSecret] = useState<{
    name: string
    plaintext: string
  } | null>(null)

  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const controller = new AbortController()
    listApiKeys(controller.signal)
      .then((items) => {
        setKeys(items)
        setNowMs(Date.now())
        setLoadError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setLoadError(errorMessage(error, t("加载 API 密钥失败，请稍后重试")))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [reloadToken])

  useEffect(() => {
    const controller = new AbortController()
    listModelOptions(controller.signal)
      .then(setModels)
      .catch(() => {})
    getMarket("24h", controller.signal)
      .then((view) => {
        setChannels(view.merchants)
        setVendorOrders(view.vendor_orders)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  const merchantMap = useMemo(() => new Map(channels.map((m) => [m.id, m])), [channels])

  const selectableModels = models

  const modelMetaById = useMemo(() => {
    const map = new Map<string, SelectableModelOption>()
    for (const m of selectableModels) map.set(m.id, m)
    return map
  }, [selectableModels])

  const stats = useMemo(() => {
    const active = keys.filter((k) => k.status === "active").length
    const disabled = keys.filter((k) => k.status === "disabled").length
    const revoked = keys.filter((k) => k.status === "revoked").length
    const monthlySpentMicros = keys.reduce((sum, k) => sum + k.monthly_spent_micros, 0)
    const monthlyRequests = keys.reduce((sum, k) => sum + k.monthly_requests, 0)
    const limitedCount = keys.filter((k) => k.monthly_limit_micros !== null).length
    const whitelistedCount = keys.filter(
      (k) => k.allowed_models !== null && k.allowed_models.length > 0,
    ).length
    const restrictedCount = keys.filter(
      (k) =>
        k.monthly_limit_micros !== null ||
        (k.allowed_models !== null && k.allowed_models.length > 0),
    ).length
    const latestUsedMs = keys.reduce<number | null>((latest, k) => {
      if (k.last_used_at_ms === null) return latest
      return latest === null ? k.last_used_at_ms : Math.max(latest, k.last_used_at_ms)
    }, null)

    return {
      total: keys.length,
      active,
      disabled,
      revoked,
      monthlySpentMicros,
      monthlyRequests,
      limitedCount,
      whitelistedCount,
      restrictedCount,
      latestUsedText: formatRelativeTime(latestUsedMs),
    }
  }, [keys])

  const filteredKeys = useMemo(() => {
    const q = search.trim().toLowerCase()
    return keys.filter((k) => {
      if (statusFilter !== "all" && k.status !== statusFilter) return false
      if (policyFilter === "limited" && k.monthly_limit_micros === null) return false
      if (
        policyFilter === "whitelist" &&
        (!k.allowed_models || k.allowed_models.length === 0)
      ) {
        return false
      }
      if (!q) return true
      const matchName = k.name.toLowerCase().includes(q)
      const matchPrefix = k.key_prefix.toLowerCase().includes(q)
      const matchModel = (k.allowed_models ?? []).some((m) => m.toLowerCase().includes(q))
      return matchName || matchPrefix || matchModel
    })
  }, [keys, search, statusFilter, policyFilter])
  const keyPages = usePagedRows(
    filteredKeys,
    JSON.stringify([search.trim(), statusFilter, policyFilter]),
  )

  function openCreateDialog() {
    setEditingKey(null)
    setExpandLimits(false)
    setInitialDialogMode("merchants")
    setInitialDialogMerchantId(null)
    setFormOpen(true)
  }

  function openEditDialog(key: ApiKeyRecord, expandLimits = false) {
    if (key.status === "revoked") return
    setExpandLimits(expandLimits)
    setEditingKey(key)
    setFormOpen(true)
  }

  function handleFormOpenChange(open: boolean) {
    setFormOpen(open)
    if (!open && hasAutoOpenParams) {
      setSearchParams({}, { replace: true })
    }
  }

  function replaceKey(next: ApiKeyRecord) {
    setKeys((prev) => prev.map((item) => (item.id === next.id ? next : item)))
  }

  async function handleSaveForm(draft: ApiKeyDraft) {
    try {
      if (editingKey) {
        replaceKey(await updateApiKey(editingKey.id, draft))
        handleFormOpenChange(false)
        toast.success(t("已更新「{{name}}」配置", { name: draft.name }), t("保存成功"))
        return
      }
      const { key, plaintext } = await createApiKey(draft)
      setKeys((prev) => [key, ...prev])
      setNowMs(Date.now())
      handleFormOpenChange(false)
      setRevealedSecret({ name: key.name, plaintext })
    } catch (error) {
      toast.error(errorMessage(error), editingKey ? t("保存失败") : t("创建失败"))
    }
  }

  async function handleToggleStatus(key: ApiKeyRecord, enabled: boolean) {
    if (key.status === "revoked") return
    const nextStatus: ApiKeyStatus = enabled ? "active" : "disabled"
    try {
      replaceKey(await setApiKeyStatus(key.id, nextStatus))
      toast.success(enabled ? t("已启用「{{name}}」", { name: key.name }) : t("已禁用「{{name}}」", { name: key.name }))
    } catch (error) {
      toast.error(errorMessage(error), t("操作失败"))
    }
  }

  async function handleConfirmRevoke() {
    if (!revokingKey) return
    const target = revokingKey
    setRevokingKey(null)
    try {
      replaceKey(await revokeApiKey(target.id))
      toast.success(t("已永久吊销「{{name}}」", { name: target.name }))
    } catch (error) {
      toast.error(errorMessage(error), t("吊销失败"))
    }
  }

  async function handleRemoveRevoked(key: ApiKeyRecord) {
    if (key.status !== "revoked") return
    try {
      await deleteApiKey(key.id)
      setKeys((prev) => prev.filter((item) => item.id !== key.id))
      toast.success(t("已删除已吊销的密钥「{{name}}」", { name: key.name }))
    } catch (error) {
      toast.error(errorMessage(error), t("删除失败"))
    }
  }

  async function handleCopyText(text: string, onDone: () => void, successMsg: string) {
    try {
      await navigator.clipboard.writeText(text)
      onDone()
      toast.success(successMsg)
    } catch {
      toast.error(t("复制失败，请手动复制"))
    }
  }

  async function handleCopyKey(key: ApiKeyRecord) {
    setCopyingKeyId(key.id)
    const pending = revealApiKey(key.id)
    try {
      if (typeof ClipboardItem === "undefined") {
        await navigator.clipboard.writeText(await pending)
      } else {
        const blob = pending.then((text) => new Blob([text], { type: "text/plain" }))
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })])
      }
      setCopiedKeyId(key.id)
      window.setTimeout(() => setCopiedKeyId((prev) => (prev === key.id ? null : prev)), 1600)
      toast.success(t("「{{name}}」的完整密钥已复制", { name: key.name }))
    } catch {
      const reason = await pending.then(
        () => t("浏览器拒绝写入剪贴板，请检查权限后重试"),
        (error: unknown) => errorMessage(error),
      )
      toast.error(reason, t("复制失败"))
    } finally {
      setCopyingKeyId(null)
    }
  }

  function handleReload() {
    setLoading(true)
    setLoadError(null)
    setReloadToken((t) => t + 1)
  }

  const guideModel = channels
    .flatMap((channel) => channel.listings)
    .find((l) => l.protocol === "openai" && !l.is_image && l.available)?.base_model_id
  const guideSnippet = buildIntegrationSnippet(guideProtocol, "sk-YOUR_API_KEY", guideModel)

  return (
    <TooltipProvider>
      <div className="space-y-6">
        {/* 页头 */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight">{t("API 密钥管理")}</h1>
              <Badge variant="outline" className="font-mono">
                sk-*
              </Badge>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("创建并管理网关调用密钥，支持按 Key 设置月度消费限额、模型白名单与有效期；完整密钥加密保存，可随时复制。")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={DOCS_PATH}
              className="text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {t("使用文档")}
            </Link>
            <Button variant="outline" onClick={() => setGuideOpen((v) => !v)}>
              <TerminalIcon />
              {guideOpen ? t("收起接入指南") : t("快速接入指南")}
            </Button>
            <Button onClick={openCreateDialog}>
              <PlusIcon />
              {t("创建 API Key")}
            </Button>
          </div>
        </div>

        {/* 快速接入指南（可展开） */}
        {guideOpen && (
          <div className="space-y-3 rounded-2xl border bg-card p-4 shadow-2xs sm:p-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-foreground">{t("统一网关 Base URL")}</span>
                <div className="inline-flex items-center gap-1.5 rounded-lg border bg-muted/40 px-2.5 py-1 font-mono text-xs text-foreground">
                  <span>{GATEWAY_BASE_URL}</span>
                  <button
                    type="button"
                    aria-label={t("复制网关地址")}
                    onClick={() =>
                      void handleCopyText(
                        GATEWAY_BASE_URL,
                        () => {
                          setCopiedBaseUrl(true)
                          window.setTimeout(() => setCopiedBaseUrl(false), 1800)
                        },
                        t("网关地址已复制"),
                      )
                    }
                    className="rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {copiedBaseUrl ? (
                      <CheckIcon className="size-3.5 text-success" />
                    ) : (
                      <CopyIcon className="size-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1">
                {(
                  [
                    ["curl", "cURL"],
                    ["openai", "OpenAI Python"],
                    ["anthropic", "Claude Code"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setGuideProtocol(key)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                      guideProtocol === key
                        ? "border-primary bg-primary/10 text-primary"
                        : "bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <pre className="overflow-x-auto rounded-xl border bg-muted/35 p-3.5 font-mono text-xs leading-relaxed text-foreground">
                <code>{guideSnippet}</code>
              </pre>
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="absolute top-2.5 right-2.5 bg-card"
                onClick={() =>
                  void handleCopyText(
                    guideSnippet,
                    () => {
                      setCopiedGuideSnippet(true)
                      window.setTimeout(() => setCopiedGuideSnippet(false), 1800)
                    },
                    t("接入代码示例已复制"),
                  )
                }
              >
                {copiedGuideSnippet ? <CheckIcon /> : <CopyIcon />}
                {copiedGuideSnippet ? t("已复制") : t("复制代码")}
              </Button>
            </div>
          </div>
        )}

        {/* 顶部概览卡片 */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl border bg-card p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t("API 密钥总数")}</span>
              <KeyRoundIcon className="size-3.5" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tracking-tight">{stats.total}</div>
            <div className="mt-0.5 text-[12px] text-muted-foreground">
              {t("启用 {{active}} · 禁用 {{disabled}} · 吊销 {{revoked}}", { active: stats.active, disabled: stats.disabled, revoked: stats.revoked })}
            </div>
          </div>

          <div className="rounded-2xl border bg-card p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t("本月累计消耗")}</span>
              <CoinsIcon className="size-3.5" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tracking-tight">
              {formatUsdFromMicros(stats.monthlySpentMicros)}
            </div>
            <div className="mt-0.5 text-[12px] text-muted-foreground">
              {t("按单 Key 统计月度支出（微美元精度）")}
            </div>
          </div>

          <div className="rounded-2xl border bg-card p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t("本月请求次数")}</span>
              <ActivityIcon className="size-3.5" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tracking-tight">
              {stats.monthlyRequests.toLocaleString("en-US")}
            </div>
            <div className="mt-0.5 text-[12px] text-muted-foreground">
              {t("最近一次调用：{{latestUsedText}}", { latestUsedText: stats.latestUsedText })}
            </div>
          </div>

          <div className="rounded-2xl border bg-card p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t("限额与白名单保护")}</span>
              <ShieldCheckIcon className="size-3.5" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold tracking-tight">
              {stats.restrictedCount}
            </div>
            <div className="mt-0.5 text-[12px] text-muted-foreground">
              {t("{{limitedCount}} 个设月上限 · {{whitelistedCount}} 个设模型白名单", { limitedCount: stats.limitedCount, whitelistedCount: stats.whitelistedCount })}
            </div>
          </div>
        </div>

        {/* 搜索与筛选 */}
        <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1 lg:max-w-sm">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("搜索 Key 名称、前缀 sk-... 或白名单模型...")}
              className="h-9 pl-8 text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ["all", t("全部状态")],
                  ["active", t("启用中")],
                  ["disabled", t("已禁用")],
                  ["revoked", t("已吊销")],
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

            <span className="hidden h-4 w-px bg-border sm:inline-block" />

            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ["all", t("全部权限")],
                  ["limited", t("已设月限额")],
                  ["whitelist", t("限定白名单")],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPolicyFilter(key)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                    policyFilter === key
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

        {loadError && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
            <span>{loadError}</span>
            <Button size="xs" variant="outline" onClick={handleReload}>
              {t("重新加载")}
            </Button>
          </div>
        )}

        {/* API Key 列表 */}
        {loading && keys.length === 0 ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border bg-card p-10 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
            {t("正在加载 API 密钥…")}
          </div>
        ) : filteredKeys.length === 0 ? (
          <div className="rounded-2xl border border-dashed bg-card p-10 text-center">
            <KeyRoundIcon className="mx-auto size-7 text-muted-foreground/60" />
            <div className="mt-3 text-sm font-semibold">
              {keys.length === 0 ? t("还没有创建任何 API Key") : t("没有匹配当前筛选条件的密钥")}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {keys.length === 0
                ? t("点击右上方「创建 API Key」，即可生成 sk- 前缀网关调用密钥。")
                : t("尝试清空搜索关键词或切换状态/权限筛选。")}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {keys.length === 0 ? (
                <Button onClick={openCreateDialog}>
                  <PlusIcon />
                  {t("创建第一个 API Key")}
                </Button>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearch("")
                    setStatusFilter("all")
                    setPolicyFilter("all")
                  }}
                >
                  {t("清空筛选条件")}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {keyPages.items.map((item) => {
              const statusMeta = STATUS_META[item.status]
              const expiryBadge = getExpiryBadge(item.expires_at_ms, nowMs)
              const isRevoked = item.status === "revoked"
              const isExpired = item.expires_at_ms !== null && item.expires_at_ms <= nowMs

              const limitMicros = item.monthly_limit_micros
              const usagePct =
                limitMicros !== null && limitMicros > 0
                  ? Math.min(100, (item.monthly_spent_micros / limitMicros) * 100)
                  : null
              const isOverLimit = limitMicros !== null && item.monthly_spent_micros >= limitMicros
              const isNearLimit = usagePct !== null && usagePct >= 80 && !isOverLimit

              const whitelist = item.allowed_models ?? []
              const visibleModels = whitelist.slice(0, MAX_VISIBLE_MODEL_CHIPS)
              const overflowModels = whitelist.slice(MAX_VISIBLE_MODEL_CHIPS)

              return (
                <div
                  key={item.id}
                  className={cn(
                    "rounded-2xl border bg-card p-4 shadow-2xs transition-colors sm:p-5",
                    isRevoked && "bg-muted/20 opacity-80",
                  )}
                >
                  {/* 顶部标题行 + 右侧操作 */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "flex size-7 shrink-0 items-center justify-center rounded-lg border",
                            item.status === "active"
                              ? "border-primary/25 bg-primary/10 text-primary"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          <KeyRoundIcon className="size-3.5" />
                        </span>

                        <span className="text-sm font-bold text-foreground">{item.name}</span>

                        <Tooltip>
                          <TooltipTrigger
                            render={
                              item.can_reveal ? (
                                <button
                                  type="button"
                                  aria-label={t("复制「{{name}}」的完整密钥", { name: item.name })}
                                  disabled={copyingKeyId === item.id}
                                  onClick={() => void handleCopyKey(item)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border bg-muted/60 px-2 py-0.5 font-mono text-[12px] text-muted-foreground transition-colors hover:border-border hover:text-foreground"
                                >
                                  <span>{item.key_prefix}••••</span>
                                  {copyingKeyId === item.id ? (
                                    <Loader2Icon className="size-3 animate-spin" />
                                  ) : copiedKeyId === item.id ? (
                                    <CheckIcon className="size-3 text-success" />
                                  ) : (
                                    <CopyIcon className="size-3" />
                                  )}
                                </button>
                              ) : (
                                <span className="inline-flex items-center rounded-md border bg-muted/60 px-2 py-0.5 font-mono text-[12px] text-muted-foreground">
                                  {item.key_prefix}••••
                                </span>
                              )
                            }
                          />
                          <TooltipContent>
                            {item.can_reveal
                              ? t("点击复制完整密钥")
                              : item.status === "revoked"
                                ? t("密钥已吊销，无法复制")
                                : t("该密钥创建时未保存完整内容，无法复制，请新建密钥替换")}
                          </TooltipContent>
                        </Tooltip>

                        <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>

                        {expiryBadge && (
                          <Badge variant={expiryBadge.variant}>
                            <CalendarClockIcon />
                            {expiryBadge.label}
                          </Badge>
                        )}

                        {item.ip_whitelist.length > 0 && (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Badge variant="success" className="cursor-default">
                                  <ShieldCheckIcon />
                                  {t("IP 白名单 {{count}}", { count: item.ip_whitelist.length })}
                                </Badge>
                              }
                            />
                            <TooltipContent className="max-w-xs">
                              <div className="space-y-1">
                                <div className="font-semibold">{t("仅允许以下 IP / 网段调用")}</div>
                                <div className="flex flex-wrap gap-1">
                                  {item.ip_whitelist.map((rule) => (
                                    <code
                                      key={rule}
                                      className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]"
                                    >
                                      {rule}
                                    </code>
                                  ))}
                                </div>
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        )}

                        {item.ip_blacklist.length > 0 && (
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <Badge variant="destructive" className="cursor-default">
                                  <ShieldBanIcon />
                                  {t("IP 黑名单 {{count}}", { count: item.ip_blacklist.length })}
                                </Badge>
                              }
                            />
                            <TooltipContent className="max-w-xs">
                              <div className="space-y-1">
                                <div className="font-semibold">{t("禁止以下 IP / 网段调用")}</div>
                                <div className="flex flex-wrap gap-1">
                                  {item.ip_blacklist.map((rule) => (
                                    <code
                                      key={rule}
                                      className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]"
                                    >
                                      {rule}
                                    </code>
                                  ))}
                                </div>
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {!isRevoked ? (
                        <>
                          <div className="flex items-center gap-2 rounded-lg border bg-background px-2.5 py-1">
                            <span className="text-[12px] text-muted-foreground">
                              {item.status === "active" ? t("已启用") : t("已暂停")}
                            </span>
                            <Switch
                              checked={item.status === "active"}
                              disabled={isExpired}
                              aria-label={t("切换 {{name}} 启用状态", { name: item.name })}
                              onCheckedChange={(checked) => handleToggleStatus(item, checked)}
                            />
                          </div>

                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() => openEditDialog(item)}
                          >
                            <PencilIcon />
                            {t("编辑")}
                          </Button>

                          <Button
                            size="xs"
                            variant="outline"
                            className="text-destructive hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setRevokingKey(item)}
                          >
                            <BanIcon />
                            {t("吊销")}
                          </Button>
                        </>
                      ) : (
                        <>
                          <span className="text-[12px] text-muted-foreground">
                            {t("已吊销 · 不可恢复")}
                          </span>
                          <Button
                            size="xs"
                            variant="ghost"
                            className="text-muted-foreground hover:text-destructive"
                            onClick={() => handleRemoveRevoked(item)}
                          >
                            <Trash2Icon />
                            {t("移除")}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* 四列配置与用量详情 */}
                  <div className="mt-4 grid grid-cols-1 gap-3 border-t pt-3.5 md:grid-cols-2 xl:grid-cols-4">
                    {/* 路由策略与绑定商户 */}
                    <div className="space-y-1.5 rounded-xl border bg-background/70 px-3 py-2.5">
                      <div className="flex items-center justify-between text-[12px] text-muted-foreground">
                        <span>{t("路由策略")}</span>
                        <Badge variant="outline" className="text-[11px]">
                          {item.routing.mode === "smart" ? t("智能路由") : t("商户广场")}
                        </Badge>
                      </div>

                      {item.routing.mode === "smart" ? (
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                            <SparklesIcon className="size-3.5 shrink-0 text-primary" />
                            <span>
                              {item.routing.smart.preset === "custom"
                                ? t("自定义条件区间")
                                : SMART_PRESETS[item.routing.smart.preset].label}
                            </span>
                          </div>
                          <div className="font-mono text-[12px] text-muted-foreground">
                            {t("{{range}} · 成功率≥{{value3}}%", { range: item.routing.smart.max_multiplier === null ? `≥${item.routing.smart.min_multiplier ?? 0}x` : `${item.routing.smart.min_multiplier ?? 0}x~${item.routing.smart.max_multiplier}x`, value3: item.routing.smart.min_success_rate_pct ?? 0 })}
                            {item.routing.merchants.auto_fallback ? t(" · 开启兜底") : ""}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                            <NetworkIcon className="size-3.5 shrink-0 text-primary" />
                            <span className="truncate">
                              {item.routing.merchants.bindings.length > 0
                                ? item.routing.merchants.bindings
                                    .map((b) => {
                                      const channel = merchantMap.get(b.channel_id)
                                      const name = channel
                                        ? `${merchantCode(channel)} · ${channel.channel_label}`
                                        : t("线路暂不可用")
                                      return item.routing.merchants.dispatch_strategy === "load_balance"
                                        ? t("{{name}} (权重 {{weight}})", { name, weight: b.weight })
                                        : name
                                    })
                                    .join(
                                      item.routing.merchants.dispatch_strategy === "load_balance"
                                        ? " · "
                                        : " → ",
                                    )
                                : t("仅自动兜底")}
                            </span>
                          </div>
                          <div className="text-[12px] text-muted-foreground">
                            {item.routing.merchants.dispatch_strategy === "session_first"
                              ? t("会话优先")
                              : t("负载均衡")}
                            {item.routing.merchants.auto_fallback
                              ? item.routing.merchants.fallback_min_multiplier !== null
                                ? t(" · 开启兜底 (≥{{fallback_min_multiplier}}x)", { fallback_min_multiplier: item.routing.merchants.fallback_min_multiplier })
                                : t(" · 开启兜底")
                              : ""}
                          </div>
                        </div>
                      )}
                    </div>
                    {/* 月度限额与用量 */}
                    <div className="space-y-1.5 rounded-xl border bg-background/70 px-3 py-2.5">
                      <div className="flex items-center justify-between text-[12px] text-muted-foreground">
                        <span>{t("本月消费 / 月度上限")}</span>
                        <span className="flex items-center gap-2">
                          {usagePct !== null && (
                            <span
                              className={cn(
                                "font-mono font-medium",
                                isOverLimit
                                  ? "text-destructive"
                                  : isNearLimit
                                    ? "text-warning"
                                    : "text-foreground",
                              )}
                            >
                              {usagePct.toFixed(0)}%
                            </span>
                          )}
                          {!isRevoked && (
                            <button
                              type="button"
                              onClick={() => openEditDialog(item, true)}
                              className="font-sans font-medium text-primary hover:underline"
                            >
                              {t("修改")}
                            </button>
                          )}
                        </span>
                      </div>

                      <div className="flex items-baseline justify-between gap-2 font-mono text-xs">
                        <span className="font-semibold text-foreground">
                          {formatUsdFromMicros(item.monthly_spent_micros)}
                        </span>
                        <span className="text-muted-foreground">
                          /{" "}
                          {limitMicros !== null
                            ? formatUsdFromMicros(limitMicros)
                            : t("不限额度")}
                        </span>
                      </div>

                      {usagePct !== null ? (
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all",
                              isOverLimit
                                ? "bg-destructive"
                                : isNearLimit
                                  ? "bg-warning"
                                  : "bg-primary",
                            )}
                            style={{ width: `${usagePct}%` }}
                          />
                        </div>
                      ) : (
                        <div className="text-[12px] text-muted-foreground">
                          {t("仅受消费钱包可用余额约束")}
                        </div>
                      )}
                    </div>

                    {/* 模型白名单 */}
                    <div className="space-y-1.5 rounded-xl border bg-background/70 px-3 py-2.5">
                      <div className="flex items-center justify-between text-[12px] text-muted-foreground">
                        <span>{t("允许调用的模型")}</span>
                        <span className="flex items-center gap-2 font-mono">
                          {whitelist.length === 0 ? t("全部") : t("{{count}} 个", { count: whitelist.length })}
                          {!isRevoked && (
                            <button
                              type="button"
                              onClick={() => openEditDialog(item, true)}
                              className="font-sans font-medium text-primary hover:underline"
                            >
                              {t("修改")}
                            </button>
                          )}
                        </span>
                      </div>

                      {whitelist.length === 0 ? (
                        <div className="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-foreground">
                          <GlobeIcon className="size-3.5 text-primary" />
                          <span>{t("全部开放模型（不限制）")}</span>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1">
                          {visibleModels.map((modelId) => {
                            const meta = modelMetaById.get(modelId)
                            return (
                              <span
                                key={modelId}
                                className="inline-flex max-w-full items-center gap-1 rounded-md border bg-card px-1.5 py-0.5 font-mono text-[12px] text-foreground"
                              >
                                <ProviderIcon
                                  provider={meta?.vendor ?? modelId}
                                  className="size-3 shrink-0"
                                />
                                <span className="truncate">{modelId}</span>
                              </span>
                            )
                          })}
                          {overflowModels.length > 0 && (
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <span className="inline-flex cursor-default items-center rounded-md border bg-muted px-1.5 py-0.5 font-mono text-[12px] text-muted-foreground">
                                    +{overflowModels.length}
                                  </span>
                                }
                              />
                              <TooltipContent className="max-w-xs">
                                <div className="space-y-1">
                                  <div className="font-semibold">{t("其余白名单模型")}</div>
                                  <div className="flex flex-wrap gap-1">
                                    {overflowModels.map((id) => (
                                      <code
                                        key={id}
                                        className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]"
                                      >
                                        {id}
                                      </code>
                                    ))}
                                  </div>
                                </div>
                              </TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                      )}
                    </div>

                    {/* 调用与生命周期 */}
                    <div className="space-y-1.5 rounded-xl border bg-background/70 px-3 py-2.5">
                      <div className="text-[12px] text-muted-foreground">{t("调用活跃度与时间")}</div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-semibold text-foreground">
                          {t("{{total}} 次调用", { total: item.monthly_requests.toLocaleString("en-US") })}
                        </span>
                        <span className="text-[12px] text-muted-foreground">
                          {t("最后使用：{{relativeTime}}", { relativeTime: formatRelativeTime(item.last_used_at_ms, nowMs) })}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted-foreground">
                        <span>{t("创建于 {{expiryDate}}", { expiryDate: formatExpiryDate(item.created_at_ms) })}</span>
                        <span>
                          {item.expires_at_ms !== null
                            ? t("到期 {{expiryDate}}", { expiryDate: formatExpiryDate(item.expires_at_ms) })
                            : t("永不过期")}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
            <Pagination
              list={keyPages}
              unit={t("个")}
              className="rounded-2xl border bg-card shadow-2xs"
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card/60 px-4 py-2.5 text-[12px] text-muted-foreground">
          <span>
            {t("完整密钥加密保存，点击密钥即可复制，请勿泄露给他人；本月花费与请求数来自网关调用日志。")}
          </span>
          <Button size="xs" variant="ghost" onClick={handleReload} disabled={loading}>
            <RefreshCwIcon className={cn(loading && "animate-spin")} />
            {t("刷新")}
          </Button>
        </div>

        {/* 创建 / 编辑弹窗 */}
        <ApiKeyFormDialog
          open={formOpen}
          onOpenChange={handleFormOpenChange}
          editingKey={editingKey}
          expandLimits={expandLimits}
          initialMode={initialDialogMode}
          initialMerchantId={initialDialogMerchantId}
          models={selectableModels}
          channels={channels}
          vendorOrders={vendorOrders}
          onSubmit={handleSaveForm}
        />

        {/* 创建成功后的明文展示弹窗 */}
        {revealedSecret && (
          <ApiKeySecretDialog
            key={revealedSecret.plaintext}
            open={true}
            onOpenChange={(open) => {
              if (!open) setRevealedSecret(null)
            }}
            keyName={revealedSecret.name}
            plaintextKey={revealedSecret.plaintext}
          />
        )}

        {/* 吊销二次确认弹窗 */}
        <ConfirmDialog
          open={revokingKey !== null}
          onOpenChange={(open) => {
            if (!open) setRevokingKey(null)
          }}
          title={t("永久吊销 API Key？")}
          description={
            revokingKey
              ? t("吊销「{{name}}」（{{key_prefix}}••••）后，该密钥将立即失效且不可恢复。任何仍在使用此密钥的应用请求都会被网关拒绝。", { name: revokingKey.name, key_prefix: revokingKey.key_prefix })
              : ""
          }
          confirmLabel={t("确认永久吊销")}
          tone="destructive"
          onConfirm={handleConfirmRevoke}
        />
      </div>
    </TooltipProvider>
  )
}
