import { CpuIcon, DatabaseIcon, HashIcon, KeyRoundIcon, PlugIcon, ShieldCheckIcon, Trash2Icon, UserIcon } from "lucide-react"
import * as React from "react"
import { Link, useNavigate } from "react-router"

import { ChannelsManager } from "@/components/channels"
import { CidrEditor } from "@/components/editors"
import { CredentialsManager, McpManager } from "@/components/resources"
import {
  Callout,
  CommitInput,
  ConfBadge,
  DOF_KIND_LABEL,
  EmptyState,
  IntegrityBadge,
  Mono,
  PageHeader,
  Pill,
  PLATFORM_NAME,
  Row,
  Rows,
  ScopeBadge,
  Section,
  toastResult,
} from "@/components/shared"
import { WorkspaceInstructionsSettings } from "@/components/skills"
import { SshHomesList, SshSandboxesList } from "@/components/ssh"
import { Button } from "@/components/ui/button"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { WebSandboxPanel, WebSitesList } from "@/components/web"
import { defaultModelPreset, resourceUsage, setResourceEnabled, setWorkspaceModelPreset, updateWorkspace, workspaceModelPreset } from "@/lib/actions"
import { fullTime, plural, relTime, resetTime, usd } from "@/lib/format"
import { effectiveModelPrice, LLM_ROLE_DESCRIPTIONS, LLM_ROLE_LABELS, LLM_ROLES, modelDisplayName } from "@/lib/llm"
import { blpOk, dailyUsage, isMember, isSysAdmin, isWorkspaceAdmin, ownerLabel, scopeOk, userById, whyIneligible, workspaceMembers } from "@/lib/perms"
import { liveSshSandboxes, sshEndpoint } from "@/lib/ssh"
import { confirm, useDb, useMe } from "@/lib/store"
import type { ModelConfig, ModelPreset, Scope, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"
import { webHostingOn } from "@/lib/web"
import { DiskMeter } from "@/pages/files"
import { SchedulesList } from "@/pages/schedules"
import { confirmDeleteWorkspace } from "./account"

const ADMIN_ONLY = "Only Workspace Admins can change this."
const SYS_ONLY = "Set by a System Admin."

function ReadOnlyNote({ admin, note }: { admin: boolean; note?: string }) {
  if (admin) return null
  return (
    <div className="mb-5">
      <Callout>{note ?? "You can view these settings. Only a Workspace Admin can change them."}</Callout>
    </div>
  )
}

function General({ w, admin }: { w: Workspace; admin: boolean }) {
  const db = useDb()
  return (
    <>
      <PageHeader title="General" description={`Settings for the workspace “${w.name}”.`} />
      <ReadOnlyNote admin={admin} />
      {w.configInvalid && (
        <div className="mb-5">
          <Callout
            tone="amber"
            title="This workspace needs setup"
            action={
              <Button asChild size="sm" variant="outline">
                <Link to={`/settings/workspace/${w.id}/resources`}>Review</Link>
              </Button>
            }
          >
            Something it relies on is no longer allowed, so sessions and scheduled runs are blocked.
          </Callout>
        </div>
      )}
      <Section>
        <Rows>
          <Row label="Name" htmlFor="ws-name" description={admin ? "Shown in the sidebar and in notifications." : ADMIN_ONLY}>
            <CommitInput id="ws-name" value={w.name} disabled={!admin} onCommit={(v) => updateWorkspace(w.id, { name: v })} />
          </Row>
          <Row
            label="Owner"
            description={
              w.ownerKind === "group"
                ? "Everyone in this group is a member. Group admins are Workspace Admins."
                : "A personal workspace. Only its owner can use it."
            }
          >
            <Pill icon={w.ownerKind === "group" ? undefined : <UserIcon />}>
              {w.ownerKind === "group" ? `Group · ${ownerLabel(db, w)}` : ownerLabel(db, w)}
            </Pill>
          </Row>
          <Row label="Workspace ID" description="Used by the CLI and API.">
            <Mono>{w.id}</Mono>
          </Row>
          <Row label="Created">
            <span className="text-sm text-muted-foreground" title={fullTime(w.created)}>
              {relTime(w.created)}
            </span>
          </Row>
        </Rows>
      </Section>
    </>
  )
}

const FOLLOW_DEFAULT = "__default"

const modelLine = (m: ModelConfig) => `${m.provider} / ${m.model}${m.reasoning === false ? " · Reasoning off" : m.effort ? ` · Reasoning: ${m.effort}` : ""}`

function presetSummary(p: ModelPreset) {
  const agent = p.models.agent
  const price = effectiveModelPrice(agent)
  return `Agent: ${modelDisplayName(agent.model)}${price ? ` · $${price.input} / $${price.output} per 1M tokens` : ""}`
}

function Models({ w, admin, sys }: { w: Workspace; admin: boolean; sys: boolean }) {
  const db = useDb()
  const canEdit = admin || sys
  const presets = db.config.model_presets
  const def = defaultModelPreset(db)
  const active = workspaceModelPreset(db, w)
  const value = w.modelPresetId ?? FOLLOW_DEFAULT
  const restricted = (id: string | null) => {
    const p = presets.find((x) => x.id === id)
    return !!p && p.sysAdminOnly
  }
  const options: { value: string; label: string; description: string; summary: string; locked: boolean }[] = [
    {
      value: FOLLOW_DEFAULT,
      label: `Use the default (currently “${def.name}”)`,
      description: "Switches automatically if a System Admin changes the default.",
      summary: presetSummary(def),
      locked: false,
    },
    ...presets.map((p) => ({
      value: p.id,
      label: p.name,
      description: p.description,
      summary: presetSummary(p),
      locked: restricted(p.id) && !sys && w.modelPresetId !== p.id,
    })),
  ]
  const choose = async (v: string) => {
    const nextId = v === FOLLOW_DEFAULT ? null : v
    const current = presets.find((p) => p.id === w.modelPresetId)
    if (!sys && current && restricted(current.id) && nextId !== current.id) {
      const ok = await confirm({
        title: `Switch away from “${current.name}”?`,
        description: `Only a System Admin can choose “${current.name}”, so you won't be able to switch back yourself. The change applies to new requests, including in sessions already running.`,
        confirmText: "Switch preset",
      })
      if (!ok) return
    }
    const name = nextId ? (presets.find((p) => p.id === nextId)?.name ?? "") : def.name
    toastResult(setWorkspaceModelPreset(w.id, nextId, sys), nextId ? `This workspace now uses “${name}”` : `This workspace now follows the default (“${name}”)`)
  }
  return (
    <>
      <PageHeader title="AI models" description="Choose which set of AI models this workspace's sessions and scheduled runs use." />
      <ReadOnlyNote admin={canEdit} />
      <Section
        title="Model preset"
        description={
          sys ? (
            <>
              Presets are managed under{" "}
              <Link to="/settings/admin/providers" className="underline underline-offset-2">
                AI &amp; models
              </Link>
              . Changes apply to new requests, including in sessions already running.
            </>
          ) : (
            "System Admins manage the presets. Changes apply to new requests, including in sessions already running."
          )
        }
      >
        <RadioGroup value={value} disabled={!canEdit} onValueChange={(v) => void choose(v)} className="grid gap-2" aria-label="Model preset">
          {options.map((o) => {
            const off = !canEdit || o.locked
            return (
              <label
                key={o.value}
                htmlFor={`mp-${o.value}`}
                className={cn(
                  "flex cursor-pointer items-start gap-2.5 rounded-xl border bg-card p-3.5 text-sm has-data-[state=checked]:border-foreground/40",
                  off && "cursor-not-allowed opacity-70",
                )}
              >
                <RadioGroupItem id={`mp-${o.value}`} value={o.value} disabled={o.locked} aria-describedby={`mp-${o.value}-desc`} className="mt-0.5" />
                <span className="min-w-0">
                  <span className="font-medium">{o.label}</span>
                  <span id={`mp-${o.value}-desc`} className="block">
                    {o.description && <span className="block text-[0.8125rem] text-muted-foreground">{o.description}</span>}
                    <span className="mt-0.5 block text-xs text-muted-foreground">{o.summary}</span>
                    {o.locked && (
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {o.value === def.id
                          ? "Only a System Admin can pin this preset. You can still use it through “Use the default”."
                          : "Only a System Admin can choose this preset."}
                      </span>
                    )}
                  </span>
                </span>
              </label>
            )
          })}
        </RadioGroup>
      </Section>
      <Section title="Models in use" description={`From the “${active.name}” preset${w.modelPresetId ? "" : " (the default)"}.`}>
        <Rows>
          {LLM_ROLES.map((role) => (
            <Row key={role} label={LLM_ROLE_LABELS[role]} description={LLM_ROLE_DESCRIPTIONS[role]}>
              <span className="flex items-center gap-1.5 font-mono text-xs break-all text-muted-foreground">
                <CpuIcon className="size-3.5 shrink-0" />
                {modelLine(active.models[role])}
              </span>
            </Row>
          ))}
        </Rows>
      </Section>
    </>
  )
}

function ToggleList({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y rounded-xl border bg-card">{children}</ul>
}

function ToggleRow({
  icon,
  name,
  badges,
  description,
  meta,
  checked,
  disabled,
  why,
  onChange,
}: {
  icon: React.ReactNode
  name: string
  badges?: React.ReactNode
  description?: string
  meta?: React.ReactNode
  checked: boolean
  disabled?: boolean
  why?: string | null
  onChange: (v: boolean) => void
}) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-sm font-medium">{name}</span>
          {badges}
        </div>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        {meta && <p className="mt-0.5 text-xs text-muted-foreground">{meta}</p>}
        {why && (
          <p className={cn("mt-1 text-xs", checked ? "font-medium text-amber-800 dark:text-amber-300" : "text-muted-foreground")}>
            {checked ? `Needs setup: ${why}. Turn it off to fix the workspace.` : `Can't be enabled: ${why}.`}
          </p>
        )}
      </div>
      <Switch className="mt-1" checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={`Use ${name} on this workspace`} />
    </li>
  )
}

function Resources({ w, admin }: { w: Workspace; admin: boolean }) {
  const db = useDb()
  const me = useMe()
  const dofs = db.dofs.filter((d) => d.kind !== "workspace_logs")
  const creds = db.credentials.filter((c) => scopeOk(w, c.scope) || w.enabledCredentialIds.includes(c.id))
  const mcp = db.mcpServers.filter((m) => scopeOk(w, m.scope) || w.enabledMcpServerIds.includes(m.id))
  const triggers = db.triggerChannels.filter((t) => t.workspaceId === w.id)
  const toggle = (kind: "dof" | "credential" | "mcp_server", id: string, name: string) => async (v: boolean) => {
    if (v || kind === "dof") return void toastResult(setResourceEnabled(w.id, kind, id, v), `${name} turned ${v ? "on" : "off"}`)
    const { sessions, schedules, webSites } = resourceUsage(db, w.id, kind, id)
    if (sessions.length || schedules.length || webSites.length) {
      const ok = await confirm({
        title: `Turn off ${name}?`,
        description: (
          <>
            <p>It is in use on this workspace. Turning it off takes effect immediately:</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {sessions.length > 0 && (
                <li>
                  {plural(sessions.length, "session")} will be stopped:{" "}
                  {sessions
                    .slice(0, 3)
                    .map((s) => `“${s.title}”`)
                    .join(", ")}
                  {sessions.length > 3 ? ` and ${sessions.length - 3} more` : ""}.
                </li>
              )}
              {schedules.length > 0 && (
                <li>
                  {plural(schedules.length, "schedule")} will stop running until edited: {schedules.map((x) => `“${x.name}”`).join(", ")}.
                </li>
              )}
              {webSites.length > 0 && (
                <li>
                  {plural(webSites.length, "web app")} will be turned off: {webSites.map((x) => `“${x.name}”`).join(", ")}. Other web apps in this workspace
                  restart.
                </li>
              )}
            </ul>
          </>
        ),
        confirmText: sessions.length ? "Turn off and stop sessions" : "Turn off",
        destructive: true,
      })
      if (!ok) return
    }
    toastResult(
      setResourceEnabled(w.id, kind, id, false),
      sessions.length ? `${name} turned off. ${plural(sessions.length, "session")} stopped.` : `${name} turned off`,
    )
  }
  return (
    <>
      <PageHeader
        title="Data & access"
        description="Choose which data sources, credentials and connectors sessions in this workspace may use. Only items every member is allowed to see can be enabled."
      />
      <ReadOnlyNote admin={admin} />
      {w.configInvalid && (
        <div className="mb-6">
          <Callout tone="amber" title="Needs setup — sessions and scheduled runs are blocked until this is fixed">
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {(w.configInvalidReason ?? "").split("\n").map((r) => (
                <li key={r}>{r.replace(/`/g, "")}</li>
              ))}
            </ul>
            <p className="mt-2">
              {admin
                ? "Turn off the items marked “Needs setup” below, or ask a System Admin to fix their access lists. Chat triggers can only be changed by a System Admin."
                : "Ask a Workspace Admin to resolve this."}
            </p>
          </Callout>
        </div>
      )}

      <Section title="Data sources" description="Read-only knowledge the agent can search in Plan mode (Slack, GitHub, pushed documents).">
        <ToggleList>
          <li className="flex items-start gap-3 px-4 py-3">
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <DatabaseIcon className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-medium">Workspace logs</span>
                <ConfBadge value="PRIVATE" />
                <IntegrityBadge value="TAINTED" />
              </div>
              <p className="mt-0.5 text-sm text-muted-foreground">Summaries of past sessions in this workspace. Built in and always available in Plan mode.</p>
            </div>
            <Pill>Always on</Pill>
          </li>
          {dofs.map((d) => {
            const on = w.enabledDofIds.includes(d.id)
            const eligible = blpOk(db, w, d)
            return (
              <ToggleRow
                key={d.id}
                icon={<DatabaseIcon />}
                name={d.name}
                badges={
                  <>
                    <Pill>{DOF_KIND_LABEL[d.kind] ?? d.kind}</Pill>
                    <ConfBadge value={d.confidentiality} />
                    <IntegrityBadge value={d.integrity} />
                  </>
                }
                meta={`${d.docCount.toLocaleString()} documents · ${d.lastSync ? `synced ${relTime(d.lastSync)}` : "never synced"}`}
                checked={on}
                disabled={!admin || (!on && !eligible)}
                why={eligible ? null : "not every workspace member is on its access list"}
                onChange={toggle("dof", d.id, d.name)}
              />
            )
          })}
        </ToggleList>
      </Section>

      <Section
        title="Credentials"
        description="Enabled credentials can be requested by the agent or added by you. A session never gets one without a person approving it."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to={w.ownerKind === "group" ? `/settings/workspace/${w.id}/shared` : "/settings/credentials"}>Manage credentials</Link>
          </Button>
        }
      >
        {creds.length === 0 ? (
          <EmptyState
            icon={<KeyRoundIcon />}
            title="No credentials available"
            description={
              w.ownerKind === "group"
                ? "Create a shared credential for this group, or ask a System Admin for a global one."
                : "Create a personal credential first."
            }
          />
        ) : (
          <ToggleList>
            {creds.map((c) => {
              const on = w.enabledCredentialIds.includes(c.id)
              const why = whyIneligible(db, w, c)
              return (
                <ToggleRow
                  key={c.id}
                  icon={<KeyRoundIcon />}
                  name={c.name}
                  badges={
                    <>
                      <Pill>{c.kind === "env" ? "API keys" : "Browser login"}</Pill>
                      <ScopeBadge scope={c.scope} />
                    </>
                  }
                  description={c.description}
                  meta={c.kind === "env" ? c.env.map((e) => e.key).join(", ") : c.targetDomains.join(", ")}
                  checked={on}
                  disabled={!admin || (!on && !!why)}
                  why={why ? why.charAt(0).toLowerCase() + why.slice(1) : null}
                  onChange={toggle("credential", c.id, c.name)}
                />
              )
            })}
          </ToggleList>
        )}
      </Section>

      <Section
        title="Connectors"
        description="Extra tools from other services. Their secrets never reach the agent."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to={w.ownerKind === "group" ? `/settings/workspace/${w.id}/shared` : "/settings/mcp"}>Manage connectors</Link>
          </Button>
        }
      >
        {mcp.length === 0 ? (
          <EmptyState icon={<PlugIcon />} title="No connectors available" />
        ) : (
          <ToggleList>
            {mcp.map((m) => {
              const on = w.enabledMcpServerIds.includes(m.id)
              const why = whyIneligible(db, w, m)
              return (
                <ToggleRow
                  key={m.id}
                  icon={<PlugIcon />}
                  name={m.name}
                  badges={
                    <>
                      <ScopeBadge scope={m.scope} />
                      <IntegrityBadge value={m.integrity} />
                    </>
                  }
                  description={m.description}
                  meta={<span className="font-mono">{m.url}</span>}
                  checked={on}
                  disabled={!admin || (!on && !!why)}
                  why={why ? why.charAt(0).toLowerCase() + why.slice(1) : null}
                  onChange={toggle("mcp_server", m.id, m.name)}
                />
              )
            })}
          </ToggleList>
        )}
      </Section>

      <Section
        title="Chat triggers"
        description="Chat channels where people can start a session in this workspace by messaging hortus. Only a System Admin can link or unlink them."
      >
        {triggers.length === 0 ? (
          <EmptyState
            icon={<HashIcon />}
            title="No chat channels linked"
            description={isSysAdmin(me) ? undefined : "Ask a System Admin to link a Slack, Discord or GitHub channel."}
            action={
              isSysAdmin(me) ? (
                <Button asChild variant="outline" size="sm">
                  <Link to="/settings/admin/triggers">Open Chat triggers</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {triggers.map((t) => {
              const okd = blpOk(db, w, t)
              return (
                <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                  <HashIcon className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium">{t.name}</span>
                      <Pill>{PLATFORM_NAME[t.platform] ?? t.platform}</Pill>
                      <ConfBadge value={t.confidentiality} />
                      <IntegrityBadge value={t.integrity} />
                      {!okd && <Pill tone="amber">Needs setup</Pill>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Starts on: {t.triggerMode === "mention" ? "@mention" : t.triggerMode === "dm" ? "direct message" : "every message"}
                      {!okd && " · not every workspace member may read this channel; a System Admin must rebind it"}
                    </p>
                  </div>
                  {isSysAdmin(me) && (
                    <Button asChild variant="outline" size="sm">
                      <Link to="/settings/admin/triggers">Manage</Link>
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Section>
    </>
  )
}

function Shared({ w, admin }: { w: Workspace; admin: boolean }) {
  const db = useDb()
  if (w.ownerKind !== "group")
    return (
      <>
        <PageHeader title="Team credentials & connectors" />
        <Callout>
          Personal workspaces use your own credentials. Manage them in{" "}
          <Link className="underline underline-offset-2" to="/settings/credentials">
            Settings → Credentials
          </Link>
          .
        </Callout>
      </>
    )
  const scope: Scope = `group:${w.ownerId}`
  return (
    <>
      <PageHeader
        title="Team credentials & connectors"
        description={`Credentials and connectors owned by the group “${ownerLabel(db, w)}”. They can be enabled on any workspace this group owns, and are always private to the group.`}
      />
      <ReadOnlyNote admin={admin} />
      <CredentialsManager
        filter={(c) => c.scope === scope}
        defaultScope={scope}
        title="Group credentials"
        description="After creating one, enable it under Data & access."
      />
      <McpManager
        filter={(m) => m.scope === scope}
        defaultScope={scope}
        title="Group connectors"
        description="After adding one, enable it under Data & access."
      />
    </>
  )
}

function Safety({ w, admin }: { w: Workspace; admin: boolean }) {
  const db = useDb()
  const netOn = w.egressAllowCidrs.length > 0 || db.config.network.egress_allow_cidrs.length > 0
  const alwaysOn = netOn || w.alwaysEnableGateC
  return (
    <>
      <PageHeader title="Safety & approvals" description="Control who can approve the agent's requests and when its actions get an automatic safety check." />
      <ReadOnlyNote admin={admin} />
      <Section
        title="Who can approve"
        description="Applies to plans, access requests, going back to Plan and safety pauses. Schedules always need a Workspace Admin."
      >
        <RadioGroup
          value={w.approvalPolicy}
          disabled={!admin}
          onValueChange={(v) => toastResult(updateWorkspace(w.id, { approvalPolicy: v as Workspace["approvalPolicy"] }), "Approval policy updated")}
          className="grid gap-2"
          aria-label="Approval policy"
        >
          {(
            [
              [
                "actor_or_admin",
                "The person driving the session, or a Workspace Admin",
                "Recommended. The member who last sent a message decides, with admins as backup.",
              ],
              ["any_member", "Any workspace member", "Faster for small teams that trust each other equally."],
            ] as const
          ).map(([v, label, desc]) => (
            <label
              key={v}
              htmlFor={`ap-${v}`}
              className={cn(
                "flex cursor-pointer items-start gap-2.5 rounded-xl border bg-card p-3.5 text-sm has-data-[state=checked]:border-foreground/40",
                !admin && "cursor-not-allowed opacity-70",
              )}
            >
              <RadioGroupItem id={`ap-${v}`} value={v} className="mt-0.5" />
              <span>
                <span className="font-medium">{label}</span>
                <span className="block text-[0.8125rem] text-muted-foreground">{desc}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </Section>
      <Section
        title="Automatic safety checks"
        description="In Execution mode, a second AI model checks risky actions (commands, browsing, connector and web requests) before they run. This turns on automatically whenever a session has credentials, connectors, private data or internal network access."
      >
        <Rows>
          <Row
            label="Always check Execution sessions"
            htmlFor="gate-c"
            description="Keep safety checks on even when a session has nothing sensitive. Each action takes slightly longer."
          >
            <Switch
              id="gate-c"
              checked={w.alwaysEnableGateC}
              disabled={!admin}
              onCheckedChange={(v) =>
                toastResult(
                  updateWorkspace(w.id, { alwaysEnableGateC: v }),
                  v ? "Safety checks now run on every Execution session" : "Safety checks now run only when needed",
                )
              }
            />
          </Row>
          <Row
            label="Current behaviour"
            description={
              alwaysOn
                ? netOn && !w.alwaysEnableGateC
                  ? "Every Execution session is reviewed, because this workspace can reach internal network ranges."
                  : "Every Execution session in this workspace is reviewed."
                : "Sessions without credentials, connectors or private data run without safety checks (shown as “Safety checks off”)."
            }
          >
            <Pill tone={alwaysOn ? "emerald" : "neutral"} icon={<ShieldCheckIcon />}>
              {alwaysOn ? "Always on" : "On when needed"}
            </Pill>
          </Row>
        </Rows>
      </Section>
    </>
  )
}

function UsageBars({ bucket }: { bucket: string }) {
  const db = useDb()
  const rows = db.usageDaily
    .filter((u) => u.bucket === bucket)
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(-14)
  const max = Math.max(1, ...rows.map((r) => r.usd))
  if (!rows.length) return <p className="text-sm text-muted-foreground">No usage recorded yet.</p>
  return (
    <figure>
      <div className="flex h-24 items-end gap-1" role="img" aria-label={`Daily spend for the last ${rows.length} days. Highest: ${usd(max)}.`}>
        {rows.map((r) => (
          <div key={r.day} className="group relative flex h-full flex-1 items-end" title={`${r.day}: ${usd(r.usd)}`}>
            <div className="w-full rounded-t bg-brand/70 group-hover:bg-brand" style={{ height: `${Math.max(3, (r.usd / max) * 100)}%` }} />
          </div>
        ))}
      </div>
      <figcaption className="mt-1.5 flex justify-between text-[0.6875rem] text-muted-foreground">
        <span>{rows[0].day}</span>
        <span>Spend per day, last {rows.length} days</span>
        <span>{rows[rows.length - 1].day}</span>
      </figcaption>
      <table className="sr-only">
        <caption>Daily spend</caption>
        <tbody>
          {rows.map((r) => (
            <tr key={r.day}>
              <th scope="row">{r.day}</th>
              <td>{usd(r.usd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}

function Budgets({ w, admin, sys }: { w: Workspace; admin: boolean; sys: boolean }) {
  const db = useDb()
  const today = dailyUsage(db, `workspace:${w.id}`)
  const pct = Math.min(100, (today / w.dailyUsd) * 100)
  const num = (v: string) => Number(v)
  return (
    <>
      <PageHeader title="Budgets & limits" description={`Spending caps for this workspace. Budgets reset every day at ${resetTime()}.`} />
      <ReadOnlyNote
        admin={admin}
        note={sys ? "As a System Admin you can change the daily ceiling here. The other settings belong to this workspace's admins." : undefined}
      />
      <Section title="Today">
        <div className="rounded-xl border bg-card p-4">
          <div className="mb-2 flex items-baseline justify-between text-sm">
            <span className="font-medium">
              {usd(today)} <span className="font-normal text-muted-foreground">of {usd(w.dailyUsd)} used today</span>
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">{Math.round(pct)}%</span>
          </div>
          <div
            className="mb-4 h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={Math.round(pct)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Daily budget used"
          >
            <div className={cn("h-full rounded-full", pct >= 100 ? "bg-rose-500" : pct >= 85 ? "bg-amber-500" : "bg-brand")} style={{ width: `${pct}%` }} />
          </div>
          <UsageBars bucket={`workspace:${w.id}`} />
        </div>
      </Section>
      <Section title="Per day">
        <Rows>
          <Row
            label="Daily budget"
            htmlFor="b-daily"
            description={`When it's used up, running turns pause until the reset. ${admin ? `Can be anything up to the ceiling of ${usd(w.maxDailyUsd)}.` : ADMIN_ONLY}`}
          >
            <CommitInput
              id="b-daily"
              type="number"
              prefix="$"
              suffix="/ day"
              value={w.dailyUsd}
              disabled={!admin}
              onCommit={(v) => updateWorkspace(w.id, { dailyUsd: num(v) })}
            />
          </Row>
          <Row
            label="Daily ceiling"
            htmlFor="b-max"
            description={sys ? "The most a Workspace Admin may set as the daily budget. Lowering it also lowers the budget." : SYS_ONLY}
          >
            <CommitInput
              id="b-max"
              type="number"
              prefix="$"
              suffix="/ day"
              value={w.maxDailyUsd}
              disabled={!sys}
              onCommit={(v) => updateWorkspace(w.id, { maxDailyUsd: num(v) })}
            />
          </Row>
        </Rows>
      </Section>
      <Section title="Defaults for new sessions" description="Each session can still be extended later, within the remaining daily budget.">
        <Rows>
          <Row
            label="Budget per session"
            htmlFor="b-sess"
            description={`Leave empty to use the system default (${usd(db.config.limits.default_session_usd)}). Can't exceed the daily budget.`}
          >
            <CommitInput
              id="b-sess"
              type="number"
              prefix="$"
              allowEmpty
              placeholder={String(db.config.limits.default_session_usd)}
              value={w.defaultSessionUsd}
              disabled={!admin}
              onCommit={(v) => updateWorkspace(w.id, { defaultSessionUsd: v === "" ? null : num(v) })}
            />
          </Row>
          <Row label="Max turns per session" htmlFor="b-turns" description={`Leave empty to use the system default (${db.config.limits.default_max_turns}).`}>
            <CommitInput
              id="b-turns"
              type="number"
              allowEmpty
              suffix="turns"
              placeholder={String(db.config.limits.default_max_turns)}
              value={w.defaultMaxTurns}
              disabled={!admin}
              onCommit={(v) => updateWorkspace(w.id, { defaultMaxTurns: v === "" ? null : Math.floor(num(v)) })}
            />
          </Row>
        </Rows>
      </Section>
    </>
  )
}

function Storage({ w, sys }: { w: Workspace; sys: boolean }) {
  const db = useDb()
  const me = useMe()
  return (
    <>
      <PageHeader title="Storage" description="Disk space used by this workspace's files, caches, uploads and members' SSH home folders." />
      <Section>
        <DiskMeter workspace={w} />
      </Section>
      <Section>
        <Rows>
          <Row
            label="Disk quota"
            htmlFor="st-quota"
            description={sys ? "Sessions stop with an out-of-space error when the workspace grows past this." : SYS_ONLY}
          >
            <CommitInput
              id="st-quota"
              type="number"
              suffix="MB"
              value={w.quotaMb}
              disabled={!sys}
              onCommit={(v) => updateWorkspace(w.id, { quotaMb: Math.floor(Number(v)) })}
            />
          </Row>
          <Row label="Files and uploads" description="Delete files, review changes and manage uploads to free up space.">
            {isMember(db, me, w) ? (
              <Button asChild variant="outline">
                <Link to={`/w/${w.id}/files`}>Open Files</Link>
              </Button>
            ) : (
              <span className="text-sm text-muted-foreground">Members only</span>
            )}
          </Row>
          <Row label="Largest upload" description="Per file, set system-wide.">
            <span className="text-sm text-muted-foreground">{db.config.workspaces.max_upload_mb} MB</span>
          </Row>
        </Rows>
      </Section>
    </>
  )
}

function SshAccess({ w, admin, sys }: { w: Workspace; admin: boolean; sys: boolean }) {
  const db = useDb()
  const me = useMe()
  const connected = liveSshSandboxes(db, (v) => v.workspaceId === w.id && v.connections > 0).length
  const noRanges = w.egressAllowCidrs.length === 0 && db.config.network.egress_allow_cidrs.length === 0
  const setEnabled = async (on: boolean) => {
    if (
      !on &&
      connected &&
      !(await confirm({
        title: "Turn off SSH for this workspace?",
        description: `${plural(connected, "person is", "people are")} connected right now. They are disconnected immediately and programs running in their SSH sandboxes are stopped. Home folders are kept.`,
        confirmText: "Turn off and disconnect",
        destructive: true,
      }))
    )
      return
    toastResult(updateWorkspace(w.id, { sshEnabled: on }), on ? "SSH turned on" : "SSH turned off")
  }
  return (
    <>
      <PageHeader
        title="SSH access"
        description="Members can open this workspace in their own terminal, code editor or file-transfer app. Each person gets a private sandbox with the workspace's files, but none of its credentials, connectors or data sources."
      />
      {!sshEndpoint(db) && (
        <div className="mb-5">
          <Callout tone="amber">SSH is turned off for the whole hortus server, so these settings have no effect until a System Admin turns it on.</Callout>
        </div>
      )}
      <Section>
        <Rows>
          <Row label="Allow SSH & SFTP" htmlFor="ssh-on" description={admin ? "Turning this off disconnects everyone immediately." : ADMIN_ONLY}>
            <Switch id="ssh-on" checked={w.sshEnabled} disabled={!admin} onCheckedChange={(v) => void setEnabled(v)} />
          </Row>
          <Row
            label="Reach internal networks over SSH"
            htmlFor="ssh-internal"
            description={`${sys ? "" : `${SYS_ONLY} `}When off, SSH sandboxes reach the public internet only. When on, they can also reach the internal ranges allowed under Network, such as a private Git server. Nothing typed over SSH gets automatic safety checks, so leave this off unless it's needed.${noRanges ? " No internal ranges are allowed under Network yet, so this has no effect for now." : ""}`}
          >
            <Switch
              id="ssh-internal"
              checked={w.sshAllowInternalEgress}
              disabled={!sys}
              onCheckedChange={(v) =>
                toastResult(
                  updateWorkspace(w.id, { sshAllowInternalEgress: v }),
                  v ? "SSH sandboxes can now reach internal networks" : "SSH sandboxes are limited to the public internet",
                )
              }
            />
          </Row>
        </Rows>
        {isMember(db, me, w) && (
          <Button asChild variant="link" size="sm" className="mt-1 px-0">
            <Link to={`/w/${w.id}/ssh`}>How to connect</Link>
          </Button>
        )}
      </Section>
      <Section
        title="SSH sandboxes"
        description={admin || sys ? "Everyone's running SSH sandboxes on this workspace." : "Your running SSH sandbox. Workspace Admins can see everyone's."}
      >
        <SshSandboxesList workspaceId={w.id} />
      </Section>
      <Section
        title="Home folders"
        description={`${admin || sys ? "Each member's" : "Your"} private home folder (~) on this workspace. It counts toward the disk quota. Resetting deletes it, for example to free up space or start over.`}
      >
        <SshHomesList w={w} />
      </Section>
    </>
  )
}

function WebApps({ w, sys }: { w: Workspace; sys: boolean }) {
  const db = useDb()
  const me = useMe()
  const hosting = webHostingOn(db)
  const noRanges = w.egressAllowCidrs.length === 0 && db.config.network.egress_allow_cidrs.length === 0
  return (
    <>
      <PageHeader
        title="Web apps"
        description="Web apps, APIs and dashboards this workspace hosts from its files. Workspace Admins add, change and turn off apps; any member can restart them and read their logs."
      />
      {!hosting && (
        <div className="mb-5">
          <Callout tone="amber">
            Web hosting is turned off for the whole hortus server. Existing apps aren't reachable, but you can still turn them off or delete them.
          </Callout>
        </div>
      )}
      <Section title="Apps">
        <WebSitesList w={w} />
        {isMember(db, me, w) && hosting && (
          <Button asChild variant="link" size="sm" className="mt-1 px-0">
            <Link to={`/w/${w.id}/apps`}>Open the Web apps page</Link>
          </Button>
        )}
      </Section>
      {hosting && (
        <Section>
          <WebSandboxPanel w={w} />
        </Section>
      )}
      <Section title="Network">
        <Rows>
          <Row
            label="Let web apps reach internal networks"
            htmlFor="web-internal"
            description={`${sys ? "" : `${SYS_ONLY} `}When off, apps reach the public internet only. When on, they can also reach the internal ranges allowed under Network, such as a company database. Apps get no automatic safety checks, so leave this off unless an app needs it.${noRanges ? " No internal ranges are allowed under Network yet, so this has no effect for now." : ""}`}
          >
            <Switch
              id="web-internal"
              checked={w.webAllowInternalEgress}
              disabled={!sys}
              onCheckedChange={(v) =>
                toastResult(
                  updateWorkspace(w.id, { webAllowInternalEgress: v }),
                  v ? "Web apps can now reach internal networks" : "Web apps are limited to the public internet",
                )
              }
            />
          </Row>
        </Rows>
      </Section>
    </>
  )
}

function Network({ w, sys }: { w: Workspace; sys: boolean }) {
  const db = useDb()
  const n = db.config.network
  return (
    <>
      <PageHeader
        title="Network"
        description="Execution sessions can reach the public internet. Private and internal address ranges are blocked unless a System Admin allows them here."
      />
      <Section
        title="Internal networks this workspace may reach"
        description={
          sys
            ? "Allow specific internal ranges (optionally limited to ports). Changes apply to running sessions immediately. While any range is listed, every Execution session here gets automatic safety checks."
            : `${SYS_ONLY} While any range is listed, every Execution session here gets automatic safety checks.`
        }
      >
        <div className="rounded-xl border bg-card p-4">
          {w.egressAllowCidrs.length === 0 && !sys ? (
            <p className="text-sm text-muted-foreground">No internal ranges are allowed. Only the public internet is reachable.</p>
          ) : (
            <CidrEditor
              value={w.egressAllowCidrs}
              disabled={!sys}
              onChange={(v) => toastResult(updateWorkspace(w.id, { egressAllowCidrs: v }), "Network rules updated")}
            />
          )}
        </div>
      </Section>
      <Section
        title="System-wide rules"
        description="These apply to every workspace and are managed in the Admin panel. Blocked ranges win over any allow rule, including this workspace's own."
      >
        <Rows>
          <Row label="Never reachable" description="Built in: the hortus server itself, link-local addresses and cloud metadata services.">
            <span className="text-xs text-muted-foreground">Can't be changed</span>
          </Row>
          <Row label="Blocked for everyone" description="Overrides every allow rule.">
            <span className="max-w-64 text-right font-mono text-xs text-muted-foreground">
              {n.egress_deny_cidrs.length
                ? `${n.egress_deny_cidrs.slice(0, 4).join(", ")}${n.egress_deny_cidrs.length > 4 ? ` +${n.egress_deny_cidrs.length - 4} more` : ""}`
                : "None"}
            </span>
          </Row>
          <Row label="Allowed for all workspaces">
            <span className="font-mono text-xs text-muted-foreground">
              {n.egress_allow_cidrs.length ? n.egress_allow_cidrs.map((c) => c.cidr).join(", ") : "None"}
            </span>
          </Row>
          <Row label="Internal domain names" description="Names that are looked up on your internal network.">
            <span className="font-mono text-xs text-muted-foreground">
              {n.internal_dns_zones.length ? n.internal_dns_zones.map((z) => z.zone).join(", ") : "None"}
            </span>
          </Row>
        </Rows>
        {sys && (
          <Button asChild variant="link" size="sm" className="mt-1 px-0">
            <Link to="/settings/admin/network">Edit system-wide network rules</Link>
          </Button>
        )}
      </Section>
    </>
  )
}

function Members({ w, sys }: { w: Workspace; sys: boolean }) {
  const db = useDb()
  const me = useMe()
  const members = workspaceMembers(db, w)
    .map((id) => userById(db, id))
    .filter((u): u is NonNullable<typeof u> => !!u)
  return (
    <>
      <PageHeader
        title="Members"
        description={
          w.ownerKind === "group"
            ? `Everyone in the group “${ownerLabel(db, w)}” can use this workspace. Membership is managed on the group by a System Admin.`
            : "Personal workspaces have exactly one member: their owner."
        }
      />
      <Section
        actions={
          sys && w.ownerKind === "group" ? (
            <Button asChild variant="outline">
              <Link to="/settings/admin/groups">Manage group</Link>
            </Button>
          ) : undefined
        }
      >
        <ul className="divide-y rounded-xl border bg-card">
          {members.map((u) => {
            const admin = isWorkspaceAdmin(db, u, w)
            return (
              <li key={u.id} className="flex items-center gap-3 px-4 py-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium uppercase">
                  {u.username.slice(0, 2)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {u.username} {u.id === me.id && <span className="font-normal text-muted-foreground">(you)</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {admin
                      ? "Can change settings, manage schedules and approve everything"
                      : w.approvalPolicy === "any_member"
                        ? "Can run sessions and approve requests"
                        : "Can run sessions and approve requests in sessions they drive"}
                  </p>
                </div>
                {u.disabled && <Pill tone="amber">Disabled</Pill>}
                <Pill tone={admin ? "sky" : "neutral"}>{admin ? "Workspace Admin" : "Member"}</Pill>
              </li>
            )
          })}
          {members.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">This group has no members.</li>}
        </ul>
        {w.ownerKind === "group" && !members.some((u) => isWorkspaceAdmin(db, u, w) && !u.disabled) && (
          <div className="mt-3">
            <Callout tone="amber" title="No active Workspace Admin">
              Scheduled runs are blocked and settings can't be changed until a System Admin makes someone a group admin.
            </Callout>
          </div>
        )}
      </Section>
    </>
  )
}

function Danger({ w, sys }: { w: Workspace; sys: boolean }) {
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const can = w.ownerKind === "user" ? w.ownerId === me.id || sys : sys
  return (
    <>
      <PageHeader title="Delete workspace" description="Permanently remove this workspace and everything in it." />
      <div className="rounded-xl border border-destructive/40 bg-card p-4">
        <p className="text-sm font-medium">Delete “{w.name}”</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Files, caches, uploads, session history, logs, schedules and settings are deleted. Active sessions are aborted. This cannot be undone.
        </p>
        {!can && (
          <p className="mt-2 text-[0.8125rem] text-muted-foreground">
            {w.ownerKind === "group" ? "Only a System Admin can delete a group workspace." : "Only the owner can delete a personal workspace."}
          </p>
        )}
        <Button
          variant="destructive"
          className="mt-3"
          disabled={!can}
          onClick={async () => {
            if (await confirmDeleteWorkspace(db, w)) navigate(sys && !isMember(db, me, w) ? "/settings/admin/workspaces" : "/")
          }}
        >
          <Trash2Icon /> Delete workspace
        </Button>
      </div>
    </>
  )
}

export function WorkspaceSection({ workspace: w, section }: { workspace: Workspace; section: string }) {
  const db = useDb()
  const me = useMe()
  const admin = isWorkspaceAdmin(db, me, w)
  const sys = isSysAdmin(me)
  const member = isMember(db, me, w)
  const outsider = !member && sys
  const body = (() => {
    switch (section) {
      case "general":
        return <General w={w} admin={admin} />
      case "instructions":
        return member ? (
          <WorkspaceInstructionsSettings w={w} admin={admin} />
        ) : (
          <>
            <PageHeader title="Instructions & skills" description="Workspace-wide guidance and automatic loading of instruction and skill files." />
            <Callout>Instructions and skills are visible to workspace members only.</Callout>
          </>
        )
      case "models":
        return <Models w={w} admin={admin} sys={sys} />
      case "resources":
        return <Resources w={w} admin={admin} />
      case "shared":
        return <Shared w={w} admin={admin || sys} />
      case "schedules":
        return (
          <>
            <PageHeader
              title="Schedules"
              description="Recurring unattended runs in this workspace. Only Workspace Admins can create, edit, delete or approve schedules."
            />
            {member ? <SchedulesList workspaceId={w.id} /> : <Callout>Schedules are visible to workspace members only.</Callout>}
          </>
        )
      case "safety":
        return <Safety w={w} admin={admin} />
      case "budgets":
        return <Budgets w={w} admin={admin} sys={sys} />
      case "notifications":
        return (
          <>
            <PageHeader
              title="Notifications"
              description="Send this workspace's events to a team webhook, for example an on-call pager or a chat channel. Members also get their own notifications in the inbox."
            />
            <ReadOnlyNote admin={admin} />
            <ChannelsManager
              ownerKind="workspace"
              ownerId={w.id}
              canEdit={admin}
              title="Workspace webhooks"
              description="New webhooks start with all events selected."
            />
          </>
        )
      case "storage":
        return <Storage w={w} sys={sys} />
      case "ssh":
        return <SshAccess w={w} admin={admin} sys={sys} />
      case "web":
        return <WebApps w={w} sys={sys} />
      case "network":
        return <Network w={w} sys={sys} />
      case "members":
        return <Members w={w} sys={sys} />
      case "danger":
        return <Danger w={w} sys={sys} />
      default:
        return null
    }
  })()
  return (
    <>
      {outsider && (
        <div className="mb-5">
          <Callout title="You're viewing this workspace as a System Admin">
            You aren't a member, so you can't see its sessions or files. You can set its AI model preset, quota, daily ceiling, network, SSH and web app rules,
            stop or restart its web sandbox, and delete it.
          </Callout>
        </div>
      )}
      {body}
    </>
  )
}
