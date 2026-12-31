import { request } from "./api"

type Drawing = { id: number; svg: string }
type Waiting = { resolve: (svg: string | null) => void; reject: (error: unknown) => void }

const BATCH_SIZE = 12
const BATCH_DELAY_MS = 40
const STORE_NAME = "nexai-market-drawings"
const MAX_STORED = 300

const loaded = new Map<number, Promise<string | null>>()
const queues = { guest: new Map<number, Waiting>(), member: new Map<number, Waiting>() }

export function loadDrawing(id: number, guest: boolean): Promise<string | null> {
  const known = loaded.get(id)
  if (known) return known
  const pending = readStored(id).then((stored) => stored ?? enqueue(id, guest))
  loaded.set(id, pending)
  const forget = () => loaded.delete(id)
  pending.then((svg) => {
    if (svg === null) forget()
  }, forget)
  return pending
}

function enqueue(id: number, guest: boolean): Promise<string | null> {
  const queue = guest ? queues.guest : queues.member
  return new Promise((resolve, reject) => {
    if (queue.size === 0) setTimeout(() => flush(queue, guest), BATCH_DELAY_MS)
    queue.set(id, { resolve, reject })
  })
}

function flush(queue: Map<number, Waiting>, guest: boolean) {
  const waiting = [...queue]
  queue.clear()
  for (let start = 0; start < waiting.length; start += BATCH_SIZE) {
    void fetchBatch(new Map(waiting.slice(start, start + BATCH_SIZE)), guest)
  }
}

async function fetchBatch(batch: Map<number, Waiting>, guest: boolean) {
  const path = guest ? "/api/public/market/drawings" : "/api/market/drawings"
  try {
    const data = await request<{ items?: Drawing[] }>(`${path}?ids=${[...batch.keys()].join(",")}`)
    const items = data?.items ?? []
    const found = new Map(items.map((item) => [item.id, item.svg]))
    for (const [id, { resolve }] of batch) resolve(found.get(id) ?? null)
    void store(items)
  } catch (error) {
    for (const { reject } of batch.values()) reject(error)
  }
}

function storeUrl(id: number): string {
  return `/market-drawings/${id}`
}

async function readStored(id: number): Promise<string | null> {
  try {
    const stored = await caches.open(STORE_NAME).then((cache) => cache.match(storeUrl(id)))
    return stored ? await stored.text() : null
  } catch {
    return null
  }
}

async function store(items: Drawing[]) {
  try {
    const cache = await caches.open(STORE_NAME)
    await Promise.all(items.map(({ id, svg }) => cache.put(storeUrl(id), new Response(svg))))
    const keys = await cache.keys()
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_STORED)).map((key) => cache.delete(key)))
  } catch {
    return
  }
}
