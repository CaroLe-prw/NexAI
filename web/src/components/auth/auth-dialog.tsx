import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router";

import { LogoMark } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api";
import {
  forgotPassword,
  getAuthFeatures,
  registerWithCode,
  sendRegisterCode,
} from "@/lib/email";
import { takeLoginRedirect } from "@/lib/login-redirect";
import { listPublicOAuthProviders, type PublicOAuthProvider } from "@/lib/oauth";
import { cn } from "@/lib/utils";
import { useAuth, type AuthMode } from "@/providers/auth-context";
import { useToast } from "@/providers/toast-context";

const COPY: Record<AuthMode, { title: string; sub: string; submit: string }> = {
  login: {
    title: "欢迎回到 GoLLM",
    sub: "登录以管理你的 API Key 或商户模型倍率",
    submit: "立即登录",
  },
  register: {
    title: "创建 GoLLM 账号",
    sub: "使用邮箱注册，验证码将通过邮件发送",
    submit: "创建账号",
  },
  forgot: {
    title: "找回密码",
    sub: "输入注册邮箱，我们将发送重置密码链接",
    submit: "发送重置链接",
  },
};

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
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [featuresLoaded, setFeaturesLoaded] = useState(false);
  const [codeCountdown, setCodeCountdown] = useState(0);
  const [sendingCode, setSendingCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const copy = COPY[dialogMode];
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
      toast.error("请输入有效的邮箱地址", "邮箱格式有误");
      return;
    }
    setSendingCode(true);
    try {
      await sendRegisterCode(trimmedEmail);
      setCodeCountdown(CODE_COOLDOWN_SECONDS);
      toast.success("验证码已发送，请查收邮箱", "发送成功");
    } catch (error) {
      toast.error(errorMessage(error, "验证码发送失败，请重试"), "发送失败");
    } finally {
      setSendingCode(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      toast.error("请输入邮箱地址", isLogin ? "无法登录" : isForgot ? "无法找回密码" : "无法注册");
      return;
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      toast.error("请输入有效的邮箱地址", "邮箱格式有误");
      return;
    }
    if (isForgot) {
      setSubmitting(true);
      try {
        await forgotPassword(trimmedEmail);
        setDialogMode("login");
        toast.success("若该邮箱已注册，重置链接已发送，请查收邮箱", "邮件已发送");
      } catch (error) {
        toast.error(errorMessage(error, "发送失败，请稍后重试"), "发送失败");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    if (!password) {
      toast.error("请输入密码", isLogin ? "无法登录" : "无法注册");
      return;
    }
    if (isRegister) {
      if (!featuresLoaded || !emailEnabled) {
        toast.error("暂未开放注册", "注册不可用");
        return;
      }
      const trimmedCode = code.trim();
      if (!/^\d{6}$/.test(trimmedCode)) {
        toast.error("请输入 6 位邮箱验证码", "无法注册");
        return;
      }
      setSubmitting(true);
      try {
        await registerWithCode(trimmedEmail, password, trimmedCode);
        setPassword("");
        setCode("");
        setShowPwd(false);
        setDialogMode("login");
        toast.success("账号已创建，请使用邮箱和密码登录", "注册成功");
      } catch (error) {
        toast.error(errorMessage(error, "注册失败，请重试"), "注册失败");
      } finally {
        setSubmitting(false);
      }
      return;
    }
    setSubmitting(true);
    try {
      await login(trimmedEmail, password);
      toast.success("登录成功");
      if (!location.pathname.startsWith("/console")) {
        navigate(takeLoginRedirect());
      }
    } catch (error) {
      toast.error(errorMessage(error, "登录失败，请重试"), "登录失败");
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
        setFeaturesLoaded(true);
      })
      .catch(() => {
        setEmailEnabled(false);
        setFeaturesLoaded(true);
      });
    return () => controller.abort();
  }, [dialogOpen]);

  function startOAuth(provider: string) {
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
      setShowPwd(false);
    }}>
      <DialogContent className="space-y-5">
        <div className="flex flex-col items-center space-y-2 pt-1 text-center">
          <LogoMark className="size-10 rounded-xl shadow-sm" />
          <div>
            <DialogTitle>{copy.title}</DialogTitle>
            <DialogDescription className="mt-0.5">{copy.sub}</DialogDescription>
          </div>
        </div>

        {isForgot ? (
          <button
            type="button"
            disabled={submitting}
            onClick={() => setDialogMode("login")}
            className="w-full text-left text-xs text-primary hover:underline"
          >
            ← 返回登录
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
                {mode === "login" ? "登录" : "注册新账号"}
              </button>
            ))}
          </div>
        )}

        <form noValidate onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="auth-email">邮箱地址</Label>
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
                  <Label htmlFor="auth-password">密码</Label>
                  {isLogin && emailEnabled && (
                    <button
                      type="button"
                      onClick={() => setDialogMode("forgot")}
                      className="text-xs text-primary hover:underline"
                    >
                      忘记密码？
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
                    placeholder="至少 8 位字符"
                    value={password}
                    onValueChange={setPassword}
                    className="pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    aria-label={showPwd ? "隐藏密码" : "显示密码"}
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
                <Label htmlFor="auth-code">邮箱验证码</Label>
                <div className="flex gap-2">
                  <Input
                    id="auth-code"
                    required
                    disabled={submitting}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="6 位验证码"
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
                      ? "发送中…"
                      : codeCountdown > 0
                        ? `${codeCountdown}s 后重发`
                        : "发送验证码"}
                  </Button>
                </div>
              </div>
            )}

            {registerClosed && (
              <p className="text-xs text-muted-foreground">
                管理员尚未开启邮件服务，暂不开放注册。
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
                ? "正在发送…"
                : isLogin
                  ? "正在登录…"
                  : "正在创建账号…"
              : copy.submit}
          </Button>
        </form>

        {!isForgot && oauthProviders.length > 0 && (
          <>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <div className="h-px flex-1 bg-border" />
              <span>或使用其他方式登录</span>
              <div className="h-px flex-1 bg-border" />
            </div>

            <div
              className={
                oauthProviders.length > 1 ? "grid grid-cols-2 gap-2.5" : "flex flex-col gap-2.5"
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
                  {p.provider === "github" ? <GitHubIcon /> : <GoogleIcon />}
                  {p.name}
                </Button>
              ))}
            </div>
          </>
        )}

        <p className="text-center text-xs text-muted-foreground">
          继续即表示同意{" "}
          <a href="#" className="underline hover:text-foreground">
            服务条款
          </a>{" "}
          与{" "}
          <a href="#" className="underline hover:text-foreground">
            隐私政策
          </a>
        </p>
      </DialogContent>
    </Dialog>
  );
}

function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
    </svg>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
      />
    </svg>
  );
}
