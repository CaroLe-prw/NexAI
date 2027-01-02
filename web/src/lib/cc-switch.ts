import type { ChannelProtocol } from "./channels"

export type CcSwitchApp = "claude" | "codex" | "gemini"

export const CC_SWITCH_APPS: Record<
  CcSwitchApp,
  { label: string; protocol: ChannelProtocol; path: string; modelRequired: boolean }
> = {
  claude: { label: "Claude Code", protocol: "anthropic", path: "", modelRequired: false },
  codex: { label: "Codex", protocol: "openai", path: "/v1", modelRequired: true },
  gemini: { label: "Gemini CLI", protocol: "gemini", path: "", modelRequired: false },
}

export const CC_SWITCH_URL = "https://github.com/farion1231/cc-switch/releases/latest"

const USAGE_INTERVAL_MINUTES = 30

export function preferredCodexModel(models: string[]): string | undefined {
  const newestFirst = [...models].sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
  return (
    newestFirst.find((id) => /^gpt-\d+(\.\d+)?$/.test(id)) ??
    newestFirst.find((id) => id.startsWith("gpt-")) ??
    models[0]
  )
}

const USAGE_SCRIPT = `({
  request: {
    url: "{{baseUrl}}".replace(/\\/+$/, "").replace(/\\/v1$/, "") + "/v1/usage",
    method: "GET",
    headers: {
      "Authorization": "Bearer {{apiKey}}",
      "User-Agent": "cc-switch/1.0"
    }
  },
  extractor: function (response) {
    var quota = response.quota || {};
    var failed = response.error && response.error.message;
    var result = {
      isValid: !failed && response.isValid !== false,
      planName: response.planName,
      unit: response.unit || "USD"
    };
    if (typeof response.remaining === "number") result.remaining = response.remaining;
    if (quota.limit > 0) {
      result.used = quota.used;
      result.total = quota.limit;
    }
    if (failed) result.invalidMessage = failed;
    return result;
  }
})`

export function ccSwitchLink({
  app,
  name,
  origin,
  apiKey,
  model,
  withBalance,
}: {
  app: CcSwitchApp
  name: string
  origin: string
  apiKey: string
  model: string | null
  withBalance: boolean
}): string {
  const params = new URLSearchParams({
    resource: "provider",
    app,
    name,
    homepage: window.location.origin,
    endpoint: `${origin}${CC_SWITCH_APPS[app].path}`,
    apiKey,
  })
  if (model) params.set("model", model)
  if (withBalance) {
    params.set("usageEnabled", "true")
    params.set("usageScript", btoa(USAGE_SCRIPT))
    params.set("usageAutoInterval", String(USAGE_INTERVAL_MINUTES))
  }
  return `ccswitch://v1/import?${params.toString()}`
}
