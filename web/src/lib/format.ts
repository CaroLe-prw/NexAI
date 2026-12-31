const MICRO_UNIT = 1_000_000
const BPS_UNIT = 10_000

export const HIDDEN_AMOUNT = "****"

let amountsHidden = false

export function setAmountsHidden(hidden: boolean) {
  amountsHidden = hidden
}

export function areAmountsHidden(): boolean {
  return amountsHidden
}

export function formatMicrosExact(micros: number): string {
  return amountsHidden ? HIDDEN_AMOUNT : micros.toLocaleString("en-US")
}

/** 将微美元 (micros) 格式化为美元字符串，例如 3_000_000 -> "$3.00" */
export function formatUsdFromMicros(micros: number, digits = 2): string {
  if (amountsHidden) return HIDDEN_AMOUNT
  const usd = micros / MICRO_UNIT
  return `$${usd.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`
}

/** 将微美元单价格式化为不带千分位或紧凑展示的价格，自动保留必要小数位（最少 2 位，最多 4 位） */
export function formatUnitPrice(micros: number): string {
  const usd = micros / MICRO_UNIT
  const hasSubCent = micros % 10_000 !== 0
  return `$${usd.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: hasSubCent ? 4 : 2,
  })}`
}

/** 美元输入字符串转 micros 整数 */
export function usdInputToMicros(input: string): number | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0) return null
  return Math.round(num * MICRO_UNIT)
}

/** micros 转输入框字符串 */
export function microsToUsdInput(micros: number | null): string {
  if (micros === null) return ""
  const usd = micros / MICRO_UNIT
  return Number(usd.toFixed(6)).toString()
}

/** 基点 (bps) 转倍率，例如 8500 -> "0.85x"，20000 -> "2.00x" */
export function formatMultiplierFromBps(bps: number): string {
  const fixed = (bps / BPS_UNIT).toFixed(4).replace(/0+$/, "")
  const [whole, fraction = ""] = fixed.split(".")
  return `${whole}.${fraction.padEnd(2, "0")}x`
}

/** 倍率输入转 bps，例如 "1.5" -> 15000 */
export function multiplierInputToBps(input: string): number | null {
  const num = Number(input.trim())
  if (!Number.isFinite(num) || num <= 0) return null
  return Math.round(num * BPS_UNIT)
}

/** 基点 (bps) 转百分比，例如 500 -> "5.00%" */
export function formatPercentFromBps(bps: number): string {
  const pct = (bps / BPS_UNIT) * 100
  const isWhole = bps % 100 === 0
  return `${pct.toFixed(isWhole ? 1 : 2)}%`
}

/** 百分比输入转 bps，例如 "5" -> 500 */
export function percentInputToBps(input: string): number | null {
  const num = Number(input.trim())
  if (!Number.isFinite(num) || num < 0 || num > 100) return null
  return Math.round((num / 100) * BPS_UNIT)
}

/** 格式化上下文长度或 Token 数量，例如 200000 -> "200K"，1000000 -> "1M" */
export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000_000) {
    return `${(tokens / 1_000_000_000).toFixed(1)}B`
  }
  if (tokens >= 1_000_000) {
    const val = tokens / 1_000_000
    return `${Number.isInteger(val) ? val : val.toFixed(1)}M`
  }
  if (tokens >= 1_000) {
    const val = tokens / 1_000
    return `${Number.isInteger(val) ? val : val.toFixed(1)}K`
  }
  return tokens.toLocaleString("en-US")
}

export function formatTimestampMinutes(ms: number | null): string {
  if (ms === null) return "—"
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatDurationMs(ms: number | null): string {
  if (ms === null) return "—"
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(2)}s`
}
