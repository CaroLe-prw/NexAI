const FOOTER_LINKS = [
  { label: "API 文档", href: "#" },
  { label: "商户协议", href: "#" },
  { label: "系统状态", href: "#" },
  { label: "联系支持", href: "#" },
]

export function SiteFooter() {
  return (
    <footer className="border-t bg-sidebar">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 py-8 text-xs text-muted-foreground sm:flex-row sm:px-6">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground">NexAI Cloud</span>
          <span>·</span>
          <span>多商户 AI 模型聚合网关</span>
        </div>
        <nav className="flex flex-wrap items-center gap-5">
          {FOOTER_LINKS.map((link) => (
            <a key={link.label} href={link.href} className="hover:text-foreground">
              {link.label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  )
}
