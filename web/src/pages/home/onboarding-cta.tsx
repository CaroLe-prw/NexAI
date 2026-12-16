import { Button } from "@/components/ui/button"
import { useToast } from "@/providers/toast-context"

export function OnboardingCta() {
  const { toast } = useToast()

  return (
    <section id="how-it-works" className="mx-auto max-w-7xl scroll-mt-20 px-4 py-12 sm:px-6">
      <div className="flex flex-col items-center justify-between gap-6 rounded-2xl border bg-card p-6 sm:p-8 lg:flex-row">
        <div className="max-w-xl space-y-2">
          <h2 className="text-xl font-bold sm:text-2xl">3 分钟上架你的第一个模型并开始收款</h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            1. 注册并认证商户身份 → 2. 添加上游渠道 Key（支持连通性测速）→ 3.
            勾选模型设定倍率，立即出现在首页广场接受全网调用。
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-3">
          <Button size="lg" className="h-10 rounded-xl px-5" onClick={() => toast("打开商户入驻向导（待实现）")}>
            立即入驻上架
          </Button>
          <Button
            size="lg"
            variant="outline"
            className="h-10 rounded-xl px-5"
            onClick={() => toast("查看 API 计费与抽成规则（待实现）")}
          >
            了解抽成与结算规则
          </Button>
        </div>
      </div>
    </section>
  )
}
