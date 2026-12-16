import { createContext, useContext } from "react"

export type AuthMode = "login" | "register"

export type User = {
  id: string
  email: string
  display_name: string | null
  role: "user" | "admin"
}

export type AuthStatus = "loading" | "ready"

export type AuthContextValue = {
  user: User | null
  status: AuthStatus
  /** 登录/注册弹窗状态 */
  dialogOpen: boolean
  dialogMode: AuthMode
  openAuthDialog: (mode?: AuthMode) => void
  setDialogOpen: (open: boolean) => void
  setDialogMode: (mode: AuthMode) => void
  login: (email: string, password: string) => Promise<User>
  logout: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuth 必须在 <AuthProvider> 内使用")
  return ctx
}
