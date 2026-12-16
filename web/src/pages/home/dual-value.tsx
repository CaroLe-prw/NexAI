import { CheckIcon } from "lucide-react"
import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useToast } from "@/providers/toast-context"

type Feature = { title: string; desc: string }

const DEVELOPER_FEATURES: Feature[] = [
  { title: "三协议原生兼容", desc: "OpenAI、Anthropic、Gemini 原生端点直连，支持跨协议自动转换。" },
  { title: "自动最低倍率调度", desc: "实时挑选全网最低倍率商户，或绑定高稳专线商户。" },
  { title: "毫秒级故障转移", desc: "上游渠道触发限流或超时，网关自动无缝切换备用商户。" },
  { title: "多元充值方式", desc: "支持支付宝、微信支付、Stripe 信用卡充值，流水逐笔可查。" },
]

const MERCHANT_FEATURES: Feature[] = [
  { title: "完全自主倍率定价", desc: "支持为每个模型单独设置 0.50x ~ 5.00x 倍率，随时调价生效。" },
  { title: "多上游渠道聚合", desc: "绑定官方 Key、Azure、Vertex、Bedrock 或自建推理集群。" },
  { title: "银行级密钥安全", desc: "所有上游 API Key 采用 AES-256-GCM 加密托管，绝不透出前端。" },
  { title: "透明账本与提现", desc: "每次调用自动分账，扣除固定平台服务费后随时申请提现。" },
]

export function DualValue() {
  const { toast } = useToast()

  return (
    <section id="dual-value" className="scroll-mt-20 border-b bg-card/40">
      <div className="mx-auto max-w-7xl space-y-8 px-4 py-12 sm:px-6">
        <div className="mx-auto max-w-2xl space-y-2 text-center">
          <h2 className="text-2xl font-bold tracking-tight">为开发者降本增效，为商户创造算力变现</h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            平台提供统一的协议网关、账本结算与风控保障，让供需双方专注核心价值
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <ValueCard
            tone="primary"
            badge="开发者 / AI 应用方"
            meta="即充即用 · 按量计费"
            title="全网比价路由，永不掉线的多模型底座"
            features={DEVELOPER_FEATURES}
            action={<Button onClick={() => toast("进入开发者控制台（待实现）")}>创建 API Key</Button>}
          />
          <ValueCard
            tone="success"
            badge="算力供应商 / 商户"
            meta="自由定价 · 收益实时入账"
            title="自由上架模型与倍率，闲置额度秒变收益"
            features={MERCHANT_FEATURES}
            action={
              <Button variant="outline" onClick={() => toast("进入商户工作台（待实现）")}>
                入驻成为商户
              </Button>
            }
          />
        </div>
      </div>
    </section>
  )
}

function ValueCard({
  tone,
  badge,
  meta,
  title,
  features,
  action,
}: {
  tone: "primary" | "success"
  badge: string
  meta: string
  title: string
  features: Feature[]
  action: ReactNode
}) {
  return (
    <div className="space-y-5 rounded-2xl border bg-card p-6">
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn(
            "rounded-md px-2.5 py-1 text-xs font-semibold",
            tone === "primary" ? "bg-primary/15 text-primary" : "bg-success/15 text-success"
          )}
        >
          {badge}
        </span>
        <span className="text-xs text-muted-foreground">{meta}</span>
      </div>
      <h3 className="text-lg font-semibold">{title}</h3>
      <ul className="space-y-3 text-xs text-muted-foreground sm:text-sm">
        {features.map((f) => (
          <li key={f.title} className="flex items-start gap-2.5">
            <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={3} />
            <span>
              <strong className="font-medium text-foreground">{f.title}</strong>：{f.desc}
            </span>
          </li>
        ))}
      </ul>
      <div className="pt-2">{action}</div>
    </div>
  )
}
