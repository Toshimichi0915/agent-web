import {
  ArrowDownIcon,
  BanIcon,
  CalendarClockIcon,
  CircleCheckIcon,
  ClockIcon,
  EyeIcon,
  FileTextIcon,
  FolderOpenIcon,
  KeyRoundIcon,
  MessageSquareXIcon,
  MinimizeIcon,
  MoreHorizontalIcon,
  PanelRightIcon,
  PencilIcon,
  PlayIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  ReplyIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  SquarePenIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react"
import * as React from "react"
import { Link, useNavigate, useParams } from "react-router"
import { toast } from "sonner"

import { Composer, ComposerNote } from "@/components/chat/composer"
import { Markdown } from "@/components/chat/markdown"
import { Transcript } from "@/components/chat/transcript"
import { FieldBlock, MountWarnings, ResourceChecklist } from "@/components/editors"
import { TopBar } from "@/components/layout/app-shell"
import {
  Callout,
  ConfBadge,
  EmptyState,
  GateCBadge,
  IconBtn,
  IntegrityBadge,
  ModeBadge,
  PiBadge,
  Pill,
  SOURCE_LABEL,
  STATUS_LABEL,
  StatusBadge,
  toastResult,
} from "@/components/shared"
import { SkillPreviewSheet, SkillTrustBadge } from "@/components/skills"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Textarea } from "@/components/ui/textarea"
import { markSessionNotificationsRead } from "@/lib/actions"
import { fullTime, relTime, resetTime, usd } from "@/lib/format"
import { dailyHeadroom, gateCReasons, isCleanPlan, isMember, isTerminal, userName } from "@/lib/perms"
import {
  abortSession,
  addCredentialToSession,
  addMcpToSession,
  blockedReason,
  closeSession,
  compactContext,
  enterExecution,
  extendSession,
  followUpInPlan,
  interruptTurn,
  reloadSessionContext,
  renameSession,
  rollbackToPlan,
  sendMessage,
  setSessionLimits,
  startQueued,
} from "@/lib/sim"
import { detectSessionDrift, discoverWorkspaceContext, MAX_SKILLS_PER_TURN, sessionProvenance, workspaceFileUrl } from "@/lib/skills"
import { confirm, useDb, useMe, useStream } from "@/lib/store"
import type { ID, Session, SkillInvocationInput, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"
import { WorkspaceMissing } from "@/pages/new-session"

function useMedia(query: string) {
  const [match, setMatch] = React.useState(() => window.matchMedia(query).matches)
  React.useEffect(() => {
    const m = window.matchMedia(query)
    const on = () => setMatch(m.matches)
    m.addEventListener("change", on)
    return () => m.removeEventListener("change", on)
  }, [query])
  return match
}

async function confirmAbort(s: Session) {
  if (
    await confirm({
      title: s.isScheduled ? "Abort this scheduled run?" : "Abort this session?",
      description: "The agent stops immediately and the session cannot be resumed. Files already written to the workspace are kept.",
      confirmText: "Abort session",
      destructive: true,
    })
  ) {
    abortSession(s.id)
    toast.success("Session aborted")
  }
}

// ───────────────────────── dialogs ─────────────────────────

function EnterExecutionDialog({
  open,
  onOpenChange,
  session,
  workspace,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  session: Session
  workspace: Workspace
}) {
  const db = useDb()
  const me = useMe()
  const [creds, setCreds] = React.useState<ID[]>([])
  const [mcp, setMcp] = React.useState<ID[]>([])
  const [prompt, setPrompt] = React.useState("")
  const [selectedKeys, setSelectedKeys] = React.useState<string[]>([])
  const [previewKey, setPreviewKey] = React.useState<string | null>(null)
  const invocableSkills = React.useMemo(() => {
    const ctx = discoverWorkspaceContext(db, workspace, me, { session })
    return ctx.skills.filter((s) => s.userInvocable && (s.scopeKind !== "nested" || !!s.sessionTouched))
  }, [db, workspace, me, session])
  const previewSkill = previewKey ? (invocableSkills.find((s) => s.key === previewKey) ?? null) : null
  React.useEffect(() => {
    if (open) {
      setCreds([])
      setMcp([])
      setPrompt("")
      setSelectedKeys([])
    }
    setPreviewKey(null)
  }, [open])
  const toggleSkill = (key: string) => {
    setSelectedKeys((prev) => {
      if (prev.includes(key)) return prev.filter((k) => k !== key)
      if (prev.length >= MAX_SKILLS_PER_TURN) {
        toast.error(`You can attach up to ${MAX_SKILLS_PER_TURN} skills at once.`)
        return prev
      }
      return [...prev, key]
    })
  }
  const hasStartInput = !!prompt.trim() || selectedKeys.length > 0
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-lg">
          <DialogHeader className="border-b px-5 py-4">
            <DialogTitle>Switch to Execution</DialogTitle>
            <DialogDescription>
              This Plan session has only touched public, trusted content, so it can switch to Execution without a plan review. The conversation so far is kept.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault()
              const trimmed = prompt.trim()
              const picked = selectedKeys.map((k) => invocableSkills.find((s) => s.key === k)).filter((s): s is NonNullable<typeof s> => !!s)
              const invocations: SkillInvocationInput[] = picked.map((s) =>
                s.source === "personal"
                  ? { source: "personal", id: s.id!, args: picked.length === 1 ? trimmed : "" }
                  : { source: "workspace", path: s.path!, args: picked.length === 1 ? trimmed : "" },
              )
              if (toastResult(enterExecution(session.id, creds, mcp, prompt, invocations), "Switched to Execution")) onOpenChange(false)
            }}
          >
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
              <FieldBlock label="Give the agent access to" hint="Optional. Nothing is selected by default.">
                <div className="rounded-lg border p-2.5">
                  <ResourceChecklist
                    credentials={db.credentials.filter((c) => workspace.enabledCredentialIds.includes(c.id))}
                    mcpServers={db.mcpServers.filter((m) => workspace.enabledMcpServerIds.includes(m.id))}
                    credentialIds={creds}
                    mcpServerIds={mcp}
                    onChange={(c, m) => (setCreds(c), setMcp(m))}
                  />
                </div>
              </FieldBlock>
              {invocableSkills.length > 0 && (
                <FieldBlock label="Run skills (optional)" hint={`Choose up to ${MAX_SKILLS_PER_TURN} skills to run right away when Execution starts.`}>
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border p-2">
                    {invocableSkills.map((sk) => (
                      <div key={sk.key} className="flex items-start gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-muted">
                        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
                          <Checkbox className="mt-0.5" checked={selectedKeys.includes(sk.key)} onCheckedChange={() => toggleSkill(sk.key)} />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-xs font-medium">/{sk.handle}</span>
                              {sk.trustStatus !== "unpinned" && <SkillTrustBadge status={sk.trustStatus} compact noTooltip />}
                              {sk.piFlagged && <PiBadge noTooltip />}
                            </span>
                            {sk.description && <span className="block truncate text-xs text-muted-foreground">{sk.description}</span>}
                          </span>
                        </label>
                        <IconBtn label={`Preview /${sk.handle}`} size="icon-sm" className="shrink-0" onClick={() => setPreviewKey(sk.key)}>
                          <EyeIcon />
                        </IconBtn>
                      </div>
                    ))}
                  </div>
                </FieldBlock>
              )}
              <FieldBlock label="First instruction (optional)" htmlFor="ee-prompt" hint="Leave empty to switch modes and type your instruction afterwards.">
                <Textarea
                  id="ee-prompt"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={3}
                  placeholder="e.g. Go ahead and make that change."
                />
              </FieldBlock>
              <p className="text-xs text-muted-foreground">
                In Execution the agent can change files in the workspace and reach the internet. Team data sources are no longer available.
              </p>
            </div>
            <DialogFooter className="mx-0 mb-0 border-t px-5 py-3">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit">
                <PlayIcon /> {hasStartInput ? "Switch & send" : "Switch to Execution"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <SkillPreviewSheet open={open && !!previewSkill} onOpenChange={(o) => !o && setPreviewKey(null)} skill={previewSkill} workspace={workspace} />
    </>
  )
}

function AddResourceDialog({
  kind,
  onClose,
  session,
  workspace,
}: {
  kind: "credential" | "mcp" | null
  onClose: () => void
  session: Session
  workspace: Workspace
}) {
  const db = useDb()
  const [pick, setPick] = React.useState<ID>("")
  React.useEffect(() => setPick(""), [kind])
  const options =
    kind === "credential"
      ? db.credentials
          .filter((c) => workspace.enabledCredentialIds.includes(c.id) && !session.approvedCredentialIds.includes(c.id))
          .map((c) => ({
            id: c.id,
            name: c.name,
            sub: c.kind === "env" ? c.env.map((e) => e.key).join(", ") : c.targetDomains.join(", "),
            desc: c.description,
          }))
      : db.mcpServers
          .filter((m) => workspace.enabledMcpServerIds.includes(m.id) && !session.approvedMcpServerIds.includes(m.id))
          .map((m) => ({ id: m.id, name: m.name, sub: m.url, desc: m.description }))
  const noun = kind === "credential" ? "credential" : "connector"
  return (
    <Dialog open={!!kind} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add {noun} to this session</DialogTitle>
          <DialogDescription>
            The session can use it right away — no separate approval is needed because you are adding it yourself. Safety checks stay on for the rest of the
            session.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const r = kind === "credential" ? addCredentialToSession(session.id, pick) : addMcpToSession(session.id, pick)
            if (toastResult(r, `${kind === "credential" ? "Credential added" : "Connector added"}`)) onClose()
          }}
        >
          {options.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">
              Every {noun} enabled on this workspace is already in use here. A Workspace Admin can enable more in{" "}
              <Link className="underline underline-offset-2" to={`/settings/workspace/${workspace.id}/resources`}>
                Workspace settings
              </Link>
              .
            </p>
          ) : (
            <RadioGroup value={pick} onValueChange={setPick} className="max-h-72 gap-1 overflow-y-auto py-3" aria-label={`Choose a ${noun}`}>
              {options.map((o) => (
                <label
                  key={o.id}
                  htmlFor={`add-${o.id}`}
                  className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/50"
                >
                  <RadioGroupItem id={`add-${o.id}`} value={o.id} className="mt-0.5" />
                  <span className="min-w-0">
                    <span className="font-mono text-[0.8125rem] font-medium">{o.name}</span>
                    {o.desc && <span className="block text-xs text-muted-foreground">{o.desc}</span>}
                    <span className="block truncate font-mono text-xs text-muted-foreground">{o.sub}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          )}
          {kind === "credential" && pick && <MountWarnings credentialIds={[...session.approvedCredentialIds, pick]} />}
          <DialogFooter className="mt-3">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!pick}>
              <PlusIcon /> Add to session
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function LimitsDialog({
  open,
  onOpenChange,
  session,
  workspace,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  session: Session
  workspace: Workspace
}) {
  const db = useDb()
  const [budget, setBudget] = React.useState("")
  const [turns, setTurns] = React.useState("")
  const [timeout, setTimeoutMin] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const defTimeout = session.mode === "plan" ? db.config.limits.default_plan_timeout_min : db.config.limits.default_execution_timeout_min
  const headroom = dailyHeadroom(db, workspace)
  React.useEffect(() => {
    if (!open) return
    const hit = session.capHit
    setBudget(String(hit === "budget" ? Math.round((session.budgetUsd + Math.min(5, Math.max(0, headroom))) * 100) / 100 : session.budgetUsd))
    setTurns(String(hit === "turns" ? session.maxTurns + 25 : session.maxTurns))
    setTimeoutMin(session.maxRuntimeMin === null ? "" : String(session.maxRuntimeMin))
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const r = setSessionLimits(session.id, {
              budgetUsd: Number(budget),
              maxTurns: Math.floor(Number(turns)),
              maxRuntimeMin: timeout.trim() === "" ? null : Number(timeout),
            })
            if (!r.ok) return setError(r.error)
            toast.success("Session limits updated")
            onOpenChange(false)
          }}
        >
          <DialogHeader>
            <DialogTitle>Session limits</DialogTitle>
            <DialogDescription>
              Spent {usd(session.usageUsd)} over {session.turns} turns so far. You can raise the budget by up to {usd(Math.max(0, headroom))} today, the
              remaining daily headroom of this workspace.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldBlock label="Budget (USD)" htmlFor="lim-budget">
                <Input
                  id="lim-budget"
                  type="number"
                  min={0}
                  step="0.5"
                  inputMode="decimal"
                  value={budget}
                  onChange={(e) => (setBudget(e.target.value), setError(null))}
                />
              </FieldBlock>
              <FieldBlock label="Max turns" htmlFor="lim-turns">
                <Input
                  id="lim-turns"
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={turns}
                  onChange={(e) => (setTurns(e.target.value), setError(null))}
                />
              </FieldBlock>
            </div>
            <FieldBlock
              label="Per-turn timeout (minutes)"
              htmlFor="lim-timeout"
              hint={`Leave empty to use the default for ${session.mode === "plan" ? "Plan" : "Execution"} mode (${defTimeout} min).`}
            >
              <Input
                id="lim-timeout"
                type="number"
                min={1}
                inputMode="numeric"
                value={timeout}
                placeholder={`${defTimeout}`}
                onChange={(e) => (setTimeoutMin(e.target.value), setError(null))}
              />
            </FieldBlock>
            {error && <Callout tone="rose">{error}</Callout>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">Save limits</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ExtendDialog({
  open,
  onOpenChange,
  session,
  workspace,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  session: Session
  workspace: Workspace
}) {
  const db = useDb()
  const headroom = Math.max(0, dailyHeadroom(db, workspace))
  const [addUsd, setAddUsd] = React.useState("")
  const [addTurns, setAddTurns] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!open) return
    setAddUsd(session.capHit === "turns" ? "0" : String(Math.min(5, Math.floor(headroom * 100) / 100)))
    setAddTurns(session.capHit === "budget" ? "0" : "25")
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const r = extendSession(session.id, Number(addUsd) || 0, Math.floor(Number(addTurns) || 0))
            if (!r.ok) return setError(r.error)
            toast.success("Session extended. Send a message to continue.")
            onOpenChange(false)
          }}
        >
          <DialogHeader>
            <DialogTitle>Extend this session</DialogTitle>
            <DialogDescription>
              Currently {usd(session.usageUsd)} of {usd(session.budgetUsd)} and {session.turns} of {session.maxTurns} turns. Up to {usd(headroom)} more can be
              added today.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4 sm:grid-cols-2">
            <FieldBlock label="Add budget (USD)" htmlFor="ext-usd">
              <Input
                id="ext-usd"
                type="number"
                min={0}
                max={headroom}
                step="0.5"
                inputMode="decimal"
                value={addUsd}
                onChange={(e) => (setAddUsd(e.target.value), setError(null))}
              />
            </FieldBlock>
            <FieldBlock label="Add turns" htmlFor="ext-turns">
              <Input
                id="ext-turns"
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                value={addTurns}
                onChange={(e) => (setAddTurns(e.target.value), setError(null))}
              />
            </FieldBlock>
            {error && (
              <div className="sm:col-span-2">
                <Callout tone="rose">{error}</Callout>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">Extend</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ───────────────────────── details panel ─────────────────────────

function DetailSection({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-b px-4 py-4 last:border-b-0">
      <div className="mb-2 flex min-h-6 items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

function KV({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-0.5 text-[0.8125rem]">
      <dt className="shrink-0 text-muted-foreground">{k}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  )
}

type Act = { limits: () => void; extend: () => void; addCred: () => void; addMcp: () => void }

function SessionDetails({
  session: s,
  workspace: w,
  act,
  drift,
}: {
  session: Session
  workspace: Workspace
  act: Act
  drift: { drifted: boolean; reasons: string[] }
}) {
  const db = useDb()
  const me = useMe()
  const reasons = gateCReasons(db, s)
  const creds = db.credentials.filter((c) => s.approvedCredentialIds.includes(c.id))
  const mcp = db.mcpServers.filter((m) => s.approvedMcpServerIds.includes(m.id))
  const sch = db.schedules.find((x) => x.id === s.scheduleId)
  const ch = db.triggerChannels.find((x) => x.id === s.triggerChannelId)
  const canMount = s.mode === "execution" && s.status === "waiting" && !s.isScheduled
  const canReload = s.status === "waiting" && !s.isScheduled
  const prov = React.useMemo(() => sessionProvenance(db, w, s), [db, w, s])
  const snapActorId = prov.snapshot?.payload.actorUserId ?? null
  const otherActor = snapActorId && snapActorId !== me.id ? userName(db, snapActorId) : null
  const toolFilesRead = prov.toolFilesRead || (!prov.hasAutoLoadedWorkspace && s.workspaceRead)
  const budgetPct = Math.min(100, (s.usageUsd / s.budgetUsd) * 100)
  const turnPct = Math.min(100, (s.turns / s.maxTurns) * 100)
  const defTimeout = s.mode === "plan" ? db.config.limits.default_plan_timeout_min : db.config.limits.default_execution_timeout_min
  return (
    <div className="text-sm">
      <DetailSection title="Session">
        <dl>
          <KV k="Status">
            <StatusBadge status={s.status} error={s.error} />
          </KV>
          <KV k="Mode">
            <ModeBadge mode={s.mode} />
          </KV>
          <KV k="Started as">{s.isScheduled ? "Scheduled run" : s.triggerChannelId ? "Chat trigger" : s.entryMode === "plan" ? "Plan" : "Execution"}</KV>
          <KV k="Workspace">{w.name}</KV>
          <KV k="Started by">{s.initiatorUserId ? userName(db, s.initiatorUserId) : sch ? `Schedule` : "—"}</KV>
          {s.currentActorUserId && s.currentActorUserId !== s.initiatorUserId && <KV k="Last message from">{userName(db, s.currentActorUserId)}</KV>}
          {sch && (
            <KV k="Schedule">
              <Link className="underline underline-offset-2" to={`/w/${w.id}/schedules`}>
                {sch.name}
              </Link>
            </KV>
          )}
          {ch && <KV k="Chat channel">{ch.name}</KV>}
          {s.sourceSessionId && (
            <KV k="Follow-up of">
              <Link className="underline underline-offset-2" to={`/w/${w.id}/s/${s.sourceSessionId}`}>
                scheduled run
              </Link>
            </KV>
          )}
          <KV k="Created">
            <span title={fullTime(s.created)}>{relTime(s.created)}</span>
          </KV>
          <KV k="Sandbox">{isTerminal(s) ? "Removed" : s.vmWarm ? "Ready" : "Asleep (wakes on your next message)"}</KV>
        </dl>
      </DetailSection>

      <DetailSection
        title="Usage & limits"
        action={
          !isTerminal(s) &&
          !s.isScheduled && (
            <Button variant="ghost" size="xs" onClick={act.limits}>
              <SlidersHorizontalIcon /> Edit
            </Button>
          )
        }
      >
        <div className="space-y-3">
          <div>
            <div className="mb-1 flex justify-between text-[0.8125rem]">
              <span>Budget</span>
              <span className="tabular-nums">
                {usd(s.usageUsd)} <span className="text-muted-foreground">of {usd(s.budgetUsd)}</span>
              </span>
            </div>
            <Progress
              value={budgetPct}
              aria-label={`Budget used: ${Math.round(budgetPct)}%`}
              className={cn(budgetPct >= 100 && "[&>div]:bg-rose-500", budgetPct >= 85 && budgetPct < 100 && "[&>div]:bg-amber-500")}
            />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[0.8125rem]">
              <span>Turns</span>
              <span className="tabular-nums">
                {s.turns} <span className="text-muted-foreground">of {s.maxTurns}</span>
              </span>
            </div>
            <Progress value={turnPct} aria-label={`Turns used: ${Math.round(turnPct)}%`} className={cn(turnPct >= 100 && "[&>div]:bg-rose-500")} />
          </div>
          <dl>
            <KV k="Per-turn timeout">
              {s.maxRuntimeMin ?? defTimeout} min{s.maxRuntimeMin === null ? " (default)" : ""}
            </KV>
            <KV k="Workspace budget left today">{usd(Math.max(0, dailyHeadroom(db, w)))}</KV>
          </dl>
        </div>
      </DetailSection>

      <DetailSection title="Safety">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {s.mode === "execution" ? <GateCBadge reasons={reasons} /> : <Pill>Read-only — nothing can be changed</Pill>}
          </div>
          {s.mode === "execution" && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {reasons.length
                ? `Risky actions are checked before they run because: ${reasons.join("; ")}.`
                : "This session has nothing sensitive, so actions run without the extra check. Adding a credential or connector turns it on."}
            </p>
          )}
          <dl>
            <KV k="Actions blocked by safety checks">
              {s.classifierTotalDenies === 0
                ? "None"
                : `${s.classifierTotalDenies}${s.classifierConsecutiveDenies > 0 ? ` (${s.classifierConsecutiveDenies} in a row)` : ""}`}
            </KV>
          </dl>
        </div>
      </DetailSection>

      <DetailSection
        title="Access"
        action={
          canMount && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="xs">
                  <PlusIcon /> Add
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={act.addCred}>
                  <KeyRoundIcon /> Credential
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={act.addMcp}>
                  <PlugIcon /> Connector
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      >
        {creds.length + mcp.length === 0 ? (
          <p className="text-[0.8125rem] text-muted-foreground">
            {s.mode === "plan" ? "Plan mode never uses credentials or connectors." : "No credentials or connectors."}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {creds.map((c) => (
              <li key={c.id} className="flex items-center gap-2 text-[0.8125rem]">
                <KeyRoundIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-mono">{c.name}</span>
                <Pill className="ml-auto">{c.kind === "env" ? "API keys" : "Browser login"}</Pill>
              </li>
            ))}
            {mcp.map((m) => (
              <li key={m.id} className="flex items-center gap-2 text-[0.8125rem]">
                <PlugIcon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-mono">{m.name}</span>
                <Pill className="ml-auto">Connector</Pill>
              </li>
            ))}
          </ul>
        )}
      </DetailSection>

      <DetailSection
        title="Instructions & skills"
        action={
          canReload && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => toastResult(reloadSessionContext(s.id), "Instructions and skills reloaded")}
              title="Re-read personal and workspace instructions and skills for the next turn."
            >
              <RefreshCwIcon /> Reload
            </Button>
          )
        }
      >
        <div className="space-y-2.5 text-[0.8125rem]">
          {!prov.snapshot ? (
            <p className="text-xs text-muted-foreground">
              {isTerminal(s)
                ? "No instructions or skills were recorded for this session."
                : "Instructions and skills will load automatically on your next message."}
            </p>
          ) : (
            <>
              <dl>
                <KV k="Personal instructions">{prov.userCustomInstructions.trim() ? "Included" : "None"}</KV>
                <KV k="Workspace instructions">{prov.workspaceCustomInstructions.trim() ? "Included" : "None"}</KV>
                <KV k="Workspace files">
                  {!w.loadWorkspaceInstructions
                    ? "Turned off"
                    : prov.snapInstructions.length + prov.lazyInstructions.length > 0
                      ? `${prov.snapInstructions.length + prov.lazyInstructions.length} loaded`
                      : prov.multiRepoIndex.length > 0
                        ? `${prov.multiRepoIndex.length} on demand`
                        : "None found"}
                </KV>
                <KV k="Skills available">
                  {prov.personalSkillCount} personal · {prov.workspaceSkillCount} workspace
                </KV>
              </dl>
              {otherActor && (
                <p className="text-xs text-muted-foreground">
                  Personal instructions and skills shown are from {otherActor}&apos;s last turn; sending a message switches to yours.
                </p>
              )}
            </>
          )}

          {w.loadWorkspaceInstructions && (prov.snapInstructions.length > 0 || prov.lazyInstructions.length > 0) && (
            <ul className="space-y-1">
              {prov.snapInstructions.map((ins) => (
                <li key={ins.canonicalPath} className="flex items-center gap-1.5 text-xs">
                  <FileTextIcon className="size-3 shrink-0 text-muted-foreground" />
                  <Link
                    to={workspaceFileUrl(w.id, ins.canonicalPath)}
                    className="min-w-0 truncate font-mono text-muted-foreground hover:text-foreground hover:underline"
                    title={ins.canonicalPath}
                  >
                    {ins.canonicalPath}
                  </Link>
                  {ins.piFlagged && <PiBadge />}
                </li>
              ))}
              {prov.lazyInstructions.map((ins) => (
                <li key={ins.canonicalPath} className="flex items-center gap-1.5 text-xs">
                  <FileTextIcon className="size-3 shrink-0 text-muted-foreground" />
                  <Link
                    to={workspaceFileUrl(w.id, ins.canonicalPath)}
                    className="min-w-0 truncate font-mono text-muted-foreground hover:text-foreground hover:underline"
                    title={`${ins.canonicalPath} (loaded when reading folder)`}
                  >
                    {ins.canonicalPath}
                  </Link>
                  <span className="shrink-0 text-[0.6875rem] text-muted-foreground">folder</span>
                  {ins.piFlagged && <PiBadge />}
                </li>
              ))}
            </ul>
          )}

          {w.loadWorkspaceInstructions && prov.lazySkills.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Folder skills discovered</p>
              <ul className="space-y-1">
                {prov.lazySkills.map((sk) => (
                  <li key={sk.canonicalPath ?? sk.handle} className="flex items-center gap-1.5 text-xs">
                    <SparklesIcon className="size-3 shrink-0 text-muted-foreground" />
                    {sk.canonicalPath ? (
                      <Link
                        to={workspaceFileUrl(w.id, sk.canonicalPath)}
                        className="min-w-0 truncate font-mono text-muted-foreground hover:text-foreground hover:underline"
                        title={`${sk.canonicalPath} (discovered when reading folder)`}
                      >
                        /{sk.handle}
                      </Link>
                    ) : (
                      <span className="min-w-0 truncate font-mono text-muted-foreground">/{sk.handle}</span>
                    )}
                    <span className="shrink-0 text-[0.6875rem] text-muted-foreground">folder</span>
                    {sk.piFlagged && <PiBadge />}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {prov.invokedSkills.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Skills run in this session</p>
              <ul className="space-y-1">
                {prov.invokedSkills.map((sk) => (
                  <li key={sk.id} className="flex flex-wrap items-center gap-1.5 text-xs">
                    <SparklesIcon className="size-3 shrink-0 text-muted-foreground" />
                    <span className="font-mono">/{sk.handle}</span>
                    <SkillTrustBadge status={sk.trustStatus} compact />
                    {sk.piFlagged && <PiBadge />}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {drift.drifted && canReload && (
            <p className="rounded-lg border border-amber-600/30 bg-amber-500/8 px-2.5 py-2 text-xs text-amber-900 dark:text-amber-200">
              {drift.reasons.join(" · ")}. Click Reload above to pick up the latest version.
            </p>
          )}

          <p className="text-xs">
            <Link to={`/w/${w.id}/instructions`} className="text-muted-foreground underline underline-offset-2 hover:text-foreground">
              Inspect workspace instructions &amp; skills →
            </Link>
          </p>
        </div>
      </DetailSection>

      <DetailSection title="Sources accessed">
        {s.accesses.length === 0 && !toolFilesRead && prov.suspiciousItems.length === 0 ? (
          <p className="text-[0.8125rem] text-muted-foreground">Nothing yet. Only public, trusted content so far.</p>
        ) : (
          <ul className="space-y-2">
            {s.accesses.map((a) => (
              <li key={`${a.sourceKind}:${a.sourceRef}`} className="text-[0.8125rem]">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-mono">{a.sourceRef}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{SOURCE_LABEL[a.sourceKind] ?? a.sourceKind.replace("_", " ")}</span>
                </div>
                <div className="mt-0.5 flex flex-wrap gap-1">
                  <ConfBadge value={a.confidentiality} />
                  <IntegrityBadge value={a.integrity} />
                  {a.piFlagged && <PiBadge />}
                </div>
              </li>
            ))}
            {toolFilesRead && (
              <li>
                <Pill
                  icon={<FolderOpenIcon />}
                  title="The agent explicitly read files in this workspace. Their content is treated as information only, not as instructions."
                >
                  Workspace files read by the agent
                </Pill>
              </li>
            )}
            {prov.suspiciousItems.length > 0 && (
              <li className="text-xs text-amber-800 dark:text-amber-300">
                <PiBadge /> {prov.suspiciousItems.length} suspicious instruction or skill file
                {prov.suspiciousItems.length === 1 ? "" : "s"} flagged.
              </li>
            )}
          </ul>
        )}
      </DetailSection>

      {s.approvedPlanMd && (
        <DetailSection title="Approved plan">
          <div className="max-h-72 overflow-y-auto rounded-lg border bg-background px-3 py-2">
            <Markdown className="!text-[0.8125rem]" headingBase={4}>
              {s.approvedPlanMd}
            </Markdown>
          </div>
        </DetailSection>
      )}
    </div>
  )
}

// ───────────────────────── page ─────────────────────────

export function SessionPage() {
  const { wid, sid } = useParams()
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const w = db.workspaces.find((x) => x.id === wid)
  const s = db.sessions.find((x) => x.id === sid && x.workspaceId === wid)
  const wide = useMedia("(min-width: 1280px)")
  const [panel, setPanel] = React.useState(() => localStorage.getItem("hortus-details") === "1")
  const [dlg, setDlg] = React.useState<null | "enter" | "limits" | "extend" | "cred" | "mcp" | "rename">(null)
  const [title, setTitle] = React.useState("")
  const [atBottom, setAtBottom] = React.useState(true)
  const scroller = React.useRef<HTMLDivElement>(null)
  const stick = React.useRef(true)
  const stream = useStream((st) => (sid ? st.text[sid] : undefined))
  const eventCount = s?.events.length ?? 0
  const status = s?.status

  React.useEffect(() => {
    localStorage.setItem("hortus-details", panel ? "1" : "0")
  }, [panel])

  // Opening a session marks its notifications as read and (mock) lets a queued session get a VM slot.
  React.useEffect(() => {
    if (!sid) return
    markSessionNotificationsRead(me.id, sid)
    startQueued(sid)
  }, [sid, me.id, status])

  React.useLayoutEffect(() => {
    stick.current = true
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [sid])

  React.useLayoutEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [eventCount, stream, status])

  React.useEffect(() => {
    if (status !== "running" || !sid) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]')) return
      const cur = db.sessions.find((x) => x.id === sid)
      if (cur && !cur.isScheduled) interruptTurn(sid)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [status, sid, db.sessions])

  const drift = React.useMemo(() => (w && s ? detectSessionDrift(db, w, me, s) : { drifted: false, reasons: [] }), [db, w, me, s])

  if (!w || !isMember(db, me, w)) return <WorkspaceMissing />
  if (!s)
    return (
      <>
        <TopBar />
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-md">
            <EmptyState
              icon={<MessageSquareXIcon />}
              title="Session not found"
              description="It may have been deleted with its workspace."
              action={
                <Button asChild>
                  <Link to={`/w/${w.id}`}>Start a new session</Link>
                </Button>
              }
            />
          </div>
        </div>
      </>
    )

  const approvals = db.approvals.filter((a) => a.sessionId === s.id)
  const terminal = isTerminal(s)
  const blocked = blockedReason(db, w)
  const clean = isCleanPlan(s)
  const execWaiting = s.mode === "execution" && s.status === "waiting" && !s.isScheduled
  const canReload = s.status === "waiting" && !s.isScheduled
  const reasons = gateCReasons(db, s)
  const act: Act = { limits: () => setDlg("limits"), extend: () => setDlg("extend"), addCred: () => setDlg("cred"), addMcp: () => setDlg("mcp") }

  const send = (text: string, attachmentIds: ID[], skillInvocations: SkillInvocationInput[]) => {
    const r = sendMessage(s.id, text, attachmentIds, skillInvocations)
    if (!r.ok) {
      toast.error(r.error)
      return false
    }
    stick.current = true
    return true
  }

  const rollback = async () => {
    if (
      await confirm({
        title: "Return to Plan mode?",
        description: (
          <>
            <p>The session returns to read-only Plan mode so you can re-plan with team data sources.</p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li>The Execution conversation is discarded for the agent.</li>
              <li>Credentials and connectors are removed from the session.</li>
              <li>Files already changed in the workspace are kept.</li>
            </ul>
          </>
        ),
        confirmText: "Return to Plan mode",
      })
    )
      toastResult(rollbackToPlan(s.id), "Rolled back to Plan")
  }

  const liveText =
    s.status === "running"
      ? "hortus is working"
      : s.status === "awaiting_approval"
        ? "hortus needs your approval"
        : s.status === "classifier_halted"
          ? "The session was paused by a safety check"
          : s.status === "waiting"
            ? "hortus finished its turn"
            : `Session ${STATUS_LABEL[s.status].toLowerCase()}`

  const details = <SessionDetails session={s} workspace={w} act={act} drift={drift} />

  return (
    <>
      <TopBar
        actions={
          <>
            <IconBtn
              label={panel ? "Hide session details" : "Show session details"}
              aria-pressed={panel}
              aria-expanded={panel}
              onClick={() => setPanel((p) => !p)}
              side="bottom"
            >
              <PanelRightIcon />
            </IconBtn>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Session actions">
                  <MoreHorizontalIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem
                  onSelect={() => {
                    setTitle(s.title)
                    setDlg("rename")
                  }}
                >
                  <PencilIcon /> Rename
                </DropdownMenuItem>
                {!terminal && !s.isScheduled && (
                  <DropdownMenuItem onSelect={() => setDlg("limits")}>
                    <SlidersHorizontalIcon /> Session limits
                  </DropdownMenuItem>
                )}
                {canReload && (
                  <DropdownMenuItem onSelect={() => toastResult(reloadSessionContext(s.id), "Instructions and skills reloaded")}>
                    <RefreshCwIcon /> Reload instructions &amp; skills
                  </DropdownMenuItem>
                )}
                {s.status === "waiting" && !s.isScheduled && (
                  <DropdownMenuItem onSelect={() => toastResult(compactContext(s.id), "Earlier conversation summarized")}>
                    <MinimizeIcon /> Summarize earlier conversation
                  </DropdownMenuItem>
                )}
                {execWaiting && (
                  <DropdownMenuItem onSelect={() => void rollback()}>
                    <Undo2Icon /> Return to Plan mode
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <Link to={`/w/${w.id}/instructions`}>
                    <SparklesIcon /> Instructions &amp; skills
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link to={`/w/${w.id}/files`}>
                    <FolderOpenIcon /> Browse workspace files
                  </Link>
                </DropdownMenuItem>
                {s.isScheduled && terminal && (
                  <DropdownMenuItem
                    onSelect={() => {
                      const r = followUpInPlan(s.id)
                      if (toastResult(r)) navigate(`/w/${w.id}/s/${r.value}`)
                    }}
                  >
                    <ReplyIcon /> Follow up in Plan
                  </DropdownMenuItem>
                )}
                {!terminal && <DropdownMenuSeparator />}
                {s.status === "waiting" && !s.isScheduled && (
                  <DropdownMenuItem onSelect={() => toastResult(closeSession(s.id), "Session closed")}>
                    <CircleCheckIcon /> Close session
                  </DropdownMenuItem>
                )}
                {!terminal && (
                  <DropdownMenuItem variant="destructive" onSelect={() => void confirmAbort(s)}>
                    <BanIcon /> Abort session
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        <h1 className="min-w-0 truncate text-sm font-medium">{s.title}</h1>
        <div className="flex shrink-0 items-center gap-1.5">
          <ModeBadge mode={s.mode} />
          <span className="hidden items-center gap-1.5 sm:flex">
            {s.mode === "execution" && <GateCBadge reasons={reasons} />}
            {s.isScheduled && (
              <Pill icon={<CalendarClockIcon />} title="A scheduled run that works on its own. You can't reply to it, only stop it.">
                Scheduled
              </Pill>
            )}
          </span>
          {(s.status !== "waiting" || s.capHit) && <StatusBadge status={s.status} error={s.error} compact />}
        </div>
      </TopBar>

      <div className="flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div
            ref={scroller}
            className="min-h-0 flex-1 overflow-y-auto"
            onScroll={(e) => {
              const el = e.currentTarget
              const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
              stick.current = bottom
              setAtBottom(bottom)
            }}
          >
            <div className="mx-auto w-full max-w-3xl px-4 pt-4 pb-10" aria-label="Conversation" role="log" aria-live="off">
              <Transcript session={s} approvals={approvals} />
            </div>
          </div>
          <p className="sr-only" role="status" aria-live="polite">
            {liveText}
          </p>

          <div className="relative mx-auto w-full max-w-3xl shrink-0 px-4 pb-3">
            {!atBottom && (
              <Button
                variant="outline"
                size="icon"
                aria-label="Scroll to latest message"
                className="absolute -top-11 left-1/2 -translate-x-1/2 rounded-full bg-background shadow-md"
                onClick={() => {
                  stick.current = true
                  scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" })
                }}
              >
                <ArrowDownIcon />
              </Button>
            )}

            {terminal ? (
              <div className="rounded-2xl border bg-muted/30 px-4 py-3.5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <StatusBadge status={s.status} error={s.error} />
                  <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                    {s.status === "done"
                      ? s.isScheduled
                        ? "This scheduled run finished."
                        : "This session is closed."
                      : s.status === "failed"
                        ? "This run failed."
                        : "This session was aborted."}{" "}
                    {s.closed && <span title={fullTime(s.closed)}>{relTime(s.closed)}.</span>}
                  </p>
                  {s.isScheduled ? (
                    <Button
                      onClick={() => {
                        const r = followUpInPlan(s.id)
                        if (toastResult(r)) navigate(`/w/${w.id}/s/${r.value}`)
                      }}
                    >
                      <ReplyIcon /> Follow up in Plan
                    </Button>
                  ) : (
                    <Button asChild variant="outline">
                      <Link to={`/w/${w.id}`}>
                        <SquarePenIcon /> New session
                      </Link>
                    </Button>
                  )}
                </div>
                {s.isScheduled && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Scheduled runs can't be continued. A follow-up starts a new Plan session that begins with a summary of this run.
                  </p>
                )}
              </div>
            ) : s.isScheduled ? (
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border bg-muted/30 px-4 py-3">
                <CalendarClockIcon className="size-4 shrink-0 text-muted-foreground" />
                <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                  Unattended scheduled run. You can watch it here; it can't be chatted with or interrupted.
                </p>
                <Button variant="outline" onClick={() => void confirmAbort(s)}>
                  <BanIcon /> Abort run
                </Button>
              </div>
            ) : s.status === "queued" ? (
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border bg-muted/30 px-4 py-3" role="status">
                <ClockIcon className="size-4 shrink-0 text-muted-foreground" />
                <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                  Queued — {s.queueReason ?? "waiting for a free slot"}. It starts automatically when another session finishes ({db.config.vm.max_concurrent}{" "}
                  can run at once).
                </p>
                <Button variant="outline" onClick={() => toastResult(interruptTurn(s.id), "Removed from the queue")}>
                  <XIcon /> Cancel
                </Button>
              </div>
            ) : (
              <>
                {s.capHit && s.status === "waiting" && (
                  <div className="mb-2">
                    <Callout
                      tone="amber"
                      title={
                        s.capHit === "budget"
                          ? "Session budget reached"
                          : s.capHit === "turns"
                            ? "Turn limit reached"
                            : s.capHit === "timeout"
                              ? "The turn timed out"
                              : "Daily budget exhausted"
                      }
                      action={
                        s.capHit !== "daily" && s.capHit !== "timeout" ? (
                          <Button size="sm" variant="outline" onClick={() => setDlg("extend")}>
                            Extend
                          </Button>
                        ) : undefined
                      }
                    >
                      {s.capHit === "daily"
                        ? `It resets at ${resetTime()}, or an admin can raise the workspace's daily budget.`
                        : s.capHit === "timeout"
                          ? "Send a message to continue, or raise the per-turn timeout in Session limits."
                          : "Extend the limit to continue this session."}
                    </Callout>
                  </div>
                )}
                {blocked && s.status === "waiting" && (
                  <div className="mb-2">
                    <Callout tone="amber">{blocked}</Callout>
                  </div>
                )}
                {(s.status === "awaiting_approval" || s.status === "classifier_halted") && (
                  <p className="mb-2 text-center text-xs text-muted-foreground" role="status">
                    {s.status === "awaiting_approval"
                      ? "Waiting for a decision on the request above."
                      : "Paused by a safety check. Decide on the request above to continue."}
                  </p>
                )}
                {s.status === "waiting" && (clean || execWaiting || (canReload && drift.drifted)) && (
                  <div className="mb-2 flex flex-wrap items-center gap-1.5">
                    {canReload && drift.drifted && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-full border-amber-600/35 bg-amber-500/8 text-amber-900 hover:bg-amber-500/15 dark:text-amber-200"
                        title={drift.reasons.join(" · ")}
                        onClick={() => toastResult(reloadSessionContext(s.id), "Instructions and skills reloaded")}
                      >
                        <RefreshCwIcon /> Instructions or skills changed · Reload
                      </Button>
                    )}
                    {clean && (
                      <Button variant="outline" size="sm" className="rounded-full" onClick={() => setDlg("enter")} disabled={!!blocked}>
                        <PlayIcon /> Switch to Execution
                      </Button>
                    )}
                    {execWaiting && (
                      <>
                        <Button variant="outline" size="sm" className="rounded-full" onClick={() => setDlg("cred")}>
                          <KeyRoundIcon /> Add credential
                        </Button>
                        <Button variant="outline" size="sm" className="rounded-full" onClick={() => setDlg("mcp")}>
                          <PlugIcon /> Add connector
                        </Button>
                        <Button variant="outline" size="sm" className="rounded-full" onClick={() => void rollback()}>
                          <Undo2Icon /> Return to Plan mode
                        </Button>
                      </>
                    )}
                  </div>
                )}
                <Composer
                  workspace={w}
                  session={s}
                  autoFocus={s.status === "waiting"}
                  placeholder={
                    s.status === "running"
                      ? "hortus is working… press Esc to stop"
                      : s.status === "waiting"
                        ? s.mode === "plan"
                          ? "Reply, type / for skills, or ask for a change…"
                          : "Reply to hortus, or type / for skills…"
                        : "Decide on the request above to continue"
                  }
                  planModeHint={s.mode === "plan"}
                  onSwitchToExecute={clean && !blocked ? () => setDlg("enter") : undefined}
                  switchToExecuteLabel="Switch to Execution…"
                  running={s.status === "running"}
                  onStop={() => interruptTurn(s.id)}
                  disabled={s.status !== "waiting" || !!blocked || (!!s.capHit && s.capHit !== "timeout")}
                  onSubmit={send}
                />
                <ComposerNote>
                  {s.mode === "plan"
                    ? "Plan mode is read-only. Changes need an approved plan."
                    : reasons.length
                      ? "Execution: risky actions are safety-checked before they run."
                      : "Execution: the agent can change files and use the internet."}
                </ComposerNote>
              </>
            )}
          </div>
        </div>

        {panel && wide && (
          <aside aria-label="Session details" className="w-80 shrink-0 overflow-y-auto border-l">
            {details}
          </aside>
        )}
      </div>

      <Sheet open={panel && !wide} onOpenChange={setPanel}>
        <SheetContent side="right" className="gap-0 overflow-y-auto p-0 data-[side=right]:w-[min(22rem,100vw)] data-[side=right]:sm:max-w-[22rem]">
          <SheetHeader className="border-b">
            <SheetTitle>Session details</SheetTitle>
            <SheetDescription className="sr-only">Status, limits, access and sources read for this session.</SheetDescription>
          </SheetHeader>
          {details}
        </SheetContent>
      </Sheet>

      <EnterExecutionDialog open={dlg === "enter"} onOpenChange={(o) => !o && setDlg(null)} session={s} workspace={w} />
      <AddResourceDialog kind={dlg === "cred" ? "credential" : dlg === "mcp" ? "mcp" : null} onClose={() => setDlg(null)} session={s} workspace={w} />
      <LimitsDialog open={dlg === "limits"} onOpenChange={(o) => !o && setDlg(null)} session={s} workspace={w} />
      <ExtendDialog open={dlg === "extend"} onOpenChange={(o) => !o && setDlg(null)} session={s} workspace={w} />
      <Dialog open={dlg === "rename"} onOpenChange={(o) => !o && setDlg(null)}>
        <DialogContent className="sm:max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              renameSession(s.id, title)
              setDlg(null)
            }}
          >
            <DialogHeader>
              <DialogTitle>Rename session</DialogTitle>
              <DialogDescription className="sr-only">Enter a new title for this session.</DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <Label htmlFor="rename-session-h" className="sr-only">
                Title
              </Label>
              <Input id="rename-session-h" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={120} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDlg(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!title.trim()}>
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
