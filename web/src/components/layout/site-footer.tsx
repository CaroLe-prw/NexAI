export function SiteFooter() {
  return (
    <footer className="border-t bg-sidebar">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 py-8 text-xs text-muted-foreground sm:flex-row sm:px-6">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground">GoLLM</span>
          <span>·</span>
          <span>多商户 AI 模型聚合网关</span>
        </div>
      </div>
    </footer>
  )
}
