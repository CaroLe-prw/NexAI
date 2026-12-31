import { localized, t } from "@/lib/i18n"

const STEPS = localized(() => [
  t("注册并认证商户身份"),
  t("添加上游渠道 Key（支持连通性测速）"),
  t("勾选模型设定倍率，立即出现在模型广场接受全网调用"),
])

export function OnboardingCta() {
  return (
    <section id="how-it-works" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-12 sm:px-6">
      <div className="space-y-5 rounded-2xl border bg-card p-6 sm:p-8">
        <h2 className="text-xl font-bold sm:text-2xl">{t("3 分钟上架你的第一个模型并开始收款")}</h2>
        <ol className="grid grid-cols-1 gap-4 text-xs text-muted-foreground sm:text-sm md:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step} className="flex items-start gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">
                {index + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
