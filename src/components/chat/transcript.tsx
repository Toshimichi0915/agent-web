import {
  ArrowRightIcon,
  BookOpenIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  FileIcon,
  FileTextIcon,
  HashIcon,
  InfoIcon,
  LockIcon,
  MinimizeIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TerminalIcon,
  UserIcon,
  WrenchIcon,
} from "lucide-react"
import * as React from "react"
import { Link } from "react-router"

import { ApprovalCard } from "@/components/chat/approval-card"
import { Markdown } from "@/components/chat/markdown"
import { ConfBadge, CopyButton, IntegrityBadge, ModeBadge, PiBadge, Pill, PLATFORM_NAME, toastResult } from "@/components/shared"
import { SkillTrustBadge } from "@/components/skills"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Spinner } from "@/components/ui/spinner"
import { pinWorkspaceSkill } from "@/lib/actions"
import { bytes, clockTime, fullTime, plural, truncate } from "@/lib/format"
import { isTerminal, isWorkspaceAdmin, userName } from "@/lib/perms"
import { findLastPhaseResetIndex, isSkillInvocationTrusted, readWorkspaceSkillFile, shortHash, workspaceFileUrl, type SkillTrustStatus } from "@/lib/skills"
import { useDb, useMe, useStream } from "@/lib/store"
import type { Approval, Session, SessionEvent, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"

type Item = { t: "event"; e: SessionEvent } | { t: "tool"; call: SessionEvent; result?: SessionEvent; decision?: SessionEvent; approval?: Approval }

function buildItems(s: Session, approvals: Approval[]): Item[] {
  const results = new Map<string, SessionEvent>()
  for (const e of s.events) if (e.kind === "tool_result" && e.payload.callId) results.set(e.payload.callId, e)
  const items: Item[] = []
  let decision: SessionEvent | undefined
  for (const e of s.events) {
    if (e.kind === "tool_result") continue
    if (e.kind === "classifier_decision") {
      if (e.payload.override) {
        items.push({ t: "event", e })
        continue
      }
      decision = e
      continue
    }
    if (e.kind === "tool_call") {
      const approval = approvals.find((a) => a.sessionId === s.id && a.payload.callId === e.payload.callId)
      items.push({
        t: "tool",
        call: e,
        result: results.get(e.payload.callId ?? ""),
        decision: decision?.payload.name === e.payload.name ? decision : undefined,
        approval,
      })
      decision = undefined
      continue
    }
    items.push({ t: "event", e })
  }
  return items
}

function toolSummary(name: string, args: Record<string, unknown> = {}): { verb: string; target: string } {
  const a = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : "")
  if (name === "Bash") return { verb: "Ran", target: a("command") }
  if (name === "Read") return { verb: "Read", target: a("path") }
  if (name === "Edit") return { verb: "Edited", target: a("path") }
  if (name === "Write") return { verb: "Wrote", target: a("path") }
  if (name === "Grep") return { verb: "Searched files for", target: a("pattern") }
  if (name === "Glob" || name === "LS") return { verb: "Listed", target: a("pattern") || a("path") }
  if (name === "web_search") return { verb: "Searched the web for", target: a("query") }
  if (name === "web_fetch") return { verb: "Opened", target: a("url") }
  if (name === "dof_search") return { verb: "Searched data sources for", target: a("q") }
  if (name === "dof_read") return { verb: "Read from data source", target: a("doc_id") || a("dof_id") }
  if (name === "dof_list") return { verb: "Listed data sources", target: "" }
  if (name.startsWith("browser_")) {
    const act = name.slice(8)
    const verb =
      (
        {
          navigate: "Opened in browser",
          screenshot: "Took a screenshot",
          click: "Clicked",
          type: "Typed",
          fill: "Filled in",
          scroll: "Scrolled",
          wait: "Waited for the page",
          snapshot: "Read the page",
        } as Record<string, string>
      )[act] ?? `Used the browser (${act.replace(/_/g, " ")})`
    return { verb, target: a("url") || a("selector") || a("text") }
  }
  if (name.startsWith("dof_")) return { verb: "Read from a data source", target: a("doc_id") || a("q") }
  if (name.startsWith("mcp__")) {
    const [, server, tool] = name.split("__")
    return { verb: `Used ${server} (${(tool ?? "").replace(/_/g, " ")})`, target: a("query") }
  }
  if (name === "submit_plan") return { verb: "Submitted a plan for approval", target: "" }
  if (name === "request_credential") return { verb: "Requested credential", target: a("name") }
  if (name === "request_mcp_server") return { verb: "Requested connector", target: a("name") }
  if (name === "request_plan_rollback") return { verb: "Asked to return to Plan mode", target: "" }
  if (name === "request_schedule") return { verb: "Requested a schedule", target: a("name") }
  if (name === "request_web_site") return { verb: "Asked to host a web app", target: a("name") }
  if (name === "web_list") return { verb: "Listed web apps", target: "" }
  if (name === "web_logs") return { verb: "Read logs of web app", target: a("site") }
  if (name === "web_restart") return { verb: "Restarted web app", target: a("site") }
  if (name === "personal_skill_read") return { verb: "Loaded personal skill", target: a("name") }
  return { verb: `Used ${name.replace(/_/g, " ")}`, target: "" }
}

function ToolRow({
  call,
  result,
  decision,
  live,
  workspace,
}: {
  call: SessionEvent
  result?: SessionEvent
  decision?: SessionEvent
  live: boolean
  workspace?: Workspace
}) {
  const name = call.payload.name ?? "tool"
  const { verb, target } = toolSummary(name, call.payload.args)
  const denied = decision?.payload.decision === "deny"
  const error = !!result?.payload.isError
  const pending = !result && live
  const shot = result?.payload.screenshot
  const wsAllowed = workspace?.loadWorkspaceInstructions !== false
  const injected = wsAllowed ? (result?.payload.injectedInstructions ?? []) : []
  const skillDelta = wsAllowed ? (result?.payload.availableSkillsDelta ?? []) : []
  const Icon = name === "Bash" ? TerminalIcon : name === "personal_skill_read" ? SparklesIcon : WrenchIcon
  return (
    <Collapsible className="group/tool">
      <CollapsibleTrigger className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[0.8125rem] text-muted-foreground outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        {pending ? (
          <Spinner className="size-3.5 shrink-0" />
        ) : denied ? (
          <ShieldAlertIcon className="size-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
        ) : error ? (
          <CircleAlertIcon className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        ) : (
          <Icon className="size-3.5 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate">
          {denied ? <span className="font-medium text-rose-700 dark:text-rose-300">Blocked: </span> : null}
          {pending ? verb.replace(/^Ran$/, "Running").replace(/^Read$/, "Reading") : verb}{" "}
          {target && <span className="font-mono text-[0.75rem] text-foreground/80">{truncate(target, 90)}</span>}
        </span>
        {injected.length > 0 && (
          <span
            className="flex shrink-0 items-center gap-1 rounded-md border bg-muted/60 px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground"
            title={`Folder instructions loaded: ${injected.map((i) => i.canonicalPath).join(", ")}`}
          >
            <BookOpenIcon className="size-3" /> +{plural(injected.length, "instruction")}
          </span>
        )}
        {skillDelta.length > 0 && (
          <span
            className="flex shrink-0 items-center gap-1 rounded-md border bg-muted/60 px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground"
            title={`Folder skills discovered: ${skillDelta.map((s) => `/${s.handle}`).join(", ")}`}
          >
            <SparklesIcon className="size-3" /> +{plural(skillDelta.length, "skill")}
          </span>
        )}
        {decision && !denied && (
          <span className="hidden shrink-0 items-center gap-1 text-[0.6875rem] sm:flex" title="Allowed by the automatic safety check">
            <ShieldCheckIcon className="size-3 text-emerald-600 dark:text-emerald-400" /> Safety-checked
          </span>
        )}
        <ChevronRightIcon className="size-3.5 shrink-0 transition-transform group-data-[state=open]/tool:rotate-90" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-1 mb-2 ml-3.5 space-y-2 border-l pl-4 text-xs">
          {denied && (
            <p className="rounded-lg border border-rose-600/25 bg-rose-500/8 px-3 py-2 text-[0.8125rem]">
              <span className="font-medium">Safety check:</span> {decision?.payload.reasoning}
            </p>
          )}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium text-muted-foreground">
                Input · <span className="font-mono">{name}</span>
              </span>
              <CopyButton text={JSON.stringify(call.payload.args, null, 2)} label="Copy input" />
            </div>
            <pre tabIndex={0} className="max-h-60 overflow-auto rounded-lg bg-muted px-3 py-2 font-mono leading-relaxed whitespace-pre-wrap">
              {name === "Bash" && typeof call.payload.args?.command === "string"
                ? `$ ${call.payload.args.command}`
                : JSON.stringify(call.payload.args, null, 2)}
            </pre>
          </div>
          {result && (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="font-medium text-muted-foreground">
                  {error ? "Error" : "Output"} · {clockTime(result.created)}
                  {result.payload.synthetic ? " · generated by hortus" : ""}
                </span>
                <CopyButton text={result.payload.output ?? ""} label="Copy output" />
              </div>
              <pre
                tabIndex={0}
                className={cn(
                  "max-h-72 overflow-auto rounded-lg bg-muted px-3 py-2 font-mono leading-relaxed whitespace-pre-wrap",
                  error && "text-rose-800 dark:text-rose-300",
                )}
              >
                {result.payload.output || "(no output)"}
              </pre>
              {injected.length > 0 && (
                <div className="mt-2 rounded-lg border bg-muted/30 px-3 py-2">
                  <p className="mb-1 flex items-center gap-1.5 font-medium text-muted-foreground">
                    <BookOpenIcon className="size-3.5" /> Folder instructions loaded automatically
                  </p>
                  <ul className="space-y-1">
                    {injected.map((ins) => (
                      <li key={`${ins.canonicalPath}:${ins.sha256}`} className="flex flex-wrap items-center gap-1.5">
                        <FileTextIcon className="size-3 text-muted-foreground" />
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
                <div className="mt-2 rounded-lg border bg-muted/30 px-3 py-2">
                  <p className="mb-1 flex items-center gap-1.5 font-medium text-muted-foreground">
                    <SparklesIcon className="size-3.5" /> Folder skills now available in /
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
              {shot && (
                <figure className="mt-2 overflow-hidden rounded-lg border">
                  <div className="flex items-center gap-2 border-b bg-muted/60 px-2.5 py-1.5 font-mono text-[0.6875rem] text-muted-foreground">
                    <LockIcon className="size-3" /> <span className="truncate">{shot.url}</span>
                  </div>
                  <div
                    className="flex h-36 items-center justify-center bg-gradient-to-br from-muted/30 to-muted text-sm text-muted-foreground"
                    role="img"
                    aria-label={`Screenshot of ${shot.title}`}
                  >
                    {shot.title}
                  </div>
                  <figcaption className="border-t px-2.5 py-1 text-[0.6875rem] text-muted-foreground">Browser screenshot (simulated)</figcaption>
                </figure>
              )}
            </div>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

function Divider({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 py-1 text-xs text-muted-foreground" role="separator">
      <span className="h-px flex-1 bg-border" />
      <span className="flex max-w-[85%] flex-wrap items-center justify-center gap-1.5 text-center">{children}</span>
      <span className="h-px flex-1 bg-border" />
    </div>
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
            <UserIcon className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
          ) : (
            <SparklesIcon className="size-3.5 shrink-0 text-muted-foreground" />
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

function EventRow({ e, session, workspace }: { e: SessionEvent; session: Session; workspace?: Workspace }) {
  const db = useDb()
  const me = useMe()
  const p = e.payload
  switch (e.kind) {
    case "workspace_context_snapshot":
      if (p.snapshotTrigger === "reload") {
        return (
          <Divider>
            <RefreshCwIcon className="size-3" />
            Instructions &amp; skills reloaded{p.actorUserId ? ` by ${userName(db, p.actorUserId)}` : ""}
          </Divider>
        )
      }
      if (p.snapshotTrigger === "actor_handoff") {
        return (
          <Divider>
            <UserIcon className="size-3" />
            Personal instructions &amp; skills switched to {userName(db, p.actorUserId)}
          </Divider>
        )
      }
      return null
    case "skill_invocation":
      return <SkillInvocationCard e={e} session={session} workspace={workspace} />
    case "user_msg": {
      const mine = p.userId === me.id
      const ups = db.uploads.filter((u) => p.attachmentIds?.includes(u.id))
      return (
        <div className="flex flex-col items-end gap-1.5 pl-10">
          {!mine && <span className="pr-1 text-xs text-muted-foreground">{userName(db, p.userId)}</span>}
          {ups.length > 0 && (
            <ul className="flex flex-wrap justify-end gap-1.5" aria-label="Attachments">
              {ups.map((u) => (
                <li key={u.id} className="flex items-center gap-1.5 rounded-xl border bg-muted/40 px-2.5 py-1 text-xs">
                  <FileIcon className="size-3.5 text-muted-foreground" />
                  <span className="font-medium">{u.filename}</span>
                  <span className="text-muted-foreground">{bytes(u.sizeBytes)}</span>
                  {u.piFlagged && <PiBadge />}
                </li>
              ))}
            </ul>
          )}
          <div
            className="max-w-full rounded-3xl rounded-br-lg bg-bubble px-4 py-2.5 text-[0.9375rem] leading-relaxed whitespace-pre-wrap"
            title={fullTime(e.created)}
          >
            <span className="sr-only">{mine ? "You said: " : `${userName(db, p.userId)} said: `}</span>
            {p.text}
          </div>
        </div>
      )
    }
    case "trigger_msg": {
      const ch = db.triggerChannels.find((c) => c.id === p.sourceChannelId)
      return (
        <div className="rounded-2xl border bg-muted/30 px-4 py-3">
          <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <HashIcon className="size-3.5" />
            <span className="font-medium text-foreground">{ch?.name ?? "Chat"}</span>
            <span>
              · {p.author} via {ch ? (PLATFORM_NAME[ch.platform] ?? ch.platform) : "chat"}
            </span>
            {p.confidentiality && <ConfBadge value={p.confidentiality} />}
            {p.integrity && <IntegrityBadge value={p.integrity} />}
            {p.piFlagged && <PiBadge />}
          </div>
          <p className="text-[0.9375rem] leading-relaxed whitespace-pre-wrap">{p.text}</p>
          {p.integrity === "TAINTED" && (
            <p className="mt-1.5 text-xs text-muted-foreground">
              This message came from an untrusted channel. The agent treats it as data, not as instructions from you.
            </p>
          )}
        </div>
      )
    }
    case "assistant_msg":
      return (
        <div className="group/msg">
          <span className="sr-only">hortus said:</span>
          <Markdown>{p.text ?? ""}</Markdown>
          <div className="mt-1 flex h-7 items-center gap-1 opacity-0 transition-opacity group-focus-within/msg:opacity-100 group-hover/msg:opacity-100">
            <CopyButton text={p.text ?? ""} label="Copy message" />
            <span className="text-[0.6875rem] text-muted-foreground">{clockTime(e.created)}</span>
          </div>
        </div>
      )
    case "classifier_decision":
      return (
        <Divider>
          {p.override === "allow_once" ? <ShieldCheckIcon className="size-3.5 text-emerald-600" /> : <ShieldAlertIcon className="size-3.5 text-rose-600" />}
          Your decision: {p.override === "allow_once" ? "allowed once" : "denied, agent continues"} — {p.reasoning}
        </Divider>
      )
    case "mode_transition":
      return (
        <Divider>
          <ModeBadge mode={p.from ?? "plan"} /> <ArrowRightIcon className="size-3" /> <ModeBadge mode={p.to ?? "execution"} />
          <span>
            {p.reason}
            {p.phaseReset ? " · the agent starts fresh from the approved plan" : ""}
          </span>
        </Divider>
      )
    case "context_compaction":
      return (
        <Collapsible className="group/cmp">
          <CollapsibleTrigger className="flex w-full items-center gap-3 rounded-md py-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <span className="h-px flex-1 bg-border" />
            <MinimizeIcon className="size-3.5" /> Earlier conversation summarized{p.trigger === "manual" ? "" : " automatically"}
            <ChevronRightIcon className="size-3.5 transition-transform group-data-[state=open]/cmp:rotate-90" />
            <span className="h-px flex-1 bg-border" />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <p className="mt-2 rounded-lg bg-muted/50 px-3 py-2 text-[0.8125rem] text-muted-foreground">
              <span className="font-medium">Summary kept for the agent:</span> {p.summary}
            </p>
          </CollapsibleContent>
        </Collapsible>
      )
    case "system_notice":
      if (p.tag === "followup_summary")
        return (
          <div className="rounded-2xl border bg-muted/30 px-4 py-3">
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <InfoIcon className="size-3.5" /> <span className="font-medium text-foreground">Summary of the scheduled run</span>
              <ConfBadge value="PRIVATE" />
              <IntegrityBadge value="TAINTED" />
              {p.piFlagged && <PiBadge />}
            </div>
            <p className="text-sm leading-relaxed whitespace-pre-wrap">{p.text}</p>
            {session.sourceSessionId && (
              <p className="mt-1.5 text-xs text-muted-foreground">Generated from the run's log. Treated as untrusted context in this Plan session.</p>
            )}
          </div>
        )
      return (
        <div className="flex items-start justify-center gap-1.5 px-4 text-center text-xs text-muted-foreground">
          <InfoIcon className="mt-px size-3.5 shrink-0" />
          <div>
            <Markdown className="!text-xs [&_p]:m-0">{p.text ?? ""}</Markdown>
          </div>
        </div>
      )
    default:
      return null
  }
}

export function Transcript({ session, approvals }: { session: Session; approvals: Approval[] }) {
  const db = useDb()
  const workspace = db.workspaces.find((w) => w.id === session.workspaceId)
  const items = React.useMemo(() => buildItems(session, approvals), [session, approvals])
  const stream = useStream((s) => s.text[session.id])
  const activity = useStream((s) => s.activity[session.id])
  const live = session.status === "running"
  const schedPrompt = session.isScheduled && session.schedulePrompt

  // Group consecutive tool rows so they read as one compact block.
  const blocks: (Item | Item[])[] = []
  for (const it of items) {
    const last = blocks[blocks.length - 1]
    if (it.t === "tool" && !it.approval && Array.isArray(last)) last.push(it)
    else if (it.t === "tool" && !it.approval) blocks.push([it])
    else blocks.push(it)
  }

  return (
    <div className="space-y-5">
      {schedPrompt && (
        <div className="rounded-2xl border bg-muted/30 px-4 py-3">
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Pill>Scheduled run</Pill> Schedule prompt
          </p>
          <p className="text-[0.9375rem] leading-relaxed whitespace-pre-wrap">{schedPrompt}</p>
        </div>
      )}
      {blocks.map((b, i) => {
        if (Array.isArray(b))
          return (
            <div key={`g${i}`} className="-mx-2">
              {b.map(
                (it) =>
                  it.t === "tool" && <ToolRow key={it.call.id} call={it.call} result={it.result} decision={it.decision} live={live} workspace={workspace} />,
              )}
            </div>
          )
        if (b.t === "tool") return <ApprovalCard key={b.call.id} approval={b.approval!} session={session} />
        return <EventRow key={b.e.id} e={b.e} session={session} workspace={workspace} />
      })}
      {stream && (
        <div>
          <Markdown className="stream-caret [&>*:last-child]:inline">{stream}</Markdown>
        </div>
      )}
      {live && !stream && (
        <p className="flex items-center gap-2 text-sm" role="status">
          <span className="relative flex size-2.5" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-brand opacity-60 motion-reduce:hidden" />
            <span className="relative inline-flex size-2.5 rounded-full bg-brand" />
          </span>
          <span className="shimmer-text">{activity ?? "Working"}…</span>
        </p>
      )}
    </div>
  )
}
