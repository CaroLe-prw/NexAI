import { localized, t } from "@/lib/i18n"

const EXACT: Record<string, string> = localized(() => Object.fromEntries(
  (
    [
      "渠道协议无效",
      "渠道密钥无法解密",
      "达到上游的输出上限：思考过程用完了额度，没有写出回答",
      "达到上游的输出上限，回答没有写完",
      "探测超时",
      "上游未正常响应",
      "回答被截断，未给出最终答案",
      "未按要求给出「最终答案：数字」",
      "回答被截断，SVG 不完整",
      "未输出 SVG",
      "根元素不是 <svg>",
      "引用了外部资源",
      "样式中引用了外部资源",
      "没有动画",
      "画面中缺少本次校验码，可能是缓存或预置答案",
    ] as const
  ).map((reason) => [reason, t(reason)]),
))

const PATTERNS: readonly (readonly [RegExp, (parts: string[]) => string])[] = [
  [
    /^答案 (.+)，正确为 (.+)$/,
    ([value, value2]) => t("答案 {{value}}，正确为 {{value2}}", { value, value2 }),
  ],
  [/^SVG 无法解析：(.+)$/s, ([value]) => t("SVG 无法解析：{{value}}", { value })],
  [/^包含不允许的 (.+) 元素$/, ([value]) => t("包含不允许的 {{value}} 元素", { value })],
  [/^包含事件属性 (.+)$/, ([value]) => t("包含事件属性 {{value}}", { value })],
  [
    /^图形过于简单（仅 (\d+) 个元素）$/,
    ([value]) => t("图形过于简单（仅 {{value}} 个元素）", { value }),
  ],
]

export function localizeReason(reason: string): string {
  const exact = EXACT[reason]
  if (exact) return exact
  for (const [pattern, translate] of PATTERNS) {
    const match = pattern.exec(reason)
    if (match) return translate(match.slice(1))
  }
  return reason
}
