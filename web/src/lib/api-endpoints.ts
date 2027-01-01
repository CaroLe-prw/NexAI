import { useEffect, useSyncExternalStore } from "react"

import { request } from "./api"
import { GATEWAY_ORIGIN } from "./runtime-config"

export type ApiEndpoint = {
  name: string
  url: string
}

export const MAX_API_ENDPOINTS = 10
export const MAX_ENDPOINT_NAME_CHARS = 20

let endpoints: ApiEndpoint[] | null = null
let loading: Promise<ApiEndpoint[]> | null = null
const listeners = new Set<() => void>()

function store(items: ApiEndpoint[]): ApiEndpoint[] {
  endpoints = items
  listeners.forEach((listener) => listener())
  return items
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export async function fetchApiEndpoints(signal?: AbortSignal): Promise<ApiEndpoint[]> {
  const data = await request<{ items?: ApiEndpoint[] }>("/api/public/endpoints", { signal })
  return store(data?.items ?? [])
}

function loadApiEndpoints(): Promise<ApiEndpoint[]> {
  if (endpoints) return Promise.resolve(endpoints)
  loading ??= fetchApiEndpoints()
    .catch(() => [])
    .finally(() => {
      loading = null
    })
  return loading
}

export async function saveApiEndpoints(items: ApiEndpoint[]): Promise<ApiEndpoint[]> {
  const data = await request<{ items?: ApiEndpoint[] }>("/api/admin/endpoints", {
    method: "PUT",
    body: { items },
  })
  return store(data?.items ?? items)
}

export async function loadGatewayOrigin(): Promise<string> {
  return (await loadApiEndpoints())[0]?.url ?? GATEWAY_ORIGIN
}

export function useApiEndpoints(): ApiEndpoint[] | null {
  const items = useSyncExternalStore(subscribe, () => endpoints)
  useEffect(() => {
    void loadApiEndpoints()
  }, [])
  return items
}

export function useGatewayOrigin(): string {
  return useApiEndpoints()?.[0]?.url ?? GATEWAY_ORIGIN
}

export function parseEndpointUrl(input: string): string | null {
  try {
    const url = new URL(input.trim())
    const plain =
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/"
    return plain ? url.origin : null
  } catch {
    return null
  }
}
