import {
  ArrowRightLeftIcon,
  BookOpenIcon,
  CalendarClockIcon,
  ChevronRightIcon,
  FileIcon,
  FileTextIcon,
  InfoIcon,
  LockIcon,
  MessageSquareIcon,
  RefreshCwIcon,
  ScissorsIcon,
  ShieldCheckIcon,
  ShieldXIcon,
  SparklesIcon,
  TriangleAlertIcon,
  UserIcon,
} from "lucide-react"
import * as React from "react"
import { Link } from "react-router"

import { ApprovalCard } from "@/components/chat/approval-card"
import { Markdown } from "@/components/chat/markdown"
import { Callout, IntegrityBadge, PiBadge, Pill, toastResult } from "@/components/shared"
import { SkillTrustBadge } from "@/components/skills"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Spinner } from "@/components/ui/spinner"
import { pinWorkspaceSkill } from "@/lib/actions"
import { bytes, clockTime, dayLabel, elapsed, fullTime, plural, truncate } from "@/lib/format"
import { isTerminal, isWorkspaceAdmin, sessionSafety, userName } from "@/lib/perms"
import { actionText, toolSummary } from "@/lib/sessions"
import { findLastPhaseResetIndex, isSkillInvocationTrusted, readWorkspaceSkillFile, shortHash, workspaceFileUrl, type SkillTrustStatus } from "@/lib/skills"
import { useDb, useMe } from "@/lib/store"
import type { Access, Approval, EventPayload, Session, SessionEvent, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"

type ToolRun = { call: SessionEvent; result?: EventPayload; check?: EventPayload; override?: EventPayload }
type Item = { key: string } & ({ type: "event"; event: SessionEvent } | { type: "tools"; runs: ToolRun[] } | { type: "approval"; approval: Approval })

const PAGE = 200
const OUTPUT_LIMIT = 20000

function buildItems(events: SessionEvent[], approvals: Approval[]): Item[] {
  const results = new Map<string, EventPayload>()
  const checks = new Map<string, EventPayload>()
  const overrides = new Map<string, EventPayload>()
  for (const { kind, payload } of events) {
    if (!payload.callId) continue
    if (kind === "tool_result") results.set(payload.callId, payload)
    else if (kind === "classifier_decision" && payload.override) overrides.set(payload.callId, payload)
    else if (kind === "classifier_decision" && payload.gate !== "B") checks.set(payload.callId, payload)
  }
  const byCall = new Map(approvals.filter((a) => a.payload.callId).map((a) => [a.payload.callId, a]))
  const placed = new Set<string>()
  const items: Item[] = []
  const place = (approval: Approval) => {
    placed.add(approval.id)
    items.push({ key: approval.id, type: "approval", approval })
  }
  for (const event of events) {
    if (event.kind === "tool_result" || event.kind === "classifier_decision") continue
    if (event.kind === "assistant_msg" && !event.payload.text?.trim()) continue
    if (event.kind === "workspace_context_snapshot" && event.payload.snapshotTrigger !== "reload" && event.payload.snapshotTrigger !== "actor_handoff") continue
    if (event.kind !== "tool_call") {
      items.push({ key: `e${event.seq}`, type: "event", event })
      continue
    }
    const callId = event.payload.callId ?? ""
    const approval = byCall.get(callId)
    if (approval && approval.kind !== "classifier_override") {
      place(approval)
      continue
    }
    const run = { call: event, result: results.get(callId), check: checks.get(callId), override: overrides.get(callId) }
    const last = items.at(-1)
    if (last?.type === "tools") last.runs.push(run)
    else items.push({ key: `t${event.seq}`, type: "tools", runs: [run] })
    if (approval) place(approval)
  }
  for (const approval of approvals) if (approval.status === "pending" && !placed.has(approval.id)) place(approval)
  return items
}

function runState(run: ToolRun, live: boolean, queued: boolean): { label: string; tone: string; form?: "tried" | "next" } | null {
  if (run.override) return null
  if (run.check?.allowed === false) return { label: "Blocked by safety check", tone: "text-rose-700 dark:text-rose-300", form: "tried" }
  if (!run.result)
    return !live ? { label: "Not finished", tone: "text-muted-foreground" } : queued ? { label: "Waiting", tone: "text-muted-foreground", form: "next" } : null
  if (run.result.synthetic)
    return run.result.output === "interrupted"
      ? { label: "Stopped", tone: "text-muted-foreground" }
      : { label: "Not run", tone: "text-muted-foreground", form: "tried" }
  if (run.result.refused) return { label: run.result.invalid ? "Invalid request" : "Not allowed", tone: "text-rose-700 dark:text-rose-300", form: "tried" }
  if (run.result.isError) return { label: "Failed", tone: "text-rose-700 dark:text-rose-300" }
  return null
}

const SYNTHETIC: Record<string, string> = {
  interrupted: "This was stopped before it finished. It may have been partly done.",
  voided: "This was cancelled because the session moved on.",
}

function Output({ value }: { value: string }) {
  const [all, setAll] = React.useState(false)
  const pre = React.useRef<HTMLPreElement>(null)
  const long = value.length > OUTPUT_LIMIT
  return (
    <>
      <pre ref={pre} tabIndex={0} className="max-h-80 overflow-auto rounded-lg bg-muted px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap">
        {long && !all ? value.slice(0, OUTPUT_LIMIT) : value}
      </pre>
      {long && !all && (
        <Button
          variant="link"
          size="sm"
          className="h-auto p-0 text-xs"
          onClick={() => {
            pre.current?.focus()
            setAll(true)
          }}
        >
          Show all {Math.ceil(value.length / 1000)}k characters
        </Button>
      )}
    </>
  )
}

function ToolRow({ run, session, queued, workspace }: { run: ToolRun; session: Session; queued: boolean; workspace?: Workspace }) {
  const db = useDb()
  const id = React.useId()
  const { name = "", args } = run.call.payload
  const blocked = run.check?.allowed === false && !run.override
  const [open, setOpen] = React.useState(false)
  const live = session.status === "running"
  const state = runState(run, live, queued)
  const pending = !run.result && live && !state
  const { verb, target } = toolSummary(name, args, pending ? "now" : state?.form)
  const output = run.result?.output ?? ""
  const shot = run.result?.screenshot
  const wsAllowed = workspace?.loadWorkspaceInstructions !== false
  const injected = wsAllowed ? (run.result?.injectedInstructions ?? []) : []
  const skillDelta = wsAllowed ? (run.result?.availableSkillsDelta ?? []) : []
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={() => setOpen(!open)}
        className="group/tool flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[0.8125rem] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {pending ? (
          <Spinner className="size-3.5" role="img" aria-label="In progress" />
        ) : (
          <ChevronRightIcon className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} aria-hidden />
        )}
        <span className="shrink-0">{verb}</span>
        {target && <span className="min-w-0 truncate font-mono text-xs text-foreground/80">{target}</span>}
        {injected.length > 0 && (
          <span className="flex shrink-0 items-center gap-1 rounded-md border bg-muted/60 px-1.5 py-0.5 text-[0.6875rem]">
            <BookOpenIcon className="size-3" aria-hidden /> +{plural(injected.length, "instruction")}
          </span>
        )}
        {skillDelta.length > 0 && (
          <span className="flex shrink-0 items-center gap-1 rounded-md border bg-muted/60 px-1.5 py-0.5 text-[0.6875rem]">
            <SparklesIcon className="size-3" aria-hidden /> +{plural(skillDelta.length, "skill")}
          </span>
        )}
        {state && <span className={cn("ml-auto shrink-0 pl-2 text-xs font-medium", state.tone)}>{state.label}</span>}
        {run.override && <span className="ml-auto shrink-0 pl-2 text-xs">Allowed once by {userName(db, run.override.userId)}</span>}
      </button>
      {blocked && (
        <p className="mt-0.5 mb-1 ml-6 flex items-start gap-1.5 rounded-lg border border-rose-600/25 bg-rose-500/8 px-2.5 py-1.5 text-[0.8125rem]">
          <ShieldXIcon className="mt-0.5 size-3.5 shrink-0 text-rose-700 dark:text-rose-300" aria-hidden />
          <span className="min-w-0 break-words">{run.check?.reasoning || "The safety check gave no reason."}</span>
        </p>
      )}
      {shot && (
        <figure className="mt-1 mb-1.5 ml-6 w-fit max-w-full overflow-hidden rounded-lg border">
          <div className="flex items-center gap-2 border-b bg-muted/60 px-2.5 py-1.5 font-mono text-[0.6875rem] text-muted-foreground">
            <LockIcon className="size-3" aria-hidden /> <span className="truncate">{shot.url}</span>
          </div>
          <div
            role="img"
            aria-label={`Screenshot the agent took at ${clockTime(run.call.created)}: ${shot.title}`}
            className="flex h-36 w-80 max-w-full items-center justify-center bg-gradient-to-br from-muted/30 to-muted text-sm text-muted-foreground"
          >
            {shot.title}
          </div>
        </figure>
      )}
      <div id={`${id}-body`} hidden={!open} className="mt-1 mb-2 ml-6 space-y-1.5">
        {open && (
          <>
            <p className="text-xs text-muted-foreground">
              {clockTime(run.call.created)}
              {run.check?.allowed && " · Passed the safety check"}
            </p>
            <Output value={actionText(name, args)} />
            {run.result && (
              <>
                <p className="text-xs font-medium text-muted-foreground">{run.result.synthetic ? "Outcome" : run.result.isError ? "Error" : "Result"}</p>
                {run.result.synthetic ? (
                  <p className="text-[0.8125rem]">{SYNTHETIC[output] ?? "The agent stopped before running this."}</p>
                ) : (
                  <Output value={output || "(no output)"} />
                )}
                {injected.length > 0 && (
                  <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs">
                    <p className="mb-1 flex items-center gap-1.5 font-medium text-muted-foreground">
                      <BookOpenIcon className="size-3.5" aria-hidden /> Folder instructions loaded automatically
                    </p>
                    <ul className="space-y-1">
                      {injected.map((ins) => (
                        <li key={`${ins.canonicalPath}:${ins.sha256}`} className="flex flex-wrap items-center gap-1.5">
                          <FileTextIcon className="size-3 text-muted-foreground" aria-hidden />
                          {workspace ? (
                            <Link to={workspaceFileUrl(workspace.id, ins.canonicalPath)} className="font-mono underline-offset-2 hover:underline">
                              {ins.canonicalPath}
                            </Link>
                          ) : (
                            <span className="font-mono">{ins.canonicalPath}</span>
                          )}
                          <span className="text-muted-foreground">{bytes(ins.bytes)}</span>
                          {ins.piFlagged && <PiBadge />}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {skillDelta.length > 0 && (
                  <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs">
                    <p className="mb-1 flex items-center gap-1.5 font-medium text-muted-foreground">
                      <SparklesIcon className="size-3.5" aria-hidden /> Folder skills now available with /
                    </p>
                    <ul className="space-y-1">
                      {skillDelta.map((sk) => (
                        <li key={sk.canonicalPath ?? sk.name} className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-medium">/{sk.handle}</span>
                          <span className="text-muted-foreground">{sk.description}</span>
                          {sk.piFlagged && <PiBadge />}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </li>
  )
}

function Divider({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-1 text-xs text-muted-foreground">
      <span className="h-px flex-1 bg-border" aria-hidden />
      <span className="flex max-w-[85%] flex-wrap items-center justify-center gap-1.5 text-center [&>svg]:size-3.5">
        {icon}
        {children}
      </span>
      <span className="h-px flex-1 bg-border" aria-hidden />
    </div>
  )
}

function Compaction({ event }: { event: SessionEvent }) {
  const [open, setOpen] = React.useState(false)
  return (
    <div>
      <Divider icon={<ScissorsIcon aria-hidden />}>
        {event.payload.trigger === "manual" ? "Earlier conversation was summarized on request" : "Earlier conversation was summarized to make room"}
        {event.payload.summary && (
          <Button variant="link" size="sm" className="h-auto p-0 text-xs" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide summary" : "Show summary"}
          </Button>
        )}
      </Divider>
      {open && (
        <div className="mt-2 rounded-xl border bg-muted/30 px-4 py-3">
          <Markdown headingBase={3}>{event.payload.summary ?? ""}</Markdown>
        </div>
      )}
    </div>
  )
}

function ToolRows({ runs, session, workspace }: { runs: ToolRun[]; session: Session; workspace?: Workspace }) {
  const first = runs.findIndex((run) => !run.result)
  return (
    <ul aria-label="What the agent did" className="-mx-1.5">
      {runs.map((run, at) => (
        <ToolRow key={run.call.seq} run={run} session={session} queued={first !== -1 && at > first} workspace={workspace} />
      ))}
    </ul>
  )
}

function SkillInvocationCard({ e, session, workspace }: { e: SessionEvent; session: Session; workspace?: Workspace }) {
  const db = useDb()
  const me = useMe()
  const p = e.payload
  const admin = !!workspace && isWorkspaceAdmin(db, me, workspace)
  const resetIdx = findLastPhaseResetIndex(session.events)
  const eventIdx = session.events.findIndex((x) => x.id === e.id)
  const inCurrentPhase = eventIdx > resetIdx
  const activeInteractive = inCurrentPhase && !isTerminal(session) && !session.isScheduled

  const liveTrusted = isSkillInvocationTrusted(db, session.workspaceId, p)
  const trustedAtRun = p.skillTrust === "personal" || p.skillTrust === "pinned_workspace" || p.skillTrust === "pinned_schedule"
  const trustedForCard = activeInteractive ? liveTrusted : trustedAtRun
  const existingPin = p.canonicalPath ? db.skillTrustPins.find((x) => x.workspaceId === session.workspaceId && x.canonicalPath === p.canonicalPath) : undefined
  const pinStale = activeInteractive && !!existingPin && !!p.sha256 && existingPin.contentSha256 !== p.sha256

  const status: SkillTrustStatus = p.skillSource === "personal" ? "personal" : trustedForCard ? "pinned" : pinStale ? "pin_stale" : "unpinned"

  const promotedMidSession = activeInteractive && p.skillTrust === "unpinned_workspace" && liveTrusted
  const liveFile = workspace && p.skillSource === "workspace" && p.skillPath ? readWorkspaceSkillFile(workspace, p.skillPath) : null
  const matchesDisk = !!liveFile && liveFile.ok && !!p.sha256 && liveFile.sha256 === p.sha256
  const eligibleForPinAction =
    admin && !session.isScheduled && p.skillSource === "workspace" && p.skillTrust === "unpinned_workspace" && !liveTrusted && !!p.skillPath && !!p.sha256
  const canPinHere = eligibleForPinAction && matchesDisk
  const fileChangedSinceRun = eligibleForPinAction && !matchesDisk
  const wsAllowed = workspace?.loadWorkspaceInstructions !== false
  const ancestorIns = wsAllowed ? (p.injectedInstructions ?? []) : []

  return (
    <Collapsible className="group/sk rounded-xl border bg-muted/25">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <CollapsibleTrigger className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {p.skillSource === "personal" ? (
            <UserIcon className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden />
          ) : (
            <SparklesIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="truncate font-mono font-semibold text-foreground">/{p.skillHandle ?? p.skillName}</span>
          {p.skillArgs && <span className="hidden truncate text-muted-foreground sm:inline">{truncate(p.skillArgs, 48)}</span>}
          {promotedMidSession ? (
            <Pill
              tone="emerald"
              icon={<ShieldCheckIcon />}
              noTooltip
              title="Trusted during this session — safety checks now treat this skill as trusted without re-running it."
            >
              Trusted · active now
            </Pill>
          ) : (
            <SkillTrustBadge status={status} compact noTooltip />
          )}
          {p.piFlagged && <PiBadge noTooltip />}
          <ChevronRightIcon className="ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/sk:rotate-90" />
        </CollapsibleTrigger>
        {canPinHere && workspace && (
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() =>
              toastResult(
                pinWorkspaceSkill(workspace.id, p.skillPath!, p.sha256!, me.id),
                activeInteractive
                  ? `Trusted /${p.skillHandle ?? p.skillName} — applies immediately in this session`
                  : `Trusted /${p.skillHandle ?? p.skillName} for safety checks`,
              )
            }
          >
            <ShieldCheckIcon className="size-3" /> Trust this version
          </Button>
        )}
        {fileChangedSinceRun && workspace && (
          <Button asChild variant="ghost" size="xs" className="text-muted-foreground">
            <Link to={`/w/${workspace.id}/instructions`}>Review latest</Link>
          </Button>
        )}
      </div>
      <CollapsibleContent>
        <div className="space-y-2.5 border-t px-3.5 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            <span>
              Source:{" "}
              {p.skillSource === "personal" ? (
                "Personal library"
              ) : workspace && p.skillPath ? (
                <Link to={workspaceFileUrl(workspace.id, p.skillPath)} className="font-mono underline-offset-2 hover:underline">
                  {p.skillPath}
                </Link>
              ) : (
                <span className="font-mono">{p.skillPath}</span>
              )}
            </span>
            {p.sha256 && <span className="font-mono">Fingerprint: {shortHash(p.sha256)}</span>}
          </div>
          {p.skillArgs && (
            <p className="rounded-lg bg-muted/60 px-2.5 py-1.5">
              <span className="font-medium text-muted-foreground">Arguments: </span>
              <span className="font-mono">{p.skillArgs}</span>
            </p>
          )}
          {ancestorIns.length > 0 && (
            <div className="rounded-lg border bg-muted/30 px-2.5 py-2">
              <p className="mb-1 flex items-center gap-1.5 font-medium text-muted-foreground">
                <BookOpenIcon className="size-3.5" /> Folder instructions loaded alongside this skill
              </p>
              <ul className="space-y-0.5">
                {ancestorIns.map((ins) => (
                  <li key={`${ins.canonicalPath}:${ins.sha256}`} className="flex items-center gap-1.5 font-mono">
                    {workspace ? (
                      <Link to={workspaceFileUrl(workspace.id, ins.canonicalPath)} className="underline-offset-2 hover:underline">
                        {ins.canonicalPath}
                      </Link>
                    ) : (
                      ins.canonicalPath
                    )}
                    {ins.piFlagged && <PiBadge />}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {p.bodyMd && (
            <div className="max-h-64 overflow-y-auto rounded-lg border bg-background px-3 py-2">
              <Markdown className="!text-xs" headingBase={4}>
                {p.bodyMd}
              </Markdown>
            </div>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

function EventRow({ event, session, workspace }: { event: SessionEvent; session: Session; workspace?: Workspace }) {
  const db = useDb()
  const me = useMe()
  const p = event.payload
  if (event.kind === "workspace_context_snapshot")
    return (
      <Divider icon={p.snapshotTrigger === "reload" ? <RefreshCwIcon aria-hidden /> : <UserIcon aria-hidden />}>
        {p.snapshotTrigger === "reload"
          ? `Instructions and skills reloaded${p.actorUserId ? ` by ${userName(db, p.actorUserId)}` : ""}`
          : `Personal instructions and skills switched to ${userName(db, p.actorUserId ?? null)}'s`}
      </Divider>
    )
  if (event.kind === "skill_invocation") return <SkillInvocationCard e={event} session={session} workspace={workspace} />
  if (event.kind === "user_msg") {
    const files = (p.attachmentIds ?? []).map((id) => db.uploads.find((u) => u.id === id)?.filename ?? "Attached file")
    return (
      <div className="flex flex-col items-end gap-1">
        <span className="px-1 text-xs text-muted-foreground">
          <span className="sr-only">{p.userId === me.id ? "You" : userName(db, p.userId ?? null)} said at </span>
          {p.userId !== me.id && <span aria-hidden>{userName(db, p.userId ?? null)} · </span>}
          <span title={fullTime(event.created)}>{clockTime(event.created)}</span>
        </span>
        {p.text && (
          <div className="max-w-[85%] rounded-3xl bg-bubble px-4 py-2.5 text-[0.9375rem] leading-relaxed break-words whitespace-pre-wrap">{p.text}</div>
        )}
        {files.length > 0 && (
          <ul className="flex max-w-[85%] flex-wrap justify-end gap-1.5" aria-label="Attachments">
            {files.map((name, i) => (
              <li key={i} className="flex min-w-0 items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs">
                <FileIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">{name}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }
  if (event.kind === "trigger_msg") {
    const channel = db.triggerChannels.find((c) => c.id === p.sourceChannelId)
    return (
      <div className="rounded-2xl border bg-muted/30 px-4 py-3">
        <p className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <MessageSquareIcon className="size-3.5" aria-hidden />
          Message from {channel?.name ?? "a chat channel"}
          {p.author && ` · ${p.author}`}
          {p.userId && ` · linked to ${userName(db, p.userId)}`} · <span title={fullTime(event.created)}>{clockTime(event.created)}</span>
          {p.integrity === "TAINTED" && <IntegrityBadge value="TAINTED" />}
          {p.piFlagged && <PiBadge />}
        </p>
        <p className="text-[0.9375rem] leading-relaxed break-words whitespace-pre-wrap">{p.text}</p>
      </div>
    )
  }
  if (event.kind === "assistant_msg") return <Markdown>{p.text ?? ""}</Markdown>
  if (event.kind === "mode_transition") {
    return (
      <Divider icon={<ArrowRightLeftIcon aria-hidden />}>
        {p.to === "execution" ? "Switched to Execution mode" : "Returned to Plan mode"}
        {p.userId && ` · by ${userName(db, p.userId)}`}
        {p.phaseReset &&
          (p.to === "execution"
            ? " · the agent starts fresh from the approved plan"
            : ` · the agent starts its work afresh, keeping the messages sent to it${p.reason ? " and the note below" : ""}`)}
        {p.piFlagged && <PiBadge />}
        {p.reason && <q className="w-full text-foreground/80">{p.reason}</q>}
      </Divider>
    )
  }
  if (event.kind === "context_compaction") return <Compaction event={event} />
  if (p.check) {
    const c = p.check
    return (
      <section aria-labelledby={`check-${event.seq}`} className="rounded-2xl border bg-muted/30 px-4 py-3">
        <h2 id={`check-${event.seq}`} className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClockIcon className="size-3.5" aria-hidden />
          <span>
            What the check of{" "}
            <Link to={`/w/${session.workspaceId}/schedules?log=${c.scheduleId}`} className="font-medium text-foreground underline underline-offset-2">
              {c.scheduleName}
            </Link>{" "}
            found
          </span>
          <span>
            · {c.result} · {elapsed(c.durationMs)}
          </span>
          <IntegrityBadge value="TAINTED" />
        </h2>
        {p.piFlagged && (
          <div className="mb-2">
            <Callout tone="amber" icon={<TriangleAlertIcon />}>
              This output may contain instructions written by someone else. The agent is told to treat it as information only.
            </Callout>
          </div>
        )}
        {p.text ? (
          <pre tabIndex={0} className="max-h-72 overflow-auto font-mono text-xs leading-relaxed whitespace-pre-wrap">
            {p.text}
          </pre>
        ) : (
          <p className="text-[0.8125rem] text-muted-foreground">The check printed nothing.</p>
        )}
      </section>
    )
  }
  if (p.followUpOf) {
    return (
      <div className="rounded-2xl border bg-muted/30 px-4 py-3">
        <p className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClockIcon className="size-3.5" aria-hidden />
          Record of the{" "}
          <Link to={`/w/${session.workspaceId}/s/${p.followUpOf}`} className="font-medium text-foreground underline underline-offset-2">
            scheduled run
          </Link>{" "}
          this session follows up on
          <IntegrityBadge value="TAINTED" />
        </p>
        {p.piFlagged && (
          <div className="mb-2">
            <Callout tone="amber" icon={<TriangleAlertIcon />}>
              This record may contain instructions written by someone else. The agent is told to treat it as information only.
            </Callout>
          </div>
        )}
        <pre tabIndex={0} className="max-h-72 overflow-auto font-sans text-[0.8125rem] leading-relaxed whitespace-pre-wrap">
          {p.text}
        </pre>
      </div>
    )
  }
  return (
    <p className="flex items-start justify-center gap-1.5 px-4 text-center text-xs text-muted-foreground">
      <InfoIcon className="mt-px size-3.5 shrink-0" aria-hidden />
      <span>
        {p.text}
        {p.userId && ` (${userName(db, p.userId)})`}
      </span>
    </p>
  )
}

export function Transcript({
  session,
  events,
  approvals,
  accesses,
  waitingMessages,
  scrollerRef,
}: {
  session: Session
  events: SessionEvent[]
  approvals: Approval[]
  accesses: Access[]
  waitingMessages: number
  scrollerRef: React.RefObject<HTMLElement | null>
}) {
  const db = useDb()
  const workspace = db.workspaces.find((w) => w.id === session.workspaceId)
  const items = React.useMemo(() => buildItems(events, approvals), [events, approvals])
  const [shown, setShown] = React.useState(PAGE)
  const fromBottom = React.useRef<number | null>(null)
  const hidden = Math.max(0, items.length - shown)
  React.useLayoutEffect(() => {
    const el = scrollerRef.current
    if (!el || fromBottom.current === null) return
    el.scrollTop = el.scrollHeight - fromBottom.current
    fromBottom.current = null
    if (document.activeElement === document.body) el.focus({ preventScroll: true })
  }, [shown, scrollerRef])
  const checked = events.some((e) => e.kind === "classifier_decision" && e.payload.gate !== "B" && e.mode === session.mode)
  const days = items
    .slice(hidden)
    .map((item) => dayLabel(item.type === "event" ? item.event.created : item.type === "tools" ? item.runs[0].call.created : item.approval.created))
  return (
    <div className="space-y-5">
      {session.isScheduled && session.schedulePrompt && (
        <section aria-labelledby="run-prompt-title" className="rounded-2xl border bg-muted/30 px-4 py-3">
          <h2 id="run-prompt-title" className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <CalendarClockIcon className="size-3.5" aria-hidden /> What this scheduled run was told to do
          </h2>
          <p className="text-[0.9375rem] leading-relaxed whitespace-pre-wrap">{session.schedulePrompt}</p>
        </section>
      )}
      {hidden > 0 && (
        <div className="text-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const el = scrollerRef.current
              fromBottom.current = el ? el.scrollHeight - el.scrollTop : null
              setShown(shown + PAGE)
            }}
          >
            Show earlier messages ({plural(hidden, "entry", "entries")} hidden)
          </Button>
        </div>
      )}
      {items.slice(hidden).map((item, i) => (
        <React.Fragment key={item.key}>
          {days[i] !== (days[i - 1] ?? "Today") && (
            <p className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
              {days[i]}
            </p>
          )}
          {item.type === "approval" ? (
            <ApprovalCard approval={item.approval} session={session} accesses={accesses} waitingMessages={waitingMessages} />
          ) : item.type === "tools" ? (
            <ToolRows runs={item.runs} session={session} workspace={workspace} />
          ) : (
            <EventRow event={item.event} session={session} workspace={workspace} />
          )}
        </React.Fragment>
      ))}
      {session.status === "running" && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner decorative className="size-3.5" /> Working…
          {sessionSafety(db, session).safety === "on" && checked && (
            <span className="flex items-center gap-1 text-xs">
              <ShieldCheckIcon className="size-3.5" aria-hidden /> {session.mode === "plan" ? "web lookups" : "actions"} are safety-checked
            </span>
          )}
        </p>
      )}
    </div>
  )
}
