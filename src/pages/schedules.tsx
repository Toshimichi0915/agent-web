import {
  CalendarClockIcon,
  EyeIcon,
  KeyRoundIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react"
import * as React from "react"
import { Link, useParams } from "react-router"
import { toast } from "sonner"

import { Markdown } from "@/components/chat/markdown"
import { TopBar } from "@/components/layout/app-shell"
import { ScheduleDialog } from "@/components/schedule-form"
import { Callout, DemoTag, EmptyState, ModeBadge, PiBadge, Pill, STATUS_LABEL, StatusBadge, toastResult } from "@/components/shared"
import { SkillPreviewSheet } from "@/components/skills"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { deleteSchedule, recoverScheduleSkill, setScheduleEnabled, simulateScheduleSkillCheck, validateSchedule } from "@/lib/actions"
import { bytes, relTime } from "@/lib/format"
import { isMember, isTerminal, isWorkspaceAdmin, userName } from "@/lib/perms"
import { describeRule, formatFloating, nextOccurrences } from "@/lib/rrule"
import { discoverWorkspaceContext, shortHash, type DiscoveredSkill } from "@/lib/skills"
import { confirm, useDb, useMe } from "@/lib/store"
import type { ID, Schedule, Workspace } from "@/lib/types"
import { WorkspaceMissing } from "@/pages/new-session"

function fallbackSkillLabel(path: string): string {
  const parts = path.split("/").filter(Boolean)
  const last = parts[parts.length - 1] ?? path
  if (last.toLowerCase() === "skill.md" && parts.length >= 2) return `/${parts[parts.length - 2]}`
  return last.replace(/\.md$/i, "")
}

function ScheduleSkillRecoveryDialog({
  open,
  onOpenChange,
  schedule,
  workspace,
  liveSkill,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  schedule: Schedule | null
  workspace: Workspace
  liveSkill: DiscoveredSkill | null
}) {
  const me = useMe()
  const [tab, setTab] = React.useState<"preview" | "raw">("preview")
  React.useEffect(() => {
    if (open) setTab("preview")
  }, [open, schedule?.id])

  const wasPaused = !!schedule && !schedule.enabled
  const fullMarkdown = liveSkill ? liveSkill.fullBodyMd || liveSkill.bodyMd || liveSkill.rawContent : ""

  const recover = (mode: "repin" | "live") => {
    if (!schedule || !liveSkill) return
    const r = recoverScheduleSkill(schedule.id, mode, me.id, mode === "repin" ? liveSkill.sha256 : undefined)
    const msg =
      mode === "repin"
        ? wasPaused
          ? "Updated version trusted and schedule enabled"
          : "Updated skill version trusted"
        : wasPaused
          ? "Switched to latest file and schedule enabled"
          : "Switched schedule to always use latest file"
    if (toastResult(r, msg)) {
      onOpenChange(false)
    }
  }

  return (
    <Dialog open={open && !!schedule} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-2xl">
        {schedule && (
          <>
            <DialogHeader className="border-b px-5 py-4">
              <DialogTitle>Review updated skill for “{schedule.name}”</DialogTitle>
              <DialogDescription>
                {wasPaused
                  ? "This schedule paused automatically because its skill file changed or became unavailable. Review the current file before re-enabling."
                  : "This schedule's trusted skill file changed on disk. Review the current file to update trust before the next run pauses it."}
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <dl className="space-y-1.5 rounded-xl border bg-muted/30 px-3.5 py-3 text-xs">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Skill file</dt>
                  <dd className="min-w-0 truncate text-right font-mono">{schedule.skillPath}</dd>
                </div>
                {schedule.skillSha256 && (
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Previously trusted version</dt>
                    <dd className="font-mono">{shortHash(schedule.skillSha256)}</dd>
                  </div>
                )}
                {liveSkill && (
                  <>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-muted-foreground">Current file version</dt>
                      <dd className="font-mono">{shortHash(liveSkill.sha256)}</dd>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-muted-foreground">Size</dt>
                      <dd className="tabular-nums">{bytes(liveSkill.bytes)}</dd>
                    </div>
                  </>
                )}
              </dl>

              {!workspace.loadWorkspaceInstructions && (
                <Callout tone="amber" title="Workspace files are turned off">
                  Turn on “Load instructions and skills from workspace files” in{" "}
                  <Link className="underline underline-offset-2" to={`/settings/workspace/${workspace.id}/instructions`} onClick={() => onOpenChange(false)}>
                    Workspace settings
                  </Link>{" "}
                  first, or edit the schedule to remove the skill.
                </Callout>
              )}

              {!liveSkill ? (
                <Callout tone="rose" title="Skill file is missing or unreadable">
                  Restore <span className="font-mono">{schedule.skillPath}</span> in the workspace or edit the schedule to choose a different skill.
                </Callout>
              ) : (
                <>
                  {liveSkill.piFlagged && (
                    <Callout tone="amber" title="Hidden formatting or comment detected">
                      <div className="mb-1">
                        <PiBadge />
                      </div>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {liveSkill.piReasons.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    </Callout>
                  )}
                  <Tabs value={tab} onValueChange={(v) => setTab(v as "preview" | "raw")}>
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Current skill contents</h3>
                      <TabsList>
                        <TabsTrigger value="preview">Preview</TabsTrigger>
                        <TabsTrigger value="raw">Raw</TabsTrigger>
                      </TabsList>
                    </div>
                    <TabsContent value="preview">
                      <div className="max-h-72 overflow-y-auto rounded-xl border bg-background px-4 py-3">
                        <Markdown headingBase={4}>{fullMarkdown}</Markdown>
                      </div>
                    </TabsContent>
                    <TabsContent value="raw">
                      <pre
                        tabIndex={0}
                        aria-label={`Raw contents of ${schedule.skillPath}`}
                        className="max-h-72 overflow-auto rounded-xl border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap"
                      >
                        {liveSkill.rawContent}
                      </pre>
                    </TabsContent>
                  </Tabs>
                </>
              )}
            </div>
            <DialogFooter className="mx-0 mb-0 flex-wrap items-center gap-2 border-t px-5 py-3">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              {liveSkill && workspace.loadWorkspaceInstructions && (
                <>
                  <Button type="button" variant="outline" onClick={() => recover("live")}>
                    {wasPaused ? "Use latest file & enable" : "Switch to latest file"}
                  </Button>
                  <Button type="button" onClick={() => recover("repin")}>
                    <ShieldCheckIcon /> {wasPaused ? "Trust updated version & enable" : "Trust updated version"}
                  </Button>
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function SchedulesList({ workspaceId }: { workspaceId: ID }) {
  const db = useDb()
  const me = useMe()
  const w = db.workspaces.find((x) => x.id === workspaceId)
  const [dlg, setDlg] = React.useState<{ open: boolean; schedule: Schedule | null }>({ open: false, schedule: null })
  const [recoveringId, setRecoveringId] = React.useState<ID | null>(null)
  const [previewSkillKey, setPreviewSkillKey] = React.useState<string | null>(null)

  React.useEffect(() => {
    setDlg({ open: false, schedule: null })
    setRecoveringId(null)
    setPreviewSkillKey(null)
  }, [workspaceId])

  const wsSkills = React.useMemo(() => {
    if (!w) return []
    const ctx = discoverWorkspaceContext(db, w, null, { includeDisabledWorkspace: true })
    return ctx.skills.filter((s) => s.source === "workspace" && !!s.canonicalPath)
  }, [db, w])
  if (!w) return null
  const admin = isWorkspaceAdmin(db, me, w)
  const schedules = db.schedules.filter((s) => s.workspaceId === w.id)
  const findSkill = (path: string | null) => (path ? (wsSkills.find((s) => s.canonicalPath === path) ?? null) : null)
  const recovering = recoveringId ? (schedules.find((s) => s.id === recoveringId) ?? null) : null
  const previewSkill = previewSkillKey ? (wsSkills.find((s) => s.key === previewSkillKey) ?? null) : null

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
              <Button variant="outline" disabled={w.configInvalid} onClick={() => setDlg({ open: true, schedule: null })}>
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
            const liveSkill = findSkill(sch.skillPath)
            const skillChanged = !!sch.skillPath && !!sch.skillSha256 && !!liveSkill && liveSkill.sha256 !== sch.skillSha256
            const wsFilesOffBlocked = !!sch.skillPath && sch.enabled && !w.loadWorkspaceInstructions
            const hasSkillError = sch.lastError === "skill_hash_mismatch" || sch.lastError === "skill_unavailable"
            return (
              <li key={sch.id} className="rounded-2xl border bg-card">
                <div className="flex items-start gap-3 px-4 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="text-sm font-semibold">{sch.name}</h3>
                      <ModeBadge mode={sch.mode} />
                      {!sch.enabled && <Pill>Paused</Pill>}
                      {active && <StatusBadge status={active.status} />}
                      {wsFilesOffBlocked && (
                        <Pill
                          tone="amber"
                          icon={<TriangleAlertIcon />}
                          title="Load instructions and skills from workspace files is turned off for this workspace."
                        >
                          Workspace files off — won't run
                        </Pill>
                      )}
                      {hasSkillError && (
                        <Pill tone="rose" icon={<TriangleAlertIcon />}>
                          {sch.lastError === "skill_hash_mismatch" ? "Skill changed" : "Skill unavailable"}
                        </Pill>
                      )}
                      {!hasSkillError && !wsFilesOffBlocked && problem && (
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
                    {(sch.skillPath || creds.length > 0 || mcp.length > 0) && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {sch.skillPath && (
                          <button
                            type="button"
                            disabled={!liveSkill}
                            onClick={() => liveSkill && setPreviewSkillKey(liveSkill.key)}
                            className="inline-flex rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
                            title={
                              sch.skillSha256
                                ? `${sch.skillPath} · trusted version ${shortHash(sch.skillSha256)}`
                                : `${sch.skillPath} · always uses latest file`
                            }
                          >
                            <Pill
                              tone={skillChanged ? "amber" : sch.skillSha256 ? "emerald" : "neutral"}
                              icon={sch.skillSha256 ? <ShieldCheckIcon /> : <SparklesIcon />}
                            >
                              Skill:{" "}
                              <span className="font-mono">
                                {liveSkill ? (liveSkill.userInvocable ? `/${liveSkill.handle}` : liveSkill.name) : fallbackSkillLabel(sch.skillPath)}
                              </span>
                              <span className="opacity-75"> · {skillChanged ? "Changed" : sch.skillSha256 ? "Trusted version" : "Latest file"}</span>
                            </Pill>
                          </button>
                        )}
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
                    {hasSkillError && (
                      <div className="mt-3">
                        <Callout
                          tone="amber"
                          title={sch.lastError === "skill_hash_mismatch" ? "Paused — trusted skill file changed" : "Paused — skill file unavailable"}
                          action={
                            admin && sch.skillPath ? (
                              <Button size="sm" variant="outline" onClick={() => setRecoveringId(sch.id)}>
                                <EyeIcon /> Review &amp; re-enable
                              </Button>
                            ) : undefined
                          }
                        >
                          {sch.lastError === "skill_hash_mismatch"
                            ? "The trusted skill file changed on disk, so this schedule paused automatically to avoid running unreviewed instructions."
                            : "The skill file is missing, unreadable, or turned off in workspace settings, so this schedule paused automatically."}
                        </Callout>
                      </div>
                    )}
                    {!hasSkillError && problem && <p className="mt-2 text-[0.8125rem] text-amber-800 dark:text-amber-300">{problem}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Switch
                      checked={sch.enabled}
                      disabled={!admin}
                      aria-label={`${sch.enabled ? "Pause" : "Enable"} schedule ${sch.name}`}
                      onCheckedChange={(v) => {
                        if (v && sch.skillPath && (hasSkillError || skillChanged)) {
                          setRecoveringId(sch.id)
                          return
                        }
                        toastResult(setScheduleEnabled(sch.id, v), v ? "Schedule enabled" : "Schedule paused")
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
                          {sch.skillPath && (hasSkillError || skillChanged) && (
                            <DropdownMenuItem onSelect={() => setRecoveringId(sch.id)}>
                              <ShieldCheckIcon /> {sch.enabled ? "Review updated skill" : "Review & re-enable"}
                            </DropdownMenuItem>
                          )}
                          {sch.skillPath && (
                            <DropdownMenuItem
                              onSelect={() => {
                                const r = simulateScheduleSkillCheck(sch.id)
                                if (r.ok) toast.message(r.value)
                                else toast.error(r.error)
                              }}
                            >
                              <RefreshCwIcon /> Check skill status <DemoTag />
                            </DropdownMenuItem>
                          )}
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
      <ScheduleSkillRecoveryDialog
        open={!!recovering}
        onOpenChange={(o) => !o && setRecoveringId(null)}
        schedule={recovering}
        workspace={w}
        liveSkill={recovering ? findSkill(recovering.skillPath) : null}
      />
      <SkillPreviewSheet open={!!previewSkill} onOpenChange={(o) => !o && setPreviewSkillKey(null)} skill={previewSkill} workspace={w} />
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
