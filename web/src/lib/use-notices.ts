import { useCallback, useEffect, useState } from "react"

import { listNotices, markNoticesRead, onNoticesChanged, type Notice } from "./notices"

const POLL_MS = 5 * 60 * 1000
const MIN_REFRESH_MS = 30 * 1000

export function useNotices(userId: string | undefined) {
  const [items, setItems] = useState<Notice[]>([])

  useEffect(() => {
    if (!userId) return
    let controller = new AbortController()
    let loadedAt = 0
    const load = () => {
      controller.abort()
      controller = new AbortController()
      const { signal } = controller
      loadedAt = Date.now()
      listNotices(signal)
        .then((next) => {
          if (!signal.aborted) setItems(next)
        })
        .catch(() => undefined)
    }
    const refresh = () => {
      if (!document.hidden && Date.now() - loadedAt >= MIN_REFRESH_MS) load()
    }
    load()
    const timer = window.setInterval(refresh, POLL_MS)
    document.addEventListener("visibilitychange", refresh)
    const unsubscribe = onNoticesChanged(load)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", refresh)
      unsubscribe()
    }
  }, [userId])

  const markRead = useCallback((targets: Notice[]) => {
    const unread = targets.filter((notice) => !notice.is_read)
    if (unread.length === 0) return
    const ids = new Set(unread.map((notice) => notice.id))
    setItems((prev) =>
      prev.map((notice) => (ids.has(notice.id) ? { ...notice, is_read: true } : notice)),
    )
    markNoticesRead(unread).catch(() => undefined)
  }, [])

  return { items, markRead }
}
