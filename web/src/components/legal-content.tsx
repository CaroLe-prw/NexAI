import type { ReactNode } from "react"

const LINK_PATTERN =
  /(https?:\/\/[^\s<>"'，。；：！？、（）()【】]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g

function linkify(text: string): ReactNode[] {
  return text.split(LINK_PATTERN).map((part, index) =>
    index % 2 === 1 ? (
      <a
        key={index}
        href={part.includes("://") ? part : `mailto:${part}`}
        target={part.includes("://") ? "_blank" : undefined}
        rel="noopener noreferrer"
        className="break-all text-primary underline underline-offset-2"
      >
        {part}
      </a>
    ) : (
      part
    ),
  )
}

export function LegalContent({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  let bullets: string[] = []
  const flush = () => {
    if (bullets.length === 0) return
    const items = bullets
    bullets = []
    blocks.push(
      <ul key={`list-${blocks.length}`} className="list-disc space-y-1.5 pl-5">
        {items.map((item, index) => (
          <li key={index}>{linkify(item)}</li>
        ))}
      </ul>,
    )
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (line.startsWith("- ")) {
      bullets.push(line.slice(2))
      continue
    }
    flush()
    if (!line) continue
    if (line.startsWith("## ")) {
      blocks.push(
        <h2 key={blocks.length} className="pt-3 text-base font-semibold text-foreground">
          {line.slice(3)}
        </h2>,
      )
    } else if (line.startsWith("# ")) {
      blocks.push(
        <h1 key={blocks.length} className="text-2xl font-bold tracking-tight text-foreground">
          {line.slice(2)}
        </h1>,
      )
    } else {
      blocks.push(<p key={blocks.length}>{linkify(line)}</p>)
    }
  }
  flush()
  return (
    <div className="space-y-3 text-sm leading-relaxed break-words text-muted-foreground">
      {blocks}
    </div>
  )
}
