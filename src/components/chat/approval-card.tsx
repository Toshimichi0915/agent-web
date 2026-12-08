import {
  BanIcon,
  CalendarClockIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleXIcon,
  ClipboardCheckIcon,
  FileTextIcon,
  FolderOpenIcon,
  GlobeIcon,
  InfoIcon,
  KeyRoundIcon,
  LockIcon,
  PlugIcon,
  ShieldAlertIcon,
  SparklesIcon,
  TriangleAlertIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { Markdown } from "@/components/chat/markdown"
import { ResourceChecklist } from "@/components/editors"
import { ScheduleFields } from "@/components/schedule-form"
import { Callout, ConfBadge, IntegrityBadge, ModeBadge, PiBadge, Pill, SOURCE_LABEL, toastResult } from "@/components/shared"
import { SkillTrustBadge } from "@/components/skills"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { confirmPublic, SiteFields, siteSpecProblems } from "@/components/web"
import { validateSchedule } from "@/lib/actions"
import { relTime } from "@/lib/format"
import { canDecide, envCollisions, userName } from "@/lib/perms"
import { abortSession, decideApproval, type Decision } from "@/lib/sim"
import { sessionProvenance } from "@/lib/skills"
import { confirm, useDb, useMe } from "@/lib/store"
import type { Access, Approval, ApprovalKind, GateBFinding, ID, ScheduleSpec, Session, WebSiteSpec, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"
import { webHostingOn } from "@/lib/web"

const META: Record<ApprovalKind, { icon: typeof KeyRoundIcon; title: string }> = {
  plan_to_execution: { icon: ClipboardCheckIcon, title: "Review plan" },
  add_credential: { icon: KeyRoundIcon, title: "Credential request" },
  add_mcp_server: { icon: PlugIcon, title: "Connector request" },
  rollback_to_plan: { icon: Undo2Icon, title: "Request to return to Plan mode" },
  schedule_register: { icon: CalendarClockIcon, title: "Schedule request" },
  web_site_register: { icon: GlobeIcon, title: "Request to host a web app" },
  classifier_override: { icon: ShieldAlertIcon, title: "Paused by a safety check" },
}

export const APPROVAL_TITLE = Object.fromEntries(Object.entries(META).map(([k, v]) => [k, v.title])) as Record<ApprovalKind, string>

function SourcesList({ session, workspace, planning }: { session: Session; workspace: Workspace; planning?: boolean }) {
  const db = useDb()
  const [contextOpen, setContextOpen] = React.useState(false)
  const prov = React.useMemo(() => sessionProvenance(db, workspace, session), [db, workspace, session])
  const priv = session.accesses.filter((a) => a.confidentiality === "PRIVATE")
  const tainted = session.accesses.filter((a) => a.integrity === "TAINTED")
  const wsSkillsInvoked = prov.invokedSkills.filter((sk) => sk.source === "workspace")
  const toolFilesRead = prov.toolFilesRead || (!prov.hasAutoLoadedWorkspace && session.workspaceRead)
  const fileCount = prov.snapInstructions.length + prov.lazyInstructions.length
  const summaryParts = [
    fileCount > 0 ? `${fileCount} file${fileCount === 1 ? "" : "s"}` : null,
    prov.multiRepoIndex.length > 0 && fileCount === 0 ? `${prov.multiRepoIndex.length} repo file${prov.multiRepoIndex.length === 1 ? "" : "s"}` : null,
    prov.workspaceSkillCount > 0 ? `${prov.workspaceSkillCount} skill${prov.workspaceSkillCount === 1 ? "" : "s"} available` : null,
    wsSkillsInvoked.length > 0 ? `${wsSkillsInvoked.length} run` : null,
  ].filter(Boolean)

  if (!priv.length && !tainted.length && !toolFilesRead && !prov.hasAutoLoadedWorkspace && wsSkillsInvoked.length === 0 && prov.suspiciousItems.length === 0) {
    return <p className="text-sm text-muted-foreground">No private or untrusted sources were read {planning ? "while planning" : "in this session"}.</p>
  }

  const row = (a: Access) => (
    <li key={`${a.sourceKind}:${a.sourceRef}`} className="flex flex-wrap items-center gap-1.5 text-sm">
      <span className="font-mono text-[0.8125rem]">{a.sourceRef}</span>
      <span className="text-xs text-muted-foreground">{SOURCE_LABEL[a.sourceKind] ?? a.sourceKind.replace("_", " ")}</span>
      {a.confidentiality === "PRIVATE" && <ConfBadge value="PRIVATE" />}
      {a.integrity === "TAINTED" && <IntegrityBadge value="TAINTED" />}
      {a.piFlagged && <PiBadge />}
    </li>
  )
  return (
    <div className="space-y-3">
      {prov.suspiciousItems.length > 0 && (
        <Callout tone="amber" icon={<TriangleAlertIcon />} title="Suspicious formatting found in workspace instructions or skills">
          <ul className="mt-1 space-y-0.5 text-xs">
            {prov.suspiciousItems.map((it, idx) => (
              <li key={`${it.label}-${idx}`}>
                <span className="font-mono">{it.label}</span> — {it.detail}
              </li>
            ))}
          </ul>
        </Callout>
      )}
      {priv.length > 0 && (
        <div>
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <LockIcon className="size-3" /> Private sources — check that {planning ? "the plan" : "this request"} repeats only what is needed
          </p>
          <ul className="space-y-1">{priv.map(row)}</ul>
        </div>
      )}
      {tainted.filter((a) => a.confidentiality !== "PRIVATE").length > 0 && (
        <div>
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <TriangleAlertIcon className="size-3" /> Untrusted sources — their content may have influenced {planning ? "the plan" : "this request"}
          </p>
          <ul className="space-y-1">{tainted.filter((a) => a.confidentiality !== "PRIVATE").map(row)}</ul>
        </div>
      )}
      {(prov.hasAutoLoadedWorkspace || wsSkillsInvoked.length > 0) && (
        <div className="rounded-lg border bg-muted/25 px-3 py-2">
          <button
            type="button"
            aria-expanded={contextOpen}
            onClick={() => setContextOpen((o) => !o)}
            className="flex w-full items-center gap-1.5 rounded text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRightIcon className={cn("size-3.5 shrink-0 transition-transform", contextOpen && "rotate-90")} />
            <SparklesIcon className="size-3.5 shrink-0" />
            <span>Auto-loaded workspace instructions &amp; skills</span>
            <span className="ml-auto font-normal tabular-nums">{summaryParts.join(" · ")}</span>
          </button>
          {contextOpen && (
            <div className="mt-2 space-y-2 border-t pt-2 text-xs">
              {prov.snapInstructions.length > 0 && (
                <div>
                  <p className="mb-1 text-muted-foreground">Loaded at session start</p>
                  <ul className="space-y-0.5">
                    {prov.snapInstructions.map((ins) => (
                      <li key={ins.canonicalPath} className="flex flex-wrap items-center gap-1.5">
                        <FileTextIcon className="size-3 text-muted-foreground" />
                        <span className="font-mono">{ins.canonicalPath}</span>
                        {ins.piFlagged && <PiBadge />}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {prov.lazyInstructions.length > 0 && (
                <div>
                  <p className="mb-1 text-muted-foreground">Loaded when opening folders</p>
                  <ul className="space-y-0.5">
                    {prov.lazyInstructions.map((ins) => (
                      <li key={ins.canonicalPath} className="flex flex-wrap items-center gap-1.5">
                        <FileTextIcon className="size-3 text-muted-foreground" />
                        <span className="font-mono">{ins.canonicalPath}</span>
                        {ins.piFlagged && <PiBadge />}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {prov.lazySkills.length > 0 && (
                <div>
                  <p className="mb-1 text-muted-foreground">Folder skills discovered</p>
                  <ul className="space-y-0.5">
                    {prov.lazySkills.map((sk) => (
                      <li key={sk.canonicalPath ?? sk.handle} className="flex flex-wrap items-center gap-1.5">
                        <SparklesIcon className="size-3 text-muted-foreground" />
                        <span className="font-mono">/{sk.handle}</span>
                        {sk.canonicalPath && <span className="font-mono text-muted-foreground">{sk.canonicalPath}</span>}
                        {sk.piFlagged && <PiBadge />}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {prov.multiRepoIndex.length > 0 && (
                <p className="text-muted-foreground">
                  {prov.multiRepoIndex.length} repository instruction file{prov.multiRepoIndex.length === 1 ? "" : "s"} found (loaded when each folder is
                  opened).
                </p>
              )}
              {prov.workspaceSkillCount > 0 && (
                <p className="text-muted-foreground">
                  {prov.workspaceSkillCount} workspace skill{prov.workspaceSkillCount === 1 ? "" : "s"} available to the agent (names and descriptions only
                  until used).
                </p>
              )}
              {wsSkillsInvoked.length > 0 && (
                <div>
                  <p className="mb-1 text-muted-foreground">Workspace skills run in this session</p>
                  <ul className="space-y-1">
                    {wsSkillsInvoked.map((sk) => (
                      <li key={sk.id} className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono">/{sk.handle}</span>
                        {sk.path && <span className="font-mono text-muted-foreground">{sk.path}</span>}
                        <SkillTrustBadge status={sk.trustStatus} compact />
                        {sk.piFlagged && <PiBadge />}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {toolFilesRead && (
        <p className="flex flex-wrap items-center gap-1.5 text-sm">
          <Pill
            icon={<FolderOpenIcon />}
            title="The agent explicitly opened files in this workspace while working. Their content is treated as information only, not as instructions."
          >
            Workspace files read by the agent
          </Pill>
          <span className="text-xs text-muted-foreground">Read as project data only, not as instructions.</span>
        </p>
      )}
    </div>
  )
}

function Findings({ findings, taintedTriggerOnly }: { findings: GateBFinding[]; taintedTriggerOnly?: boolean }) {
  return (
    <div className="space-y-2">
      {taintedTriggerOnly && (
        <Callout tone="rose" icon={<ShieldAlertIcon />} title="Started from an untrusted chat message — review carefully before approving">
          No trusted person has typed into this session. The request came from an untrusted channel, so there is no trusted intent to compare the plan against.
          Read every step before approving.
        </Callout>
      )}
      {findings.length === 0 && !taintedTriggerOnly && <p className="text-sm text-muted-foreground">The automatic check found nothing to flag.</p>}
      {findings
        .filter((f) => !(taintedTriggerOnly && f.text.startsWith("Started from an untrusted")))
        .map((f, i) => (
          <div
            key={i}
            className={cn(
              "flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
              f.severity === "warn" ? "border-amber-600/30 bg-amber-500/10" : "bg-muted/40",
            )}
          >
            {f.severity === "warn" ? (
              <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" />
            ) : (
              <InfoIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            )}
            <div className="min-w-0">
              <span className="sr-only">{f.severity === "warn" ? "Warning: " : "Note: "}</span>
              {f.text}
              {f.span && <span className="mt-1 block rounded bg-background/70 px-1.5 py-0.5 font-mono text-xs">“{f.span}”</span>}
            </div>
          </div>
        ))}
    </div>
  )
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t px-4 py-3.5">
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </div>
  )
}

function Resolved({ a }: { a: Approval }) {
  const db = useDb()
  const meta = META[a.kind]
  const okd = a.status === "approved"
  const label =
    a.kind === "classifier_override"
      ? okd
        ? "Allowed once"
        : a.status === "voided"
          ? "No longer needed"
          : "Denied"
      : a.status === "approved"
        ? "Approved"
        : a.status === "rejected"
          ? "Rejected"
          : "No longer needed"
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border bg-muted/30 px-3.5 py-2.5 text-sm">
      {okd ? (
        <CircleCheckIcon className="size-4 text-emerald-600 dark:text-emerald-400" />
      ) : a.status === "voided" ? (
        <BanIcon className="size-4 text-muted-foreground" />
      ) : (
        <CircleXIcon className="size-4 text-rose-600 dark:text-rose-400" />
      )}
      <span className="font-medium">{meta.title}</span>
      <span className="text-muted-foreground">
        · {label}
        {a.decidedBy ? ` by ${userName(db, a.decidedBy)}` : ""}
        {a.decidedAt ? ` ${relTime(a.decidedAt)}` : ""}
      </span>
      {a.reason && <span className="w-full pl-6 text-[0.8125rem] text-muted-foreground">“{a.reason}”</span>}
    </div>
  )
}

export function ApprovalCard({ approval: a, session: s }: { approval: Approval; session: Session }) {
  const db = useDb()
  const me = useMe()
  const w = db.workspaces.find((x) => x.id === s.workspaceId)
  const [planMd, setPlanMd] = React.useState(a.payload.planMd ?? "")
  const [credIds, setCredIds] = React.useState<ID[]>(a.payload.credentialIds ?? [])
  const [mcpIds, setMcpIds] = React.useState<ID[]>(a.payload.mcpServerIds ?? [])
  const [spec, setSpec] = React.useState<ScheduleSpec | null>(a.payload.schedule ?? null)
  const [site, setSite] = React.useState<WebSiteSpec | null>(a.payload.site ?? null)
  const [rejecting, setRejecting] = React.useState(false)
  const [reason, setReason] = React.useState("")
  const reasonRef = React.useRef<HTMLTextAreaElement>(null)
  const uidp = React.useId()

  React.useEffect(() => {
    if (!rejecting) return
    reasonRef.current?.focus({ preventScroll: true })
    reasonRef.current?.closest("form")?.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [rejecting])

  if (a.status !== "pending" || !w) return <Resolved a={a} />

  const meta = META[a.kind]
  const perm = canDecide(db, me, s, a)
  const requester = a.requestedBy ? userName(db, a.requestedBy) : "the agent"
  const planBytes = new Blob([planMd]).size
  const planTooBig = planBytes > 32 * 1024
  const requestedCreds = db.credentials.filter((c) => (a.payload.credentialIds ?? []).includes(c.id))
  const requestedMcp = db.mcpServers.filter((m) => (a.payload.mcpServerIds ?? []).includes(m.id))
  const collisions = envCollisions(db.credentials.filter((c) => credIds.includes(c.id)))

  const siteBlocked = a.kind === "web_site_register" && (!site || !webHostingOn(db) || siteSpecProblems(db, w.id, site))
  const scheduleProblem = a.kind === "schedule_register" && spec ? validateSchedule(db, { ...spec, workspaceId: w.id, enabled: true }) : null
  const scheduleBlocked = a.kind === "schedule_register" && (!spec || !!scheduleProblem)
  const decide = async (d: Decision) => {
    if (d === "approve" && site?.visibility === "public" && !(await confirmPublic())) return
    const r = decideApproval(a.id, d, {
      reason: reason.trim() || undefined,
      planMd,
      credentialIds: credIds,
      mcpServerIds: mcpIds,
      schedule: spec ?? undefined,
      site: site ?? undefined,
    })
    if (toastResult(r)) {
      setRejecting(false)
      setReason("")
    }
  }
  const abort = async () => {
    if (
      await confirm({
        title: "Abort this session?",
        description: "The agent stops immediately and the session cannot be resumed. Files already written to the workspace are kept.",
        confirmText: "Abort session",
        destructive: true,
      })
    ) {
      const r = decideApproval(a.id, "abort")
      if (!r.ok) abortSession(s.id)
      toast.success("Session aborted")
    }
  }

  const cred = db.credentials.find((c) => c.id === a.payload.credentialId)
  const mcpServer = db.mcpServers.find((m) => m.id === a.payload.mcpServerId)

  return (
    <section aria-labelledby={`${uidp}-title`} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <header className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-4 py-3">
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-lg",
            a.kind === "classifier_override" ? "bg-rose-500/12 text-rose-700 dark:text-rose-300" : "bg-amber-500/15 text-amber-800 dark:text-amber-300",
          )}
        >
          <meta.icon className="size-4" />
        </span>
        <h2 id={`${uidp}-title`} className="text-sm font-semibold">
          {meta.title}
        </h2>
        <span className="text-xs text-muted-foreground">
          {a.kind === "classifier_override" ? "Needs your decision" : `Requested by the agent for ${requester}`} · {relTime(a.created)}
        </span>
      </header>

      {a.kind === "plan_to_execution" && (
        <>
          <div className="border-t px-4 py-3.5">
            <Tabs defaultValue="preview">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Plan</h3>
                <TabsList>
                  <TabsTrigger value="preview">Preview</TabsTrigger>
                  <TabsTrigger value="edit">Edit</TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="preview">
                <div className="max-h-96 overflow-y-auto rounded-lg border bg-background px-4 py-3">
                  {planMd.trim() ? <Markdown headingBase={3}>{planMd}</Markdown> : <p className="text-sm text-muted-foreground">The plan is empty.</p>}
                </div>
              </TabsContent>
              <TabsContent value="edit">
                <Label htmlFor={`${uidp}-plan`} className="sr-only">
                  Plan (Markdown)
                </Label>
                <Textarea
                  id={`${uidp}-plan`}
                  value={planMd}
                  onChange={(e) => setPlanMd(e.target.value)}
                  rows={14}
                  className="max-h-96 font-mono text-[0.8125rem]"
                  aria-invalid={planTooBig}
                />
              </TabsContent>
            </Tabs>
            <p className={cn("mt-1.5 text-xs text-muted-foreground", planTooBig && "text-destructive")}>
              {(planBytes / 1024).toFixed(1)} KB of 32 KB{planMd !== (a.payload.planMd ?? "") ? " · edited by you" : ""}. Only this text carries over to
              Execution; the planning conversation is discarded.
            </p>
          </div>
          <Block title="Access this plan asks for">
            {requestedCreds.length + requestedMcp.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing requested. Execution will run without credentials or connectors.</p>
            ) : (
              <>
                <p className="mb-2 text-xs text-muted-foreground">Uncheck anything you don't want this session to have.</p>
                <ResourceChecklist
                  credentials={requestedCreds}
                  mcpServers={requestedMcp}
                  credentialIds={credIds}
                  mcpServerIds={mcpIds}
                  onChange={(c, m) => (setCredIds(c), setMcpIds(m))}
                  disabled={!perm.approve}
                />
              </>
            )}
          </Block>
          <Block title="What the agent read while planning">
            <SourcesList session={s} workspace={w} planning />
          </Block>
          <Block title="Automatic check">
            <Findings findings={a.payload.gateB ?? []} taintedTriggerOnly={a.payload.taintedTriggerOnly} />
          </Block>
        </>
      )}

      {(a.kind === "add_credential" || a.kind === "add_mcp_server") && (
        <div className="space-y-3 border-t px-4 py-3.5">
          <div className="rounded-lg border bg-background px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {a.kind === "add_credential" ? <KeyRoundIcon className="size-4 text-muted-foreground" /> : <PlugIcon className="size-4 text-muted-foreground" />}
              <span className="font-mono text-sm font-medium">{cred?.name ?? mcpServer?.name ?? "(deleted)"}</span>
              {cred && <Pill>{cred.kind === "env" ? "API keys" : "Browser login"}</Pill>}
              {mcpServer && <IntegrityBadge value={mcpServer.integrity} />}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{cred?.description ?? mcpServer?.description}</p>
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              {cred ? (cred.kind === "env" ? cred.env.map((e) => e.key).join(", ") : cred.targetDomains.join(", ")) : mcpServer?.url}
            </p>
          </div>
          <div>
            <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              Agent's reason <IntegrityBadge value="TAINTED" />
            </p>
            <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm">{a.payload.reason}</p>
          </div>
          <p className="text-xs text-muted-foreground">
            Approving lets the running session use it. From then on, risky actions are safety-checked before they run.
          </p>
        </div>
      )}

      {a.kind === "rollback_to_plan" && (
        <div className="space-y-3 border-t px-4 py-3.5">
          <div>
            <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              Agent's reason <IntegrityBadge value="TAINTED" />
            </p>
            <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm">{a.payload.reason}</p>
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-[0.8125rem] text-muted-foreground">
            <li>The Execution conversation is discarded and the session returns to read-only Plan mode.</li>
            <li>Credentials and connectors are removed from the session.</li>
            <li>The reason above is passed to the planner as untrusted text.</li>
            <li>Files already changed in the workspace are kept.</li>
          </ul>
        </div>
      )}

      {a.kind === "schedule_register" && spec && (
        <>
          <div className="space-y-4 border-t px-4 py-3.5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              Requested from a session in <ModeBadge mode={a.payload.originMode ?? s.mode} /> mode
              {a.payload.originMode === "execution" && <span>— no plan review preceded this request, so read the prompt carefully.</span>}
            </div>
            {a.payload.reason && (
              <div>
                <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  Agent's reason <IntegrityBadge value="TAINTED" />
                </p>
                <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm">{a.payload.reason}</p>
              </div>
            )}
            {scheduleProblem && (
              <Callout tone="amber" title="Needs adjustment before approving">
                {scheduleProblem}
              </Callout>
            )}
            <ScheduleFields idPrefix={`${uidp}-sch`} workspaceId={w.id} value={spec} onChange={setSpec} readOnly={!perm.approve} compact />
          </div>
          <Block title="What the agent read in this session">
            <SourcesList session={s} workspace={w} />
          </Block>
          <Block title="Automatic check">
            <Findings findings={a.payload.gateB ?? []} />
          </Block>
        </>
      )}

      {a.kind === "web_site_register" && site && (
        <>
          <div className="space-y-4 border-t px-4 py-3.5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              Requested from a session in <ModeBadge mode={a.payload.originMode ?? s.mode} /> mode
            </div>
            {a.payload.reason && (
              <div>
                <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  Agent's reason <IntegrityBadge value="TAINTED" />
                </p>
                <p className="rounded-lg bg-muted/50 px-3 py-2 text-sm">{a.payload.reason}</p>
              </div>
            )}
            {!webHostingOn(db) && <Callout tone="amber">Web hosting is turned off on this hortus server, so this request can't be approved.</Callout>}
            <p className="text-xs text-muted-foreground">Check what the app will run and who can open it. You can change anything before approving.</p>
            <fieldset disabled={!perm.approve} className="min-w-0">
              <SiteFields idPrefix={`${uidp}-site`} workspaceId={w.id} value={site} onChange={setSite} />
            </fieldset>
          </div>
          <Block title="What the agent read in this session">
            <SourcesList session={s} workspace={w} />
          </Block>
          <Block title="Automatic check">
            <Findings findings={a.payload.gateB ?? []} />
          </Block>
        </>
      )}

      {a.kind === "classifier_override" && (
        <div className="space-y-3 border-t px-4 py-3.5">
          <p className="text-sm">
            The automatic safety check blocked the agent {s.classifierConsecutiveDenies >= 3 ? "three times in a row" : "too many times"}, so the session is
            paused until you decide. This is what it last tried to do:
          </p>
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">
              {a.payload.tool === "Bash" ? (
                "Command"
              ) : (
                <>
                  Action: <span className="font-mono">{a.payload.tool}</span>
                </>
              )}
            </p>
            <pre tabIndex={0} className="overflow-x-auto rounded-lg bg-muted px-3 py-2 font-mono text-xs leading-relaxed">
              {typeof a.payload.args?.command === "string" ? a.payload.args.command : JSON.stringify(a.payload.args, null, 2)}
            </pre>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-muted-foreground">Why it was blocked</p>
            <p className="rounded-lg border border-rose-600/25 bg-rose-500/8 px-3 py-2 text-sm">{a.payload.reasoning}</p>
          </div>
          <p className="text-xs text-muted-foreground">
            Blocked {s.classifierConsecutiveDenies === 1 ? "once" : `${s.classifierConsecutiveDenies} times`} in a row ({s.classifierTotalDenies} in total). A
            session pauses after 3 blocks in a row or {s.classifierDenyCap} in total. “Allow once” runs just this one action.
          </p>
        </div>
      )}

      <footer className="border-t bg-muted/30 px-4 py-3">
        {perm.why && (
          <p className="mb-2 flex items-start gap-1.5 text-xs text-muted-foreground">
            <InfoIcon className="mt-px size-3.5 shrink-0" /> {perm.why}
          </p>
        )}
        {rejecting ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void decide("reject")
            }}
            className="space-y-2"
          >
            <Label htmlFor={`${uidp}-reason`}>{a.kind === "plan_to_execution" ? "What should change?" : "Reason (optional)"}</Label>
            <Textarea
              ref={reasonRef}
              id={`${uidp}-reason`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              placeholder={
                a.kind === "plan_to_execution" ? "e.g. Don't touch the public API; add a migration step instead." : "Tell the agent why (it will see this)."
              }
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation()
                  setRejecting(false)
                }
              }}
            />
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setRejecting(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="outline">
                <XIcon /> {a.kind === "plan_to_execution" ? "Send feedback" : "Reject request"}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {a.kind === "classifier_override" ? (
              <>
                <Button onClick={() => void decide("deny_continue")} disabled={!perm.reject}>
                  <XIcon /> Deny &amp; continue
                </Button>
                <Button variant="outline" onClick={() => void decide("allow_once")} disabled={!perm.approve}>
                  <CheckIcon /> Allow once
                </Button>
              </>
            ) : (
              <>
                <Button
                  onClick={() => void decide("approve")}
                  disabled={!perm.approve || planTooBig || collisions.length > 0 || siteBlocked || scheduleBlocked}
                >
                  <CheckIcon />
                  {a.kind === "plan_to_execution"
                    ? "Approve & start"
                    : a.kind === "schedule_register"
                      ? "Approve schedule"
                      : a.kind === "web_site_register"
                        ? "Approve & start app"
                        : "Approve"}
                </Button>
                <Button variant="outline" onClick={() => setRejecting(true)} disabled={!perm.reject}>
                  <XIcon /> {a.kind === "plan_to_execution" ? "Request changes" : "Reject"}
                </Button>
              </>
            )}
            <Button variant="ghost" className="ml-auto text-muted-foreground hover:text-destructive" onClick={() => void abort()}>
              <BanIcon /> Abort session
            </Button>
          </div>
        )}
      </footer>
    </section>
  )
}
