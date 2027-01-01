import { useSyncExternalStore } from "react"

import { request } from "./api"

export type MenuAudience = "all" | "merchant" | "admin"
export type MenuOpenMode = "embed" | "window"

export type CustomMenu = {
  id: string
  name: string
  url: string
  audience: MenuAudience
  open_mode: MenuOpenMode
  hide_open_button: boolean
  icon_svg: string | null
}

export type CustomMenuInput = Omit<CustomMenu, "id"> & { id: string | null }

export type CustomMenuList<T = CustomMenu> = {
  items: T[]
  redeem_shop_url: string | null
}

export const MAX_CUSTOM_MENUS = 20
export const MAX_MENU_NAME_CHARS = 20
export const MAX_MENU_ICON_BYTES = 20 * 1024

const ADMIN_PATH = "/api/admin/custom-menus"

let menus: CustomMenuList | null = null
const listeners = new Set<() => void>()

function store(next: CustomMenuList | null) {
  menus = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function normalize(data: Partial<CustomMenuList> | null): CustomMenuList {
  return { items: data?.items ?? [], redeem_shop_url: data?.redeem_shop_url ?? null }
}

export function clearConsoleMenus() {
  store(null)
}

export async function loadConsoleMenus(signal?: AbortSignal) {
  store(normalize(await request<Partial<CustomMenuList>>("/api/console/menus", { signal })))
}

export function useConsoleMenus(): CustomMenuList | null {
  return useSyncExternalStore(subscribe, () => menus)
}

export async function getCustomMenus(signal?: AbortSignal): Promise<CustomMenuList> {
  return normalize(await request<Partial<CustomMenuList>>(ADMIN_PATH, { signal }))
}

export async function saveCustomMenus(
  input: CustomMenuList<CustomMenuInput>,
): Promise<CustomMenuList> {
  return normalize(
    await request<Partial<CustomMenuList>>(ADMIN_PATH, { method: "PUT", body: input }),
  )
}

export function customMenuPath(id: string): string {
  return `/console/pages/${encodeURIComponent(id)}`
}

export function parsePageUrl(input: string): string | null {
  try {
    const url = new URL(input.trim())
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null
  } catch {
    return null
  }
}
