import { useCallback, useEffect, useMemo, useState } from "react"

import { errorMessage, type Page } from "./api"

type PagedState<T> = {
  items: T[]
  total: number
  cursor: string | null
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
  load: (cursor: string | null, signal?: AbortSignal) => Promise<Page<T>>,
  enabled = true,
  fallbackError = "列表加载失败",
) {
  const [state, setState] = useState<PagedState<T>>({
    items: [],
    total: 0,
    cursor: null,
    error: null,
  })
  const [reloadToken, setReloadToken] = useState(0)
  const [loadedToken, setLoadedToken] = useState<object | null>(null)
  const [moreLoading, setMoreLoading] = useState(false)
  const token = useMemo(() => ({ load, reloadToken }), [load, reloadToken])

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    token
      .load(null, controller.signal)
      .then((page) =>
        setState({
          items: page.items,
          total: page.total,
          cursor: page.next_cursor,
          error: null,
        }),
      )
      .catch((error: unknown) => {
        if (isAbortError(error)) return
        setState((prev) => ({
          ...prev,
          error: errorMessage(error, fallbackError),
        }))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadedToken(token)
      })
    return () => controller.abort()
  }, [enabled, token, fallbackError])

  const loadMore = useCallback(async () => {
    if (!state.cursor || moreLoading) return
    setMoreLoading(true)
    try {
      const page = await load(state.cursor)
      setState((prev) => ({
        ...prev,
        items: [...prev.items, ...page.items.filter((i) => !prev.items.some((p) => p.id === i.id))],
        total: page.total,
        cursor: page.next_cursor,
      }))
    } finally {
      setMoreLoading(false)
    }
  }, [load, moreLoading, state.cursor])

  const reload = useCallback(() => setReloadToken((n) => n + 1), [])

  const replaceItem = useCallback((item: T) => {
    setState((prev) => ({
      ...prev,
      items: prev.items.map((existing) => (existing.id === item.id ? item : existing)),
    }))
  }, [])

  return {
    items: state.items,
    total: state.total,
    hasMore: state.cursor !== null,
    error: state.error,
    loading: enabled && loadedToken !== token,
    moreLoading,
    loadMore,
    reload,
    replaceItem,
  }
}
