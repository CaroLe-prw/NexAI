import {
  ClockIcon,
  CreditCardIcon,
  ExternalLinkIcon,
  ShieldCheckIcon,
  XCircleIcon,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { formatTimestampMinutes, formatUsdFromMicros } from "@/lib/format"

import {
  formatCurrencyFromMicros,
  formatExchangeRate,
  type RechargeOrderRecord,
} from "./wallet-shared"

export function RechargeCheckoutDialog({
  order,
  open,
  onOpenChange,
  paying,
  onPay,
  onCloseOrder,
}: {
  order: RechargeOrderRecord | null
  open: boolean
  onOpenChange: (open: boolean) => void
  paying: boolean
  onPay: (order: RechargeOrderRecord) => void
  onCloseOrder: (order: RechargeOrderRecord) => void
}) {
  if (!order) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md space-y-4">
        <div className="space-y-1 pr-6">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-primary/12 text-primary">
              <CreditCardIcon className="size-4" />
            </span>
            <DialogTitle>在线充值收银台</DialogTitle>
            <Badge variant="warning" className="text-[12px]">
              <ClockIcon />
              待支付
            </Badge>
          </div>
          <DialogDescription>
            订单号：<code className="font-mono text-foreground">{order.id}</code> · 下单于{" "}
            {formatTimestampMinutes(order.created_at_ms)}
          </DialogDescription>
        </div>

        {/* 应付金额展示 */}
        <div className="rounded-xl border bg-muted/35 p-4 text-center">
          <div className="text-[12px] text-muted-foreground">
            {order.pay_method_name} · 实际应付金额（已锁定下单汇率）
          </div>
          <div className="mt-1 font-mono text-3xl font-bold tracking-tight text-foreground">
            {formatCurrencyFromMicros(order.pay_amount_micros, order.pay_currency)}
          </div>
          <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-0.5 font-mono text-[12px] text-muted-foreground">
            <span>到账 {formatUsdFromMicros(order.amount_micros)} USD</span>
            <span>·</span>
            <span>{formatExchangeRate(order.exchange_rate_micros, order.pay_currency)}</span>
          </div>
        </div>

        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-background p-5 text-center">
          <div className="flex size-16 items-center justify-center rounded-2xl border bg-muted/30">
            <CreditCardIcon className="size-8 text-primary" />
          </div>
          <div className="mt-3 text-xs font-medium text-foreground">
            点击「前往支付」跳转到 {order.pay_method_name} 收银台完成付款
          </div>
          <p className="mt-1 text-[12px] text-muted-foreground">
            {order.expires_at_ms
              ? `请在 ${formatTimestampMinutes(order.expires_at_ms)} 前完成支付，超时订单将自动关闭`
              : "支付完成后将自动返回本页并刷新订单状态"}
          </p>
        </div>

        {/* 费用明细 */}
        <div className="space-y-1.5 rounded-xl border bg-background px-3.5 py-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">钱包到账金额</span>
            <span className="font-mono font-semibold text-foreground">
              {formatUsdFromMicros(order.amount_micros)} USD
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">渠道手续费</span>
            <span className="font-mono text-foreground">
              {order.fee_micros > 0 ? `${formatUsdFromMicros(order.fee_micros)} USD` : "免手续费"}
            </span>
          </div>
          <div className="flex items-center justify-between border-t pt-1.5">
            <span className="text-muted-foreground">汇率快照</span>
            <span className="font-mono text-muted-foreground">
              {formatExchangeRate(order.exchange_rate_micros, order.pay_currency)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <ShieldCheckIcon className="size-3.5 shrink-0 text-success" />
          <span>支付成功后由支付网关异步通知入账，余额实时生效并写入账本流水。</span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => onCloseOrder(order)}
          >
            <XCircleIcon />
            关闭订单
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => onOpenChange(false)}>
              稍后支付
            </Button>
            <Button type="button" size="sm" disabled={paying} onClick={() => onPay(order)}>
              <ExternalLinkIcon />
              {paying ? "正在跳转…" : "前往支付"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
