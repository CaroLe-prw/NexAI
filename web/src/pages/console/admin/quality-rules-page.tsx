import {
  ArrowDownIcon,
  ArrowUpIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react"
import { useEffect, useMemo, useState, type FormEvent } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { listBaseModels, type BaseModel } from "@/lib/base-models"
import { listChannelTiers, type ChannelTier } from "@/lib/channel-tiers"
import { formatTimestampMinutes } from "@/lib/format"
import { localized, t } from "@/lib/i18n"
import {
  createQualityRule,
  DEFAULT_INTERVAL_SECS,
  deleteQualityRule,
  formatInterval,
  listQualityRules,
  MAX_INTERVAL_MINUTES,
  MIN_INTERVAL_MINUTES,
  QUALITY_KIND_META,
  REASONING_EFFORTS,
  updateQualityRule,
  type QualityKind,
  type QualityRule,
  type ReasoningEffort,
} from "@/lib/quality-rules"
import { useToast } from "@/providers/toast-context"

const DEFAULT_TIER = "__default__"
const NO_EFFORT = "__none__"
const KINDS: readonly QualityKind[] = ["pelican", "candy"]
const INTERVAL_PRESETS: readonly { minutes: number; label: string }[] = localized(() => [
  { minutes: 5, label: t("5 分钟") },
  { minutes: 30, label: t("30 分钟") },
  { minutes: 60, label: t("1 小时") },
  { minutes: 360, label: t("6 小时") },
  { minutes: 1440, label: t("24 小时") },
])

type FormState = {
  kind: QualityKind
  tierId: string
  modelIds: string[]
  fallbackAny: boolean
  effort: string
  enabled: boolean
  intervalMinutes: string
}

function emptyForm(kind: QualityKind): FormState {
  return {
    kind,
    tierId: DEFAULT_TIER,
    modelIds: [],
    fallbackAny: false,
    effort: NO_EFFORT,
    enabled: true,
    intervalMinutes: String(DEFAULT_INTERVAL_SECS / 60),
  }
}

function tierLabel(rule: Pick<QualityRule, "tier_id" | "tier_vendor" | "tier_name">): string {
  if (!rule.tier_id) return t("默认（所有分组）")
  return rule.tier_vendor ? `${rule.tier_vendor} · ${rule.tier_name}` : (rule.tier_name ?? rule.tier_id)
}

export function AdminQualityRulesPage() {
  const { toast } = useToast()
  const [rules, setRules] = useState<QualityRule[]>([])
  const [tiers, setTiers] = useState<ChannelTier[]>([])
  const [models, setModels] = useState<BaseModel[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<QualityRule | null>(null)
  const [form, setForm] = useState<FormState>(() => emptyForm("pelican"))
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<QualityRule | null>(null)
  const [pendingModel, setPendingModel] = useState<string>("")

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      listQualityRules(controller.signal),
      listChannelTiers(controller.signal),
      listBaseModels(controller.signal),
    ])
      .then(([ruleList, tierList, modelList]) => {
        setRules(ruleList.items)
        setTiers(tierList.items)
        setModels(modelList.items)
        setLoadError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setLoadError(errorMessage(error, t("加载质量检测设置失败，请稍后重试")))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [reloadToken])

  const modelMap = useMemo(() => new Map(models.map((m) => [m.id, m])), [models])
  const sortedModels = useMemo(
    () =>
      models.filter((model) => !model.image_prices_micros).sort(
        (a, b) =>
          Number(b.is_active) - Number(a.is_active) ||
          a.vendor.localeCompare(b.vendor) ||
          a.id.localeCompare(b.id),
      ),
    [models],
  )

  function reload() {
    setLoading(true)
    setLoadError(null)
    setReloadToken((t) => t + 1)
  }

  function openCreate(kind: QualityKind) {
    setEditing(null)
    setForm(emptyForm(kind))
    setPendingModel("")
    setFormOpen(true)
  }

  function openEdit(rule: QualityRule) {
    setEditing(rule)
    setForm({
      kind: rule.kind,
      tierId: rule.tier_id ?? DEFAULT_TIER,
      modelIds: rule.model_ids,
      fallbackAny: rule.fallback_any,
      effort: rule.reasoning_effort ?? NO_EFFORT,
      enabled: rule.enabled,
      intervalMinutes: String(Math.max(1, Math.round(rule.interval_secs / 60))),
    })
    setPendingModel("")
    setFormOpen(true)
  }

  function upsertRule(next: QualityRule) {
    setRules((prev) =>
      prev.some((r) => r.id === next.id)
        ? prev.map((r) => (r.id === next.id ? next : r))
        : [...prev, next],
    )
  }

  function addModel(id: string) {
    if (!id || form.modelIds.includes(id)) return
    setForm((f) => ({ ...f, modelIds: [...f.modelIds, id] }))
    setPendingModel("")
  }

  function moveModel(index: number, delta: number) {
    setForm((f) => {
      const next = [...f.modelIds]
      const target = index + delta
      if (target < 0 || target >= next.length) return f
      ;[next[index], next[target]] = [next[target], next[index]]
      return { ...f, modelIds: next }
    })
  }

  function removeModel(index: number) {
    setForm((f) => ({ ...f, modelIds: f.modelIds.filter((_, i) => i !== index) }))
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    if (form.modelIds.length === 0) {
      toast.error(t("请至少选择 1 个出题模型"), t("表单校验"))
      return
    }
    const minutes = Number(form.intervalMinutes)
    if (
      !Number.isInteger(minutes) ||
      minutes < MIN_INTERVAL_MINUTES ||
      minutes > MAX_INTERVAL_MINUTES
    ) {
      toast.error(
        t("检查间隔须为 {{MIN_INTERVAL_MINUTES}} ~ {{MAX_INTERVAL_MINUTES}} 之间的整数分钟", { MIN_INTERVAL_MINUTES, MAX_INTERVAL_MINUTES }),
        t("表单校验"),
      )
      return
    }
    const input = {
      kind: form.kind,
      tier_id: form.tierId === DEFAULT_TIER ? null : form.tierId,
      model_ids: form.modelIds,
      fallback_any: form.fallbackAny,
      reasoning_effort: form.effort === NO_EFFORT ? null : (form.effort as ReasoningEffort),
      enabled: form.enabled,
      interval_secs: minutes * 60,
    }
    setSaving(true)
    try {
      const saved = editing
        ? await updateQualityRule(editing.id, input)
        : await createQualityRule(input)
      upsertRule(saved)
      setFormOpen(false)
      toast.success(
        t("{{label}} · {{tierLabel}} 规则已保存", { label: QUALITY_KIND_META[saved.kind].label, tierLabel: tierLabel(saved) }),
        t("保存成功"),
      )
    } catch (error) {
      toast.error(errorMessage(error), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  async function handleToggle(rule: QualityRule, enabled: boolean) {
    setBusyId(rule.id)
    try {
      upsertRule(
        await updateQualityRule(rule.id, {
          kind: rule.kind,
          tier_id: rule.tier_id,
          model_ids: rule.model_ids,
          fallback_any: rule.fallback_any,
          reasoning_effort: rule.reasoning_effort,
          enabled,
          interval_secs: rule.interval_secs,
        }),
      )
      toast.success(enabled ? t("规则已启用") : t("规则已停用"), t("状态已更新"))
    } catch (error) {
      toast.error(errorMessage(error), t("操作失败"))
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(rule: QualityRule) {
    try {
      await deleteQualityRule(rule.id)
      setRules((prev) => prev.filter((r) => r.id !== rule.id))
      toast.success(t("已删除「{{tierLabel}}」的{{label}}规则", { tierLabel: tierLabel(rule), label: QUALITY_KIND_META[rule.kind].label }), t("删除成功"))
    } catch (error) {
      toast.error(errorMessage(error), t("删除失败"))
    }
  }

  const usedTiers = new Set(
    rules
      .filter((r) => r.kind === form.kind && r.id !== editing?.id)
      .map((r) => r.tier_id ?? DEFAULT_TIER),
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-foreground">{t("质量检测设置")}</h1>
          <p className="max-w-3xl text-xs text-muted-foreground">
            {t("monitor 每 5 分钟对每个渠道各出一次题。每个渠道先按所属分组（渠道类型）找规则，没有单独规则时用默认规则；再按模型列表顺序取第一个在该渠道在售的模型出题，前面的模型不在售时自动用后面的兜底。思考程度目前仅对 OpenAI 协议生效。")}
          </p>
        </div>
        <Button size="xs" variant="ghost" disabled={loading} onClick={reload}>
          <RefreshCwIcon className={loading ? "animate-spin" : undefined} />
          {t("刷新")}
        </Button>
      </div>

      {loadError && (
        <div className="rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive">
          {loadError}
        </div>
      )}

      {KINDS.map((kind) => {
        const kindRules = rules.filter((r) => r.kind === kind)
        return (
          <section key={kind} className="space-y-3 rounded-2xl border bg-card p-4 shadow-2xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-foreground">
                  {QUALITY_KIND_META[kind].label}
                </div>
                <p className="mt-0.5 max-w-3xl text-[12px] text-muted-foreground">
                  {QUALITY_KIND_META[kind].description}
                </p>
              </div>
              <Button size="sm" onClick={() => openCreate(kind)} disabled={loading}>
                <PlusIcon data-icon="inline-start" />
                {t("新增规则")}
              </Button>
            </div>

            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-muted-foreground">
                    <th className="px-4 py-2.5 font-medium">{t("适用分组")}</th>
                    <th className="px-4 py-2.5 font-medium">{t("出题模型（按优先级）")}</th>
                    <th className="px-4 py-2.5 font-medium">{t("都不在售时")}</th>
                    <th className="px-4 py-2.5 font-medium">{t("思考程度")}</th>
                    <th className="px-4 py-2.5 font-medium">{t("检查间隔")}</th>
                    <th className="px-4 py-2.5 font-medium">{t("启用")}</th>
                    <th className="px-4 py-2.5 font-medium">{t("更新时间")}</th>
                    <th className="px-4 py-2.5 text-right font-medium">{t("操作")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {kindRules.length === 0 && (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                        {loading ? (
                          <span className="inline-flex items-center gap-2">
                            <Loader2Icon className="size-4 animate-spin" />
                            {t("正在加载…")}
                          </span>
                        ) : (
                          t("还没有规则，该题型暂不检测。建议先新增一条「默认」规则。")
                        )}
                      </td>
                    </tr>
                  )}
                  {kindRules.map((rule) => (
                    <tr key={rule.id} className="transition-colors hover:bg-muted/30">
                      <td className="px-4 py-3">
                        {rule.tier_id ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                            {rule.tier_vendor && (
                              <ProviderIcon provider={rule.tier_vendor} className="size-3.5" />
                            )}
                            {tierLabel(rule)}
                          </span>
                        ) : (
                          <Badge variant="default">{t("默认（所有分组）")}</Badge>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1">
                          {rule.model_ids.map((id, index) => (
                            <span key={id} className="inline-flex items-center gap-1">
                              {index > 0 && <span className="text-muted-foreground">→</span>}
                              <Badge
                                variant={index === 0 ? "success" : "outline"}
                                className="font-mono text-[11px]"
                              >
                                {id}
                                {modelMap.get(id)?.is_active === false && t("（已停用）")}
                              </Badge>
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {rule.fallback_any ? t("任选一个在售模型") : t("跳过该渠道")}
                      </td>
                      <td className="px-4 py-3 font-mono">{rule.reasoning_effort ?? t("不指定")}</td>
                      <td className="px-4 py-3">
                        <div className="whitespace-nowrap text-foreground">
                          {formatInterval(rule.interval_secs)}
                        </div>
                        <div className="mt-0.5 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                          {rule.last_run_at_ms === null
                            ? t("未检查")
                            : t("上次 {{time}}", { time: formatTimestampMinutes(rule.last_run_at_ms) })}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Switch
                          checked={rule.enabled}
                          disabled={busyId === rule.id}
                          onCheckedChange={(checked) => void handleToggle(rule, checked)}
                          aria-label={t("切换启用")}
                        />
                      </td>
                      <td className="px-4 py-3 font-mono text-[12px] text-muted-foreground">
                        {formatTimestampMinutes(rule.updated_at_ms)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button size="xs" variant="outline" onClick={() => openEdit(rule)}>
                            <PencilIcon />
                            {t("编辑")}
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => setDeleteTarget(rule)}
                            aria-label={t("删除规则")}
                          >
                            <Trash2Icon className="text-muted-foreground" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )
      })}

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-lg">
          <div className="space-y-1 pr-6">
            <DialogTitle>
              {editing ? t("编辑") : t("新增")}
              {t("{{label}}规则", { label: QUALITY_KIND_META[form.kind].label })}
            </DialogTitle>
            <DialogDescription>
              {t("同一题型下每个分组只能有一条规则；没有单独规则的分组使用默认规则。")}
            </DialogDescription>
          </div>

          <form noValidate onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <Label>{t("适用分组")}</Label>
              <Select
                value={form.tierId}
                onValueChange={(next) => {
                  if (next) setForm((f) => ({ ...f, tierId: next }))
                }}
              >
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue>
                    {(val: string | null) => {
                      if (!val || val === DEFAULT_TIER) return t("默认（所有分组）")
                      const tier = tiers.find((t) => t.id === val)
                      return tier ? `${tier.vendor} · ${tier.name}` : val
                    }}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_TIER} disabled={usedTiers.has(DEFAULT_TIER)}>
                    {t("默认（所有分组）")}{usedTiers.has(DEFAULT_TIER) ? t(" · 已配置") : ""}
                  </SelectItem>
                  {tiers.map((tier) => (
                    <SelectItem key={tier.id} value={tier.id} disabled={usedTiers.has(tier.id)}>
                      {tier.vendor} · {tier.name}
                      {usedTiers.has(tier.id) ? t(" · 已配置") : ""}
                      {!tier.is_active ? t("（已停用）") : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>{t("出题模型（第一个为首选，其余按顺序兜底）")}</Label>
              <div className="space-y-1.5 rounded-xl border bg-muted/20 p-2">
                {form.modelIds.length === 0 && (
                  <div className="px-1 py-2 text-[12px] text-muted-foreground">
                    {t("还没有选择模型")}
                  </div>
                )}
                {form.modelIds.map((id, index) => {
                  const model = modelMap.get(id)
                  return (
                    <div
                      key={id}
                      className="flex items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-1.5"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Badge variant={index === 0 ? "success" : "outline"} className="text-[11px]">
                          {index === 0 ? t("首选") : t("兜底 {{index}}", { index })}
                        </Badge>
                        {model && <ProviderIcon provider={model.vendor} className="size-3.5" />}
                        <span className="truncate font-mono text-xs text-foreground">{id}</span>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          disabled={index === 0}
                          onClick={() => moveModel(index, -1)}
                          aria-label={t("上移")}
                        >
                          <ArrowUpIcon />
                        </Button>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          disabled={index === form.modelIds.length - 1}
                          onClick={() => moveModel(index, 1)}
                          aria-label={t("下移")}
                        >
                          <ArrowDownIcon />
                        </Button>
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          onClick={() => removeModel(index)}
                          aria-label={t("移除")}
                        >
                          <XIcon />
                        </Button>
                      </div>
                    </div>
                  )
                })}
                <Select
                  value={pendingModel}
                  onValueChange={(next) => {
                    if (next) addModel(next)
                  }}
                >
                  <SelectTrigger className="h-8 bg-card text-xs">
                    <SelectValue>{() => t("+ 添加模型")}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {sortedModels.map((model) => (
                      <SelectItem
                        key={model.id}
                        value={model.id}
                        disabled={form.modelIds.includes(model.id)}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <ProviderIcon provider={model.vendor} className="size-3.5 shrink-0" />
                          <span className="truncate font-mono">{model.id}</span>
                          {!model.is_active && (
                            <span className="text-[11px] text-muted-foreground">{t("已停用")}</span>
                          )}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>{t("思考程度")}</Label>
                <Select
                  value={form.effort}
                  onValueChange={(next) => {
                    if (next) setForm((f) => ({ ...f, effort: next }))
                  }}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue>
                      {(val: string | null) => (!val || val === NO_EFFORT ? t("不指定") : val)}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_EFFORT}>{t("不指定（使用上游默认）")}</SelectItem>
                    {REASONING_EFFORTS.map((effort) => (
                      <SelectItem key={effort} value={effort}>
                        {effort}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="quality-rule-interval">{t("检查间隔")}</Label>
                <div className="relative">
                  <Input
                    id="quality-rule-interval"
                    type="number"
                    inputMode="numeric"
                    min={MIN_INTERVAL_MINUTES}
                    max={MAX_INTERVAL_MINUTES}
                    step={1}
                    value={form.intervalMinutes}
                    onChange={(e) => setForm((f) => ({ ...f, intervalMinutes: e.target.value }))}
                    className="h-9 pr-12 text-xs"
                  />
                  <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
                    {t("分钟")}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] text-muted-foreground">{t("快捷选择")}</span>
              {INTERVAL_PRESETS.map((preset) => (
                <button
                  key={preset.minutes}
                  type="button"
                  onClick={() =>
                    setForm((f) => ({ ...f, intervalMinutes: String(preset.minutes) }))
                  }
                  className={
                    form.intervalMinutes === String(preset.minutes)
                      ? "rounded-lg border border-primary bg-primary/10 px-2 py-0.5 text-[12px] font-medium text-primary"
                      : "rounded-lg border bg-background px-2 py-0.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground"
                  }
                >
                  {preset.label}
                </button>
              ))}
              <span className="text-[12px] text-muted-foreground">
                {t("（{{MIN_INTERVAL_MINUTES}} ~ {{MAX_INTERVAL_MINUTES}} 分钟）", { MIN_INTERVAL_MINUTES, MAX_INTERVAL_MINUTES })}
              </span>
            </div>

            <label className="flex items-center gap-2 text-xs">
              <Switch
                checked={form.enabled}
                onCheckedChange={(checked) => setForm((f) => ({ ...f, enabled: checked }))}
                aria-label={t("启用")}
              />
              {t("启用")}
            </label>

            <label className="flex items-start gap-2 rounded-xl border bg-muted/20 p-3 text-xs">
              <Switch
                checked={form.fallbackAny}
                onCheckedChange={(checked) => setForm((f) => ({ ...f, fallbackAny: checked }))}
                aria-label={t("都不在售时任选在售模型")}
              />
              <span>
                <span className="font-medium text-foreground">{t("列表模型都不在售时，任选一个在售模型出题")}</span>
                <span className="mt-0.5 block text-[12px] text-muted-foreground">
                  {t("关闭时，该渠道本轮跳过此题型。")}
                </span>
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
                {t("取消")}
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2Icon className="animate-spin" />}
                {t("保存")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={t("确认删除「{{value}}」的规则？", { value: deleteTarget ? tierLabel(deleteTarget) : "" })}
        description={t("删除后该分组将改用默认规则；若删除的是默认规则，未单独配置的分组将不再检测此题型。")}
        confirmLabel={t("确认删除")}
        tone="destructive"
        onConfirm={() => {
          if (deleteTarget) void handleDelete(deleteTarget)
        }}
      />
    </div>
  )
}
