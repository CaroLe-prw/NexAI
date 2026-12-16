import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

type IconProps = {
  className?: string
}

type ProviderMatcher = {
  id: string
  pattern: RegExp
  render: (className: string) => ReactNode
}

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

const PROVIDER_MATCHERS: ProviderMatcher[] = [
  {
    id: "bedrock",
    pattern: /bedrock|aws/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 2.75 4 7.35v9.3l8 4.6 8-4.6v-9.3l-8-4.6Z"
          fill="#FF9900"
          fillOpacity={0.16}
          stroke="#FF9900"
          strokeWidth={1.75}
          strokeLinejoin="round"
        />
        <path
          d="M4.5 7.7 12 12l7.5-4.3M12 12v9"
          stroke="#FF9900"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "vertex_ai",
    pattern: /vertex_ai|vertex/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 3 4.5 7.5v9L12 21l7.5-4.5v-9L12 3Z"
          stroke="#4285F4"
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
        <circle cx="12" cy="8.5" r="1.75" fill="#EA4335" />
        <circle cx="8.5" cy="14.5" r="1.75" fill="#FBBC05" />
        <circle cx="15.5" cy="14.5" r="1.75" fill="#34A853" />
        <path
          d="M12 10.25 9.5 13.5m2.5-3.25 2.5 3.25m-4.2 1h3.4"
          stroke="#4285F4"
          strokeWidth={1.4}
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    id: "azure",
    pattern: /azure/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path d="M13.2 3.5 5.8 18.8h4.5l4.9-10.3-2-5Z" fill="#0078D4" />
        <path d="M14.1 6.2 9.4 17.5l8.8 1.8-4.1-13.1Z" fill="#3CCBF4" fillOpacity={0.9} />
        <path d="M6.2 18.8h12.2l-2.3-2.6H9.9l-3.7 2.6Z" fill="#005BA1" />
      </svg>
    ),
  },
  {
    id: "openai",
    pattern: /openai/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="currentColor" className={cn("text-[#10A37F]", className)} aria-hidden="true">
        <path d="M22.28 9.82a5.98 5.98 0 0 0-.52-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9A5.98 5.98 0 0 0 13.26 24a6.06 6.06 0 0 0 5.77-4.2 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.75-7.08Zm-9.02 12.6a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.79.79 0 0 0 .39-.68v-6.74l2.02 1.17a.07.07 0 0 1 .04.06v5.58a4.5 4.5 0 0 1-4.49 4.5Zm-9.66-4.13a4.47 4.47 0 0 1-.54-3.01l.15.08 4.78 2.76a.77.77 0 0 0 .78 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06L9.74 19.95a4.5 4.5 0 0 1-6.14-1.66ZM2.34 7.9a4.48 4.48 0 0 1 2.37-1.97V11.6a.77.77 0 0 0 .39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0l-4.83-2.79A4.5 4.5 0 0 1 2.34 7.9Zm16.6 3.85L13.1 8.36l2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.49 4.49 0 0 1-.68 8.1v-5.67a.79.79 0 0 0-.4-.67Zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.66ZM8.31 12.86l-2.02-1.16a.08.08 0 0 1-.04-.06V6.06a4.5 4.5 0 0 1 7.38-3.45l-.14.08L8.7 5.45a.8.8 0 0 0-.39.68v6.73Zm1.1-2.36 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5v-3Z" />
      </svg>
    ),
  },
  {
    id: "anthropic",
    pattern: /anthropic|claude/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="currentColor" className={cn("text-[#D97757]", className)} aria-hidden="true">
        <path d="M13.83 4h2.98L22 20h-2.98l-5.19-16Zm-6.64 0h3.07L15.45 20h-2.98l-1.03-3.27H5.97L4.95 20H2L7.19 4Zm3.44 10.17L8.7 8.1l-1.92 6.07h3.85Z" />
      </svg>
    ),
  },
  {
    id: "gemini",
    pattern: /gemini|google|\bpalm\b/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 2c.6 5.2 4.8 9.4 10 10-5.2.6-9.4 4.8-10 10-.6-5.2-4.8-9.4-10-10 5.2-.6 9.4-4.8 10-10Z"
          fill="#4285F4"
        />
        <path
          d="M12 2c.3 2.6 1.4 5 3.2 6.8L12 12V2Z"
          fill="#9B72CB"
          fillOpacity={0.75}
        />
      </svg>
    ),
  },
  {
    id: "deepseek",
    pattern: /deepseek/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M4.2 13.5c0-4.4 3.4-7.8 7.9-7.8 3.1 0 5.6 1.5 6.8 3.9.4.8 1.3 1.2 2.2.9-.4 4.8-4.1 8.3-9.1 8.3-4.6 0-7.8-2.3-7.8-5.3Z"
          fill="#4D6BFE"
        />
        <path
          d="M7.8 14.2c1.2.8 3.1.9 4.7.1 1.4-.7 2.2-1.9 2.3-3.2"
          stroke="#FFFFFF"
          strokeWidth={1.6}
          strokeLinecap="round"
        />
        <circle cx="10" cy="11.2" r="1.1" fill="#FFFFFF" />
      </svg>
    ),
  },
  {
    id: "qwen",
    pattern: /qwen|dashscope|alibaba/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 3.2 15.6 9.4 22 10.6l-4.8 4.4 1.2 6.2L12 18l-6.4 3.2 1.2-6.2L2 10.6l6.4-1.2L12 3.2Z"
          fill="#615CED"
          fillOpacity={0.18}
          stroke="#615CED"
          strokeWidth={1.75}
          strokeLinejoin="round"
        />
        <circle cx="12" cy="12.4" r="2.6" fill="#615CED" />
      </svg>
    ),
  },
  {
    id: "mistral",
    pattern: /mistral|codestral/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path d="M3 4h4v4H3V4Zm14 0h4v4h-4V4Z" fill="#FFD800" />
        <path d="M3 8h8v4H3V8Zm10 0h8v4h-8V8Z" fill="#FFAF00" />
        <path d="M3 12h18v4H3v-4Z" fill="#FF8205" />
        <path d="M3 16h4v4H3v-4Zm7 0h4v4h-4v-4Zm7 0h4v4h-4v-4Z" fill="#FA520F" />
      </svg>
    ),
  },
  {
    id: "xai",
    pattern: /(?:^|[^a-z])xai(?:[^a-z]|$)|grok/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="currentColor" className={cn("text-foreground", className)} aria-hidden="true">
        <path d="m14.8 10.4 6.2-6.9h-1.8l-5.2 5.8L9.9 3.5H3.5l6.5 9.2L3.5 20h1.8l5.5-6.2 4.4 6.2h6.3l-6.7-9.6Zm-2.1 2.4-.8-1.1L6 4.9h2.8l4.5 6.4.8 1.1 5.9 8.3h-2.8l-4.5-7.9Z" />
      </svg>
    ),
  },
  {
    id: "meta",
    pattern: /(?:^|[^a-z])meta(?:[^a-z]|$)|llama/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M7.2 7.5c-2.6 0-4.2 2.4-4.2 5.2 0 2.4 1.3 3.8 2.9 3.8 1.7 0 2.9-1.4 4.8-4.5l1.3-2.1c1.7-2.6 3-3.9 4.8-3.9 2.6 0 4.2 2.4 4.2 5.2 0 2.4-1.3 3.8-2.9 3.8-1.7 0-2.9-1.4-4.6-4.1"
          stroke="#0081FB"
          strokeWidth={2.2}
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    id: "perplexity",
    pattern: /perplexity/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 2.5v19M5.5 7.5h13v9h-13v-9ZM7.5 3.5 12 7.5l4.5-4M7.5 20.5 12 16.5l4.5 4"
          stroke="#20808D"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "fireworks",
    pattern: /fireworks/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 2.5v5m0 9v5M4.5 6.8l4.2 2.5m6.6 3.9 4.2 2.5m0-8.9-4.2 2.5m-6.6 3.9-4.2 2.5"
          stroke="#F97316"
          strokeWidth={2}
          strokeLinecap="round"
        />
        <circle cx="12" cy="12" r="2.5" fill="#6366F1" />
      </svg>
    ),
  },
  {
    id: "together",
    pattern: /together/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="6" r="2.75" fill="#0F6FFF" />
        <circle cx="6.5" cy="15.5" r="2.75" fill="#0F6FFF" />
        <circle cx="17.5" cy="15.5" r="2.75" fill="#0F6FFF" />
        <path
          d="M10.6 8.3 7.9 13.2m5.5-4.9 2.7 4.9M9.2 15.5h5.6"
          stroke="#0F6FFF"
          strokeWidth={1.6}
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    id: "deepinfra",
    pattern: /deepinfra/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9Z"
          fill="#2563EB"
          fillOpacity={0.14}
          stroke="#2563EB"
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
        <path
          d="m8 10 4 2.3L16 10m-8 4 4 2.3 4-2.3"
          stroke="#2563EB"
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "replicate",
    pattern: /replicate/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path d="M5 4h14v3.2H8.5V20H5V4Z" fill="#EA580C" />
        <path d="M10.5 9.5H19v3.2h-5.3V20h-3.2V9.5Z" fill="#FB923C" />
        <path d="M15.8 15H19v5h-3.2v-5Z" fill="#FDBA74" />
      </svg>
    ),
  },
  {
    id: "cloudflare",
    pattern: /cloudflare/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M17.5 17.5H6.8a3.8 3.8 0 0 1-.4-7.58A5.2 5.2 0 0 1 16.4 8.5a4.2 4.2 0 0 1 4.6 4.2c0 2.55-1.5 4.8-3.5 4.8Z"
          fill="#F38020"
        />
      </svg>
    ),
  },
  {
    id: "databricks",
    pattern: /databricks/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="m4 8.2 8-4.4 8 4.4-8 4.4-8-4.4Zm0 4.3 8 4.4 8-4.4m-16 4 8 4.4 8-4.4"
          stroke="#FF3621"
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "snowflake",
    pattern: /snowflake/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M12 2.5v19M3.8 7.25l16.4 9.5m0-9.5-16.4 9.5M9.5 4.8 12 7l2.5-2.2M9.5 19.2 12 17l2.5 2.2"
          stroke="#29B5E8"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "github",
    pattern: /github/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="currentColor" className={cn("text-foreground", className)} aria-hidden="true">
        <path d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49v-1.72c-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.9 1.57 2.35 1.12 2.92.85.09-.66.35-1.12.64-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05A9.36 9.36 0 0 1 12 6.84c.85 0 1.7.12 2.5.34 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9v2.81c0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.23C22 6.58 17.52 2 12 2Z" />
      </svg>
    ),
  },
  {
    id: "vercel",
    pattern: /vercel/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="currentColor" className={cn("text-foreground", className)} aria-hidden="true">
        <path d="m12 3.5 9.5 16.5H2.5L12 3.5Z" />
      </svg>
    ),
  },
  {
    id: "ollama",
    pattern: /ollama/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={cn("text-foreground", className)} aria-hidden="true">
        <path
          d="M8.5 4.5c0-.8.7-1.5 1.3-1.5.7 0 1.2.8 1.2 2v2h2V5c0-1.2.5-2 1.2-2 .6 0 1.3.7 1.3 1.5v3.1c1.5.9 2.5 2.6 2.5 4.6v4.3c0 2.2-1.8 4-4 4H10c-2.2 0-4-1.8-4-4v-4.3c0-2 1-3.7 2.5-4.6V4.5Z"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinejoin="round"
        />
        <circle cx="9.8" cy="12.2" r="1" fill="currentColor" />
        <circle cx="14.2" cy="12.2" r="1" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: "tencent",
    pattern: /tencent|hunyuan/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M17.2 17.5H7.4a3.9 3.9 0 0 1-.6-7.75 5.4 5.4 0 0 1 10.4-.65 3.8 3.8 0 0 1 3.8 3.9 4.4 4.4 0 0 1-3.8 4.5Z"
          fill="#0052D9"
          fillOpacity={0.18}
          stroke="#0052D9"
          strokeWidth={1.8}
        />
        <path d="M9.5 12.5h5M12 10v5" stroke="#0052D9" strokeWidth={1.6} strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: "watsonx",
    pattern: /watsonx|\bibm\b/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M4 6h16M4 10h16M6 14h12M6 18h12"
          stroke="#0F62FE"
          strokeWidth={2}
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    id: "oci",
    pattern: /\boci\b|oracle/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <rect
          x="3"
          y="7"
          width="18"
          height="10"
          rx="5"
          stroke="#F80000"
          strokeWidth={2.3}
        />
      </svg>
    ),
  },
  {
    id: "huggingface",
    pattern: /huggingface|\bhf\b/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" fill="#FFD21E" />
        <circle cx="9.2" cy="10.2" r="1.2" fill="#1F2937" />
        <circle cx="14.8" cy="10.2" r="1.2" fill="#1F2937" />
        <path
          d="M8.5 14c1 1.6 2.2 2.2 3.5 2.2s2.5-.6 3.5-2.2"
          stroke="#1F2937"
          strokeWidth={1.6}
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    id: "groq",
    pattern: /groq/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="7.5" stroke="#F55036" strokeWidth={2.2} />
        <path d="M13 13l4.5 4.5" stroke="#F55036" strokeWidth={2.2} strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: "cohere",
    pattern: /cohere/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="9.5" cy="9" r="4" fill="#39594D" />
        <circle cx="15.5" cy="13.5" r="4.5" fill="#D18EE2" fillOpacity={0.85} />
        <circle cx="8.5" cy="16" r="3" fill="#FF7759" />
      </svg>
    ),
  },
  {
    id: "zhipu",
    pattern: /\bzai\b|zhipu|glm/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <rect x="3.5" y="3.5" width="17" height="17" rx="4.5" fill="#3B82F6" fillOpacity={0.14} />
        <path
          d="M7.5 8h9l-9 8h9"
          stroke="#3B82F6"
          strokeWidth={2.1}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "moonshot",
    pattern: /moonshot|kimi/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="currentColor" className={cn("text-foreground", className)} aria-hidden="true">
        <path d="M14.5 3.5a8.5 8.5 0 1 0 6 14.5 7 7 0 0 1-8.5-8.5 7 7 0 0 1 2.5-6Z" />
      </svg>
    ),
  },
  {
    id: "minimax",
    pattern: /minimax/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M4 17V7l4.5 6L13 7v10M16 12l4-4v8l-4-4Z"
          stroke="#F43F5E"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "lambda",
    pattern: /lambda/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M7.5 4.5h3l6 15m-4.8-6.5L7 19.5"
          stroke="#7C3AED"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "wandb",
    pattern: /wandb/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <circle cx="6.5" cy="9" r="2.2" fill="#FFBE00" />
        <circle cx="12" cy="15.5" r="2.2" fill="#FFBE00" />
        <circle cx="17.5" cy="9" r="2.2" fill="#FFBE00" />
        <path
          d="M6.5 9 12 15.5 17.5 9"
          stroke="#FFBE00"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "openrouter",
    pattern: /openrouter/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M4 12h6.5m0 0L16 6.5m-5.5 5.5L16 17.5m-1-11h4v4m-4 7h4v-4"
          stroke="#6366F1"
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "novita",
    pattern: /novita/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M5 18V6l14 12V6"
          stroke="#10B981"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "nebius",
    pattern: /nebius/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <rect x="3.5" y="3.5" width="17" height="17" rx="4.5" fill="#2563EB" fillOpacity={0.14} />
        <path
          d="M8 16.5v-9l8 9v-9"
          stroke="#2563EB"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "baseten",
    pattern: /baseten/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M7 5h6.5a3.5 3.5 0 0 1 0 7H7V5Zm0 7h7.5a3.5 3.5 0 0 1 0 7H7v-7Z"
          stroke="#10B981"
          strokeWidth={2}
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    id: "hyperbolic",
    pattern: /hyperbolic/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M6.5 4.5c2 5 2 10 0 15m11-15c-2 5-2 10 0 15M8 12h8"
          stroke="#6366F1"
          strokeWidth={2}
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    id: "volcengine",
    pattern: /volcengine|bytedance|doubao/i,
    render: (className) => (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="m3.5 18.5 5.5-11 4.2 7.5 3-4.5 4.3 8H3.5Z"
          fill="#325AB4"
          fillOpacity={0.2}
          stroke="#325AB4"
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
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

export function ProviderIcon({
  provider,
  className,
}: IconProps & { provider: string }) {
  const normalized = provider.trim()
  const matcher = PROVIDER_MATCHERS.find((m) => m.pattern.test(normalized))
  if (matcher) {
    return (
      <span className={cn("inline-flex size-4 shrink-0 items-center justify-center", className)}>
        {matcher.render("size-full")}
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
