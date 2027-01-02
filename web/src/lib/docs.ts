import {
  BookOpenIcon,
  CircleHelpIcon,
  CodeXmlIcon,
  KeyRoundIcon,
  StoreIcon,
  WalletIcon,
  type LucideIcon,
} from "lucide-react"

import { loadGatewayOrigin } from "./api-endpoints"
import { DOCS_PATH } from "./docs-path"
import { language, localized, t } from "./i18n"

export type DocArticle = {
  slug: string
  title: string
  summary: string
}

export type DocCategory = {
  key: string
  title: string
  icon: LucideIcon
  articles: DocArticle[]
}

export const DOC_CATEGORIES: DocCategory[] = localized(() => [
  {
    key: "start",
    title: t("快速开始"),
    icon: BookOpenIcon,
    articles: [
      {
        slug: "introduction",
        title: t("平台介绍"),
        summary: t("了解平台如何转发请求，以及倍率、商户等常用概念"),
      },
      {
        slug: "quickstart",
        title: t("三步完成首次调用"),
        summary: t("充值、创建密钥，然后发出第一个请求"),
      },
    ],
  },
  {
    key: "api",
    title: t("API 接入"),
    icon: CodeXmlIcon,
    articles: [
      {
        slug: "authentication",
        title: t("接口地址与鉴权"),
        summary: t("接口列表、密钥的传递方式与模型写法"),
      },
      {
        slug: "openai",
        title: t("OpenAI 协议"),
        summary: t("OpenAI SDK、Codex 与兼容客户端的接入方法"),
      },
      {
        slug: "anthropic",
        title: t("Anthropic 协议"),
        summary: t("Claude Code 与 Anthropic SDK 的接入方法"),
      },
      {
        slug: "gemini",
        title: t("Gemini 协议"),
        summary: t("使用 Gemini 原生接口调用模型"),
      },
      {
        slug: "images",
        title: t("图片生成"),
        summary: t("生成与编辑图片，以及按张计费的规则"),
      },
      {
        slug: "web-search",
        title: t("搜索与网页抓取"),
        summary: t("不经过模型，直接搜索网页或抓取网页正文"),
      },
    ],
  },
  {
    key: "keys",
    title: t("密钥与路由"),
    icon: KeyRoundIcon,
    articles: [
      {
        slug: "routing",
        title: t("智能路由与指定商户"),
        summary: t("决定每个请求由哪家商户处理"),
      },
      {
        slug: "limits",
        title: t("额度与访问限制"),
        summary: t("设置月度上限、模型白名单、IP 规则与过期时间"),
      },
    ],
  },
  {
    key: "billing",
    title: t("余额与计费"),
    icon: WalletIcon,
    articles: [
      {
        slug: "billing",
        title: t("充值与扣费规则"),
        summary: t("费用怎么算，哪些情况不收费"),
      },
      {
        slug: "usage",
        title: t("用调用明细对账"),
        summary: t("逐笔核对用量与金额，用请求 ID 定位问题"),
      },
    ],
  },
  {
    key: "merchant",
    title: t("商户入驻"),
    icon: StoreIcon,
    articles: [
      {
        slug: "become-a-merchant",
        title: t("申请入驻"),
        summary: t("入驻步骤、渠道要求、收益与提现"),
      },
      {
        slug: "merchant-channels",
        title: t("渠道上架与定价"),
        summary: t("接入上游渠道、设置价格并保持线路稳定"),
      },
    ],
  },
  {
    key: "help",
    title: t("排错"),
    icon: CircleHelpIcon,
    articles: [
      {
        slug: "errors",
        title: t("错误码与常见问题"),
        summary: t("错误码含义、处理方法与常见问题解答"),
      },
    ],
  },
])

export function docPath(slug: string): string {
  return `${DOCS_PATH}/${slug}`
}

const DOC_FILES = import.meta.glob<string>("../content/docs/*/*.md", {
  import: "default",
  query: "?raw",
})

export async function loadDoc(slug: string): Promise<string> {
  const load = DOC_FILES[`../content/docs/${language}/${slug}.md`]
  if (!load) throw new Error(`Missing document: ${slug}`)
  const [text, origin] = await Promise.all([load(), loadGatewayOrigin()])
  return text
    .replaceAll("{{BASE_URL}}", `${origin}/v1`)
    .replaceAll("{{ORIGIN}}", origin)
}
