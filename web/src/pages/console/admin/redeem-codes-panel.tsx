import {
  BanIcon,
  CopyIcon,
  DownloadIcon,
  Loader2Icon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react"
import { useCallback, useEffect, useState, type FormEvent } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { DateSelect } from "@/components/ui/date-select"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Pagination } from "@/components/ui/pagination"
import { Switch } from "@/components/ui/switch"
import { errorMessage } from "@/lib/api"
import { formatTimestampMinutes, formatUsdFromMicros, usdInputToMicros } from "@/lib/format"
import { t } from "@/lib/i18n"
import {
  createRedeemCodes,
  downloadRedeemCodes,
  listRedeemCodes,
  MAX_REDEEM_AMOUNT_MICROS,
  MAX_REDEEM_BATCH,
  MAX_REDEEM_MEMO_CHARS,
  REDEEM_STATUS_META,
  revealRedeemBatch,
  revealRedeemCode,
  voidRedeemCode,
  type PlainRedeemCode,
  type RedeemCode,
  type RedeemCodeStatus,
} from "@/lib/redeem-codes"
import { useDebounced, usePagedList, type PageRequest } from "@/lib/use-paged-list"
import { cn } from "@/lib/utils"
import {
  fromDateInputValueEndOfDay,
  toDateInputValue,
} from "@/pages/console/developer/api-keys-shared"
import { useToast } from "@/providers/toast-context"

const DEFAULT_VALID_DAYS = 90
const DAY_MS = 24 * 60 * 60 * 1000
const CENT_MICROS = 10_000

export function RedeemCodesPanel({ refreshToken }: { refreshToken: number }) {
  const { toast } = useToast()
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState<"all" | RedeemCodeStatus>("all")
  const [createOpen, setCreateOpen] = useState(false)
  const [created, setCreated] = useState<PlainRedeemCode[] | null>(null)
  const [voidTarget, setVoidTarget] = useState<RedeemCode | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const query = useDebounced(search, 300)
  const load = useCallback(
    (request: PageRequest, signal?: AbortSignal) =>
      listRedeemCodes({ status, q: query, ...request }, signal),
    [status, query],
  )
  const codes = usePagedList(load, true, t("兑换码加载失败"))
  const { reload } = codes

  useEffect(() => {
    if (refreshToken > 0) reload()
  }, [refreshToken, reload])

  async function copyText(text: Promise<string>, success: string) {
    try {
      if (typeof ClipboardItem === "undefined") {
        await navigator.clipboard.writeText(await text)
      } else {
        const blob = text.then((value) => new Blob([value], { type: "text/plain" }))
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })])
      }
      toast.success(success)
    } catch {
      const reason = await text.then(
        () => t("浏览器拒绝写入剪贴板，请检查权限后重试"),
        (error: unknown) => errorMessage(error),
      )
      toast.error(reason, t("复制失败"))
    }
  }

  async function run(id: string, action: () => Promise<void>) {
    setBusyId(id)
    try {
      await action()
    } finally {
      setBusyId(null)
    }
  }

  async function handleExportBatch(code: RedeemCode) {
    try {
      downloadRedeemCodes(await revealRedeemBatch(code.batch_id))
    } catch (error) {
      toast.error(errorMessage(error), t("导出失败"))
    }
  }

  async function handleVoid(code: RedeemCode) {
    try {
      codes.replaceItem(await voidRedeemCode(code.id))
      toast.success(t("尾号 {{hint}} 的兑换码已作废", { hint: code.code_hint }))
    } catch (error) {
      toast.error(errorMessage(error), t("作废失败"))
      codes.reload()
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border bg-card p-3.5 shadow-2xs lg:flex-row lg:items-center">
        <div className="relative flex-1 lg:max-w-sm">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("搜索完整兑换码、尾号、备注或使用者邮箱...")}
            className="h-9 pl-8 text-xs"
          />
        </div>
        <div className="inline-flex flex-wrap rounded-xl border bg-muted/40 p-0.5 text-xs">
          {(["all", "unused", "used", "expired", "voided"] as const).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={status === key}
              onClick={() => setStatus(key)}
              className={cn(
                "cursor-pointer rounded-lg px-2.5 py-1 font-medium transition-colors",
                status === key
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {key === "all" ? t("全部状态") : REDEEM_STATUS_META[key].label}
            </button>
          ))}
        </div>
        <Button size="sm" className="lg:ml-auto" onClick={() => setCreateOpen(true)}>
          <PlusIcon />
          {t("生成兑换码")}
        </Button>
      </div>

      <div className="overflow-hidden rounded-2xl border bg-card shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b bg-muted/40 whitespace-nowrap text-muted-foreground">
                <th className="px-5 py-3 font-medium">{t("兑换码")}</th>
                <th className="px-4 py-3 font-medium">{t("面额")}</th>
                <th className="px-4 py-3 font-medium">{t("状态")}</th>
                <th className="px-4 py-3 font-medium">{t("备注")}</th>
                <th className="px-4 py-3 font-medium">{t("使用情况")}</th>
                <th className="px-4 py-3 font-medium">{t("有效期")}</th>
                <th className="px-4 py-3 font-medium">{t("生成时间")}</th>
                <th className="px-5 py-3 text-right font-medium">{t("操作")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {codes.items.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-muted-foreground">
                    {codes.loading ? (
                      <Loader2Icon className="mx-auto size-4 animate-spin" />
                    ) : codes.error ? (
                      <>
                        <div className="text-destructive">{codes.error}</div>
                        <Button size="xs" variant="outline" className="mt-3" onClick={codes.reload}>
                          <RefreshCwIcon />
                          {t("重试")}
                        </Button>
                      </>
                    ) : search.trim() || status !== "all" ? (
                      t("没有符合条件的兑换码")
                    ) : (
                      t("还没有兑换码，点击右上角「生成兑换码」开始")
                    )}
                  </td>
                </tr>
              )}
              {codes.items.map((code) => {
                const meta = REDEEM_STATUS_META[code.status]
                return (
                  <tr key={code.id} className="whitespace-nowrap hover:bg-muted/30">
                    <td className="px-5 py-3 font-mono text-foreground">
                      GOLLM-····-{code.code_hint}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold">
                      {formatUsdFromMicros(code.amount_micros)}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                    </td>
                    <td className="max-w-48 truncate px-4 py-3" title={code.memo ?? undefined}>
                      {code.memo ?? "—"}
                    </td>
                    <td className="px-4 py-3">
                      {code.used_by && code.used_at_ms !== null ? (
                        <>
                          <div>{code.used_by}</div>
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {formatTimestampMinutes(code.used_at_ms)}
                          </div>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-muted-foreground">
                      {code.expires_at_ms === null
                        ? t("永久有效")
                        : formatTimestampMinutes(code.expires_at_ms)}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      <div className="font-mono">{formatTimestampMinutes(code.created_at_ms)}</div>
                      <div className="text-[11px]">{code.created_by}</div>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busyId === code.id}
                          onClick={() =>
                            void run(code.id, () =>
                              copyText(
                                revealRedeemCode(code.id).then((plain) => plain.code),
                                t("兑换码已复制"),
                              ),
                            )
                          }
                        >
                          <CopyIcon />
                          {t("复制")}
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={busyId === code.id}
                          title={t("导出同一次生成的全部兑换码")}
                          onClick={() => void run(code.id, () => handleExportBatch(code))}
                        >
                          <DownloadIcon />
                          {t("导出本批")}
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={
                            busyId === code.id || code.status === "used" || code.status === "voided"
                          }
                          onClick={() => setVoidTarget(code)}
                        >
                          <BanIcon />
                          {t("作废")}
                        </Button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <Pagination list={codes} unit={t("个")} />
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          {createOpen && (
            <CreateForm
              onClose={() => setCreateOpen(false)}
              onCreated={(items) => {
                setCreateOpen(false)
                setCreated(items)
                codes.reload()
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={created !== null} onOpenChange={(open) => !open && setCreated(null)}>
        <DialogContent className="max-w-lg">
          {created && (
            <div className="space-y-4">
              <div className="space-y-1 pr-6">
                <DialogTitle>{t("已生成 {{count}} 个兑换码", { count: created.length })}</DialogTitle>
                <DialogDescription>
                  {t("每个面额 {{amount}}。兑换码等同于余额，请妥善保管；之后也可以在列表中重新复制。", {
                    amount: formatUsdFromMicros(created[0]?.amount_micros ?? 0),
                  })}
                </DialogDescription>
              </div>
              <pre className="max-h-72 overflow-auto rounded-xl border bg-muted/35 p-3.5 font-mono text-xs leading-relaxed">
                {created.map((item) => item.code).join("\n")}
              </pre>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => downloadRedeemCodes(created)}>
                  <DownloadIcon />
                  {t("导出 CSV")}
                </Button>
                <Button
                  onClick={() =>
                    void copyText(
                      Promise.resolve(created.map((item) => item.code).join("\n")),
                      t("已复制 {{count}} 个兑换码", { count: created.length }),
                    )
                  }
                >
                  <CopyIcon />
                  {t("全部复制")}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={voidTarget !== null}
        onOpenChange={(open) => {
          if (!open) setVoidTarget(null)
        }}
        title={t("作废尾号 {{hint}} 的兑换码？", { hint: voidTarget?.code_hint ?? "" })}
        description={t("作废后任何人都不能再使用，且无法恢复。")}
        confirmLabel={t("确认作废")}
        tone="destructive"
        onConfirm={() => {
          if (voidTarget) void handleVoid(voidTarget)
        }}
      />
    </div>
  )
}

function CreateForm({
  onClose,
  onCreated,
}: {
  onClose: () => void
  onCreated: (codes: PlainRedeemCode[]) => void
}) {
  const { toast } = useToast()
  const [openedAtMs] = useState(() => Date.now())
  const [amount, setAmount] = useState("")
  const [count, setCount] = useState("1")
  const [memo, setMemo] = useState("")
  const [expires, setExpires] = useState(false)
  const [date, setDate] = useState(() => toDateInputValue(openedAtMs + DEFAULT_VALID_DAYS * DAY_MS))
  const [saving, setSaving] = useState(false)
  const amountMicros = usdInputToMicros(amount)
  const total = Number(count)
  const validAmount =
    amountMicros !== null &&
    amountMicros >= CENT_MICROS &&
    amountMicros <= MAX_REDEEM_AMOUNT_MICROS &&
    amountMicros % CENT_MICROS === 0
  const validCount = Number.isInteger(total) && total >= 1 && total <= MAX_REDEEM_BATCH

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    if (!validAmount) {
      toast.error(t("面额需在 $0.01 到 $10,000 之间，最多两位小数"), t("无法生成"))
      return
    }
    if (!validCount) {
      toast.error(t("数量需为 1 到 {{max}} 的整数", { max: MAX_REDEEM_BATCH }), t("无法生成"))
      return
    }
    setSaving(true)
    try {
      onCreated(
        await createRedeemCodes({
          amount_micros: amountMicros,
          count: total,
          expires_at_ms: expires ? fromDateInputValueEndOfDay(date) : null,
          memo: memo.trim() || null,
        }),
      )
    } catch (error) {
      toast.error(errorMessage(error), t("生成失败"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1 pr-6">
        <DialogTitle>{t("生成兑换码")}</DialogTitle>
        <DialogDescription>
          {t("用户在钱包页输入后，面额会立即计入消费余额，不产生邀请返利。")}
        </DialogDescription>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="redeem-amount">{t("面额（USD）")}</Label>
          <Input
            id="redeem-amount"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="10"
            autoFocus
            className="h-9 font-mono text-xs"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="redeem-count">{t("数量")}</Label>
          <Input
            id="redeem-count"
            inputMode="numeric"
            value={count}
            onChange={(event) => setCount(event.target.value)}
            className="h-9 font-mono text-xs"
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="redeem-memo">{t("备注（可选，用户看不到）")}</Label>
        <Input
          id="redeem-memo"
          value={memo}
          maxLength={MAX_REDEEM_MEMO_CHARS}
          onChange={(event) => setMemo(event.target.value)}
          placeholder={t("如 新年活动")}
          className="h-9 text-xs"
        />
      </div>
      <div className="flex min-h-9 items-center justify-between gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <Switch checked={expires} onCheckedChange={setExpires} aria-label={t("设置过期日期")} />
          {expires ? t("过期日期（当天结束前有效）") : t("永久有效")}
        </label>
        {expires && (
          <DateSelect
            aria-label={t("过期日期")}
            value={date}
            min={toDateInputValue(openedAtMs)}
            onValueChange={setDate}
            className="h-9 w-40"
          />
        )}
      </div>
      {validAmount && validCount && (
        <p className="rounded-xl border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          {t("总价值 {{amount}}", { amount: formatUsdFromMicros(amountMicros * total) })}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onClose}>
          {t("取消")}
        </Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2Icon className="animate-spin" />}
          {t("生成")}
        </Button>
      </div>
    </form>
  )
}
