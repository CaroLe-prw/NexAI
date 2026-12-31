import { cn } from "@/lib/utils"

const LINK_PATTERN = /(https?:\/\/[^\s<>"'，。；：！？、（）()【】]+)/g

export function NoticeContent({ text, className }: { text: string; className?: string }) {
  return (
    <div className={cn("leading-relaxed break-words whitespace-pre-wrap", className)}>
      {text.split(LINK_PATTERN).map((part, index) =>
        index % 2 === 1 ? (
          <a
            key={index}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all text-primary underline underline-offset-2"
          >
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </div>
  )
}
