import { createContext, useContext } from "react"

export type ToastType = "success" | "error" | "info"

export type ToastFn = ((message: string, title?: string) => void) & {
  success: (message: string, title?: string) => void
  error: (message: string, title?: string) => void
}

export type ToastContextValue = {
  toast: ToastFn
}

export const ToastContext = createContext<ToastContextValue | null>(null)

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error("useToast 必须在 <ToastProvider> 内使用")
  return ctx
}
