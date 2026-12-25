import type { Tone } from "@/components/shared"
import { plural } from "./format"
import { nextRuns } from "./rrule"
import type { CheckKind, CheckStatus, Db, Schedule, ScheduleCheckRun, ScheduleMode, ScheduleSpec } from "./types"
import { exitCodeHint } from "./wording"

export const CHECK_KIND_LABEL: Record<CheckKind, string> = {
  none: "No check",
  http: "Web address",
  web_site: "Web app health",
  datasource: "New items in a data source",
  command: "Command",
}

export const CHECK_DEFAULTS = {
  checkKind: "none",
  checkCommand: "",
  checkCwd: ".",
  checkTimeoutS: 30,
  checkCredentialIds: [],
  checkConfig: null,
  checkWebSiteId: null,
  checkDatasourceId: null,
  triggerAfterFailures: 1,
  cooldownMin: 15,
  retriggerPolicy: "cooldown",
  maxTriggersPerDay: 20,
} as const satisfies Partial<ScheduleSpec>

const SKIPPED = { label: "Skipped", tone: "neutral" } as const
const HELD = { label: "Didn't act", tone: "neutral" } as const

export const whenFound = (kind: CheckKind) => (kind === "datasource" ? "When new items arrive" : "When the check finds a problem")

export function checkStatusLabel(status: CheckStatus, { mode, kind }: { mode?: ScheduleMode; kind: CheckKind }): { label: string; tone: Tone } {
  const datasource = kind === "datasource"
  const found = { label: datasource ? "New items" : "Problem found", tone: datasource ? "sky" : "amber" } as const
  const labels: Record<CheckStatus, { label: string; tone: Tone }> = {
    ok: { label: "All good", tone: "emerald" },
    failed: found,
    triggered: { label: `${found.label}, ${mode === "script" ? "admins notified" : mode ? "run started" : "acted"}`, tone: datasource ? "sky" : "rose" },
    suppressed_threshold: { ...found, label: `${found.label}, waiting` },
    suppressed_overlap: HELD,
    suppressed_transition: { ...found, label: datasource ? `${found.label}, waiting` : "Problem continues" },
    suppressed_cooldown: { ...found, label: `${found.label}, waiting` },
    suppressed_daily_cap: { ...found, label: `${found.label}, daily limit` },
    suppressed_paused: HELD,
    suppressed_budget: HELD,
    suppressed_config_invalid: HELD,
    skipped_vm_busy: SKIPPED,
    skipped_quota: SKIPPED,
    skipped_disk_low: SKIPPED,
    check_error: { label: "Couldn't run", tone: "rose" },
  }
  return labels[status]
}

const SKIPS: CheckStatus[] = [
  "suppressed_overlap",
  "suppressed_paused",
  "suppressed_budget",
  "suppressed_config_invalid",
  "skipped_vm_busy",
  "skipped_quota",
  "skipped_disk_low",
]

export const isSkip = (status: CheckStatus) => SKIPS.includes(status)

export function runResult(r: Pick<ScheduleCheckRun, "checkKind" | "status" | "exitCode" | "error">): string {
  if (isSkip(r.status) && r.exitCode === null) return ""
  if (r.checkKind === "command") {
    if (r.exitCode === null) return r.error ?? ""
    const hint = exitCodeHint(r.exitCode)
    return `Exit code ${r.exitCode}${hint ? ` (${hint})` : ""}`
  }
  const head = r.exitCode === null ? "" : r.checkKind === "datasource" ? plural(r.exitCode, "new item") : `HTTP ${r.exitCode}`
  return [head, r.error].filter(Boolean).join(" · ")
}

export function checkSummary(db: Pick<Db, "webSites" | "datasources">, s: ScheduleSpec): string {
  const c = s.checkConfig ?? {}
  const [low, high] = c.expectStatus ?? [200, 299]
  const status = low === high ? `${low}` : `${low} to ${high}`
  const text = [c.expectSubstring && `contains “${c.expectSubstring}”`, c.failSubstring && `doesn't contain “${c.failSubstring}”`].filter(Boolean)
  const expect = `answers ${status}${text.length ? ` and ${text.join(" and ")}` : ""}`
  switch (s.checkKind) {
    case "http":
      return `Checks that ${c.method ?? "GET"} ${c.url ?? ""} ${expect}`
    case "web_site": {
      const site = db.webSites.find((x) => x.id === s.checkWebSiteId)
      const name = site ? `web app “${site.name}”` : s.checkWebSiteId ? "a web app you can't see" : "a web app that was deleted"
      return `Checks that ${name} at ${c.path || "/"} ${expect}`
    }
    case "datasource": {
      const datasource = db.datasources.find((x) => x.id === s.checkDatasourceId)
      const name = datasource ? `“${datasource.name}”` : s.checkDatasourceId ? "a data source you can't see" : "a data source that was deleted"
      return `Looks for new or changed items in ${name}${c.query ? ` that contain “${c.query}”` : ""}`
    }
    case "command":
      return `Runs “${s.checkCommand}” in /workspace${s.checkCwd === "." ? "" : `/${s.checkCwd}`}`
    case "none":
      return ""
  }
}

export function triggerText(s: ScheduleSpec): string {
  const act = s.mode === "script" ? "Notifies the admins" : "Starts a run"
  const wait = s.cooldownMin > 0 ? `at most once every ${plural(s.cooldownMin, "minute")} and ` : "at most "
  const pace = `${wait}${plural(s.maxTriggersPerDay, "time")} a day`
  if (s.checkKind === "datasource") return `${act} when new items arrive, ${pace}`
  const when = s.triggerAfterFailures === 1 ? `${act} on the first failed check` : `${act} after ${s.triggerAfterFailures} failed checks in a row`
  const again = s.retriggerPolicy === "on_transition" ? "then not again until the check passes" : "and again while it keeps failing"
  return `${when}, ${again}, ${pace}. A check gives up after ${s.checkTimeoutS} seconds`
}

export const triggersToday = (s: Pick<Schedule, "lastTriggerAt" | "triggersToday">) =>
  s.lastTriggerAt?.slice(0, 10) === new Date().toISOString().slice(0, 10) ? s.triggersToday : 0

export const upcomingRuns = (s: Pick<Schedule, "enabled" | "rrule" | "dtstart" | "tzid">) => (s.enabled ? nextRuns(s, 5) : [])

export const checkRunsOf = (db: Pick<Db, "scheduleCheckRuns">, scheduleId: string) =>
  db.scheduleCheckRuns.filter((r) => r.scheduleId === scheduleId).sort((a, b) => b.id - a.id)
