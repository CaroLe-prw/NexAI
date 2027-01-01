import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";

import { LogoMark } from "@/components/brand/logo";
import { ProviderIcon } from "@/components/brand/provider-icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { localized, t } from "@/lib/i18n";
import { errorMessage } from "@/lib/api";
import {
  forgotPassword,
  getAuthFeatures,
  registerWithCode,
  sendRegisterCode,
} from "@/lib/email";
import { LEGAL_META } from "@/lib/legal";
import { takeLoginRedirect } from "@/lib/login-redirect";
import { listPublicOAuthProviders, type PublicOAuthProvider } from "@/lib/oauth";
import { clearInviteCode, getInviteCode, saveInviteCode } from "@/lib/referral";
import { cn } from "@/lib/utils";
import { useAuth, type AuthMode } from "@/providers/auth-context";
import { useToast } from "@/providers/toast-context";

import { InviteCodeField } from "./invite-code-field";

const COPY: Record<AuthMode, { title: string; sub: string; submit: string }> = localized(() => ({
  login: {
    title: t("欢迎回到 GoLLM"),
    sub: t("登录以管理你的 API Key 或商户模型倍率"),
    submit: t("立即登录"),
  },
  register: {
    title: t("创建 GoLLM 账号"),
    sub: t("使用邮箱注册，或用第三方账号一键注册"),
    submit: t("创建账号"),
  },
  forgot: {
    title: t("找回密码"),
    sub: t("输入注册邮箱，我们将发送重置密码链接"),
    submit: t("发送重置链接"),
  },
}));

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_COOLDOWN_SECONDS = 60;

export function AuthDialog() {
  const { dialogOpen, setDialogOpen, dialogMode, setDialogMode, login } =
    useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [oauthProviders, setOauthProviders] = useState<PublicOAuthProvider[]>([]);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [referralEnabled, setReferralEnabled] = useState(false);
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [featuresLoaded, setFeaturesLoaded] = useState(false);
  const [codeCountdown, setCodeCountdown] = useState(0);
  const [sendingCode, setSendingCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const copy = COPY[dialogMode];
  const inviteValue = inviteCode ?? (dialogOpen ? getInviteCode() : "");
  const isLogin = dialogMode === "login";
  const isRegister = dialogMode === "register";
  const isForgot = dialogMode === "forgot";

  useEffect(() => {
    if (codeCountdown <= 0) return;
    const timer = window.setTimeout(() => setCodeCountdown((n) => n - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [codeCountdown]);

  async function handleSendCode() {
    if (sendingCode || codeCountdown > 0) return;
    const trimmedEmail = email.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      toast.error(t("请输入有效的邮箱地址"), t("邮箱格式有误"));
      return;
    }
    setSendingCode(true);
    try {
      await sendRegisterCode(trimmedEmail);
      setCodeCountdown(CODE_COOLDOWN_SECONDS);
      toast.success(t("验证码已发送，请查收邮箱"), t("发送成功"));
    } catch (error) {
      toast.error(errorMessage(error, t("验证码发送失败，请重试")), t("发送失败"));
    } finally {
      setSendingCode(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      toast.error(t("请输入邮箱地址"), isLogin ? t("无法登录") : isForgot ? t("无法找回密码") : t("无法注册"));
      return;
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      toast.error(t("请输入有效的邮箱地址"), t("邮箱格式有误"));
      return;
    }
    if (isForgot) {
      setSubmitting(true);
      try {
        await forgotPassword(trimmedEmail);
        setDialogMode("login");
        toast.success(t("若该邮箱已注册，重置链接已发送，请查收邮箱"), t("邮件已发送"));
      } catch (error) {
        toast.error(errorMessage(error, t("发送失败，请稍后重试")), t("发送失败"));
      } finally {
        setSubmitting(false);
      }
      return;
    }
    if (!password) {
      toast.error(t("请输入密码"), isLogin ? t("无法登录") : t("无法注册"));
      return;
    }
    if (isRegister) {
      if (!featuresLoaded || !emailEnabled) {
        toast.error(t("暂未开放注册"), t("注册不可用"));
        return;
      }
      const trimmedCode = code.trim();
      if (!/^\d{6}$/.test(trimmedCode)) {
        toast.error(t("请输入 6 位邮箱验证码"), t("无法注册"));
        return;
      }
      setSubmitting(true);
      try {
        await registerWithCode(
          trimmedEmail,
          password,
          trimmedCode,
          referralEnabled ? inviteValue.trim() : "",
        );
        clearInviteCode();
        setInviteCode(null);
        setPassword("");
        setCode("");
        setShowPwd(false);
        setDialogMode("login");
        toast.success(t("账号已创建，请使用邮箱和密码登录"), t("注册成功"));
      } catch (error) {
        toast.error(errorMessage(error, t("注册失败，请重试")), t("注册失败"));
      } finally {
        setSubmitting(false);
      }
      return;
    }
    setSubmitting(true);
    try {
      await login(trimmedEmail, password);
      toast.success(t("登录成功"));
      if (!location.pathname.startsWith("/console")) {
        navigate(takeLoginRedirect());
      }
    } catch (error) {
      toast.error(errorMessage(error, t("登录失败，请重试")), t("登录失败"));
    } finally {
      setSubmitting(false);
    }
  }

  useEffect(() => {
    if (!dialogOpen) return;
    const controller = new AbortController();
    listPublicOAuthProviders(controller.signal)
      .then(setOauthProviders)
      .catch(() => setOauthProviders([]));
    getAuthFeatures(controller.signal)
      .then((features) => {
        setEmailEnabled(features.email_enabled);
        setReferralEnabled(features.referral_enabled);
        setFeaturesLoaded(true);
      })
      .catch(() => {
        setEmailEnabled(false);
        setFeaturesLoaded(true);
      });
    return () => controller.abort();
  }, [dialogOpen]);

  function startOAuth(provider: string) {
    if (isRegister && inviteCode !== null) saveInviteCode(inviteCode);
    window.location.assign(`/api/auth/oauth/${provider}/start`);
  }

  const registerClosed = isRegister && featuresLoaded && !emailEnabled;

  return (
    <Dialog open={dialogOpen} onOpenChange={(open, details) => {
      if (!open && submitting) return;
      const target = details.event?.target;
      if (!open && target instanceof Element && target.closest("[data-slot=toast-viewport]")) return;
      setDialogOpen(open);
    }} onOpenChangeComplete={(open) => {
      if (open) return;
      setEmail("");
      setPassword("");
      setCode("");
      setCodeCountdown(0);
      setInviteCode(null);
      setShowPwd(false);
    }}>
      <DialogContent className="space-y-5">
        <div className="flex flex-col items-center space-y-2 pt-1 text-center">
          <LogoMark className="size-10 rounded-xl shadow-sm" />
          <div>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription className="mt-0.5">{isRegister && oauthProviders.length === 0
                ? t("使用邮箱注册，验证码将通过邮件发送")
                : copy.sub}</DialogDescription>
          </div>
        </div>

        {isForgot ? (
          <button
            type="button"
            disabled={submitting}
            onClick={() => setDialogMode("login")}
            className="w-full text-left text-xs text-primary hover:underline"
          >
            {t("← 返回登录")}
          </button>
        ) : (
          <div className="grid grid-cols-2 rounded-xl border bg-muted p-1 text-xs font-medium">
            {(["login", "register"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                disabled={submitting}
                onClick={() => setDialogMode(mode)}
                aria-pressed={dialogMode === mode}
                className={cn(
                  "rounded-lg py-1.5 transition-all",
                  dialogMode === mode
                    ? "bg-card font-semibold text-foreground shadow-sm ring-1 ring-border dark:bg-white/10 dark:ring-white/15"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {mode === "login" ? t("登录") : t("注册新账号")}
              </button>
            ))}
          </div>
        )}

        <form noValidate onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="auth-email">{t("邮箱地址")}</Label>
              <Input
                id="auth-email"
                required
                disabled={submitting}
                type="email"
                autoComplete="email"
                placeholder="name@company.com"
                value={email}
                onValueChange={setEmail}
              />
            </div>

            {!isForgot && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="auth-password">{t("密码")}</Label>
                  {isLogin && emailEnabled && (
                    <button
                      type="button"
                      onClick={() => setDialogMode("forgot")}
                      className="text-xs text-primary hover:underline"
                    >
                      {t("忘记密码？")}
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Input
                    id="auth-password"
                    required
                    disabled={submitting}
                    type={showPwd ? "text" : "password"}
                    autoComplete={isLogin ? "current-password" : "new-password"}
                    placeholder={t("至少 8 位字符")}
                    value={password}
                    onValueChange={setPassword}
                    className="pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    aria-label={showPwd ? t("隐藏密码") : t("显示密码")}
                    className="absolute top-1/2 right-3 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground"
                  >
                    {showPwd ? (
                      <EyeOffIcon className="size-4" />
                    ) : (
                      <EyeIcon className="size-4" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {isRegister && !registerClosed && (
              <div className="space-y-1.5">
                <Label htmlFor="auth-code">{t("邮箱验证码")}</Label>
                <div className="flex gap-2">
                  <Input
                    id="auth-code"
                    required
                    disabled={submitting}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder={t("6 位验证码")}
                    value={code}
                    onValueChange={setCode}
                    className="font-mono"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={submitting || sendingCode || codeCountdown > 0}
                    onClick={() => void handleSendCode()}
                    className="shrink-0 rounded-xl px-3 text-xs"
                  >
                    {sendingCode
                      ? t("发送中…")
                      : codeCountdown > 0
                        ? t("{{codeCountdown}}s 后重发", { codeCountdown })
                        : t("发送验证码")}
                  </Button>
                </div>
              </div>
            )}

            {isRegister && !registerClosed && referralEnabled && (
              <InviteCodeField
                id="auth-invite"
                value={inviteValue}
                disabled={submitting}
                onValueChange={setInviteCode}
              />
            )}

            {registerClosed && (
              <p className="text-xs text-muted-foreground">
                {t("管理员尚未开启邮件服务，暂不开放注册。")}
              </p>
            )}
          </div>

          <Button
            type="submit"
            disabled={submitting || registerClosed || (isRegister && !featuresLoaded)}
            className="h-10 w-full rounded-xl font-semibold shadow-sm"
          >
            {submitting
              ? isForgot
                ? t("正在发送…")
                : isLogin
                  ? t("正在登录…")
                  : t("正在创建账号…")
              : copy.submit}
          </Button>
        </form>

        {!isForgot && oauthProviders.length > 0 && (
          <>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <div className="h-px flex-1 bg-border" />
              <span>{isLogin ? t("或使用其他方式登录") : t("或使用第三方账号注册")}</span>
              <div className="h-px flex-1 bg-border" />
            </div>

            <div
              className={
                oauthProviders.length > 2
                  ? "grid grid-cols-3 gap-2.5"
                  : oauthProviders.length > 1
                    ? "grid grid-cols-2 gap-2.5"
                    : "flex flex-col gap-2.5"
              }
            >
              {oauthProviders.map((p) => (
                <Button
                  key={p.provider}
                  type="button"
                  variant="outline"
                  className="h-10 rounded-xl text-xs"
                  disabled={submitting}
                  onClick={() => startOAuth(p.provider)}
                >
                  <ProviderIcon login provider={p.provider} />
                  {p.name}
                </Button>
              ))}
            </div>
          </>
        )}

        <p className="text-center text-xs text-muted-foreground">
          {t("继续即表示同意")}{" "}
          <a
            href={LEGAL_META.terms.path}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-foreground"
          >
            {t("服务条款")}
          </a>{" "}{t("与")}{" "}
          <a
            href={LEGAL_META.privacy.path}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-foreground"
          >
            {t("隐私政策")}
          </a>
        </p>
      </DialogContent>
    </Dialog>
  );
}
