import type { ChannelProtocol } from "./channels"
import { t } from "./i18n"

export type UsageKind = "claude" | "gpt" | "gemini" | "image"
export type UsageOs = "unix" | "windows"
export type UsageClient =
  | "claude-code"
  | "codex"
  | "agy"
  | "gemini-cli"
  | "opencode-claude"
  | "opencode-gpt"
  | "opencode-gemini"
  | "gpt-image"
  | "gemini-image"

export type UsageSnippet = { title: string; label: string; code: string }

type UsageContext = {
  origin: string
  apiKey: string
  model: string | null
  os: UsageOs
  codexImages: boolean
  imageTier: number
}

export const USAGE_CLIENTS: Record<
  UsageClient,
  { label: string; legacy?: boolean; protocol: ChannelProtocol; image?: boolean; doc: string }
> = {
  "claude-code": { label: "Claude Code", protocol: "anthropic", doc: "anthropic" },
  "opencode-claude": { label: "OpenCode", protocol: "anthropic", doc: "anthropic" },
  codex: { label: "Codex CLI", protocol: "openai", doc: "openai" },
  "opencode-gpt": { label: "OpenCode", protocol: "openai", doc: "openai" },
  agy: { label: "agy", protocol: "gemini", doc: "gemini" },
  "opencode-gemini": { label: "OpenCode", protocol: "gemini", doc: "gemini" },
  "gemini-cli": { label: "Gemini CLI", legacy: true, protocol: "gemini", doc: "gemini" },
  "gpt-image": { label: "OpenAI / Grok", protocol: "openai", image: true, doc: "images" },
  "gemini-image": { label: "Gemini", protocol: "gemini", image: true, doc: "images" },
}

export const USAGE_KINDS: Record<UsageKind, { icon: string | null; clients: UsageClient[] }> = {
  claude: { icon: "Claude", clients: ["claude-code", "opencode-claude"] },
  gpt: { icon: "OpenAI", clients: ["codex", "opencode-gpt"] },
  gemini: { icon: "Gemini", clients: ["agy", "opencode-gemini", "gemini-cli"] },
  image: { icon: null, clients: ["gpt-image", "gemini-image"] },
}

const AGY_MODEL =
  /^gemini-(?:4-(?:neon|carbon|hydrogen|argon)|3\.[678]-flash|3\.1-pro-preview)$/

const IMAGE_TIERS = [
  { pixels: "1024x1024", name: "1K" },
  { pixels: "2048x2048", name: "2K" },
  { pixels: "3840x2160", name: "4K" },
  { pixels: "7680x4320", name: "8K" },
]

export function agySupports(model: string): boolean {
  return AGY_MODEL.test(model)
}

function agyModelName(model: string): string {
  return `${model.replace(/-preview$/, "")}-high`
}

function homePath(os: UsageOs, path: string): string {
  return os === "windows" ? `%USERPROFILE%\\${path.replaceAll("/", "\\")}` : `~/${path}`
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2)
}

function environment(
  os: UsageOs,
  variables: Record<string, string>,
  command: string,
): Pick<UsageSnippet, "label" | "code"> {
  const windows = os === "windows"
  const lines = Object.entries(variables).map(([name, value]) =>
    windows ? `$env:${name} = "${value}"` : `export ${name}="${value}"`,
  )
  return { label: windows ? "PowerShell" : "Shell", code: [...lines, command].join("\n") }
}

function openCode(
  { origin, apiKey, model, os }: UsageContext,
  provider: { id: string; npm: string; path: string },
): UsageSnippet[] {
  const id = model ?? "YOUR_MODEL_ID"
  return [
    {
      title: t("写入配置文件"),
      label: homePath(os, ".config/opencode/opencode.json"),
      code: json({
        $schema: "https://opencode.ai/config.json",
        provider: {
          [provider.id]: {
            npm: provider.npm,
            name: "GoLLM",
            options: { baseURL: `${origin}${provider.path}`, apiKey },
            models: { [id]: { name: id } },
          },
        },
      }),
    },
    {
      title: t("启动"),
      label: os === "windows" ? "PowerShell" : "Shell",
      code: `opencode -m ${provider.id}/${id}`,
    },
  ]
}

function codex({ origin, apiKey, model, os, codexImages }: UsageContext): UsageSnippet[] {
  const id = JSON.stringify(model ?? "YOUR_MODEL_ID")
  return [
    {
      title: t("写入配置文件，前三行必须放在文件最上面"),
      label: homePath(os, ".codex/config.toml"),
      code: [
        `model = ${id}`,
        `review_model = ${id}`,
        `model_provider = "gollm"`,
        "",
        "[model_providers.gollm]",
        `name = "GoLLM"`,
        `base_url = "${origin}/v1"`,
        `model_catalog_url = "${origin}/v1/models"`,
        `wire_api = "responses"`,
        `experimental_bearer_token = "${apiKey}"`,
        ...(codexImages
          ? [`http_headers = { "x-openai-actor-authorization" = "gollm" }`]
          : []),
      ].join("\n"),
    },
  ]
}

function gptImage({ origin, apiKey, model, os, imageTier }: UsageContext): UsageSnippet[] {
  const id = model ?? "YOUR_IMAGE_MODEL_ID"
  const size = IMAGE_TIERS[imageTier].pixels
  const resolution = IMAGE_TIERS[imageTier].name.toLowerCase()
  const isGrok = id.startsWith("grok")
  const prompt = t("一只戴着围巾的橘猫，水彩风格")
  const python = {
    title: t("用 Python 生成并保存图片，先运行 pip install openai"),
    label: "Python",
    code: `import base64
from openai import OpenAI

client = OpenAI(base_url="${origin}/v1", api_key="${apiKey}")

result = client.images.generate(
    model="${id}",
    prompt="${prompt}",
    ${isGrok ? `response_format="b64_json",\n    extra_body={"resolution": "${resolution}"}` : `size="${size}"`},
)
with open("image.png", "wb") as file:
    file.write(base64.b64decode(result.data[0].b64_json))`,
  }
  if (os === "windows") return [python]
  return [
    python,
    {
      title: t("用 cURL 调用，图片以 Base64 放在 data[0].b64_json 里"),
      label: "cURL",
      code: `curl ${origin}/v1/images/generations \\
  -H "Authorization: Bearer ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '${json(isGrok ? { model: id, prompt, resolution, response_format: "b64_json", n: 1 } : { model: id, prompt, size, n: 1 })}'`,
    },
  ]
}

function geminiImage({ origin, apiKey, model, os, imageTier }: UsageContext): UsageSnippet[] {
  const id = model ?? "YOUR_IMAGE_MODEL_ID"
  const size = IMAGE_TIERS[imageTier].name
  const prompt = t("一只戴着围巾的橘猫，水彩风格")
  const python = {
    title: t("用 Python 3.10 或更高版本生成并保存图片，先运行 pip install -U google-genai"),
    label: "Python",
    code: `from google import genai
from google.genai import types

client = genai.Client(
    api_key="${apiKey}",
    http_options=types.HttpOptions(base_url="${origin}", api_version="v1beta"),
)

result = client.models.generate_content(
    model="${id}",
    contents="${prompt}",
    config=types.GenerateContentConfig(
        image_config=types.ImageConfig(image_size="${size}"),
    ),
)
for part in result.parts:
    if part.inline_data:
        with open("image.png", "wb") as file:
            file.write(part.inline_data.data)`,
  }
  if (os === "windows") return [python]
  return [
    python,
    {
      title: t("用 cURL 调用，图片以 Base64 放在 inlineData.data 里"),
      label: "cURL",
      code: `curl "${origin}/v1beta/models/${id}:generateContent" \\
  -H "x-goog-api-key: ${apiKey}" \\
  -H "Content-Type: application/json" \\
  -d '${json({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { imageConfig: { imageSize: size } },
  })}'`,
    },
  ]
}

export function usageSnippets(client: UsageClient, context: UsageContext): UsageSnippet[] {
  const { origin, apiKey, model, os } = context
  switch (client) {
    case "claude-code": {
      const variables = {
        ANTHROPIC_BASE_URL: origin,
        ANTHROPIC_AUTH_TOKEN: apiKey,
        ...(model ? { ANTHROPIC_MODEL: model } : {}),
      }
      return [
        {
          title: t("写入配置文件，长期生效"),
          label: homePath(os, ".claude/settings.json"),
          code: json({ env: variables }),
        },
        { title: t("或者只在当前终端生效"), ...environment(os, variables, "claude") },
      ]
    }
    case "codex":
      return codex(context)
    case "agy":
      return [
        {
          title: t("第 1 步：写入配置文件"),
          label: homePath(os, ".gemini/antigravity-cli/settings.json"),
          code: json({ modelProvider: "gemini" }),
        },
        {
          title: t("第 2 步：设置环境变量并启动"),
          ...environment(
            os,
            { GEMINI_API_KEY: apiKey, GOOGLE_GEMINI_BASE_URL: origin },
            model ? `agy --model ${agyModelName(model)}` : "agy",
          ),
        },
      ]
    case "gemini-cli":
      return [
        {
          title: t("第 1 步：写入地址和密钥"),
          label: homePath(os, ".gemini/.env"),
          code: [
            `GOOGLE_GEMINI_BASE_URL=${origin}`,
            `GEMINI_API_KEY=${apiKey}`,
            ...(model ? [`GEMINI_MODEL=${model}`] : []),
          ].join("\n"),
        },
        {
          title: t("第 2 步：设为使用 API 密钥登录"),
          label: homePath(os, ".gemini/settings.json"),
          code: json({ security: { auth: { selectedType: "gemini-api-key" } } }),
        },
      ]
    case "opencode-claude":
      return openCode(context, { id: "gollm-claude", npm: "@ai-sdk/anthropic", path: "/v1" })
    case "opencode-gpt":
      return openCode(context, { id: "gollm-gpt", npm: "@ai-sdk/openai", path: "/v1" })
    case "opencode-gemini":
      return openCode(context, { id: "gollm-gemini", npm: "@ai-sdk/google", path: "/v1beta" })
    case "gpt-image":
      return gptImage(context)
    case "gemini-image":
      return geminiImage(context)
  }
}
