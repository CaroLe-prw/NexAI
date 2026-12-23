export function csvCell(value: string | number | boolean | null): string {
  if (typeof value !== "string") return `"${value ?? ""}"`
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replace(/"/g, '""')}"`
}
