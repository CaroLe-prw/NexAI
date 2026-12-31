import { useCallback, useEffect, useMemo, useState } from "react"

import { errorMessage, type Page } from "./api"

import { t } from "@/lib/i18n"

export type PageRequest = { page: number; limit: number }

export const PAGE_SIZE_OPTIONS = [20, 50, 100] as const

type PagedState<T> = {
  items: T[]
  total: number
  error: string | null
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError"
}

export function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

export function usePagedList<T extends { id: string | number }>(
  load: (request: PageRequest, signal?: AbortSignal) => Promise<Page<T>>,
  enabled = true,
  fallbackError = t("列表加载失败"),
) {
  const [state, setState] = useState<PagedState<T>>({ items: [], total: 0, error: null })
  const [position, setPosition] = useState({ load, page: 1 })
  const [pageSize, setPageSizeState] = useState<number>(PAGE_SIZE_OPTIONS[0])
  const [reloadToken, setReloadToken] = useState(0)
  const [loadedToken, setLoadedToken] = useState<object | null>(null)
  const page = position.load === load ? position.page : 1
  const token = useMemo(
    () => ({ load, page, pageSize, reloadToken }),
    [load, page, pageSize, reloadToken],
  )

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    token
      .load({ page: token.page, limit: token.pageSize }, controller.signal)
      .then((result) => {
        const lastPage = Math.max(1, Math.ceil(result.total / token.pageSize))
        if (result.items.length === 0 && token.page > lastPage) {
          setPosition({ load: token.load, page: lastPage })
          return
        }
        setState({ items: result.items, total: result.total, error: null })
      })
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        setState((prev) => ({ ...prev, error: errorMessage(error, fallbackError) }))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadedToken(token)
      })
    return () => controller.abort()
  }, [enabled, token, fallbackError])

  const setPage = useCallback((next: number) => setPosition({ load, page: next }), [load])

  const setPageSize = useCallback(
    (next: number) => {
      setPageSizeState(next)
      setPosition({ load, page: 1 })
    },
    [load],
  )

  const reload = useCallback(() => setReloadToken((n) => n + 1), [])

  const replaceItem = useCallback((item: T) => {
    setState((prev) => ({
      ...prev,
      items: prev.items.map((existing) => (existing.id === item.id ? item : existing)),
    }))
  }, [])

  const upsertItem = useCallback((item: T) => {
    setState((prev) =>
      prev.items.some((existing) => existing.id === item.id)
        ? {
            ...prev,
            items: prev.items.map((existing) => (existing.id === item.id ? item : existing)),
          }
        : { ...prev, items: [item, ...prev.items], total: prev.total + 1 },
    )
  }, [])

  return {
    items: state.items,
    total: state.total,
    error: state.error,
    loading: enabled && loadedToken !== token,
    page,
    pageSize,
    setPage,
    setPageSize,
    reload,
    replaceItem,
    upsertItem,
  }
}

export function usePagedRows<T>(rows: T[], filterKey: string) {
  const [position, setPosition] = useState({ filterKey, page: 1 })
  const [pageSize, setPageSizeState] = useState<number>(PAGE_SIZE_OPTIONS[0])
  const lastPage = Math.max(1, Math.ceil(rows.length / pageSize))
  const page = position.filterKey === filterKey ? Math.min(position.page, lastPage) : 1

  return {
    items: rows.slice((page - 1) * pageSize, page * pageSize),
    total: rows.length,
    error: null,
    loading: false,
    page,
    pageSize,
    setPage: (next: number) => setPosition({ filterKey, page: next }),
    setPageSize: (next: number) => {
      setPageSizeState(next)
      setPosition({ filterKey, page: 1 })
    },
    reload: () => {},
  }
}
