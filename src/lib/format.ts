let counter = 0
export function uid(prefix = "id"): string {
  counter += 1
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

export const nowIso = () => new Date().toISOString()
export const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR

export function relTime(iso: string | null | undefined): string {
  if (!iso) return "never"
  const diff = Date.now() - new Date(iso).getTime()
  const abs = Math.abs(diff)
  const suffix = diff >= 0 ? " ago" : ""
  const prefix = diff < 0 ? "in " : ""
  if (abs < 45_000) return diff >= 0 ? "just now" : "in a moment"
  if (abs < HOUR) return `${prefix}${Math.round(abs / MIN)} min${suffix}`
  if (abs < DAY) return `${prefix}${Math.round(abs / HOUR)} h${suffix}`
  if (abs < 30 * DAY) return `${prefix}${Math.round(abs / DAY)} d${suffix}`
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
}

export function fullTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
}

export function usd(n: number, digits = 2): string {
  return `$${n.toFixed(digits)}`
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

export function mb(n: number): string {
  if (n >= 1024) return `${(n / 1024).toFixed(n % 1024 === 0 ? 0 : 1)} GB`
  return `${Math.round(n)} MB`
}

export function initials(name: string): string {
  return name.slice(0, 2).toUpperCase()
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10)
}

export function dayBucket(iso: string): "Today" | "Yesterday" | "Previous 7 days" | "Older" {
  const d = new Date(iso)
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  if (d.getTime() >= start.getTime()) return "Today"
  if (d.getTime() >= start.getTime() - DAY) return "Yesterday"
  if (d.getTime() >= start.getTime() - 7 * DAY) return "Previous 7 days"
  return "Older"
}

export function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

export function plural(n: number, word: string, pluralWord?: string): string {
  return `${n} ${n === 1 ? word : (pluralWord ?? `${word}s`)}`
}

export function maskSecret(v: string): string {
  if (!v) return ""
  return "•".repeat(Math.min(Math.max(v.length, 8), 16))
}

const ERROR_TEXT: Record<string, string> = {
  credential_revoked: "a credential it used was removed",
  resource_revoked: "a connector it used was removed",
  max_runtime_exceeded: "it reached its time limit",
  budget_exceeded: "its budget was used up",
  max_turns_exceeded: "it reached its turn limit",
  daily_budget_exceeded: "the workspace's daily budget was used up",
  schedule_unauthorized: "its schedule is no longer allowed to run",
  user_disabled: "the user's account was disabled",
  classifier_halted: "the safety check blocked it repeatedly",
  quota_exceeded: "the workspace ran out of disk space",
  vm_crash: "its sandbox stopped unexpectedly",
  skill_hash_mismatch: "its trusted skill file changed",
  skill_unavailable: "its skill file could not be loaded",
}
/** Plain-language reason for a session's error code. */
export function errorText(code: string | null | undefined): string {
  if (!code) return ""
  return ERROR_TEXT[code] ?? code.replace(/_/g, " ")
}

/** "00:00 UTC (9:00 AM your time)" — when daily budgets reset. */
export function resetTime(): string {
  const local = new Date(Date.UTC(2026, 0, 1, 0, 0)).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  return new Date().getTimezoneOffset() === 0 ? "00:00 UTC" : `00:00 UTC (${local} your time)`
}
