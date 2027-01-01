import { Fragment, lazy, Suspense, useEffect } from "react"
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router"

import { AuthDialog } from "@/components/auth/auth-dialog"
import { SiteFooter } from "@/components/layout/site-footer"
import { SiteHeader } from "@/components/layout/site-header"
import { AdminMockProvider } from "@/pages/console/admin/admin-mock-provider"
import { HomePage } from "@/pages/home"
import { SharePage } from "@/pages/share-page"
import { adminHomePath } from "@/lib/admin-access"
import { useLanguage } from "@/lib/use-language"
import { useAuth } from "@/providers/auth-context"
import { AuthProvider } from "@/providers/auth-provider"
import { ThemeProvider } from "@/providers/theme-provider"
import { ToastProvider } from "@/providers/toast-provider"

const ResetPasswordPage = lazy(() =>
  import("@/pages/reset-password-page").then((m) => ({ default: m.ResetPasswordPage })),
)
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
const AccountPage = lazy(() =>
  import("@/pages/console/account/account-page").then((m) => ({ default: m.AccountPage })),
)
const AdminQualityRulesPage = lazy(() =>
  import("@/pages/console/admin/quality-rules-page").then((m) => ({
    default: m.AdminQualityRulesPage,
  })),
)
const AdminUsersPage = lazy(() =>
  import("@/pages/console/admin/users-page").then((m) => ({
    default: m.AdminUsersPage,
  })),
)
const AdminFinancePage = lazy(() =>
  import("@/pages/console/admin/finance-page").then((m) => ({
    default: m.AdminFinancePage,
  })),
)
const AdminPaymentConfigPage = lazy(() =>
  import("@/pages/console/admin/payment-config-page").then((m) => ({
    default: m.AdminPaymentConfigPage,
  })),
)
const AdminLogsPage = lazy(() =>
  import("@/pages/console/admin/logs-page").then((m) => ({
    default: m.AdminLogsPage,
  })),
)
const MerchantApplyPage = lazy(() =>
  import("@/pages/console/merchant/apply-page").then((m) => ({ default: m.MerchantApplyPage })),
)
const MerchantChannelsPage = lazy(() =>
  import("@/pages/console/merchant/channels-page").then((m) => ({ default: m.MerchantChannelsPage })),
)
const MerchantSettlementsPage = lazy(() =>
  import("@/pages/console/merchant/settlements-page").then((m) => ({
    default: m.MerchantSettlementsPage,
  })),
)
const MerchantUsagePage = lazy(() =>
  import("@/pages/console/merchant/usage-page").then((m) => ({ default: m.MerchantUsagePage })),
)
const OAuthCallbackPage = lazy(() =>
  import("@/pages/oauth-callback-page").then((m) => ({ default: m.OAuthCallbackPage })),
)
const LegalPage = lazy(() =>
  import("@/pages/legal-page").then((m) => ({ default: m.LegalPage })),
)
const CustomPage = lazy(() =>
  import("@/pages/console/custom-page").then((m) => ({ default: m.CustomPage })),
)
const DocsPage = lazy(() =>
  import("@/pages/docs-page").then((m) => ({ default: m.DocsPage })),
)
const AdminNoticesPage = lazy(() =>
  import("@/pages/console/admin/notices-page").then((m) => ({ default: m.AdminNoticesPage })),
)
const PublicMarketPage = lazy(() =>
  import("@/pages/public-market-page").then((m) => ({ default: m.PublicMarketPage })),
)
const ReferralPage = lazy(() =>
  import("@/pages/console/account/referral-page").then((m) => ({ default: m.ReferralPage })),
)
const ApiKeysPage = lazy(() =>
  import("@/pages/console/developer/api-keys-page").then((m) => ({ default: m.ApiKeysPage })),
)
const MarketPage = lazy(() =>
  import("@/pages/console/developer/market-page").then((m) => ({ default: m.MarketPage })),
)
const WalletPage = lazy(() =>
  import("@/pages/console/developer/wallet-page").then((m) => ({ default: m.WalletPage })),
)
const UsagePage = lazy(() =>
  import("@/pages/console/developer/usage-page").then((m) => ({ default: m.UsagePage })),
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

function RequireAuth() {
  const { user, status, openAuthDialog } = useAuth()
  const shouldRedirect = status === "ready" && !user

  useEffect(() => {
    if (shouldRedirect) openAuthDialog("login")
  }, [shouldRedirect, openAuthDialog])

  if (status === "loading") return <div className="min-h-screen bg-background" />
  if (!user) return <Navigate to="/" replace />
  return <Outlet />
}

function ConsoleIndexRedirect() {
  const { user } = useAuth()
  return <Navigate to={adminHomePath(user) ?? "/console/keys"} replace />
}

function LocalizedApp() {
  const language = useLanguage()
  return (
    <Fragment key={language}>
      <Routes>
        <Route path="/auth/oauth/callback" element={<OAuthCallbackPage />} />
        <Route path="/share" element={<SharePage />} />
        <Route
          path="/reset-password"
          element={
            <Suspense fallback={<div className="min-h-screen bg-background" />}>
              <ResetPasswordPage />
            </Suspense>
          }
        />

        {/* 公开官网首页 */}
        <Route element={<MarketingShell />}>
          <Route path="/" element={<HomePage />} />
          {(["terms", "privacy"] as const).map((kind) => (
            <Route
              key={kind}
              path={`/${kind}`}
              element={
                <Suspense fallback={<div className="min-h-screen bg-background" />}>
                  <LegalPage key={kind} kind={kind} />
                </Suspense>
              }
            />
          ))}
          <Route
            path="/docs/:slug?"
            element={
              <Suspense fallback={<div className="min-h-screen bg-background" />}>
                <DocsPage />
              </Suspense>
            }
          />
          <Route
            path="/market"
            element={
              <Suspense fallback={<div className="min-h-screen bg-background" />}>
                <PublicMarketPage />
              </Suspense>
            }
          />
        </Route>

        {/* 共用控制台（普通用户 + 商户 + 底部 Admin 平台管理菜单） */}
        <Route element={<RequireAuth />}>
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

            {/* 平台管理 (Admin) */}
            <Route path="admin" element={<AdminOverviewPage />} />
            <Route path="admin/models" element={<AdminModelsPage />} />
            <Route path="admin/merchants" element={<AdminMerchantsPage />} />
            <Route path="admin/quality" element={<AdminQualityRulesPage />} />
            <Route path="admin/users" element={<AdminUsersPage />} />
            <Route path="admin/finance" element={<AdminFinancePage />} />
            <Route path="admin/payment-config" element={<AdminPaymentConfigPage />} />
            <Route path="admin/admins" element={<Navigate to="/console/admin/users?tab=admins" replace />} />
            <Route path="admin/notices" element={<AdminNoticesPage />} />
            <Route path="admin/logs" element={<AdminLogsPage />} />

            {/* 开发者工作台与商户中心 */}
            <Route path="account" element={<AccountPage />} />
            <Route path="referral" element={<ReferralPage />} />
            <Route path="market" element={<MarketPage />} />
            <Route path="pages/:id" element={<CustomPage />} />
            <Route path="keys" element={<ApiKeysPage />} />
            <Route path="wallet" element={<WalletPage />} />
            <Route path="usage" element={<UsagePage />} />
            <Route path="merchant/apply" element={<MerchantApplyPage />} />
            <Route path="merchant/channels" element={<MerchantChannelsPage />} />
            <Route
              path="merchant/listings"
              element={<Navigate to="/console/merchant/channels" replace />}
            />
            <Route path="merchant/usage" element={<MerchantUsagePage />} />
            <Route path="merchant/settlements" element={<MerchantSettlementsPage />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <AuthDialog />
    </Fragment>
  )
}

function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <LocalizedApp />
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  )
}

export default App
