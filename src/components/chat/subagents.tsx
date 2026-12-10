import {
  BotIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleSlashIcon,
  GlobeIcon,
  MoveDownRightIcon,
  SendIcon,
  ShieldXIcon,
  SquareIcon,
} from "lucide-react"
import * as React from "react"

import { Markdown } from "@/components/chat/markdown"
import { ToolRows, toolRunsOf } from "@/components/chat/transcript"
import { Callout, IconBtn, PiBadge, Pill, toastResult } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { clockTime, fullTime, plural, truncate, usd } from "@/lib/format"
import { isWorkspaceAdmin, userName } from "@/lib/perms"
import { toolSummary } from "@/lib/sessions"
import { deliverSubagentResults, moveSubagentsToBackground, stopAllSubagents, stopSubagent } from "@/lib/sim"
import { useDb, useMe } from "@/lib/store"
import {
  activeBackground,
  activeForeground,
  BUILTIN_AGENTS,
  isSubstantive,
  runDurationMs,
  runOutcome,
  SUBAGENT_STATUS_LABEL,
  substantiveUndelivered,
} from "@/lib/subagents"
import { toast } from "@/lib/toast"
import type { EventPayload, Session, SessionEvent, SubagentRun, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"

// ───────────────────────── drawer context ─────────────────────────

const OpenRunContext = React.createContext<(runId: string) => void>(() => {})

/** Lets the transcript, the background bar and session details open one subagent's transcript in a side panel. */
export function SubagentDrawerProvider({ session, workspace, children }: { session: Session; workspace: Workspace; children: React.ReactNode }) {
  const [openId, setOpenId] = React.useState<string | null>(null)
  const run = openId ? session.subagentRuns.find((r) => r.id === openId) : undefined
  return (
    <OpenRunContext.Provider value={setOpenId}>
      {children}
      <Sheet open={!!run} onOpenChange={(o) => !o && setOpenId(null)}>
        <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
          {run && <SubagentPanel run={run} session={session} workspace={workspace} />}
        </SheetContent>
      </Sheet>
    </OpenRunContext.Provider>
  )
}

export const useOpenSubagent = () => React.useContext(OpenRunContext)

// ───────────────────────── shared bits ─────────────────────────

function useTick(on: boolean) {
  const [, set] = React.useState(0)
  React.useEffect(() => {
    if (!on) return
    const t = setInterval(() => set((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [on])
}

export function agentLabel(run: Pick<SubagentRun, "agentName" | "agentSource">) {
  return run.agentSource === "builtin" ? (BUILTIN_AGENTS.find((a) => a.name === run.agentName)?.label ?? run.agentName) : run.agentName
}

function AgentPill({ run }: { run: SubagentRun }) {
  const builtin = BUILTIN_AGENTS.find((a) => a.name === run.agentName && run.agentSource === "builtin")
  return (
    <Pill noTooltip title={builtin ? builtin.description : `Defined by ${run.agentPath ?? "a workspace file"}`}>
      {agentLabel(run)}
    </Pill>
  )
}

/** "Step 3 · Searching for withRetry" while running; how it ended otherwise. */
function progressText(run: SubagentRun, nameOf?: (id: string) => string): string {
  if (run.status !== "running") return runOutcome(run, nameOf)
  const step = Math.max(1, run.turnsUsed)
  if (!run.activeTool) return run.turnsUsed ? `Step ${step} · Thinking` : "Starting…"
  const call = run.events.findLast((e) => e.kind === "tool_call")
  const { verb, target } = toolSummary(run.activeTool, call?.payload.args, "now")
  return `Step ${step} · ${verb}${target ? ` ${truncate(target.split("/").pop() ?? target, 28)}` : ""}`
}

/** Progress or outcome text, with "you" or the member's name for who stopped a subagent. */
export function useRunText() {
  const db = useDb()
  const me = useMe()
  return React.useCallback((run: SubagentRun) => progressText(run, (id) => (id === me.id ? "you" : userName(db, id))), [db, me.id])
}

function StatusIcon({ run, className }: { run: SubagentRun; className?: string }) {
  const c = cn("size-3.5 shrink-0", className)
  const label = SUBAGENT_STATUS_LABEL[run.status]
  if (run.status === "running") return <Spinner className={c} role="img" aria-label={label} />
  if (run.status === "completed") return <CircleCheckIcon role="img" className={cn(c, "text-emerald-600 dark:text-emerald-400")} aria-label={label} />
  if (run.status === "halted") return <ShieldXIcon role="img" className={cn(c, "text-rose-600 dark:text-rose-400")} aria-label={label} />
  if (run.status === "failed" || run.status === "max_turns_reached")
    return <CircleAlertIcon role="img" className={cn(c, "text-amber-600 dark:text-amber-400")} aria-label={label} />
  return <CircleSlashIcon role="img" className={cn(c, "text-muted-foreground")} aria-label={label} />
}

function useControls(session: Session) {
  const db = useDb()
  const me = useMe()
  const w = db.workspaces.find((x) => x.id === session.workspaceId)
  const driver = !session.isScheduled && session.currentActorUserId === me.id
  const canStop = !session.isScheduled && (driver || (!!w && isWorkspaceAdmin(db, me, w)))
  const driverName = session.currentActorUserId ? userName(db, session.currentActorUserId) : "the person driving this session"
  return { driver, canStop, driverName }
}

const moveToBackground = (sid: string) => {
  const r = moveSubagentsToBackground(sid)
  if (toastResult(r)) toast.success(r.value.detached ? "Moved to the background. The agent continues while they work." : "They had already finished.")
}

/** "42 s", "3 min 5 s". */
export function runTime(ms: number): string {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`
}

// ───────────────────────── transcript cards ─────────────────────────

function RunTile({ run }: { run: SubagentRun }) {
  const open = useOpenSubagent()
  const text = useRunText()
  const finished = run.status !== "running"
  return (
    <li>
      <button
        type="button"
        onClick={() => open(run.id)}
        className="group/tile flex h-full w-full flex-col gap-1.5 rounded-xl border bg-background px-3 py-2.5 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex w-full min-w-0 items-start gap-2">
          <StatusIcon run={run} className="mt-0.5" />
          <span className="min-w-0 flex-1 text-sm leading-snug font-medium">{run.description}</span>
          <ChevronRightIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-hover/tile:translate-x-0.5" aria-hidden />
        </span>
        <span className="flex flex-wrap items-center gap-1 pl-5.5">
          <AgentPill run={run} />
          {run.browser && (
            <Pill icon={<GlobeIcon />} noTooltip title="Uses the session's browser">
              Browser
            </Pill>
          )}
          {run.resumeCount > 0 && (
            <Pill noTooltip title="The agent gave this subagent a follow-up task after its first one">
              Follow-up task
            </Pill>
          )}
          {run.piFlagged && <PiBadge />}
        </span>
        <span className={cn("pl-5.5 text-xs", run.status === "halted" ? "text-rose-700 dark:text-rose-300" : "text-muted-foreground")}>
          {text(run)}
          {finished && ` · ${plural(run.turnsUsed, "step")} · ${runTime(runDurationMs(run))} · ${usd(run.usageUsd)}`}
        </span>
        {finished && run.summary && run.status !== "halted" && (
          <span className="line-clamp-2 pl-5.5 text-xs text-foreground/80">{run.summary.replace(/[`*]/g, "")}</span>
        )}
      </button>
    </li>
  )
}

/** The agent's `subagent` tool call, shown as one card with a tile per subagent. */
export function SubagentBatchCard({ call, result, session }: { call: SessionEvent; result?: EventPayload; session: Session }) {
  const { driver } = useControls(session)
  const runs = session.subagentRuns.filter((r) => r.batchId === call.payload.callId)
  const running = runs.filter((r) => r.status === "running")
  useTick(running.length > 0)
  const waitingOnThem = !call.payload.background && !result && running.some((r) => r.executionMode === "foreground") && session.status === "running"
  const n = runs.length || ((call.payload.args?.tasks as unknown[] | undefined)?.length ?? 0)
  const title = waitingOnThem
    ? `Waiting for ${plural(running.length, "subagent")}`
    : call.payload.background
      ? `Started ${plural(n, "subagent")} in the background`
      : result?.detached
        ? `Moved ${plural(n, "subagent")} to the background`
        : running.length
          ? `${plural(n, "subagent")}, ${running.length} still working`
          : `Ran ${plural(n, "subagent")}`
  return (
    <section aria-label={title} className="rounded-2xl border bg-muted/30 p-1.5">
      <div className="flex flex-wrap items-center gap-2 px-2 pt-0.5 pb-1.5">
        <BotIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="min-w-0 flex-1 text-xs font-medium text-muted-foreground">
          {title}
          <span className="font-normal"> · {clockTime(call.created)}</span>
        </h2>
        {waitingOnThem && driver && (
          <Button
            size="xs"
            variant="outline"
            className="bg-background"
            title="Let the agent continue while these subagents keep working. Their results come back when they finish."
            onClick={() => moveToBackground(session.id)}
          >
            <MoveDownRightIcon /> Move to background
          </Button>
        )}
      </div>
      {result?.isError && !runs.length ? (
        <p className="px-2 pb-1.5 text-xs text-rose-700 dark:text-rose-300">{result.output}</p>
      ) : (
        <ul className="grid gap-1.5 sm:grid-cols-2">
          {runs.map((r) => (
            <RunTile key={r.id} run={r} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** Results of background subagents, as handed back to the agent. */
export function SubagentResultsCard({ event, session }: { event: SessionEvent; session: Session }) {
  const open = useOpenSubagent()
  const text = useRunText()
  const runs = (event.payload.runIds ?? []).flatMap((id) => session.subagentRuns.filter((r) => r.id === id))
  if (runs.length && !runs.some(isSubstantive))
    return (
      <p className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
        <BotIcon className="size-3.5 shrink-0" aria-hidden />
        <span>
          Told the agent that {runs.length === 1 ? `“${runs[0].description}” was` : `${plural(runs.length, "subagent")} were`} stopped ·{" "}
          {clockTime(event.created)}
        </span>
      </p>
    )
  return (
    <Collapsible defaultOpen={false} className="group/res rounded-2xl border bg-muted/30">
      <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-2xl px-3.5 py-2.5 text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <BotIcon className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="font-medium">Background subagent results ({runs.length})</span> handed to the agent · {clockTime(event.created)}
        </span>
        <ChevronRightIcon className="size-3.5 shrink-0 transition-transform group-data-[state=open]/res:rotate-90" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="space-y-1 px-1.5 pb-1.5">
          {runs.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => open(r.id)}
                className="flex w-full items-start gap-2 rounded-xl border bg-background px-3 py-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <StatusIcon run={r} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{r.description}</span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{r.status === "completed" ? r.summary.replace(/[`*]/g, "") : text(r)}</span>
                </span>
                {r.piFlagged && <PiBadge />}
              </button>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

// ───────────────────────── above the message box ─────────────────────────

/** Background subagents that are working, and finished results the agent hasn't seen yet. */
export function BackgroundSubagentsBar({ session }: { session: Session }) {
  const open = useOpenSubagent()
  const text = useRunText()
  const { driver, canStop, driverName } = useControls(session)
  const running = activeBackground(session)
  const ready = substantiveUndelivered(session)
  useTick(running.length > 0 || !!session.reportAt)
  if (!running.length && !ready.length) return null
  const reporting = !!session.reportAt && session.status === "waiting"
  const idle = session.status === "waiting" && !reporting && ready.length > 0
  const heading = running.length
    ? `${plural(running.length, "subagent")} working in the background`
    : `${plural(ready.length, "subagent result")} ready for the agent`
  return (
    <section aria-label="Background subagents" className="rounded-2xl border bg-muted/30 p-1.5">
      <div className="flex items-center gap-1.5 px-2 pt-0.5 pb-1.5 text-xs text-muted-foreground">
        <BotIcon className="size-3.5 shrink-0" aria-hidden />
        <span role="status" className="min-w-0 flex-1">
          {heading}
          {running.length > 0 && ready.length > 0 && ` · ${plural(ready.length, "result")} ready`}
        </span>
        {canStop && running.length >= 2 && (
          <Button size="xs" variant="ghost" onClick={() => toastResult(stopAllSubagents(session.id), "Stopped all background subagents")}>
            <SquareIcon className="size-2.5 fill-current" /> Stop all
          </Button>
        )}
      </div>
      <ul className="space-y-1">
        {[...running, ...ready].map((r) => (
          <li key={r.id} className="flex items-center gap-1 rounded-xl border bg-background py-1 pr-1 pl-3 text-sm">
            <button
              type="button"
              onClick={() => open(r.id)}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <StatusIcon run={r} />
              <span className="min-w-0 truncate font-medium">{r.description}</span>
              <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">· {agentLabel(r)}</span>
              <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground">{text(r)}</span>
            </button>
            {r.browser && (
              <Pill icon={<GlobeIcon />} noTooltip title="Uses the session's browser">
                Browser
              </Pill>
            )}
            {r.status === "running" && canStop && (
              <IconBtn
                label={`Stop “${r.description}”`}
                size="icon-sm"
                className="shrink-0"
                onClick={() => toastResult(stopSubagent(session.id, r.id), "Subagent stopped. The agent hears about it on its next turn.")}
              >
                <SquareIcon className="size-3 fill-current" />
              </IconBtn>
            )}
          </li>
        ))}
      </ul>
      {(reporting || idle || (ready.length > 0 && session.status !== "waiting")) && (
        <div className="flex flex-wrap items-center gap-2 px-2 pt-1.5 pb-0.5 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">
            {reporting
              ? "All done. Reporting back to the agent…"
              : idle
                ? driver
                  ? "The agent hasn't seen these results yet. They're included with your next message."
                  : `The agent hasn't seen these results yet. Only ${driverName} can send them to it.`
                : session.status === "running" || session.status === "queued"
                  ? "The agent gets these results at its next step."
                  : "The agent gets these results once the request above is decided."}
          </span>
          {idle && driver && (
            <Button size="xs" onClick={() => toastResult(deliverSubagentResults(session.id))}>
              <SendIcon /> Send to agent
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

// ───────────────────────── side panel ─────────────────────────

function SubagentPanel({ run, session, workspace }: { run: SubagentRun; session: Session; workspace: Workspace }) {
  const db = useDb()
  const text = useRunText()
  const { driver, canStop } = useControls(session)
  const live = run.status === "running"
  useTick(live)
  const runs = toolRunsOf(run.events)
  const notes = run.events.filter((e) => e.kind === "assistant_msg" && e.payload.text?.trim() && e.payload.text !== run.summary)
  const builtin = run.agentSource === "builtin" ? BUILTIN_AGENTS.find((a) => a.name === run.agentName) : undefined
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="pr-6">{run.description}</SheetTitle>
        <SheetDescription className="flex flex-wrap items-center gap-1.5">
          <StatusIcon run={run} /> {text(run)}
        </SheetDescription>
        {live && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {run.executionMode === "foreground" && driver && session.status === "running" && activeForeground(session).length > 0 && (
              <Button size="sm" variant="outline" onClick={() => moveToBackground(session.id)}>
                <MoveDownRightIcon /> Move to background
              </Button>
            )}
            {run.executionMode === "background" && canStop && (
              <Button size="sm" variant="outline" onClick={() => toastResult(stopSubagent(session.id, run.id), "Subagent stopped")}>
                <SquareIcon className="size-3 fill-current" /> Stop
              </Button>
            )}
          </div>
        )}
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Subagent</dt>
          <dd>
            {agentLabel(run)}
            <span className="block text-xs text-muted-foreground">{builtin ? builtin.description : `Defined in ${run.agentPath ?? "a workspace file"}`}</span>
          </dd>
          <dt className="text-muted-foreground">Model</dt>
          <dd>
            {run.modelTier === "fast" ? "Fast model" : "Agent's model"}
            <span className="block font-mono text-xs break-all text-muted-foreground">{run.modelResolved}</span>
          </dd>
          <dt className="text-muted-foreground">Folder</dt>
          <dd className="font-mono text-[0.8125rem] break-all">/workspace{run.cwd === "." ? "" : `/${run.cwd}`}</dd>
          <dt className="text-muted-foreground">How it runs</dt>
          <dd>
            {run.executionMode === "background" ? "In the background: the agent keeps going and gets the result later" : "The agent waits for its result"}
          </dd>
          <dt className="text-muted-foreground">Started</dt>
          <dd>
            {fullTime(run.created)}
            {run.actorUserId && session.currentActorUserId !== run.actorUserId && `, during ${userName(db, run.actorUserId)}'s turn`}
          </dd>
          <dt className="text-muted-foreground">Steps</dt>
          <dd className="tabular-nums">
            {run.turnsUsed} of at most {run.maxTurns}
          </dd>
          <dt className="text-muted-foreground">Time</dt>
          <dd className="tabular-nums">{runTime(runDurationMs(run))}</dd>
          <dt className="text-muted-foreground">Cost</dt>
          <dd className="tabular-nums">{usd(run.usageUsd)} (counted in the session's budget)</dd>
          {run.executionMode === "background" && run.status !== "running" && (
            <>
              <dt className="text-muted-foreground">Sent to the agent</dt>
              <dd>{run.deliveredAt ? `Yes, at ${clockTime(run.deliveredAt)}` : "Not yet"}</dd>
            </>
          )}
        </dl>
        {run.piFlagged && (
          <Callout tone="amber">
            This subagent read content that may contain instructions written by someone else. Its result is handed to the agent as information only.
          </Callout>
        )}
        {run.status === "halted" && (
          <Callout tone="rose" title="Stopped by the safety check">
            The safety check blocked too many of its actions, so this subagent was stopped. The agent and any other subagents carried on. To try again, ask the
            agent to use a different approach or source.
          </Callout>
        )}
        <section>
          <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Task from the agent</h3>
          <p className="rounded-xl bg-muted/60 px-3 py-2 text-sm whitespace-pre-wrap">{run.prompt}</p>
        </section>
        <section>
          <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">What it did</h3>
          {runs.length ? (
            <ToolRows runs={runs} live={live} workspace={workspace} label="What the subagent did" />
          ) : (
            <p className="text-sm text-muted-foreground">{live ? "Getting started…" : "It didn't use any tools."}</p>
          )}
          {notes.map((e) => (
            <div key={e.id} className="mt-2">
              <Markdown>{e.payload.text ?? ""}</Markdown>
            </div>
          ))}
        </section>
        {run.status !== "running" && (
          <section>
            <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Result</h3>
            {run.executionMode === "background" && !run.deliveredAt && (
              <p className="mb-1.5 text-xs text-muted-foreground">
                {isSubstantive(run) ? "Waiting to be sent to the agent." : "The agent hears that it was stopped along with the next message."}
              </p>
            )}
            {run.summary ? (
              <div className="rounded-xl border px-3 py-2">
                <Markdown headingBase={4}>{run.summary}</Markdown>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">It stopped before it had a result.</p>
            )}
          </section>
        )}
      </div>
    </>
  )
}
