import { lazy, Suspense } from "react"
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router"

import { AuthDialog } from "@/components/auth/auth-dialog"
import { SiteFooter } from "@/components/layout/site-footer"
import { SiteHeader } from "@/components/layout/site-header"
import { useAdminMock } from "@/pages/console/admin/admin-mock-context"
import { AdminMockProvider } from "@/pages/console/admin/admin-mock-provider"
import { ConsolePlaceholderPage } from "@/pages/console/placeholder-page"
import { HomePage } from "@/pages/home"
import { useAuth } from "@/providers/auth-context"
import { AuthProvider } from "@/providers/auth-provider"
import { ThemeProvider } from "@/providers/theme-provider"
import { ToastProvider } from "@/providers/toast-provider"

const ConsoleLayout = lazy(() =>
  import("@/components/layout/console-layout").then((m) => ({ default: m.ConsoleLayout })),
)
const AdminOverviewPage = lazy(() =>
  import("@/pages/console/admin/overview-page").then((m) => ({ default: m.AdminOverviewPage })),
)
const AdminModelsPage = lazy(() =>
  import("@/pages/console/admin/models-page").then((m) => ({ default: m.AdminModelsPage })),
)
const AdminMerchantsPage = lazy(() =>
  import("@/pages/console/admin/merchants-page").then((m) => ({ default: m.AdminMerchantsPage })),
)

function MarketingShell() {
  return (
    <div className="flex min-h-screen flex-col">
      <SiteHeader />
      <main className="flex-1">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  )
}

function ConsoleIndexRedirect() {
  const { user } = useAuth()
  const { previewAsAdmin } = useAdminMock()
  const isAdminView = user?.role === "admin" || (import.meta.env.DEV && previewAsAdmin)
  return <Navigate to={isAdminView ? "/console/admin" : "/console/keys"} replace />
}

function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              {/* 公开官网首页 */}
              <Route element={<MarketingShell />}>
                <Route path="/" element={<HomePage />} />
              </Route>

              {/* 共用控制台（普通用户 + 商户 + 底部 Admin 平台管理菜单） */}
              <Route
                path="/console"
                element={
                  <AdminMockProvider>
                    <Suspense fallback={<div className="min-h-screen bg-background" />}>
                      <ConsoleLayout />
                    </Suspense>
                  </AdminMockProvider>
                }
              >
                <Route index element={<ConsoleIndexRedirect />} />

                {/* 平台管理 (Admin) — 第一批完整绘制的核心页面 */}
                <Route path="admin" element={<AdminOverviewPage />} />
                <Route path="admin/models" element={<AdminModelsPage />} />
                <Route path="admin/merchants" element={<AdminMerchantsPage />} />

                {/* 平台管理 (Admin) — 第二批待绘制模块占位 */}
                <Route
                  path="admin/users"
                  element={
                    <ConsolePlaceholderPage
                      scope="平台管理 · 下一批绘制"
                      title="用户与钱包调账"
                      summary="查询全平台注册开发者与商户账号，支持封禁违规账号（同步踢出全部 Redis 会话）、查看消费/收益双钱包流水并执行人工调账。"
                      tables={["users", "wallets", "ledger_entries"]}
                      features={[
                        "按邮箱、角色（user / admin）、账号状态筛选用户与最近登录时间",
                        "禁用账号并清理 user_sessions:{user_id} 在线令牌集合",
                        "查看用户消费钱包与商户收益钱包余额、冻结金额及不可篡改账本流水",
                        "管理员人工调账（ledger_entries.kind = 'adjustment'，必填关联单号与备注）",
                      ]}
                    />
                  }
                />
                <Route
                  path="admin/finance"
                  element={
                    <ConsolePlaceholderPage
                      scope="平台管理 · 下一批绘制"
                      title="财务与提现审核"
                      summary="处理商户收益提现申请（冻结 → 审核通过 → 打款核销 / 驳回解冻）并核对用户充值订单流水。"
                      tables={["withdrawals", "recharge_orders", "ledger_entries"]}
                      features={[
                        "商户提现工作流：核对快照汇率、扣除手续费后的实际应打款金额与动态收款账户信息",
                        "审核通过标记待打款、确认打款核销冻结余额、或驳回申请自动解冻回退钱包",
                        "用户充值订单检索：按渠道交易号 provider_trade_no 排查待支付、已支付与退款状态",
                      ]}
                    />
                  }
                />
                <Route
                  path="admin/payment-config"
                  element={
                    <ConsolePlaceholderPage
                      scope="平台管理 · 下一批绘制"
                      title="充提渠道与费率配置"
                      summary="动态配置用户充值方式与商户提现方式，包括结算币种汇率、比例+固定双重手续费及动态收款字段。"
                      tables={["payment_methods", "withdrawal_methods"]}
                      features={[
                        "充值方式管理（如支付宝、微信、Stripe）：维护支付币种、汇率 micros、比例手续费 fee_bps 与单笔固定费",
                        "提现方式管理（如 USDT-TRC20、对公银行）：可视化配置 account_fields JSON 动态收款表单字段",
                        "设置单笔最低/最高限额、前台排序权重与渠道上下线开关",
                      ]}
                    />
                  }
                />
                <Route
                  path="admin/logs"
                  element={
                    <ConsolePlaceholderPage
                      scope="平台管理 · 下一批绘制"
                      title="全局调用日志与分账追踪"
                      summary="按全局唯一 request_id 检索任意一次网关转发的五类 Token 消耗、命中倍率快照与三方分账明细。"
                      tables={["usage_logs"]}
                      features={[
                        "支持按 request_id、调用用户、承接商户、标准模型、协议（openai/anthropic/gemini）与状态码联合检索",
                        "展开单笔计费算式：未缓存输入 / 缓存读 / 5m写 / 1h写 / 输出五类 Token × 长上下文 × 分时 × 商户倍率",
                        "直观核对开发者实付 cost_micros = 商户净收益 + 平台抽成，以及首字延迟 TTFT 与总耗时",
                      ]}
                    />
                  }
                />

                {/* 开发者工作台与商户中心占位 */}
                <Route
                  path="market"
                  element={
                    <ConsolePlaceholderPage
                      scope="开发者工作台 · 待绘制"
                      title="模型广场与实时比价"
                      summary="浏览平台全部开放模型，按能力标签筛选并对比各认证商户的实时报价倍率、延迟与闲时优惠。"
                      tables={["base_models", "tags", "listings"]}
                      features={[
                        "按厂商与能力/模态标签过滤标准模型，一键复制标准模型 ID 或指定商户前缀 slug/model",
                        "查看各模型当前在售商户报价列表、实时首字延迟 TTFT 与分时折扣时段",
                      ]}
                    />
                  }
                />
                <Route
                  path="keys"
                  element={
                    <ConsolePlaceholderPage
                      scope="开发者工作台 · 待绘制"
                      title="API 密钥管理"
                      summary="创建与管理网关调用密钥（nx-live-...），支持按 Key 设置月度消费限额、模型白名单与过期时间。"
                      tables={["api_keys"]}
                      features={[
                        "生成新 API Key（完整明文仅创建时展示一次，数据库仅存 SHA-256 哈希）",
                        "配置单 Key 月度额度上限 monthly_limit_micros 与允许调用的模型白名单",
                      ]}
                    />
                  }
                />
                <Route
                  path="wallet"
                  element={
                    <ConsolePlaceholderPage
                      scope="开发者工作台 · 待绘制"
                      title="消费钱包与在线充值"
                      summary="查看消费钱包实时微美元余额，选择充值方式创建充值订单并查阅每一笔账本变动流水。"
                      tables={["wallets", "recharge_orders", "ledger_entries"]}
                      features={[
                        "实时展示可用余额、各充值渠道汇率与手续费试算",
                        "按时间与业务类型查阅充值入账、调用扣费及退款流水",
                      ]}
                    />
                  }
                />
                <Route
                  path="usage"
                  element={
                    <ConsolePlaceholderPage
                      scope="开发者工作台 · 待绘制"
                      title="我的调用明细"
                      summary="按 API Key、模型与时间范围查阅个人调用日志、缓存命中节省金额与响应延迟。"
                      tables={["usage_logs"]}
                      features={[
                        "查看每次请求的五类 Token 明细、命中商户倍率与实付微美元金额",
                        "通过 request_id 快速定位异常状态码与上游报错信息",
                      ]}
                    />
                  }
                />
                <Route
                  path="merchant/channels"
                  element={
                    <ConsolePlaceholderPage
                      scope="商户中心 · 待绘制"
                      title="我的上游渠道"
                      summary="接入 OpenAI / Anthropic / Gemini 标准协议上游节点，密钥经 AES-256-GCM 加密入库并支持自动健康探测。"
                      tables={["merchants", "channels"]}
                      features={[
                        "未开通商户时引导填写商户名称与唯一调用前缀 slug 提交入驻申请",
                        "管理上游 Base URL、API Key、RPM 限流与连通性测速",
                      ]}
                    />
                  }
                />
                <Route
                  path="merchant/listings"
                  element={
                    <ConsolePlaceholderPage
                      scope="商户中心 · 待绘制"
                      title="模型上架与倍率竞价"
                      summary="从平台标准模型目录选择模型绑定上游渠道，自由设定 0.50x ~ 5.00x 价格倍率参与网关路由。"
                      tables={["listings"]}
                      features={[
                        "配置上游真实模型映射名 upstream_model、自定义倍率 multiplier_bps 与路由权重",
                        "实时试算扣除平台抽成后的每百万 Token 预计净入账收益",
                      ]}
                    />
                  }
                />
                <Route
                  path="merchant/settlements"
                  element={
                    <ConsolePlaceholderPage
                      scope="商户中心 · 待绘制"
                      title="商户收益与提现"
                      summary="查阅网关实时分账收益钱包余额、冻结中金额并发起提现申请。"
                      tables={["wallets", "withdrawals", "ledger_entries"]}
                      features={[
                        "展示可提现净收益、历史累计分账与提现审核进度",
                        "按平台配置的提现渠道动态填写收款账户并发起提现",
                      ]}
                    />
                  }
                />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            <AuthDialog />
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  )
}

export default App
