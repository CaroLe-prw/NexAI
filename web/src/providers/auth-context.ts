import { createContext, useContext } from "react"

import type { AdminAccess } from "@/lib/admin-access"
import type { Language } from "@/lib/i18n"

export type AuthMode = "login" | "register" | "forgot"

export type User = {
  id: string
  email: string
  display_name: string | null
  role: "user" | "admin"
  language?: Language | null
  read_only?: boolean
  admin?: AdminAccess | null
}

export type AuthStatus = "loading" | "ready"

export type AuthContextValue = {
  user: User | null
  status: AuthStatus
  /** 登录/注册弹窗状态 */
  dialogOpen: boolean
  dialogMode: AuthMode
  openAuthDialog: (mode?: AuthMode, redirectTo?: string) => void
  setDialogOpen: (open: boolean) => void
  setDialogMode: (mode: AuthMode) => void
  login: (email: string, password: string) => Promise<User>
  /** 已有令牌时重新拉取当前用户（第三方登录回调用） */
  reloadUser: () => Promise<void>
  logout: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuth 必须在 <AuthProvider> 内使用")
  return ctx
}
