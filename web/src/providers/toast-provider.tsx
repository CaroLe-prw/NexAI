import { CircleCheckIcon, CircleXIcon, InfoIcon, XIcon } from "lucide-react"
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

import { t } from "@/lib/i18n"
import { cn } from "@/lib/utils"

import { ToastContext, type ToastFn, type ToastType } from "./toast-context"

type ToastItem = {
  id: number
  type: ToastType
  title?: string
  message: string
}

const MAX_VISIBLE = 4

let nextId = 0

const PRESETS: Record<ToastType, { icon: typeof InfoIcon; tone: string; timeout: number }> = {
  success: { icon: CircleCheckIcon, tone: "text-success", timeout: 3000 },
  error: { icon: CircleXIcon, tone: "text-destructive", timeout: 5000 },
  info: { icon: InfoIcon, tone: "text-primary", timeout: 3000 },
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.filter((item) => item.id !== id))
  }, [])

  const push = useCallback((type: ToastType, message: string, title?: string) => {
    const id = ++nextId
    setItems((list) => [...list, { id, type, title, message }].slice(-MAX_VISIBLE))
  }, [])

  const toast = useMemo<ToastFn>(
    () =>
      Object.assign((message: string, title?: string) => push("info", message, title), {
        success: (message: string, title?: string) => push("success", message, title),
        error: (message: string, title?: string) => push("error", message, title),
      }),
    [push],
  )

  const value = useMemo(() => ({ toast }), [toast])

  return (
    <ToastContext value={value}>
      {children}
      {createPortal(
        <div
          data-slot="toast-viewport"
          aria-live="polite"
          className="pointer-events-none fixed top-4 right-4 z-[70] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2"
        >
          {items.map((item) => (
            <ToastCard key={item.id} item={item} onDismiss={dismiss} />
          ))}
        </div>,
        document.body,
      )}
    </ToastContext>
  )
}

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  const preset = PRESETS[item.type]
  const Icon = preset.icon
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (paused) return
    const timer = window.setTimeout(() => onDismiss(item.id), preset.timeout)
    return () => window.clearTimeout(timer)
  }, [paused, item.id, preset.timeout, onDismiss])

  return (
    <div
      role={item.type === "error" ? "alert" : "status"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="pointer-events-auto flex animate-in items-start gap-3 rounded-xl border bg-card px-4 py-3 text-card-foreground shadow-lg fade-in slide-in-from-right-4"
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", preset.tone)} />
      <div className="min-w-0 flex-1 space-y-0.5">
        {item.title && <p className="text-sm font-semibold">{item.title}</p>}
        <p className={cn("break-words", item.title ? "text-xs text-muted-foreground" : "text-sm")}>
          {item.message}
        </p>
      </div>
      <button
        type="button"
        aria-label={t("关闭提示")}
        onClick={() => onDismiss(item.id)}
        className="-mt-0.5 -mr-1.5 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <XIcon className="size-3.5" />
      </button>
    </div>
  )
}
