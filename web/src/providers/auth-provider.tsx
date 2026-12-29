import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { onUnauthorized, request } from "@/lib/api"
import { clearToken, getToken, setToken } from "@/lib/auth-token"
import { setLoginRedirect } from "@/lib/login-redirect"

import { useToast } from "./toast-context"
import { AuthContext, type AuthMode, type AuthStatus, type User } from "./auth-context"

type LoginResult = {
  token: string
  expires_in: number
  user: User
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { toast } = useToast()
  const [user, setUser] = useState<User | null>(null)
  const [status, setStatus] = useState<AuthStatus>(() => (getToken() ? "loading" : "ready"))
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogMode, setDialogMode] = useState<AuthMode>("login")
  const userRef = useRef<User | null>(null)

  useEffect(() => {
    userRef.current = user
  }, [user])

  const openAuthDialog = useCallback((mode: AuthMode = "login", redirectTo?: string) => {
    setLoginRedirect(redirectTo ?? null)
    setDialogMode(mode)
    setDialogOpen(true)
  }, [])

  useEffect(() => {
    if (!getToken()) return
    const controller = new AbortController()
    request<User>("/api/auth/me", { signal: controller.signal })
      .then(setUser)
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setStatus("ready")
      })
    return () => controller.abort()
  }, [])

  useEffect(
    () =>
      onUnauthorized(() => {
        const wasLoggedIn = userRef.current !== null
        setUser(null)
        if (!wasLoggedIn) return
        toast.error("请重新登录", "登录已过期")
        openAuthDialog("login")
      }),
    [toast, openAuthDialog],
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
  }, [])

  const reloadUser = useCallback(async () => {
    const next = await request<User>("/api/auth/me")
    setUser(next)
    setStatus("ready")
  }, [])

  const logout = useCallback(async () => {
    userRef.current = null
    if (getToken()) {
      await request("/api/auth/logout", { method: "POST" }).catch(() => undefined)
    }
    clearToken()
    setUser(null)
  }, [])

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
