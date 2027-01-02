import { CheckIcon, CopyIcon } from "lucide-react"
import { useState, type ReactNode } from "react"
import { Link } from "react-router"

import { Button } from "@/components/ui/button"
import { t } from "@/lib/i18n"
import { useToast } from "@/providers/toast-context"

type Block =
  | { kind: "h2" | "h3" | "p"; text: string }
  | { kind: "ul" | "ol" | "quote"; lines: string[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "code"; language: string; code: string }

const INLINE_PATTERN = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g
const LINK_PATTERN = /^\[([^\]]+)\]\(([^)\s]+)\)$/

const LIST_PREFIXES: [kind: "ul" | "ol" | "quote", pattern: RegExp][] = [
  ["ul", /^- /],
  ["ol", /^\d+\. /],
  ["quote", /^> ?/],
]

function tableCells(line: string): string[] {
  return line
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim())
}

function parseBlocks(text: string): Block[] {
  const lines = text.split("\n")
  const blocks: Block[] = []
  let index = 0
  const takeWhile = (matches: (line: string) => boolean) => {
    const start = index
    while (index < lines.length && matches(lines[index])) index += 1
    return lines.slice(start, index)
  }
  while (index < lines.length) {
    const line = lines[index]
    const list = LIST_PREFIXES.find(([, pattern]) => pattern.test(line))
    if (!line.trim()) {
      index += 1
    } else if (line.startsWith("```")) {
      index += 1
      const code = takeWhile((next) => !next.startsWith("```"))
      index += 1
      blocks.push({ kind: "code", language: line.slice(3).trim(), code: code.join("\n") })
    } else if (line.startsWith("### ")) {
      index += 1
      blocks.push({ kind: "h3", text: line.slice(4) })
    } else if (line.startsWith("## ")) {
      index += 1
      blocks.push({ kind: "h2", text: line.slice(3) })
    } else if (line.startsWith("|")) {
      const [head, , ...rows] = takeWhile((next) => next.startsWith("|")).map(tableCells)
      blocks.push({ kind: "table", head, rows })
    } else if (list) {
      const [kind, pattern] = list
      const items = takeWhile((next) => pattern.test(next))
      blocks.push({ kind, lines: items.map((item) => item.replace(pattern, "")) })
    } else {
      index += 1
      blocks.push({ kind: "p", text: line })
    }
  }
  return blocks
}

function inline(text: string): ReactNode[] {
  return text.split(INLINE_PATTERN).map((part, index) => {
    if (index % 2 === 0) return part
    if (part.startsWith("`")) {
      return (
        <code
          key={index}
          className="rounded-md border bg-muted/60 px-1.5 py-0.5 font-mono text-[0.85em] break-words text-foreground"
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    if (part.startsWith("**")) {
      return (
        <strong key={index} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      )
    }
    const link = LINK_PATTERN.exec(part)
    if (!link) return part
    const [, label, href] = link
    const className = "font-medium text-primary underline-offset-4 hover:underline"
    return href.startsWith("/") ? (
      <Link key={index} to={href} className={className}>
        {label}
      </Link>
    ) : (
      <a key={index} href={href} target="_blank" rel="noopener noreferrer" className={className}>
        {label}
      </a>
    )
  })
}

export function CodeBlock({ language, code }: { language: string; code: string }) {
  const { toast } = useToast()
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.error(t("复制失败，请手动复制"))
    }
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-muted/35">
      <div className="flex h-9 items-center justify-between border-b bg-muted/40 pr-1.5 pl-3.5">
        <span className="font-mono text-[11px] text-muted-foreground">{language}</span>
        <Button type="button" size="xs" variant="ghost" onClick={() => void copy()}>
          {copied ? <CheckIcon className="text-success" /> : <CopyIcon />}
          {copied ? t("已复制") : t("复制")}
        </Button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-foreground">
        <code>{code}</code>
      </pre>
    </div>
  )
}

function DocBlock({ block }: { block: Block }) {
  switch (block.kind) {
    case "h2":
      return (
        <h2 className="border-b pt-6 pb-2.5 text-lg font-bold tracking-tight text-foreground first:pt-0">
          {inline(block.text)}
        </h2>
      )
    case "h3":
      return <h3 className="pt-2 text-sm font-semibold text-foreground">{inline(block.text)}</h3>
    case "p":
      return <p>{inline(block.text)}</p>
    case "ul":
      return (
        <ul className="list-disc space-y-1.5 pl-5 marker:text-muted-foreground/60">
          {block.lines.map((line, index) => (
            <li key={index}>{inline(line)}</li>
          ))}
        </ul>
      )
    case "ol":
      return (
        <ol className="list-decimal space-y-1.5 pl-5 marker:font-medium marker:text-foreground">
          {block.lines.map((line, index) => (
            <li key={index}>{inline(line)}</li>
          ))}
        </ol>
      )
    case "quote":
      return (
        <blockquote className="space-y-1 rounded-r-lg border-l-2 border-primary bg-primary/5 px-4 py-3 text-foreground">
          {block.lines.map((line, index) => (
            <p key={index}>{inline(line)}</p>
          ))}
        </blockquote>
      )
    case "table":
      return (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b bg-muted/40 text-xs text-foreground">
              <tr>
                {block.head.map((cell, index) => (
                  <th key={index} className="px-3.5 py-2.5 font-semibold whitespace-nowrap">
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    <td key={index} className="px-3.5 py-2.5 align-top last:min-w-48">
                      {inline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case "code":
      return <CodeBlock language={block.language} code={block.code} />
  }
}

export function DocContent({ text }: { text: string }) {
  return (
    <div className="space-y-4 text-sm leading-7 text-muted-foreground">
      {parseBlocks(text).map((block, index) => (
        <DocBlock key={index} block={block} />
      ))}
    </div>
  )
}
