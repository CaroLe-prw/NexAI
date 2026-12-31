const TOKEN_KEY = "nexai.token"
const SHARE_TOKEN_KEY = "nexai.share-token"

export function getToken(): string | null {
  try {
    return sessionStorage.getItem(SHARE_TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string) {
  try {
    sessionStorage.removeItem(SHARE_TOKEN_KEY)
    localStorage.setItem(TOKEN_KEY, token)
  } catch {
    return
  }
}

export function setShareToken(token: string) {
  try {
    if (localStorage.getItem(TOKEN_KEY)) sessionStorage.setItem(SHARE_TOKEN_KEY, token)
    else localStorage.setItem(TOKEN_KEY, token)
  } catch {
    return
  }
}

export function clearToken() {
  try {
    if (sessionStorage.getItem(SHARE_TOKEN_KEY)) sessionStorage.removeItem(SHARE_TOKEN_KEY)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    return
  }
}
