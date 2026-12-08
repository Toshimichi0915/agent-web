import { CalendarClockIcon, KeyRoundIcon, MoreHorizontalIcon, PencilIcon, PlugIcon, PlusIcon, Trash2Icon, TriangleAlertIcon } from "lucide-react"
import * as React from "react"
import { Link, useParams } from "react-router"
import { toast } from "sonner"

import { TopBar } from "@/components/layout/app-shell"
import { ScheduleDialog } from "@/components/schedule-form"
import { Callout, EmptyState, ModeBadge, Pill, STATUS_LABEL, StatusBadge, toastResult } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import { deleteSchedule, setScheduleEnabled, validateSchedule } from "@/lib/actions"
import { relTime } from "@/lib/format"
import { isMember, isTerminal, isWorkspaceAdmin, userName } from "@/lib/perms"
import { describeRule, formatFloating, nextOccurrences } from "@/lib/rrule"
import { confirm, useDb, useMe } from "@/lib/store"
import type { ID, Schedule } from "@/lib/types"
import { WorkspaceMissing } from "@/pages/new-session"

export function SchedulesList({ workspaceId }: { workspaceId: ID }) {
  const db = useDb()
  const me = useMe()
  const w = db.workspaces.find((x) => x.id === workspaceId)
  const [dlg, setDlg] = React.useState<{ open: boolean; schedule: Schedule | null }>({ open: false, schedule: null })
  if (!w) return null
  const admin = isWorkspaceAdmin(db, me, w)
  const schedules = db.schedules.filter((s) => s.workspaceId === w.id)

  const remove = async (sch: Schedule) => {
    const active = db.sessions.find((s) => s.id === sch.activeSessionId && !isTerminal(s))
    const okd = await confirm({
      title: `Delete schedule “${sch.name}”?`,
      description: (
        <>
          <p>No further runs will start. Past runs stay in the session list.</p>
          {active && (
            <p className="rounded-lg border border-rose-600/30 bg-rose-500/10 px-3 py-2 text-rose-900 dark:text-rose-200">
              <strong>A run is in progress right now.</strong> Deleting the schedule aborts it immediately.
            </p>
          )}
        </>
      ),
      confirmText: active ? "Abort run & delete" : "Delete schedule",
      destructive: true,
    })
    if (okd) toastResult(deleteSchedule(sch.id, !!active), "Schedule deleted")
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {schedules.length === 0 ? "No schedules yet." : `${schedules.filter((s) => s.enabled).length} of ${schedules.length} enabled.`} Minimum interval:{" "}
          {db.config.limits.min_schedule_interval_min} minutes.
        </p>
        {admin ? (
          <Button onClick={() => setDlg({ open: true, schedule: null })} disabled={w.configInvalid}>
            <PlusIcon /> New schedule
          </Button>
        ) : (
          <Pill title="Only Workspace Admins can create, edit or delete schedules. You can ask the agent to propose one; an admin then approves it.">
            View only
          </Pill>
        )}
      </div>
      {w.configInvalid && (
        <div className="mb-4">
          <Callout tone="amber" title="Schedules are paused">
            This workspace needs setup, so scheduled runs are skipped until a Workspace Admin fixes it under Settings → Data & access.
          </Callout>
        </div>
      )}
      {schedules.length === 0 ? (
        <EmptyState
          icon={<CalendarClockIcon />}
          title="No scheduled tasks"
          description="Run a prompt on a recurring basis — a nightly dependency audit, a weekly digest. You can also ask the agent in a session to “schedule” something."
          action={
            admin && (
              <Button variant="outline" onClick={() => setDlg({ open: true, schedule: null })}>
                <PlusIcon /> New schedule
              </Button>
            )
          }
        />
      ) : (
        <ul className="space-y-3">
          {schedules.map((sch) => {
            const next = sch.enabled ? nextOccurrences(sch.rrule, sch.dtstart, sch.tzid, 1)[0] : undefined
            const active = db.sessions.find((s) => s.id === sch.activeSessionId && !isTerminal(s))
            const runs = db.sessions.filter((s) => s.scheduleId === sch.id).sort((a, b) => b.created.localeCompare(a.created))
            const problem = validateSchedule(db, sch)
            const creds = db.credentials.filter((c) => sch.credentialIds.includes(c.id))
            const mcp = db.mcpServers.filter((m) => sch.mcpServerIds.includes(m.id))
            return (
              <li key={sch.id} className="rounded-2xl border bg-card">
                <div className="flex items-start gap-3 px-4 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-sm font-semibold">{sch.name}</h3>
                      <ModeBadge mode={sch.mode} />
                      {!sch.enabled && <Pill>Paused</Pill>}
                      {active && <StatusBadge status={active.status} />}
                      {problem && (
                        <Pill tone="amber" icon={<TriangleAlertIcon />} title={problem}>
                          Needs attention
                        </Pill>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{sch.prompt}</p>
                    <dl className="mt-2.5 grid gap-x-6 gap-y-1 text-[0.8125rem] sm:grid-cols-2">
                      <div className="flex gap-2">
                        <dt className="shrink-0 text-muted-foreground">Repeats</dt>
                        <dd className="min-w-0 truncate">{describeRule(sch.rrule)}</dd>
                      </div>
                      <div className="flex gap-2">
                        <dt className="shrink-0 text-muted-foreground">Next run</dt>
                        <dd className="tabular-nums">{next ? `${formatFloating(next)} (${sch.tzid})` : sch.enabled ? "—" : "Paused"}</dd>
                      </div>
                      <div className="flex gap-2">
                        <dt className="shrink-0 text-muted-foreground">Last run</dt>
                        <dd>
                          {runs[0] ? (
                            <Link to={`/w/${w.id}/s/${runs[0].id}`} className="underline underline-offset-2">
                              {relTime(runs[0].created)} · {STATUS_LABEL[runs[0].status].toLowerCase()}
                            </Link>
                          ) : (
                            "Never"
                          )}
                          {runs.length > 1 && <span className="text-muted-foreground"> · {runs.length} runs</span>}
                        </dd>
                      </div>
                      <div className="flex gap-2">
                        <dt className="shrink-0 text-muted-foreground">Limits</dt>
                        <dd>
                          stops after {sch.maxRuntimeMin} min · created by {userName(db, sch.createdBy)}
                        </dd>
                      </div>
                    </dl>
                    {(creds.length > 0 || mcp.length > 0) && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {creds.map((c) => (
                          <Pill key={c.id} icon={<KeyRoundIcon />}>
                            <span className="font-mono">{c.name}</span>
                          </Pill>
                        ))}
                        {mcp.map((m) => (
                          <Pill key={m.id} icon={<PlugIcon />}>
                            <span className="font-mono">{m.name}</span>
                          </Pill>
                        ))}
                      </div>
                    )}
                    {problem && <p className="mt-2 text-[0.8125rem] text-amber-800 dark:text-amber-300">{problem}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Switch
                      checked={sch.enabled}
                      disabled={!admin}
                      aria-label={`${sch.enabled ? "Pause" : "Enable"} schedule ${sch.name}`}
                      onCheckedChange={(v) => {
                        setScheduleEnabled(sch.id, v)
                        toast.success(v ? "Schedule enabled" : "Schedule paused")
                      }}
                    />
                    {admin && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={`Actions for ${sch.name}`}>
                            <MoreHorizontalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setDlg({ open: true, schedule: sch })}>
                            <PencilIcon /> Edit
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onSelect={() => void remove(sch)}>
                            <Trash2Icon /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <ScheduleDialog open={dlg.open} onOpenChange={(o) => setDlg((s) => ({ ...s, open: o }))} workspaceId={w.id} schedule={dlg.schedule} />
    </>
  )
}

export function SchedulesPage() {
  const { wid } = useParams()
  const db = useDb()
  const me = useMe()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w || !isMember(db, me, w)) return <WorkspaceMissing />
  return (
    <>
      <TopBar>
        <span className="truncate text-sm text-muted-foreground">{w.name}</span>
      </TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-12 sm:px-6">
          <h1 className="mb-1 text-xl font-semibold tracking-tight">Schedules</h1>
          <p className="mb-5 text-sm text-muted-foreground">
            Recurring unattended runs in this workspace. Each run starts a fresh session from the schedule's prompt.
          </p>
          <SchedulesList workspaceId={w.id} />
        </div>
      </div>
    </>
  )
}
