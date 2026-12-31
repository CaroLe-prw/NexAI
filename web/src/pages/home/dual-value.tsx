import { CheckIcon } from "lucide-react"

import { localized, t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

type Feature = { title: string; desc: string }

const DEVELOPER_FEATURES: Feature[] = localized(() => [
  { title: t("三协议原生兼容"), desc: t("OpenAI、Anthropic、Gemini 原生端点直连，支持跨协议自动转换。") },
  { title: t("自动最低倍率调度"), desc: t("实时挑选全网最低倍率商户，或绑定高稳专线商户。") },
  { title: t("毫秒级故障转移"), desc: t("上游渠道触发限流或超时，网关自动无缝切换备用商户。") },
  { title: t("多元充值方式"), desc: t("支持支付宝、微信支付等方式充值，流水逐笔可查。") },
])

const MERCHANT_FEATURES: Feature[] = localized(() => [
  { title: t("完全自主倍率定价"), desc: t("支持为每个模型单独设置 0.001x ~ 5.00x 倍率，随时调价生效。") },
  { title: t("多上游渠道聚合"), desc: t("绑定官方 Key、Azure、Vertex、Bedrock 或自建推理集群。") },
  { title: t("银行级密钥安全"), desc: t("所有上游 API Key 采用 AES-256-GCM 加密托管，绝不透出前端。") },
  { title: t("透明账本与提现"), desc: t("每次调用自动分账，扣除固定平台服务费后随时申请提现。") },
])

export function DualValue() {
  return (
    <section id="dual-value" className="scroll-mt-20 border-b bg-card/40">
      <div className="mx-auto max-w-7xl space-y-8 px-4 py-12 sm:px-6">
        <div className="mx-auto max-w-2xl space-y-2 text-center">
          <h2 className="text-2xl font-bold tracking-tight">{t("为开发者降本增效，为商户创造算力变现")}</h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            {t("平台提供统一的协议网关、账本结算与风控保障，让供需双方专注核心价值")}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <ValueCard
            tone="primary"
            badge={t("开发者 / AI 应用方")}
            meta={t("即充即用 · 按量计费")}
            title={t("全网比价路由，永不掉线的多模型底座")}
            features={DEVELOPER_FEATURES}
          />
          <ValueCard
            tone="success"
            badge={t("算力供应商 / 商户")}
            meta={t("自由定价 · 收益实时入账")}
            title={t("自由上架模型与倍率，闲置额度秒变收益")}
            features={MERCHANT_FEATURES}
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
}: {
  tone: "primary" | "success"
  badge: string
  meta: string
  title: string
  features: Feature[]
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
              <strong className="font-medium text-foreground">{f.title}</strong>
              {t("：")}
              {f.desc}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
