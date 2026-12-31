import { Loader2Icon, PencilIcon, PlusIcon, RefreshCwIcon, Trash2Icon } from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"

import { ProviderIcon } from "@/components/brand/provider-icon"
import { VendorSelect } from "@/components/brand/vendor-select"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import {
  createChannelTier,
  deleteChannelTier,
  listChannelTiers,
  setChannelTierActive,
  updateChannelTier,
  type ChannelTier,
} from "@/lib/channel-tiers"
import { formatTimestampMinutes } from "@/lib/format"
import { useToast } from "@/providers/toast-context"
import { t } from "@/lib/i18n"

type FormState = {
  vendor: string
  name: string
  description: string
  sortOrder: string
  isActive: boolean
  isImage: boolean
}

const EMPTY_FORM: FormState = {
  vendor: "",
  name: "",
  description: "",
  sortOrder: "0",
  isActive: true,
  isImage: false,
}

function sortTiers(list: ChannelTier[]): ChannelTier[] {
  return [...list].sort(
    (a, b) =>
      a.sort_order - b.sort_order ||
      a.vendor.localeCompare(b.vendor) ||
      a.id.localeCompare(b.id),
  )
}

export function ChannelTiersPanel({ search }: { search: string }) {
  const { toast } = useToast()
  const [tiers, setTiers] = useState<ChannelTier[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ChannelTier | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<ChannelTier | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    listChannelTiers(controller.signal)
      .then((result) => {
        setTiers(sortTiers(result.items))
        setLoadError(null)
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return
        setLoadError(errorMessage(error, t("渠道类型加载失败")))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [reloadToken])

  function reload() {
    setLoading(true)
    setReloadToken((n) => n + 1)
  }

  function replaceTier(saved: ChannelTier) {
    setTiers((prev) => sortTiers([saved, ...prev.filter((t) => t.id !== saved.id)]))
  }

  function openCreate() {
    setEditing(null)
    setForm(EMPTY_FORM)
    setFormOpen(true)
  }

  function openEdit(tier: ChannelTier) {
    setEditing(tier)
    setForm({
      vendor: tier.vendor,
      name: tier.name,
      description: tier.description ?? "",
      sortOrder: String(tier.sort_order),
      isActive: tier.is_active,
      isImage: tier.is_image ?? false,
    })
    setFormOpen(true)
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    const vendor = form.vendor.trim()
    const name = form.name.trim()
    const description = form.description.trim()
    const sortOrder = Number(form.sortOrder.trim() || "0")
    if (!vendor || vendor.length > 32) {
      toast.error(t("请选择或填写 1-32 字的模型厂商"), t("格式不正确"))
      return
    }
    if (!name || name.length > 32) {
      toast.error(t("标识需为 1-32 个字"), t("格式不正确"))
      return
    }
    if (description.length > 200) {
      toast.error(t("说明不能超过 200 字"), t("格式不正确"))
      return
    }
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 99_999) {
      toast.error(t("排序值需为 0-99999 的整数"), t("格式不正确"))
      return
    }
    const input = {
      vendor,
      name,
      description: description || null,
      sort_order: sortOrder,
      is_active: form.isActive,
      is_image: form.isImage,
    }
    setSaving(true)
    try {
      const saved = editing
        ? await updateChannelTier(editing.id, input)
        : await createChannelTier(input)
      replaceTier(saved)
      setFormOpen(false)
      toast.success(
        editing
          ? t("渠道类型「{{vendor}} · {{name}}」已更新", { vendor: saved.vendor, name: saved.name })
          : t("已新增渠道类型「{{vendor}} · {{name}}」", { vendor: saved.vendor, name: saved.name }),
        t("保存成功"),
      )
    } catch (error) {
      toast.error(errorMessage(error), t("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  async function handleToggleActive(tier: ChannelTier, active: boolean) {
    setBusyId(tier.id)
    try {
      replaceTier(await setChannelTierActive(tier.id, active))
      toast.success(
        active ? t("「{{name}}」已启用，商户可选择", { name: tier.name }) : t("「{{name}}」已停用，商户不能再选择", { name: tier.name }),
        t("状态已更新"),
      )
    } catch (error) {
      toast.error(errorMessage(error), t("操作失败"))
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(tier: ChannelTier) {
    try {
      await deleteChannelTier(tier.id)
      setTiers((prev) => prev.filter((t) => t.id !== tier.id))
      toast.success(t("已删除渠道类型「{{name}}」", { name: tier.name }), t("删除成功"))
    } catch (error) {
      toast.error(errorMessage(error), t("删除失败"))
    }
  }

  const q = search.trim().toLowerCase()
  const visible = q
    ? tiers.filter(
        (t) =>
          t.vendor.toLowerCase().includes(q) ||
          t.name.toLowerCase().includes(q) ||
          t.id.includes(q) ||
          (t.description ?? "").toLowerCase().includes(q),
      )
    : tiers

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-muted-foreground">
          {t("商户接入渠道时只能从这里启用的类型中选择，渠道按「商户前缀 - 类型」自动命名（同类型多条时为「商户前缀 - 类型-1」「商户前缀 - 类型-2」）；停用后已接入的渠道不受影响。")}
        </p>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="ghost" disabled={loading} onClick={reload}>
            <RefreshCwIcon className={loading ? "animate-spin" : undefined} />
            {t("刷新")}
          </Button>
          <Button size="sm" onClick={openCreate}>
            <PlusIcon data-icon="inline-start" />
            {t("新增渠道类型")}
          </Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b bg-muted/40 text-muted-foreground">
                <th className="px-5 py-3 font-medium">{t("模型厂商")}</th>
                <th className="px-4 py-3 font-medium">{t("标识")}</th>
                <th className="px-4 py-3 font-medium">{t("说明")}</th>
                <th className="px-4 py-3 font-medium">{t("排序")}</th>
                <th className="px-4 py-3 font-medium">{t("使用中渠道")}</th>
                <th className="px-4 py-3 font-medium">{t("启用")}</th>
                <th className="px-4 py-3 font-medium">{t("更新时间")}</th>
                <th className="px-5 py-3 text-right font-medium">{t("操作")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {visible.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-muted-foreground">
                    {loading ? (
                      <span className="inline-flex items-center gap-2">
                        <Loader2Icon className="size-4 animate-spin" />
                        {t("正在加载渠道类型…")}
                      </span>
                    ) : loadError ? (
                      <span className="text-destructive">{loadError}</span>
                    ) : tiers.length === 0 ? (
                      t("还没有渠道类型，点击右上角「新增渠道类型」添加，如 Team / Plus / Pro / Key")
                    ) : (
                      t("没有符合搜索条件的渠道类型")
                    )}
                  </td>
                </tr>
              )}
              {visible.map((tier) => (
                <tr key={tier.id} className="transition-colors hover:bg-muted/30">
                  <td className="px-5 py-3.5">
                    <div className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <ProviderIcon provider={tier.vendor} className="size-3.5 shrink-0" />
                      <span>{tier.vendor}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex items-center gap-1.5 font-semibold text-foreground">
                      {tier.name}
                      {tier.is_image && <Badge>{t("Image 分组")}</Badge>}
                    </div>
                    <div className="font-mono text-[12px] text-muted-foreground">{tier.id}</div>
                  </td>
                  <td className="max-w-72 px-4 py-3.5 text-muted-foreground">
                    {tier.description || "—"}
                  </td>
                  <td className="px-4 py-3.5 font-mono">{tier.sort_order}</td>
                  <td className="px-4 py-3.5 font-mono">
                    {tier.channel_count > 0 ? (
                      <Badge variant="outline">{t("{{channel_count}} 条", { channel_count: tier.channel_count })}</Badge>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </td>
                  <td className="px-4 py-3.5">
                    <Switch
                      checked={tier.is_active}
                      disabled={busyId === tier.id}
                      onCheckedChange={(checked) => void handleToggleActive(tier, checked)}
                      aria-label={t("切换 {{name}} 启用状态", { name: tier.name })}
                    />
                  </td>
                  <td className="px-4 py-3.5 font-mono text-[12px] text-muted-foreground">
                    {formatTimestampMinutes(tier.updated_at_ms)}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <div className="inline-flex items-center gap-1">
                      <Button size="xs" variant="outline" onClick={() => openEdit(tier)}>
                        <PencilIcon />
                        {t("编辑")}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={tier.channel_count > 0}
                        title={tier.channel_count > 0 ? t("已被渠道使用，只能停用") : undefined}
                        onClick={() => setDeleteTarget(tier)}
                        aria-label={t("删除 {{name}}", { name: tier.name })}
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
      </div>

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-md">
          <div className="space-y-1 pr-6">
            <DialogTitle>
              {editing ? t("编辑渠道类型 · {{vendor}} / {{name}}", { vendor: editing.vendor, name: editing.name }) : t("新增渠道类型")}
            </DialogTitle>
            <DialogDescription>
              {t("改厂商或标识会同步影响渠道显示名（单条为「S001 - Pro」，同类型多条为「S001 - Pro-1」）。模型广场的厂商顺序取该厂商下最小的排序值，越小越靠前。")}
            </DialogDescription>
          </div>

          <form noValidate onSubmit={handleSubmit} className="mt-4 space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tier-vendor">{t("模型厂商 *")}</Label>
                <VendorSelect
                  id="tier-vendor"
                  value={form.vendor}
                  onValueChange={(vendor) => setForm({ ...form, vendor })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tier-name">{t("标识 *")}</Label>
                <Input
                  id="tier-name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={t("如 Pro")}
                  className="h-9 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="tier-description">{t("说明（可选）")}</Label>
              <textarea
                id="tier-description"
                rows={2}
                maxLength={200}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder={t("如 ChatGPT Pro 订阅账号，单号限额较高")}
                className="w-full rounded-xl border border-input bg-background p-3 text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
              />
            </div>

            <div className="grid grid-cols-2 items-end gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="tier-sort">{t("排序（越小越靠前）")}</Label>
                <Input
                  id="tier-sort"
                  type="number"
                  min={0}
                  max={99_999}
                  value={form.sortOrder}
                  onChange={(e) => setForm({ ...form, sortOrder: e.target.value })}
                  className="h-9 font-mono text-xs"
                />
              </div>
              <label className="flex h-9 items-center gap-2 text-xs">
                <Switch
                  checked={form.isActive}
                  onCheckedChange={(checked) => setForm({ ...form, isActive: checked })}
                  aria-label={t("启用")}
                />
                {t("启用（商户可选择）")}
              </label>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border bg-muted/30 px-3 py-2.5 text-xs">
              <Switch
                checked={form.isImage}
                onCheckedChange={(checked) => setForm({ ...form, isImage: checked })}
                aria-label={t("Image 分组")}
              />
              <span className="space-y-0.5">
                <span className="block font-medium text-foreground">{t("Image 分组")}</span>
                <span className="block text-[12px] text-muted-foreground">
                  {t("只能上架生图模型，由商户直接填写每张价格；在模型广场单独成组，不计入所属厂商。")}
                </span>
              </span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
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
        title={t("确认删除渠道类型「{{value}}」？", { value: deleteTarget?.name ?? "" })}
        description={t("删除后商户将无法再选择该类型。仅未被任何渠道使用的类型可以删除。")}
        confirmLabel={t("确认删除")}
        tone="destructive"
        onConfirm={() => {
          if (deleteTarget) void handleDelete(deleteTarget)
        }}
      />
    </div>
  )
}
