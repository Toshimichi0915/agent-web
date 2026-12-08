import { RRule } from "rrule"

// Schedules store a floating local DTSTART plus a TZID. Occurrences are computed
// as floating wall-clock times (encoded as UTC dates) and labelled with the TZID.

function floating(dtstart: string): Date {
  const s = dtstart.length === 16 ? `${dtstart}:00` : dtstart
  return new Date(`${s}Z`)
}

export function floatingNow(tzid: string): Date {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tzid,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date())
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
    return new Date(Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")))
  } catch {
    return new Date()
  }
}

function build(rrule: string, dtstart: string): RRule | null {
  try {
    const opts = RRule.parseString(rrule.replace(/^RRULE:/i, "").trim())
    if (opts.freq === undefined) return null
    opts.dtstart = floating(dtstart)
    if (Number.isNaN(opts.dtstart.getTime())) return null
    return new RRule(opts)
  } catch {
    return null
  }
}

export function nextOccurrences(rrule: string, dtstart: string, tzid: string, n = 5): Date[] {
  const rule = build(rrule, dtstart)
  if (!rule) return []
  const out: Date[] = []
  let cursor = floatingNow(tzid)
  for (let i = 0; i < n; i++) {
    const next = rule.after(cursor, false)
    if (!next) break
    out.push(next)
    cursor = next
  }
  return out
}

export function formatFloating(d: Date): string {
  return d.toLocaleString(undefined, { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
}

/** Smallest gap between consecutive firings, in minutes. null when the rule is invalid. */
export function minIntervalMinutes(rrule: string): number | null {
  if (/FREQ=SECONDLY/i.test(rrule)) return 0
  const rule = build(rrule, "2026-01-05T00:00")
  if (!rule) return null
  const first = rule.all((_, i) => i < 6)
  if (first.length < 2) return Number.POSITIVE_INFINITY
  let min = Number.POSITIVE_INFINITY
  for (let i = 1; i < first.length; i++) min = Math.min(min, (first[i].getTime() - first[i - 1].getTime()) / 60_000)
  return min
}

export function describeRule(rrule: string): string {
  try {
    const rule = RRule.fromString(rrule.replace(/^RRULE:/i, "").trim())
    let text = rule.toText()
    // rrule prints "at 2"; show a real clock time instead.
    const hours = rule.origOptions.byhour
    const mins = rule.origOptions.byminute
    const h = Array.isArray(hours) ? (hours.length === 1 ? hours[0] : null) : (hours ?? null)
    const m = Array.isArray(mins) ? (mins[0] ?? 0) : (mins ?? 0)
    if (h !== null && h !== undefined) {
      const clock = `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`
      text = `${text.replace(/ at [\d, and]+?( UTC)?$/, "")} at ${clock}`
    }
    return text.charAt(0).toUpperCase() + text.slice(1)
  } catch {
    return "Invalid recurrence rule"
  }
}

export const TIMEZONES = [
  "UTC",
  "Asia/Tokyo",
  "Asia/Seoul",
  "Asia/Shanghai",
  "Asia/Singapore",
  "Asia/Kolkata",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Australia/Sydney",
]

export type RuleForm = {
  preset: "hourly" | "daily" | "weekly" | "monthly" | "custom"
  interval: number
  time: string // HH:MM
  days: string[] // MO..SU
  monthDay: number
  raw: string
}

export const WEEKDAYS: { id: string; label: string }[] = [
  { id: "MO", label: "Mon" },
  { id: "TU", label: "Tue" },
  { id: "WE", label: "Wed" },
  { id: "TH", label: "Thu" },
  { id: "FR", label: "Fri" },
  { id: "SA", label: "Sat" },
  { id: "SU", label: "Sun" },
]

export function ruleFromForm(f: RuleForm): string {
  const [h, m] = f.time.split(":").map((x) => Number(x) || 0)
  const at = `BYHOUR=${h};BYMINUTE=${m}`
  switch (f.preset) {
    case "hourly":
      return `FREQ=HOURLY;INTERVAL=${Math.max(1, f.interval)};BYMINUTE=${m}`
    case "daily":
      return `FREQ=DAILY;${f.interval > 1 ? `INTERVAL=${f.interval};` : ""}${at}`
    case "weekly":
      return `FREQ=WEEKLY;BYDAY=${(f.days.length ? f.days : ["MO"]).join(",")};${at}`
    case "monthly":
      return `FREQ=MONTHLY;BYMONTHDAY=${Math.min(28, Math.max(1, f.monthDay))};${at}`
    default:
      return f.raw.trim()
  }
}

export function formFromRule(rrule: string): RuleForm {
  const base: RuleForm = { preset: "custom", interval: 1, time: "09:00", days: ["MO"], monthDay: 1, raw: rrule }
  const kv = Object.fromEntries(
    rrule
      .replace(/^RRULE:/i, "")
      .split(";")
      .map((p) => p.split("=") as [string, string])
      .filter((p) => p.length === 2),
  )
  const known = ["FREQ", "INTERVAL", "BYHOUR", "BYMINUTE", "BYDAY", "BYMONTHDAY"]
  if (Object.keys(kv).some((k) => !known.includes(k))) return base
  const pad = (v: string | undefined) => String(Number(v ?? 0)).padStart(2, "0")
  const single = (v: string | undefined) => v === undefined || /^\d+$/.test(v)
  if (!single(kv.BYHOUR) || !single(kv.BYMINUTE)) return base
  const time = `${pad(kv.BYHOUR)}:${pad(kv.BYMINUTE)}`
  const interval = Number(kv.INTERVAL ?? 1)
  if (kv.FREQ === "HOURLY" && !kv.BYHOUR && !kv.BYDAY) return { ...base, preset: "hourly", interval, time: `00:${pad(kv.BYMINUTE)}` }
  if (kv.FREQ === "DAILY" && !kv.BYDAY && kv.BYHOUR) return { ...base, preset: "daily", interval, time }
  if (kv.FREQ === "WEEKLY" && kv.BYDAY && kv.BYHOUR && interval === 1) return { ...base, preset: "weekly", days: kv.BYDAY.split(","), time }
  if (kv.FREQ === "MONTHLY" && kv.BYMONTHDAY && /^\d+$/.test(kv.BYMONTHDAY) && kv.BYHOUR && interval === 1)
    return { ...base, preset: "monthly", monthDay: Number(kv.BYMONTHDAY), time }
  return base
}
