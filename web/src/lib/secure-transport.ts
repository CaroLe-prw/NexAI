type SecureSession = {
  id: string
  requestKey: CryptoKey
  responseKey: CryptoKey
  clockOffsetMs: number
  renewAtMs: number
}

type HandshakeResult = {
  code: number
  data: { id: string; key: string; expires_in: number; server_time_ms: number } | null
}

export type TransportRequest = {
  method: string
  body?: string
  token: string | null
  signal?: AbortSignal
}

export type TransportResponse = { status: number; body: unknown }

const HEADER = "x-secure"
const VERSION = "v1"
const HANDSHAKE_PATH = "/api/secure/handshake"
const HKDF_INFO = "nexai-api-v1"
const NONCE_BYTES = 12
const GZIP = 1
const RENEW_BEFORE_MS = 60_000
const SECURE_EXPIRED_CODE = 40110
const enabled = import.meta.env.PROD || import.meta.env.VITE_API_ENCRYPTION === "on"
const encoder = new TextEncoder()
const decoder = new TextDecoder()

let current: Promise<SecureSession | null> | null = null

function toBase64Url(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let offset = 0
  for (const part of parts) {
    joined.set(part, offset)
    offset += part.length
  }
  return joined
}

async function handshake(): Promise<SecureSession | null> {
  if (!enabled || !globalThis.crypto?.subtle) return null
  const algorithm = { name: "ECDH", namedCurve: "P-256" }
  const pair = await crypto.subtle.generateKey(algorithm, false, ["deriveBits"])
  const clientKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))
  const response = await fetch(HANDSHAKE_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: toBase64Url(clientKey) }),
  })
  if (response.status === 404) return null
  const result = (await response.json()) as HandshakeResult
  if (result.code !== 0 || !result.data) throw new Error("secure handshake failed")

  const serverKey = fromBase64Url(result.data.key)
  const shared = await crypto.subtle.deriveBits(
    {
      name: "ECDH",
      public: await crypto.subtle.importKey("raw", serverKey, algorithm, false, []),
    },
    pair.privateKey,
    256,
  )
  const material = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: concat(clientKey, serverKey),
        info: encoder.encode(HKDF_INFO),
      },
      await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]),
      512,
    ),
  )
  return {
    id: result.data.id,
    requestKey: await crypto.subtle.importKey("raw", material.slice(0, 32), "AES-GCM", false, [
      "encrypt",
    ]),
    responseKey: await crypto.subtle.importKey("raw", material.slice(32), "AES-GCM", false, [
      "decrypt",
    ]),
    clockOffsetMs: result.data.server_time_ms - Date.now(),
    renewAtMs: Date.now() + result.data.expires_in * 1000 - RENEW_BEFORE_MS,
  }
}

async function session(): Promise<SecureSession | null> {
  const pending = (current ??= handshake())
  try {
    const active = await pending
    if (!active || Date.now() < active.renewAtMs) return active
  } catch (error) {
    if (current === pending) current = null
    throw error
  }
  if (current === pending) current = null
  return session()
}

async function seal(key: CryptoKey, context: string, plain: Uint8Array<ArrayBuffer>) {
  const iv = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(context) },
    key,
    plain,
  )
  return concat(iv, new Uint8Array(sealed))
}

async function open(key: CryptoKey, context: string, sealed: Uint8Array<ArrayBuffer>) {
  const packed = new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: sealed.slice(0, NONCE_BYTES),
        additionalData: encoder.encode(context),
      },
      key,
      sealed.slice(NONCE_BYTES),
    ),
  )
  const content = packed.slice(1)
  if (packed[0] !== GZIP) return decoder.decode(content)
  const stream = new Blob([content]).stream().pipeThrough(new DecompressionStream("gzip"))
  return new Response(stream).text()
}

async function sendPlain(path: string, request: TransportRequest): Promise<TransportResponse> {
  const headers: Record<string, string> = {}
  if (request.body !== undefined) headers["Content-Type"] = "application/json"
  if (request.token) headers.Authorization = `Bearer ${request.token}`
  const response = await fetch(path, {
    method: request.method,
    headers,
    body: request.body,
    signal: request.signal,
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

async function sendEncrypted(
  active: SecureSession,
  path: string,
  request: TransportRequest,
): Promise<TransportResponse> {
  const url = new URL(path, window.location.origin)
  const time = Math.round(Date.now() + active.clockOffsetMs)
  const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(16)))
  const context = [VERSION, request.method, url.pathname, time, nonce].join("\n")
  const head = JSON.stringify({
    query: url.search.slice(1),
    token: request.token,
    has_body: request.body !== undefined,
  })
  const [sealedHead, sealedBody] = await Promise.all([
    seal(active.requestKey, `${context}\nhead`, encoder.encode(head)),
    request.body === undefined
      ? undefined
      : seal(active.requestKey, `${context}\nbody`, encoder.encode(request.body)),
  ])
  const response = await fetch(url.pathname, {
    method: request.method,
    headers: {
      [HEADER]: [VERSION, active.id, time, nonce, toBase64Url(sealedHead)].join("."),
      ...(sealedBody ? { "Content-Type": "application/octet-stream" } : {}),
    },
    body: sealedBody,
    signal: request.signal,
  })
  if (!response.headers.has(HEADER)) {
    return { status: response.status, body: await response.json().catch(() => null) }
  }
  const sealed = new Uint8Array(await response.arrayBuffer())
  const text = await open(active.responseKey, `${context}\nresponse\n${response.status}`, sealed)
  return { status: response.status, body: JSON.parse(text) as unknown }
}

function isExpired(response: TransportResponse): boolean {
  return (response.body as { code?: unknown } | null)?.code === SECURE_EXPIRED_CODE
}

export async function send(path: string, request: TransportRequest): Promise<TransportResponse> {
  const active = await session()
  const used = current
  request.signal?.throwIfAborted()
  if (!active) return sendPlain(path, request)
  const response = await sendEncrypted(active, path, request)
  if (!isExpired(response)) return response
  if (current === used) current = null
  const renewed = await session()
  request.signal?.throwIfAborted()
  return renewed ? sendEncrypted(renewed, path, request) : sendPlain(path, request)
}
