import type { CSSProperties } from "react"

import { cn } from "@/lib/utils"

const ICON_URLS = import.meta.glob<string>("../../assets/providers/*.svg", {
  eager: true,
  import: "default",
  query: "?url&no-inline",
})

const FALLBACK_PALETTES = [
  "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400",
  "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
  "bg-teal-500/15 text-teal-600 dark:text-teal-400",
] as const

const PROVIDER_ICONS: ReadonlyArray<readonly [icon: string, pattern: RegExp]> = [
  ["aihubmix-color", /aihubmix/i],
  ["bedrock-color", /bedrock/i],
  ["nova-color", /amazon[_\s-]?nova/i],
  ["aws", /\baws|sagemaker|agentcore|amazon/i],
  ["vertexai-color", /vertex/i],
  ["googlecloud-color", /google[_\s-]?cloud/i],
  ["azureai-color", /azure[_\s-]?ai/i],
  ["azure-color", /azure/i],
  ["copilot-color", /365[_\s-]?copilot/i],
  ["githubcopilot", /github[_\s-]?copilot/i],
  ["github", /github/i],
  ["linuxdo-color", /^linux\.?do$/i],
  ["cloudflare-color", /cloudflare|clf_ai_gateway/i],
  ["vercel", /vercel/i],
  ["v0", /^v0$/i],
  ["openrouter-color", /openrouter/i],
  ["opencode", /opencode/i],
  ["openai", /openai|chatgpt|\bgpt\b/i],
  ["claude-color", /anthropic|claude/i],
  ["gemini-color", /gemini|google|\bpalm\b/i],
  ["deepseek-color", /deepseek/i],
  ["alibabacloud-color", /dashscope|qwen_ai_platform|qwencloud/i],
  ["qwen-color", /qwen|通义|千问/i],
  ["alibaba-color", /alibaba|阿里/i],
  ["mistral-color", /mistral|codestral/i],
  ["grok", /grok/i],
  ["xai", /(?:^|[^a-z])xai(?:[^a-z]|$)/i],
  ["groq", /groq/i],
  ["ollama", /ollama/i],
  ["meta-color", /(?:^|[^a-z])meta(?:[^a-z]|$)|meta_llama|\bllama\b/i],
  ["perplexity-color", /perplexity/i],
  ["fireworks-color", /fireworks/i],
  ["together-color", /together/i],
  ["deepinfra-color", /deepinfra/i],
  ["replicate", /replicate/i],
  ["databricks-color", /databricks/i],
  ["snowflake-color", /snowflake/i],
  ["hunyuan-color", /hunyuan|混元/i],
  ["tencent-color", /tencent|腾讯/i],
  ["ibm", /watsonx|\bibm\b/i],
  ["huggingface-color", /hugging\s?face|\bhf\b/i],
  ["cohere-color", /cohere/i],
  ["zai", /(?:^|[^a-z])z\.?ai(?:[^a-z]|$)/i],
  ["zhipu-color", /zhipu|bigmodel|智谱/i],
  ["chatglm-color", /glm/i],
  ["kimi", /kimi/i],
  ["moonshot", /moonshot|月之暗面/i],
  ["minimax-color", /minimax/i],
  ["lambda", /lambda/i],
  ["wandb-color", /wandb/i],
  ["novita-color", /novita/i],
  ["nebius", /nebius/i],
  ["baseten", /baseten/i],
  ["hyperbolic-color", /hyperbolic/i],
  ["doubao-color", /doubao|豆包/i],
  ["bytedance-color", /bytedance|字节/i],
  ["volcengine-color", /volcengine|火山/i],
  ["ai21", /ai21/i],
  ["aimlapi", /^aiml/i],
  ["anyscale-color", /anyscale/i],
  ["assemblyai-color", /assemblyai/i],
  ["bing-color", /\bbing/i],
  ["bfl", /black[_\s-]?forest|\bbfl\b/i],
  ["flux", /\bflux\b/i],
  ["cerebras", /cerebras/i],
  ["devin-color", /cognition|devin/i],
  ["crusoe-color", /crusoe/i],
  ["deepgram-color", /deepgram/i],
  ["duckduckgo-color", /duckduckgo/i],
  ["elevenlabs", /eleven[_\s-]?labs/i],
  ["empiriolabs-color", /empiriolabs/i],
  ["exa-color", /^exa(?:_ai)?$/i],
  ["fal-color", /^fal(?:_ai)?$/i],
  ["featherless-color", /featherless/i],
  ["firecrawl-color", /firecrawl/i],
  ["friendli", /friendli/i],
  ["gmicloud", /^gmi(?:_?cloud)?$/i],
  ["hostinger-color", /hostinger/i],
  ["huaweicloud-color", /huawei|华为/i],
  ["inception", /inception/i],
  ["jina", /jina/i],
  ["morph-color", /^morph$/i],
  ["nvidia-color", /nvidia/i],
  ["ovh", /ovh/i],
  ["recraft", /recraft/i],
  ["digitalocean", /digital[_\s-]?ocean|^gradient_ai$/i],
  ["runway", /runway/i],
  ["sambanova-color", /sambanova/i],
  ["scaleway", /scaleway/i],
  ["searxng-color", /searxng/i],
  ["stability-color", /stability/i],
  ["streamlake-color", /streamlake/i],
  ["tavily-color", /tavily/i],
  ["typesafeai", /^typesafe/i],
  ["voyage", /voyage/i],
  ["xiaomimimo", /xiaomi|\bmimo\b|小米/i],
  ["zoom-color", /^zoom/i],
  ["siliconcloud-color", /silicon(?:cloud|flow)|硅基/i],
  ["stepfun-color", /stepfun|阶跃/i],
  ["baidu-color", /baidu|百度/i],
  ["wenxin-color", /wenxin|ernie|文心/i],
  ["spark-color", /iflytek|讯飞/i],
  ["baichuan-color", /baichuan|百川/i],
  ["yi", /01\.?ai|零一/i],
]

function initialsForProvider(provider: string): string {
  const tokens = provider
    .trim()
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
  if (tokens.length >= 2) {
    return `${tokens[0].charAt(0)}${tokens[1].charAt(0)}`.toUpperCase()
  }
  const clean = tokens[0] ?? provider.trim()
  return clean.slice(0, 2).toUpperCase() || "?"
}

function paletteIndex(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  }
  return hash % FALLBACK_PALETTES.length
}

function maskStyle(url: string): CSSProperties {
  return { mask: `url("${url}") center / contain no-repeat` }
}

export function ProviderIcon({
  provider,
  login = false,
  className,
}: {
  provider: string
  login?: boolean
  className?: string
}) {
  const normalized = provider.trim()
  const icon =
    login && normalized === "google"
      ? "google-color"
      : PROVIDER_ICONS.find(([, pattern]) => pattern.test(normalized))?.[0]
  const url = icon && ICON_URLS[`../../assets/providers/${icon}.svg`]
  if (url) {
    return (
      <span
        aria-hidden="true"
        className={cn("inline-flex size-4 shrink-0 items-center justify-center", className)}
      >
        {icon.endsWith("-color") ? (
          <img src={url} alt="" className="size-full object-contain" />
        ) : (
          <span className="size-full bg-foreground" style={maskStyle(url)} />
        )}
      </span>
    )
  }

  const initials = initialsForProvider(normalized)
  const palette = FALLBACK_PALETTES[paletteIndex(normalized)]
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-[5px] font-mono text-[8.5px] leading-none font-bold tracking-tight select-none",
        palette,
        className,
      )}
    >
      {initials}
    </span>
  )
}
