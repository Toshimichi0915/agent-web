import { plural, resetTime, truncate } from "./format"
import { dailyHeadroom, dailyUsage, isSysAdmin, isWorkspaceAdmin } from "./perms"
import { getMe } from "./store"
import type { Access, Approval, ApprovalKind, Db, Session, SessionStatus, Workspace } from "./types"
import { errorText, toolSummary } from "./wording"

const STATUS_LABEL: Record<SessionStatus, string> = {
  queued: "Queued",
  running: "Working",
  awaiting_approval: "Needs approval",
  classifier_halted: "Paused for safety",
  waiting: "Waiting for you",
  done: "Closed",
  failed: "Failed",
  aborted: "Aborted",
}

const APPROVAL_TITLE: Record<ApprovalKind, string> = {
  plan_to_execution: "Review plan",
  add_credential: "Credential request",
  add_mcp_server: "Connector request",
  rollback_to_plan: "Request to return to Plan mode",
  schedule_register: "Schedule request",
  web_site_register: "Request to host a web app",
  service_register: "Request to add a service",
  classifier_override: "Paused by a safety check",
}

export const approvalTitle = (a: Pick<Approval, "kind" | "payload">) =>
  (a.payload.schedule as { scheduleId?: string } | undefined)?.scheduleId ? "Schedule change request" : APPROVAL_TITLE[a.kind]

export function approvalSummary(a: Approval, db: Pick<Db, "credentials" | "mcpServers">): string {
  const p = a.payload
  if (a.kind === "add_credential") return db.credentials.find((c) => c.id === p.credentialId)?.name ?? ""
  if (a.kind === "add_mcp_server") return db.mcpServers.find((m) => m.id === p.mcpServerId)?.name ?? ""
  const asked = (p.credentialIds?.length ?? 0) + (p.mcpServerIds?.length ?? 0)
  if (a.kind === "plan_to_execution")
    return asked ? `${plural(asked, "credential or connector", "credentials or connectors")} requested` : "No access requested"
  if (a.kind === "schedule_register") return p.schedule?.name ?? ""
  if (a.kind === "web_site_register") return p.site?.name ?? ""
  if (a.kind === "service_register") return p.service ? `${p.service.name} (${p.service.image})` : ""
  if (a.kind === "classifier_override") return truncate(triedText(p.tool ?? "", p.args), 120)
  return ""
}

export { errorText, toolSummary }

export type Block = { kind: "setup" | "paused" | "server_limit" | "workspace_limit"; text: string; fix?: { to: string; label: string } }

export function startBlocked(db: Db, w?: Workspace): Block | null {
  const me = getMe()
  const sys = isSysAdmin(me)
  const server = sys ? "/settings/admin/spending" : null
  if (w?.configInvalid) return { kind: "setup", text: "This workspace needs setup before the agent can work in it." }
  if (db.paused)
    return { kind: "paused", text: "hortus is paused by a System Admin.", fix: server ? { to: server, label: "Resume in Admin settings" } : undefined }
  if (dailyUsage(db, "global") >= db.config.limits.global_daily_usd)
    return {
      kind: "server_limit",
      text: `Today's spending limit for this server has been reached. It resets at ${resetTime()}, or a System Admin can raise it.`,
      fix: server ? { to: server, label: "Raise the limit in Admin settings" } : undefined,
    }
  if (!w || dailyUsage(db, `workspace:${w.id}`) < w.dailyUsd) return null
  const capped = w.dailyUsd >= w.maxDailyUsd
  return {
    kind: "workspace_limit",
    text: `Today's spending limit for this workspace has been reached. It resets at ${resetTime()}, or ${capped ? "a System Admin can raise this workspace's ceiling" : "a Workspace Admin can raise it"}.`,
    fix: sys || (!capped && isWorkspaceAdmin(db, me, w)) ? { to: `/settings/workspace/${w.id}/budgets`, label: "Open Budgets & limits" } : undefined,
  }
}

export function actionText(name: string, args: unknown): string {
  const command = (args as { command?: unknown } | null | undefined)?.command
  return name === "Bash" && typeof command === "string" && command ? command : JSON.stringify(args ?? {}, null, 2)
}

export function triedText(name: string, args: unknown): string {
  const { verb, target } = toolSummary(name, args, "tried")
  return target ? `${verb} ${target}` : verb
}

export const wasRead = (a: Access) => a.sourceKind !== "rollback" || a.sourceRef !== "privileged"

export const SOURCE_LABEL: Record<string, string> = {
  datasource: "data source",
  web: "web page",
  web_logs: "web app logs",
  service_logs: "service logs",
  upload: "uploaded file",
  trigger_channel: "chat channel",
  mcp: "connector",
  browser: "website",
  schedule_check: "schedule check result",
  schedule_logs: "schedule check log",
}

export const statusLabel = (s: Pick<Session, "status" | "isScheduled">) => (s.status === "done" && s.isScheduled ? "Finished" : STATUS_LABEL[s.status])

/** Background subagents still working while the agent itself waits for you. */
export const workingInBackground = (s: Partial<Pick<Session, "subagentRuns">> & Pick<Session, "status">) =>
  s.status === "waiting" ? (s.subagentRuns ?? []).filter((r) => r.status === "running" && r.executionMode === "background").length : 0

/** "Waiting for you · 2 subagents working" */
export const liveStatusLabel = (s: Partial<Pick<Session, "subagentRuns">> & Pick<Session, "status" | "isScheduled">) => {
  const n = workingInBackground(s)
  return n ? `${statusLabel(s)} · ${plural(n, "subagent")} working` : statusLabel(s)
}
export const isTerminal = (s: Pick<Session, "status">) => s.status === "done" || s.status === "failed" || s.status === "aborted"

export function endedText(s: Session): string {
  const what = s.isScheduled ? "This scheduled run" : "This session"
  if (s.status === "done") return s.isScheduled ? "This scheduled run finished." : "This session is closed."
  if (s.status === "failed") return `${what} failed${s.error ? ` because ${errorText(s.error)}` : ""}.`
  return s.error ? `${what} was stopped because ${errorText(s.error)}.` : `${what} was aborted by a person.`
}

export const budgetUsedUp = (s: Session) => s.status === "waiting" && s.usageUsd >= s.budgetUsd

export const queueText = (s: Session) =>
  s.queueReason ? "Queued: every sandbox is busy. This starts by itself as soon as another session finishes." : "Starting…"

export const isWorking = (s: Pick<Session, "status">) => s.status === "running" || s.status === "queued"

export function timeLimitDefaults(db: Db, w: Workspace | undefined): { plan: number; execution: number } {
  return {
    plan: w?.defaultPlanTimeLimitMin ?? db.config.limits.default_plan_timeout_min,
    execution: w?.defaultExecutionTimeLimitMin ?? db.config.limits.default_execution_timeout_min,
  }
}

export function sessionTimeLimit(db: Db, s: Session): number {
  if (s.isScheduled) return db.schedules.find((x) => x.id === s.scheduleId)?.maxRuntimeMin ?? db.config.limits.default_execution_timeout_min
  return (
    s.ownTimeLimitMin ??
    timeLimitDefaults(
      db,
      db.workspaces.find((w) => w.id === s.workspaceId),
    )[s.mode]
  )
}

export const budgetAddableToday = (db: Db, w: Workspace) => Math.floor(dailyHeadroom(db, w) * 100 + 1e-6) / 100
