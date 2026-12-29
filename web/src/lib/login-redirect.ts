const REDIRECT_KEY = "nexai.login-redirect"
const DEFAULT_PATH = "/console"

export function setLoginRedirect(path: string | null) {
  try {
    if (path) sessionStorage.setItem(REDIRECT_KEY, path)
    else sessionStorage.removeItem(REDIRECT_KEY)
  } catch {
    return
  }
}

export function takeLoginRedirect(): string {
  try {
    const path = sessionStorage.getItem(REDIRECT_KEY)
    sessionStorage.removeItem(REDIRECT_KEY)
    return path?.startsWith("/console/") ? path : DEFAULT_PATH
  } catch {
    return DEFAULT_PATH
  }
}
