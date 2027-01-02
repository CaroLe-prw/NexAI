import {
  KeyRoundIcon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Link, useSearchParams } from "react-router"

import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Input } from "@/components/ui/input"
import { Pagination } from "@/components/ui/pagination"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { TooltipProvider } from "@/components/ui/tooltip"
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
import { getMarket, type MarketMerchant, type MarketVendorOrder } from "@/lib/market"
import { usePagedRows } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

import { ApiEndpointsBar } from "./api-endpoints-bar"
import { ApiKeyFormDialog } from "./api-key-form-dialog"
import { ApiKeyRow } from "./api-key-row"
import { ApiKeySecretDialog } from "./api-key-secret-dialog"
import { CcSwitchDialog } from "./cc-switch-dialog"
import { KeyUsageDialog } from "./key-usage-dialog"
import {
  type ApiKeyDraft,
  type ApiKeyRecord,
  type ApiKeyStatus,
  type KeyRoutingMode,
  type SelectableModelOption,
} from "./api-keys-shared"

type StatusFilter = "all" | ApiKeyStatus
type PolicyFilter = "all" | "limited" | "whitelist"

const MIN_KEYS_FOR_FILTERS = 6

const STATUS_FILTER_LABEL: Record<StatusFilter, string> = localized(() => ({
  all: t("全部状态"),
  active: t("启用中"),
  disabled: t("已禁用"),
  revoked: t("已吊销"),
}))

const POLICY_FILTER_LABEL: Record<PolicyFilter, string> = localized(() => ({
  all: t("全部权限"),
  limited: t("已设月限额"),
  whitelist: t("限定白名单"),
}))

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

  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null)
  const [copyingKeyId, setCopyingKeyId] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(() => hasAutoOpenParams)
  const [initialDialogMode, setInitialDialogMode] = useState<KeyRoutingMode>(() =>
    paramMerchant ? "merchants" : "smart",
  )
  const [initialDialogMerchantId, setInitialDialogMerchantId] = useState<string | null>(
    () => paramMerchant,
  )
  const [editingKey, setEditingKey] = useState<ApiKeyRecord | null>(null)
  const [usingKey, setUsingKey] = useState<ApiKeyRecord | null>(null)
  const [importingKey, setImportingKey] = useState<ApiKeyRecord | null>(null)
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

  const monthlySpentMicros = keys.reduce((sum, key) => sum + key.monthly_spent_micros, 0)
  const monthlyRequests = keys.reduce((sum, key) => sum + key.monthly_requests, 0)
  const showFilters = keys.length >= MIN_KEYS_FOR_FILTERS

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
    setInitialDialogMode("smart")
    setInitialDialogMerchantId(null)
    setFormOpen(true)
  }

  function openEditDialog(key: ApiKeyRecord) {
    if (key.status === "revoked") return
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

  return (
    <TooltipProvider>
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{t("API 密钥")}</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              {keys.length === 0
                ? t("创建密钥后，就能在 Claude Code、Codex 等工具里调用模型。")
                : t("共 {{count}} 个密钥，本月消费 {{spent}}，调用 {{requests}} 次", {
                    count: keys.length,
                    spent: formatUsdFromMicros(monthlySpentMicros),
                    requests: monthlyRequests.toLocaleString("en-US"),
                  })}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={DOCS_PATH}
              className="px-1 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {t("使用文档")}
            </Link>
            <Button
              variant="outline"
              size="icon-sm"
              title={t("刷新")}
              aria-label={t("刷新")}
              onClick={handleReload}
              disabled={loading}
            >
              <RefreshCwIcon className={cn("size-3.5", loading && "animate-spin")} />
            </Button>
            <Button onClick={openCreateDialog}>
              <PlusIcon />
              {t("创建 API Key")}
            </Button>
          </div>
        </div>

        <ApiEndpointsBar />

        {showFilters && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1 sm:max-w-sm">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("搜索名称、密钥前缀或模型…")}
                className="h-9 pl-8 text-xs"
              />
            </div>
            <Select value={statusFilter} onValueChange={(next) => next && setStatusFilter(next)}>
              <SelectTrigger aria-label={t("按状态筛选")} className="h-9 w-auto min-w-28">
                <SelectValue>
                  {(value: StatusFilter | null) => STATUS_FILTER_LABEL[value ?? "all"]}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(STATUS_FILTER_LABEL) as StatusFilter[]).map((value) => (
                  <SelectItem key={value} value={value}>
                    {STATUS_FILTER_LABEL[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={policyFilter} onValueChange={(next) => next && setPolicyFilter(next)}>
              <SelectTrigger aria-label={t("按权限筛选")} className="h-9 w-auto min-w-28">
                <SelectValue>
                  {(value: PolicyFilter | null) => POLICY_FILTER_LABEL[value ?? "all"]}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(POLICY_FILTER_LABEL) as PolicyFilter[]).map((value) => (
                  <SelectItem key={value} value={value}>
                    {POLICY_FILTER_LABEL[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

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
          <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
            <div className="divide-y">
              {keyPages.items.map((item) => (
                <ApiKeyRow
                  key={item.id}
                  item={item}
                  nowMs={nowMs}
                  channels={merchantMap}
                  copying={copyingKeyId === item.id}
                  copied={copiedKeyId === item.id}
                  onCopy={() => void handleCopyKey(item)}
                  onToggle={(enabled) => void handleToggleStatus(item, enabled)}
                  onUse={() => setUsingKey(item)}
                  onImport={() => setImportingKey(item)}
                  onEdit={() => openEditDialog(item)}
                  onRevoke={() => setRevokingKey(item)}
                  onRemove={() => void handleRemoveRevoked(item)}
                />
              ))}
            </div>
            <Pagination list={keyPages} unit={t("个")} />
          </div>
        )}

        {/* 创建 / 编辑弹窗 */}
        <ApiKeyFormDialog
          open={formOpen}
          onOpenChange={handleFormOpenChange}
          editingKey={editingKey}
          initialMode={initialDialogMode}
          initialMerchantId={initialDialogMerchantId}
          models={models}
          channels={channels}
          vendorOrders={vendorOrders}
          onSubmit={handleSaveForm}
        />

        <KeyUsageDialog
          target={usingKey}
          channels={channels}
          onClose={() => setUsingKey(null)}
        />

        <CcSwitchDialog
          target={importingKey}
          channels={channels}
          onClose={() => setImportingKey(null)}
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
