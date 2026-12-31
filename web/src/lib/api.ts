import { clearToken, getToken } from "./auth-token"
import { send, type TransportResponse } from "./secure-transport"

import { serverMessage, t } from "@/lib/i18n"

export type ApiResult<T> = {
  code: number
  message: string
  data: T | null
}

export const NETWORK_ERROR_CODE = -1
export const UNAUTHORIZED_CODE = 40100
const FORBIDDEN_CODE = 40300

export class ApiError extends Error {
  readonly code: number

  constructor(code: number, message: string) {
    super(message)
    this.name = "ApiError"
    this.code = code
  }
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
  body?: unknown
  signal?: AbortSignal
}

const unauthorizedListeners = new Set<() => void>()

export function onUnauthorized(listener: () => void) {
  unauthorizedListeners.add(listener)
  return () => {
    unauthorizedListeners.delete(listener)
  }
}

const forbiddenListeners = new Set<() => void>()

export function onForbidden(listener: () => void) {
  forbiddenListeners.add(listener)
  return () => {
    forbiddenListeners.delete(listener)
  }
}

function isApiResult(value: unknown): value is ApiResult<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { code?: unknown }).code === "number"
  )
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const hasBody = options.body !== undefined
  const token = getToken()

  let response: TransportResponse
  try {
    response = await send(path, {
      method: options.method ?? (hasBody ? "POST" : "GET"),
      body: hasBody ? JSON.stringify(options.body) : undefined,
      token,
      signal: options.signal,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error
    throw new ApiError(NETWORK_ERROR_CODE, t("无法连接服务器，请检查网络后重试"))
  }

  const result = response.body
  if (!isApiResult(result)) {
    throw new ApiError(NETWORK_ERROR_CODE, t("服务器异常（HTTP {{status}}），请稍后重试", { status: response.status }))
  }
  if (result.code === UNAUTHORIZED_CODE && token && token === getToken()) {
    clearToken()
    unauthorizedListeners.forEach((listener) => listener())
  }
  if (result.code === FORBIDDEN_CODE && token === getToken()) {
    forbiddenListeners.forEach((listener) => listener())
  }
  if (result.code !== 0) {
    throw new ApiError(result.code, (result.message && serverMessage(result.code, result.message)) || t("请求失败，请重试"))
  }
  return result.data as T
}

export function errorMessage(error: unknown, fallback = t("操作失败，请重试")): string {
  return error instanceof ApiError ? error.message : fallback
}

export type Page<T> = {
  items: T[]
  total: number
  next_cursor: string | null
}

export function withQuery(
  path: string,
  params: Record<string, string | number | boolean | null | undefined>,
) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "" || value === false) continue
    search.set(key, String(value))
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

export function normalizePage<T>(page: Partial<Page<T>> | null | undefined): Page<T> {
  const items = page?.items ?? []
  return {
    items,
    total: page?.total ?? items.length,
    next_cursor: page?.next_cursor ?? null,
  }
}
