import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import {
  adoptLanguage,
  currentLanguage,
  hasUnsyncedLanguage,
  markLanguageSynced,
  markLanguageUnsynced,
  t,
} from "@/lib/i18n"
import { saveAccountLanguage } from "@/lib/account"
import { onForbidden, onUnauthorized, request } from "@/lib/api"
import { clearToken, getToken, setToken } from "@/lib/auth-token"
import { setAmountsHidden } from "@/lib/format"
import { setLoginRedirect } from "@/lib/login-redirect"
import { captureInviteCode } from "@/lib/referral"
import { useLanguage } from "@/lib/use-language"

import { useToast } from "./toast-context"
import { AuthContext, type AuthMode, type AuthStatus, type User } from "./auth-context"

type LoginResult = {
  token: string
  expires_in: number
  user: User
}

const arrivedByInvite = captureInviteCode()

export function AuthProvider({ children }: { children: ReactNode }) {
  const { toast } = useToast()
  const language = useLanguage()
  const [user, setUserState] = useState<User | null>(null)
  const [status, setStatus] = useState<AuthStatus>(() => (getToken() ? "loading" : "ready"))
  const [dialogOpen, setDialogOpen] = useState(() => arrivedByInvite && !getToken())
  const [dialogMode, setDialogMode] = useState<AuthMode>(arrivedByInvite ? "register" : "login")
  const userRef = useRef<User | null>(null)

  const setUser = useCallback((next: User | null) => {
    setAmountsHidden(Boolean(next?.read_only))
    setUserState(next)
  }, [])

  useEffect(() => {
    userRef.current = user
  }, [user])

  const userId = user?.id
  const savedLanguage = user?.language
  const readOnly = user?.read_only

  useEffect(() => {
    if (!userId || readOnly || savedLanguage === undefined) return
    if (savedLanguage === null || (hasUnsyncedLanguage() && savedLanguage !== language)) {
      saveAccountLanguage(language).then(
        () => {
          if (currentLanguage() === language) markLanguageSynced()
          else markLanguageUnsynced()
          setUserState((prev) => (prev?.id === userId ? { ...prev, language } : prev))
        },
        () => undefined,
      )
      return
    }
    markLanguageSynced()
    adoptLanguage(savedLanguage).catch(() => {
      toast.error(t("请检查网络，或刷新页面后重试"), t("语言切换失败"))
    })
  }, [userId, readOnly, savedLanguage, language, toast])

  const openAuthDialog = useCallback((mode: AuthMode = "login", redirectTo?: string) => {
    setLoginRedirect(redirectTo ?? null)
    setDialogMode(mode)
    setDialogOpen(true)
  }, [])

  useEffect(() => {
    const token = getToken()
    if (!token) return
    const controller = new AbortController()
    request<User>("/api/auth/me", { signal: controller.signal })
      .then((next) => {
        if (getToken() === token) setUser(next)
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setStatus("ready")
      })
    return () => controller.abort()
  }, [setUser])

  useEffect(
    () =>
      onUnauthorized(() => {
        const previous = userRef.current
        setUser(null)
        if (!previous) return
        if (previous.read_only) {
          toast.error(t("链接已过期或已被作废"), t("只读访问已结束"))
          return
        }
        toast.error(t("请重新登录"), t("登录已过期"))
        openAuthDialog("login")
      }),
    [toast, openAuthDialog, setUser],
  )

  const login = useCallback(async (email: string, password: string) => {
    const result = await request<LoginResult>("/api/auth/login", {
      method: "POST",
      body: { email, password },
    })
    setToken(result.token)
    setUser(result.user)
    setDialogOpen(false)
    return result.user
  }, [setUser])

  const reloadUser = useCallback(async () => {
    const next = await request<User>("/api/auth/me")
    setUser(next)
    setStatus("ready")
  }, [setUser])

  useEffect(() => {
    let refreshing = false
    return onForbidden(() => {
      if (refreshing || userRef.current?.role !== "admin") return
      refreshing = true
      reloadUser()
        .catch(() => undefined)
        .finally(() => {
          refreshing = false
        })
    })
  }, [reloadUser])

  const logout = useCallback(async () => {
    const readOnly = userRef.current?.read_only
    userRef.current = null
    if (getToken() && !readOnly) {
      await request("/api/auth/logout", { method: "POST" }).catch(() => undefined)
    }
    clearToken()
    setUser(null)
  }, [setUser])

  const value = useMemo(
    () => ({
      user,
      status,
      dialogOpen,
      dialogMode,
      openAuthDialog,
      setDialogOpen,
      setDialogMode,
      login,
      reloadUser,
      logout,
    }),
    [user, status, dialogOpen, dialogMode, openAuthDialog, login, reloadUser, logout],
  )

  return <AuthContext value={value}>{children}</AuthContext>
}
