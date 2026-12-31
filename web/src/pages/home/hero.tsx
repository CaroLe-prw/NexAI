import { ArrowRightIcon } from "lucide-react"
import type { ReactNode } from "react"
import { useNavigate } from "react-router"

import { Button } from "@/components/ui/button"
import { useAuth } from "@/providers/auth-context"

import { t } from "@/lib/i18n"

// 演示数据：一笔上架报价在网关中的计费拆分
// TODO: 以后可改为从后端拉取「当前最低倍率报价」实时展示
const DEMO = {
  model: "Claude 3.7 Sonnet",
  basePrice: 3.0, // 平台基准价，$ / 1M tokens
  multiplier: 0.85, // 商户倍率
  platformFee: 0.1, // 平台抽成
}

const usd = (n: number) => `$${n.toFixed(2)} / 1M`

export function Hero() {
  const { user, status, openAuthDialog } = useAuth()
  const navigate = useNavigate()

  function enter(path: string) {
    if (user || status === "loading") navigate(path)
    else openAuthDialog("register", path)
  }

  const userPrice = DEMO.basePrice * DEMO.multiplier
  const merchantNet = userPrice * (1 - DEMO.platformFee)

  return (
    <section className="relative overflow-hidden border-b">
      {/* 顶部光晕 + 网格底纹 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 0%, var(--primary), transparent 55%), linear-gradient(to right, var(--border) 1px, transparent 1px), linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
          backgroundSize: "100% 100%, 40px 40px, 40px 40px",
        }}
      />

      <div className="relative mx-auto max-w-5xl space-y-5 px-4 pt-12 pb-12 text-center sm:px-6 lg:pt-16 lg:pb-14">
        <h1 className="text-3xl leading-tight font-bold tracking-tight sm:text-5xl">
          {t("一个统一接口，")}<span className="text-primary">{t("直连全网商户算力")}</span>
        </h1>

        <p className="mx-auto max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          {t("商户自由上架模型并设定")}
          <strong className="font-medium text-foreground">{t("自定义价格倍率")}</strong>
          {t("；开发者通过统一 API Key 自动按最低倍率或最低延迟路由，透明计费、实时分账。")}
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button
            size="lg"
            className="h-10 rounded-xl px-6 shadow-sm"
            onClick={() => enter("/console/keys")}
          >
            {user ? t("创建 API Key") : t("免费注册获取 API Key")}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="h-10 rounded-xl bg-card px-6"
            onClick={() => navigate("/market")}
          >
            {t("先看看模型广场")}
          </Button>
          <Button
            size="lg"
            variant="ghost"
            className="h-10 rounded-xl px-6"
            onClick={() => enter("/console/merchant/apply")}
          >
            {t("我是商户，我要上架模型")}
          </Button>
        </div>

        {/* 产品核心链路示意 */}
        <div className="pt-6">
          <div className="rounded-2xl border bg-card/90 p-4 text-left shadow-lg backdrop-blur sm:p-5">
            <p className="mb-3 text-xs text-muted-foreground">
              {t("计费示例（价格与抽成仅作演示，以实际为准）")}
            </p>
            <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-3">
              <FlowCard>
                <div className="flex items-center justify-between">
                  <span className="font-semibold">{t("① 商户上架设倍率")}</span>
                  <span className="rounded bg-success/15 px-2 py-0.5 font-mono text-success">
                    {DEMO.multiplier.toFixed(2)}x
                  </span>
                </div>
                <Row label={t("上架模型")} value={DEMO.model} />
                <Row label={t("平台基准价")} value={usd(DEMO.basePrice)} mono />
              </FlowCard>

              <div className="flex flex-col justify-center space-y-1.5 rounded-xl border border-primary/50 bg-background p-3.5 text-center">
                <div className="text-xs font-semibold text-primary">{t("② GoLLM 聚合路由网关")}</div>
                <div className="text-xs text-muted-foreground">{t("多协议兼容 · 毫秒级比价选路")}</div>
              </div>

              <FlowCard>
                <div className="font-semibold">{t("③ 实时计费与分账")}</div>
                <Row label={t("开发者实付")} value={usd(userPrice)} mono strong />
                <Row
                  label={t("商户净入账 (扣{{value}}%)", { value: DEMO.platformFee * 100 })}
                  value={usd(merchantNet)}
                  mono
                  strong
                  valueClassName="text-success"
                />
              </FlowCard>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

function FlowCard({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-2 rounded-xl border bg-background p-3.5 text-xs">{children}</div>
  )
}

function Row({
  label,
  value,
  mono,
  strong,
  valueClassName,
}: {
  label: string
  value: string
  mono?: boolean
  strong?: boolean
  valueClassName?: string
}) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span
        className={[
          mono ? "font-mono" : "font-medium",
          strong ? "font-semibold" : "",
          valueClassName ?? "",
        ].join(" ")}
      >
        {value}
      </span>
    </div>
  )
}
