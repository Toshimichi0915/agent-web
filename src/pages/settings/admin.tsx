import {
  BlocksIcon,
  CirclePauseIcon,
  CirclePlayIcon,
  CpuIcon,
  DatabaseIcon,
  GlobeIcon,
  HashIcon,
  KeyRoundIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCwIcon,
  SettingsIcon,
  SquareTerminalIcon,
  TicketIcon,
  Trash2Icon,
  UserIcon,
  UsersIcon,
} from "lucide-react"
import * as React from "react"
import { Link } from "react-router"
import { toast } from "sonner"

import { AclEditor, CidrEditor, ConfidentialityField, DnsZoneEditor, FieldBlock, StringListEditor, validateCidr } from "@/components/editors"
import { CredentialsManager, McpManager } from "@/components/resources"
import {
  Callout,
  CommitInput,
  ConfBadge,
  CopyButton,
  EmptyState,
  IntegrityBadge,
  Mono,
  PageHeader,
  Pill,
  Row,
  RowMenu,
  Rows,
  SecretInput,
  Section,
  toastResult,
} from "@/components/shared"
import { SshKeysList, SshSandboxesList } from "@/components/ssh"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { WebSandboxesList } from "@/components/web"
import {
  addGroupMember,
  createInvite,
  createWorkspace,
  defaultModelPreset,
  deleteDof,
  deleteGroup,
  deleteIntegration,
  deleteTriggerChannel,
  groupBlockers,
  integrationBlockers,
  removeGroupMember,
  resetUserPassword,
  revokeInvite,
  rotateDofToken,
  saveDof,
  saveGroup,
  saveIntegration,
  saveTriggerChannel,
  setExternalId,
  setGroupAdmin,
  setPaused,
  setUserDisabled,
  setUserRole,
  setWebHosting,
  syncDof,
  updateConfig,
  validateInstructionsConfig,
  workspaceModelPreset,
  type Result,
} from "@/lib/actions"
import { fullTime, mb, nowIso, relTime, resetTime, usd } from "@/lib/format"
import { modelDisplayName } from "@/lib/llm"
import { aclUsers, dailyUsage, groupName, ownerLabel, userName } from "@/lib/perms"
import { diskUsedMb, liveSshSandboxes, sshEndpoint } from "@/lib/ssh"
import { confirm, useDb, useMe } from "@/lib/store"
import type {
  Confidentiality,
  Dof,
  DofKind,
  Group,
  HortusConfig,
  ID,
  Integration,
  Integrity,
  Platform,
  Principal,
  Role,
  TriggerChannel,
  TriggerMode,
  User,
} from "@/lib/types"
import { cn } from "@/lib/utils"
import { liveWebSandboxes, SUBDOMAIN_RE, webHostingOn } from "@/lib/web"
import { confirmDeleteWorkspace } from "./account"
import { AiModels } from "./providers"

const listAnd = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`)
const DLG = "flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-xl"
const DLG_BODY = "min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4"
const okResult: Result = { ok: true, value: undefined }
const bad = (error: string): Result => ({ ok: false, error })

function Restart() {
  return <Pill title="The change is saved now and takes effect the next time the hortus server restarts.">Applies after restart</Pill>
}

function aclText(db: ReturnType<typeof useDb>, acl: Principal[]) {
  return acl.map((p) => (p.kind === "group" ? groupName(db, p.id) : userName(db, p.id))).join(", ")
}

/** One-time secret reveal (invite codes, reset passwords, push tokens). */
function RevealDialog({ data, onClose }: { data: { title: string; description: string; value: string; extra?: React.ReactNode } | null; onClose: () => void }) {
  return (
    <Dialog open={!!data} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{data?.title}</DialogTitle>
          <DialogDescription>{data?.description}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 rounded-lg border bg-muted/50 py-1.5 pr-1.5 pl-3">
          <code className="min-w-0 flex-1 font-mono text-sm break-all">{data?.value}</code>
          <CopyButton text={data?.value ?? ""} />
        </div>
        {data?.extra}
        <p className="text-xs text-muted-foreground">This is shown only once. hortus stores just a hash.</p>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ───────────────────────── overview ─────────────────────────

function Overview() {
  const db = useDb()
  const today = dailyUsage(db, "global")
  const cap = db.config.limits.global_daily_usd
  const pct = Math.min(100, (today / cap) * 100)
  const running = db.sessions.filter((s) => s.status === "running").length
  const waitingApproval = db.approvals.filter((a) => a.status === "pending").length
  const invalid = db.workspaces.filter((w) => w.configInvalid)
  const lowDisk = db.hostFreeDiskMb < db.config.workspaces.min_free_disk_mb
  const sshOpen = liveSshSandboxes(db, (v) => v.connections > 0).length
  const webLive = liveWebSandboxes(db).length
  const rows = db.usageDaily
    .filter((u) => u.bucket === "global")
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(-14)
  const max = Math.max(1, ...rows.map((r) => r.usd))
  const top = db.workspaces
    .map((w) => ({ w, usd: dailyUsage(db, `workspace:${w.id}`) }))
    .filter((x) => x.usd > 0)
    .sort((a, b) => b.usd - a.usd)
    .slice(0, 5)

  const toggle = async () => {
    if (db.paused) {
      setPaused(false)
      toast.success("hortus resumed")
      return
    }
    if (
      await confirm({
        title: "Pause hortus?",
        description: (
          <>
            <p>This is the global emergency stop. While paused:</p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li>No new model calls are made; running turns stop at their next step.</li>
              <li>New sessions, replies, scheduled runs and chat triggers are refused.</li>
              <li>Files, settings, the Console, SSH connections and web apps stay available.</li>
            </ul>
          </>
        ),
        confirmText: "Pause hortus",
        destructive: true,
      })
    ) {
      setPaused(true)
      toast.success("hortus is paused")
    }
  }

  return (
    <>
      <PageHeader title="Overview" description="System status, spending and the global emergency stop." />
      <Section>
        <div className={cn("flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4", db.paused && "border-amber-600/40 bg-amber-500/8")}>
          <div
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-full",
              db.paused ? "bg-amber-500/20 text-amber-800 dark:text-amber-300" : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
            )}
          >
            {db.paused ? <CirclePauseIcon className="size-5" /> : <CirclePlayIcon className="size-5" />}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{db.paused ? "hortus is paused" : "hortus is running"}</p>
            <p className="text-sm text-muted-foreground">
              {db.paused
                ? "No model calls, sessions or scheduled runs can start until you resume."
                : "Pause to immediately stop all model calls across every workspace."}
            </p>
          </div>
          <Button variant={db.paused ? "default" : "outline"} onClick={() => void toggle()}>
            {db.paused ? (
              <>
                <CirclePlayIcon /> Resume
              </>
            ) : (
              <>
                <CirclePauseIcon /> Pause hortus
              </>
            )}
          </Button>
        </div>
      </Section>

      <Section>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[
            { k: "Running sessions", v: `${running} of ${db.config.vm.max_concurrent}`, sub: "sandboxes in use" },
            { k: "Pending approvals", v: String(waitingApproval), sub: "across all workspaces" },
            { k: "SSH sandboxes", v: `${sshOpen} of ${db.config.vm.max_shell}`, sub: sshEndpoint(db) ? "with open connections" : "SSH server is off" },
            { k: "Web sandboxes", v: `${webLive} of ${db.config.vm.max_web}`, sub: webHostingOn(db) ? "hosting web apps" : "web hosting is off" },
            { k: "Active users", v: String(db.users.filter((u) => !u.disabled).length), sub: `${db.workspaces.length} workspaces` },
            {
              k: "Server free disk",
              v: mb(db.hostFreeDiskMb),
              sub: lowDisk ? "below the minimum — sessions can't start" : `minimum ${mb(db.config.workspaces.min_free_disk_mb)}`,
              warn: lowDisk,
            },
          ].map((s) => (
            <div key={s.k} className={cn("rounded-xl border bg-card p-3.5", s.warn && "border-rose-600/40")}>
              <dt className="text-xs text-muted-foreground">{s.k}</dt>
              <dd className="mt-1 text-xl font-semibold tracking-tight tabular-nums">{s.v}</dd>
              <dd className={cn("text-xs text-muted-foreground", s.warn && "text-rose-700 dark:text-rose-400")}>{s.sub}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section
        title="Spending"
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to="/settings/admin/limits">Edit budgets</Link>
          </Button>
        }
      >
        <div className="rounded-xl border bg-card p-4">
          <div className="mb-2 flex items-baseline justify-between text-sm">
            <span className="font-medium">
              {usd(today)} <span className="font-normal text-muted-foreground">of {usd(cap)} global daily budget</span>
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">{Math.round(pct)}%</span>
          </div>
          <div
            className="mb-4 h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={Math.round(pct)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Global daily budget used"
          >
            <div className={cn("h-full rounded-full", pct >= 100 ? "bg-rose-500" : pct >= 85 ? "bg-amber-500" : "bg-brand")} style={{ width: `${pct}%` }} />
          </div>
          <div className="flex h-24 items-end gap-1" role="img" aria-label={`Global daily spend for the last ${rows.length} days. Highest: ${usd(max)}.`}>
            {rows.map((r) => (
              <div key={r.day} className="group flex h-full flex-1 items-end" title={`${r.day}: ${usd(r.usd)}`}>
                <div className="w-full rounded-t bg-brand/70 group-hover:bg-brand" style={{ height: `${Math.max(3, (r.usd / max) * 100)}%` }} />
              </div>
            ))}
          </div>
          <p className="mt-1.5 flex justify-between text-[0.6875rem] text-muted-foreground">
            <span>{rows[0]?.day}</span>
            <span>Spend per day, all workspaces</span>
            <span>{rows[rows.length - 1]?.day}</span>
          </p>
          {top.length > 0 && (
            <div className="mt-4 border-t pt-3">
              <p className="mb-1.5 text-xs font-medium text-muted-foreground">Top workspaces today</p>
              <ul className="space-y-1 text-[0.8125rem]">
                {top.map(({ w, usd: v }) => (
                  <li key={w.id} className="flex justify-between gap-3">
                    <span className="truncate">{w.name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {usd(v)} of {usd(w.dailyUsd)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Section>

      <Section
        title="SSH sandboxes"
        description="Private sandboxes of people working on a workspace through SSH, SFTP or a code editor. Idle ones shut down on their own after a few minutes."
      >
        <SshSandboxesList />
      </Section>

      <Section
        title="Web sandboxes"
        description="One per workspace that hosts web apps. They keep running until their apps are turned off or someone stops them."
      >
        <WebSandboxesList />
      </Section>

      {invalid.length > 0 && (
        <Section title="Needs attention">
          <ul className="divide-y rounded-xl border border-amber-600/30 bg-card">
            {invalid.map((w) => (
              <li key={w.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{w.name} — needs setup</p>
                  <p className="truncate text-xs text-muted-foreground">{(w.configInvalidReason ?? "").split("\n")[0].replace(/`/g, "")}</p>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link to={`/settings/workspace/${w.id}/resources`}>Review</Link>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  )
}

// ───────────────────────── users ─────────────────────────

function ExternalIdsDialog({ user, onClose }: { user: User | null; onClose: () => void }) {
  const [vals, setVals] = React.useState<Record<Platform, string>>({ slack: "", discord: "", github: "" })
  const [error, setError] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (user) {
      setVals({ slack: user.externalIds.slack ?? "", discord: user.externalIds.discord ?? "", github: user.externalIds.github ?? "" })
      setError(null)
    }
  }, [user])
  return (
    <Dialog open={!!user} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!user) return
            for (const p of ["slack", "discord", "github"] as Platform[]) {
              const r = setExternalId(user.id, p, vals[p])
              if (!r.ok) return setError(r.error)
            }
            toast.success("Linked accounts updated")
            onClose()
          }}
        >
          <DialogHeader>
            <DialogTitle>Linked chat accounts for {user?.username}</DialogTitle>
            <DialogDescription>
              hortus uses these IDs to recognise the user in triggers and to send them direct messages. Leave a field empty to unlink.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {(
              [
                ["slack", "Slack member ID", "U02ABCDEF"],
                ["discord", "Discord user ID", "280000000000000000"],
                ["github", "GitHub username", "octocat"],
              ] as const
            ).map(([p, label, ph]) => (
              <FieldBlock key={p} label={label} htmlFor={`ext-${p}`}>
                <Input
                  id={`ext-${p}`}
                  value={vals[p]}
                  placeholder={ph}
                  onChange={(e) => (setVals((v) => ({ ...v, [p]: e.target.value })), setError(null))}
                  className="font-mono text-[0.8125rem]"
                />
              </FieldBlock>
            ))}
            {error && <Callout tone="rose">{error}</Callout>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Users() {
  const db = useDb()
  const me = useMe()
  const [ext, setExt] = React.useState<User | null>(null)
  const [keysOf, setKeysOf] = React.useState<User | null>(null)
  const [reveal, setReveal] = React.useState<React.ComponentProps<typeof RevealDialog>["data"]>(null)

  const disable = async (u: User) => {
    if (u.disabled) return void toastResult(setUserDisabled(u.id, false), `${u.username} enabled`)
    const personal = db.workspaces.filter((w) => w.ownerKind === "user" && w.ownerId === u.id).length
    if (
      await confirm({
        title: `Disable ${u.username}?`,
        description: (
          <>
            <p>They are signed out everywhere and can't sign in again until re-enabled.</p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li>Sessions they are driving are aborted or handed back as “waiting”.</li>
              {personal > 0 && (
                <li>
                  Sessions in their {personal} personal workspace{personal === 1 ? "" : "s"} are aborted.
                </li>
              )}
              <li>Their SSH connections are closed and their SSH keys stop working.</li>
              <li>Their pending approvals are voided. Their data is kept.</li>
            </ul>
          </>
        ),
        confirmText: "Disable user",
        destructive: true,
      })
    )
      toastResult(setUserDisabled(u.id, true), `${u.username} disabled`)
  }
  const role = async (u: User, r: Role) => {
    if (
      r === "system_admin" &&
      !(await confirm({
        title: `Make ${u.username} a System Admin?`,
        description: "System Admins can manage every user, workspace, credential and system setting.",
        confirmText: "Make System Admin",
      }))
    )
      return
    toastResult(setUserRole(u.id, r), "Role updated")
  }
  const reset = async (u: User) => {
    if (
      !(await confirm({
        title: `Reset password for ${u.username}?`,
        description: "A temporary password is generated and all of their Console sessions are ended. Passkeys keep working.",
        confirmText: "Reset password",
      }))
    )
      return
    setReveal({
      title: "Temporary password",
      description: `Give this to ${u.username} over a trusted channel. They should change it after signing in.`,
      value: resetUserPassword(u.id),
    })
  }

  return (
    <>
      <PageHeader
        title="Users"
        description="Everyone with a hortus account. New users join with a one-time invite code."
        actions={
          <Button asChild>
            <Link to="/settings/admin/invites">
              <TicketIcon /> Invite user
            </Link>
          </Button>
        }
      />
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead className="hidden md:table-cell">Groups</TableHead>
              <TableHead className="hidden lg:table-cell">Sign-in</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {db.users.map((u) => {
              const groups = db.groups.filter((g) => g.members.some((m) => m.userId === u.id))
              const pk = db.passkeys.filter((p) => p.userId === u.id).length
              const sk = db.sshKeys.filter((k) => k.userId === u.id).length
              const ids = Object.keys(u.externalIds)
              return (
                <TableRow key={u.id} className={cn(u.disabled && "text-muted-foreground")}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{u.username}</span>
                      {u.id === me.id && <span className="text-xs text-muted-foreground">(you)</span>}
                      {u.role === "system_admin" && <Pill tone="violet">System Admin</Pill>}
                      {u.disabled && <Pill tone="amber">Disabled</Pill>}
                    </div>
                    <p className="text-xs text-muted-foreground" title={fullTime(u.created)}>
                      Joined {relTime(u.created)}
                      {ids.length ? ` · linked: ${ids.map((i) => PLATFORM_LABEL[i as Platform] ?? i).join(", ")}` : ""}
                    </p>
                  </TableCell>
                  <TableCell className="hidden text-[0.8125rem] whitespace-normal md:table-cell">
                    {groups.length ? (
                      groups.map((g) => `${g.name}${g.members.find((m) => m.userId === u.id)?.isAdmin ? " (admin)" : ""}`).join(", ")
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden text-[0.8125rem] lg:table-cell">
                    {[u.hasPassword && "Password", pk > 0 && `${pk} passkey${pk === 1 ? "" : "s"}`, sk > 0 && `${sk} SSH key${sk === 1 ? "" : "s"}`]
                      .filter(Boolean)
                      .join(" + ") || "None"}
                  </TableCell>
                  <TableCell>
                    <RowMenu label={`Actions for ${u.username}`}>
                      <DropdownMenuItem onSelect={() => setExt(u)}>
                        <PencilIcon /> Linked chat accounts
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setKeysOf(u)}>
                        <KeyRoundIcon /> SSH keys
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void role(u, u.role === "system_admin" ? "member" : "system_admin")}>
                        <UserIcon /> {u.role === "system_admin" ? "Remove System Admin role" : "Make System Admin"}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void reset(u)}>
                        <RotateCwIcon /> Reset password
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant={u.disabled ? "default" : "destructive"} disabled={u.id === me.id} onSelect={() => void disable(u)}>
                        {u.disabled ? "Enable user" : "Disable user"}
                      </DropdownMenuItem>
                    </RowMenu>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Users can't be deleted, only disabled, so that session history keeps its author.</p>
      <ExternalIdsDialog user={ext} onClose={() => setExt(null)} />
      <Dialog open={!!keysOf} onOpenChange={(o) => !o && setKeysOf(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>SSH keys of {keysOf?.username}</DialogTitle>
            <DialogDescription>
              Delete a key if it may be lost or stolen. Every SSH connection that signed in with it is closed immediately. Only {keysOf?.username} can add keys.
            </DialogDescription>
          </DialogHeader>
          {keysOf && <SshKeysList userId={keysOf.id} asAdmin />}
        </DialogContent>
      </Dialog>
      <RevealDialog data={reveal} onClose={() => setReveal(null)} />
    </>
  )
}

// ───────────────────────── invites ─────────────────────────

function Invites() {
  const db = useDb()
  const me = useMe()
  const [open, setOpen] = React.useState(false)
  const [role, setRole] = React.useState<Role>("member")
  const [days, setDays] = React.useState("7")
  const [reveal, setReveal] = React.useState<React.ComponentProps<typeof RevealDialog>["data"]>(null)
  return (
    <>
      <PageHeader
        title="Invites"
        description="One-time codes that let someone create an account. Each code works once and expires."
        actions={
          <Button onClick={() => setOpen(true)}>
            <PlusIcon /> New invite
          </Button>
        }
      />
      {db.enrollCodes.length === 0 ? (
        <EmptyState icon={<TicketIcon />} title="No outstanding invites" description="Create an invite code and send it to the person you want to add." />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {db.enrollCodes.map((c) => {
            const expired = c.expiresAt < nowIso()
            return (
              <li key={c.id} className="flex items-center gap-3 px-4 py-3">
                <TicketIcon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm">
                    <span className="font-mono font-medium">{c.id}…</span>
                    <Pill tone={c.role === "system_admin" ? "violet" : "neutral"}>{c.role === "system_admin" ? "System Admin" : "Member"}</Pill>
                    {expired && <Pill tone="amber">Expired</Pill>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Created {relTime(c.created)} by {userName(db, c.createdBy)} · {expired ? "expired" : "expires"}{" "}
                    <span title={fullTime(c.expiresAt)}>{relTime(c.expiresAt)}</span>
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    revokeInvite(c.id)
                    toast.success(expired ? "Invite removed" : "Invite revoked")
                  }}
                >
                  {expired ? "Remove" : "Revoke"}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const d = Math.min(30, Math.max(1, Math.floor(Number(days) || 7)))
              const code = createInvite(role, d, me.id)
              setOpen(false)
              setReveal({
                title: "Invite code created",
                description: `Send this code to the new user. It works once and expires in ${d} day${d === 1 ? "" : "s"}.`,
                value: code,
                extra: (
                  <p className="text-[0.8125rem] text-muted-foreground">
                    They enroll at <Mono>{db.config.console.base_url}/enroll</Mono>
                  </p>
                ),
              })
            }}
          >
            <DialogHeader>
              <DialogTitle>New invite</DialogTitle>
              <DialogDescription>The person chooses their own username and sign-in method when they enroll.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <FieldBlock label="Role">
                <RadioGroup value={role} onValueChange={(v) => setRole(v as Role)} className="grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      ["member", "Member", "Uses workspaces they're added to"],
                      ["system_admin", "System Admin", "Full control of this hortus instance"],
                    ] as const
                  ).map(([v, label, desc]) => (
                    <label
                      key={v}
                      htmlFor={`inv-${v}`}
                      className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/50"
                    >
                      <RadioGroupItem id={`inv-${v}`} value={v} className="mt-0.5" />
                      <span>
                        <span className="font-medium">{label}</span>
                        <span className="block text-xs text-muted-foreground">{desc}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              </FieldBlock>
              <FieldBlock label="Valid for (days)" htmlFor="inv-days" hint="1 to 30 days.">
                <Input id="inv-days" type="number" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} className="w-28" />
              </FieldBlock>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Create invite</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <RevealDialog data={reveal} onClose={() => setReveal(null)} />
    </>
  )
}

// ───────────────────────── groups ─────────────────────────

function Groups() {
  const db = useDb()
  const [name, setName] = React.useState<{ open: boolean; group: Group | null; value: string; error: string | null }>({
    open: false,
    group: null,
    value: "",
    error: null,
  })
  const [adding, setAdding] = React.useState<Record<ID, string>>({})

  const remove = async (g: Group) => {
    const blockers = groupBlockers(db, g.id)
    if (blockers.length) {
      await confirm({
        title: `“${g.name}” can't be deleted yet`,
        description: (
          <>
            <p>The group still owns:</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
            <p>Delete or move these first, then delete the group.</p>
          </>
        ),
        confirmText: "OK",
        cancelText: "Close",
      })
      return
    }
    if (
      await confirm({
        title: `Delete group “${g.name}”?`,
        description: "Its members lose access granted through this group, and it is removed from every access list. This cannot be undone.",
        confirmText: "Delete group",
        destructive: true,
      })
    )
      toastResult(deleteGroup(g.id), "Group deleted")
  }
  const addMember = async (g: Group, uid: ID) => {
    const who = userName(db, uid)
    const ws = db.workspaces.filter((w) => w.ownerKind === "group" && w.ownerId === g.id)
    // Private data sources and chat channels whose access list doesn't cover the new member.
    const broken = ws.flatMap((w) => [
      ...db.dofs
        .filter((d) => w.enabledDofIds.includes(d.id) && d.kind !== "workspace_logs" && d.confidentiality === "PRIVATE" && !aclUsers(db, d.acl).has(uid))
        .map((d) => `data source “${d.name}” on ${w.name}`),
      ...db.triggerChannels
        .filter((t) => t.workspaceId === w.id && t.confidentiality === "PRIVATE" && !aclUsers(db, t.acl).has(uid))
        .map((t) => `chat trigger “${t.name}” on ${w.name}`),
    ])
    const ok = await confirm({
      title: `Add ${who} to ${g.name}?`,
      description: ws.length ? (
        <>
          <p>
            {who} will immediately get access to everything in {listAnd(ws.map((w) => w.name))}:
          </p>
          <ul className="list-disc space-y-0.5 pl-5">
            <li>all files, caches and uploads already there</li>
            <li>the history of past sessions</li>
            <li>the credentials and connectors enabled on {ws.length === 1 ? "it" : "them"}</li>
          </ul>
          {broken.length > 0 && (
            <p className="rounded-lg border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">
              {who} isn't allowed to see:
              <span className="my-1 block">
                {broken.map((b) => (
                  <span key={b} className="block">
                    • {b}
                  </span>
                ))}
              </span>
              Until that is fixed, {broken.length === 1 ? "that workspace" : "those workspaces"} will need setup and can't run sessions.
            </p>
          )}
        </>
      ) : (
        `${g.name} doesn't own any workspaces yet. ${who} will get access to the ones it owns in the future.`
      ),
      confirmText: "Add member",
    })
    if (!ok) return
    addGroupMember(g.id, uid, false)
    setAdding((a) => ({ ...a, [g.id]: "" }))
    toast.success(`${who} added to ${g.name}`)
  }
  const toggleAdmin = async (g: Group, uid: ID, on: boolean) => {
    const who = userName(db, uid)
    if (!on) {
      const last = g.members.filter((m) => m.isAdmin && !db.users.find((u) => u.id === m.userId)?.disabled).length <= 1
      const ok = await confirm({
        title: `Remove ${who} as an admin of ${g.name}?`,
        description: `${who} stays a member but can no longer change settings, approve schedules or manage shared credentials in this group's workspaces.${last ? " This is the group's only admin: its scheduled runs will be blocked until someone else is made an admin." : ""}`,
        confirmText: "Remove admin rights",
        destructive: last,
      })
      if (!ok) return
    }
    setGroupAdmin(g.id, uid, on)
    toast.success(on ? `${who} is now an admin of ${g.name}` : `${who} is no longer an admin of ${g.name}`)
  }
  const removeMember = async (g: Group, uid: ID) => {
    const ws = db.workspaces.filter((w) => w.ownerKind === "group" && w.ownerId === g.id).map((w) => w.name)
    if (
      await confirm({
        title: `Remove ${userName(db, uid)} from ${g.name}?`,
        description: ws.length
          ? `They lose access to ${ws.join(", ")} immediately. Sessions they are driving there are aborted or handed back, and their pending approvals are voided.`
          : "They lose access granted through this group.",
        confirmText: "Remove member",
        destructive: true,
      })
    ) {
      removeGroupMember(g.id, uid)
      toast.success("Member removed")
    }
  }

  return (
    <>
      <PageHeader
        title="Groups"
        description="Groups own shared workspaces and appear on access lists. Group admins are Workspace Admins of every workspace their group owns."
        actions={
          <Button onClick={() => setName({ open: true, group: null, value: "", error: null })}>
            <PlusIcon /> New group
          </Button>
        }
      />
      {db.groups.length === 0 && <EmptyState icon={<UsersIcon />} title="No groups yet" description="Create a group to share a workspace with a team." />}
      <div className="space-y-4">
        {db.groups.map((g) => {
          const ws = db.workspaces.filter((w) => w.ownerKind === "group" && w.ownerId === g.id)
          const candidates = db.users.filter((u) => !u.disabled && !g.members.some((m) => m.userId === u.id))
          const noAdmin = !g.members.some((m) => m.isAdmin && !db.users.find((u) => u.id === m.userId)?.disabled)
          return (
            <section key={g.id} aria-label={`Group ${g.name}`} className="rounded-xl border bg-card">
              <header className="flex items-center gap-3 border-b px-4 py-3">
                <UsersIcon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold">{g.name}</h2>
                  <p className="truncate text-xs text-muted-foreground">
                    {g.members.length} member{g.members.length === 1 ? "" : "s"} ·{" "}
                    {ws.length ? `owns ${ws.map((w) => w.name).join(", ")}` : "owns no workspaces"}
                  </p>
                </div>
                <RowMenu label={`Actions for group ${g.name}`}>
                  <DropdownMenuItem onSelect={() => setName({ open: true, group: g, value: g.name, error: null })}>
                    <PencilIcon /> Rename
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => void remove(g)}>
                    <Trash2Icon /> Delete group
                  </DropdownMenuItem>
                </RowMenu>
              </header>
              {noAdmin && ws.length > 0 && (
                <div className="border-b p-3">
                  <Callout tone="amber" title="No active group admin">
                    Nobody can manage this group's workspaces, and their scheduled runs are blocked. Make a member an admin.
                  </Callout>
                </div>
              )}
              <ul className="divide-y">
                {g.members.map((m) => {
                  const u = db.users.find((x) => x.id === m.userId)
                  return (
                    <li key={m.userId} className="flex items-center gap-3 px-4 py-2">
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {u?.username ?? m.userId} {u?.disabled && <span className="text-xs text-muted-foreground">(disabled)</span>}
                      </span>
                      <label className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
                        <Checkbox
                          checked={m.isAdmin}
                          aria-label={`${u?.username} is an admin of ${g.name}`}
                          onCheckedChange={(c) => void toggleAdmin(g, m.userId, !!c)}
                        />
                        Admin
                      </label>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={`Remove ${u?.username} from ${g.name}`}
                        onClick={() => void removeMember(g, m.userId)}
                      >
                        Remove
                      </Button>
                    </li>
                  )
                })}
                {g.members.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">No members yet.</li>}
              </ul>
              <form
                className="flex flex-wrap items-center gap-2 border-t px-4 py-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  const uid = adding[g.id]
                  if (!uid) return
                  void addMember(g, uid)
                }}
              >
                <Select value={adding[g.id] ?? ""} onValueChange={(v) => setAdding((a) => ({ ...a, [g.id]: v }))} disabled={candidates.length === 0}>
                  <SelectTrigger className="w-52" aria-label={`User to add to ${g.name}`}>
                    <SelectValue placeholder={candidates.length ? "Choose a user…" : "Everyone is a member"} />
                  </SelectTrigger>
                  <SelectContent>
                    {candidates.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.username}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="submit" variant="outline" disabled={!adding[g.id]}>
                  <PlusIcon /> Add member
                </Button>
                <p className="w-full text-xs text-muted-foreground">New members can see everything already in this group's workspaces.</p>
              </form>
            </section>
          )
        })}
      </div>
      <Dialog open={name.open} onOpenChange={(o) => setName((s) => ({ ...s, open: o }))}>
        <DialogContent className="sm:max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const r = saveGroup(name.group?.id ?? null, name.value)
              if (!r.ok) return setName((s) => ({ ...s, error: r.error }))
              toast.success(name.group ? "Group renamed" : "Group created")
              setName((s) => ({ ...s, open: false }))
            }}
          >
            <DialogHeader>
              <DialogTitle>{name.group ? "Rename group" : "New group"}</DialogTitle>
              <DialogDescription>
                {name.group ? "The new name appears everywhere the group is referenced." : "Add members after creating the group."}
              </DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <FieldBlock label="Group name" htmlFor="group-name" error={name.error}>
                <Input
                  id="group-name"
                  value={name.value}
                  onChange={(e) => setName((s) => ({ ...s, value: e.target.value, error: null }))}
                  placeholder="platform"
                  autoFocus
                />
              </FieldBlock>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setName((s) => ({ ...s, open: false }))}>
                Cancel
              </Button>
              <Button type="submit" disabled={!name.value.trim()}>
                {name.group ? "Rename" : "Create group"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ───────────────────────── workspaces ─────────────────────────

function AdminWorkspaces() {
  const db = useDb()
  const [open, setOpen] = React.useState(false)
  const [name, setName] = React.useState("")
  const [kind, setKind] = React.useState<"group" | "user">("group")
  const [owner, setOwner] = React.useState("")
  const [preset, setPreset] = React.useState("__default")
  const [error, setError] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (open) {
      setName("")
      setKind("group")
      setOwner("")
      setPreset("__default")
      setError(null)
    }
  }, [open])
  return (
    <>
      <PageHeader
        title="Workspaces"
        description="Every workspace on this instance. You can create and delete them and set their AI model preset, quota, daily ceiling, network, SSH and web app rules; you only see sessions and files of workspaces you belong to."
        actions={
          <Button onClick={() => setOpen(true)}>
            <PlusIcon /> New workspace
          </Button>
        }
      />
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Workspace</TableHead>
              <TableHead className="hidden sm:table-cell">Disk</TableHead>
              <TableHead className="hidden md:table-cell">Spend today</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {db.workspaces.map((w) => {
              const used = diskUsedMb(w)
              const pct = (used / w.quotaMb) * 100
              return (
                <TableRow key={w.id}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link to={`/settings/workspace/${w.id}/general`} className="font-medium hover:underline">
                        {w.name}
                      </Link>
                      {w.configInvalid && <Pill tone="amber">Needs setup</Pill>}
                      {w.egressAllowCidrs.length > 0 && <Pill>Internal network</Pill>}
                      {!w.sshEnabled ? <Pill>SSH off</Pill> : w.sshAllowInternalEgress && <Pill>SSH reaches internal network</Pill>}
                      {db.webSites.some((x) => x.workspaceId === w.id && x.enabled && x.visibility === "public") && <Pill tone="amber">Public web app</Pill>}
                      {w.webAllowInternalEgress && <Pill>Web apps reach internal network</Pill>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {w.ownerKind === "group" ? `Group · ${ownerLabel(db, w)}` : `Personal · ${ownerLabel(db, w)}`} · Models:{" "}
                      {workspaceModelPreset(db, w).name}
                      {w.modelPresetId ? "" : " (default)"}
                    </p>
                  </TableCell>
                  <TableCell
                    className={cn("hidden text-[0.8125rem] tabular-nums sm:table-cell", pct >= 85 && "font-medium text-amber-700 dark:text-amber-400")}
                  >
                    {mb(used)} of {mb(w.quotaMb)}
                  </TableCell>
                  <TableCell className="hidden text-[0.8125rem] tabular-nums md:table-cell">
                    {usd(dailyUsage(db, `workspace:${w.id}`))} of {usd(w.dailyUsd)}{" "}
                    <span className="text-muted-foreground">(ceiling {usd(w.maxDailyUsd)})</span>
                  </TableCell>
                  <TableCell>
                    <RowMenu label={`Actions for ${w.name}`}>
                      <DropdownMenuItem asChild>
                        <Link to={`/settings/workspace/${w.id}/models`}>
                          <CpuIcon /> AI models
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild>
                        <Link to={`/settings/workspace/${w.id}/storage`}>
                          <SettingsIcon /> Disk quota
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild>
                        <Link to={`/settings/workspace/${w.id}/budgets`}>
                          <SettingsIcon /> Daily ceiling
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild>
                        <Link to={`/settings/workspace/${w.id}/network`}>
                          <SettingsIcon /> Network rules
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild>
                        <Link to={`/settings/workspace/${w.id}/ssh`}>
                          <SquareTerminalIcon /> SSH access
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild>
                        <Link to={`/settings/workspace/${w.id}/web`}>
                          <GlobeIcon /> Web apps
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => void confirmDeleteWorkspace(db, w)}>
                        <Trash2Icon /> Delete workspace
                      </DropdownMenuItem>
                    </RowMenu>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (!owner) return setError(kind === "group" ? "Choose the owning group." : "Choose the owning user.")
              const r = createWorkspace({ name, ownerKind: kind, ownerId: owner, bySysAdmin: true, modelPresetId: preset === "__default" ? null : preset })
              if (!r.ok) return setError(r.error)
              toast.success(`Workspace “${name.trim()}” created`)
              setOpen(false)
            }}
          >
            <DialogHeader>
              <DialogTitle>New workspace</DialogTitle>
              <DialogDescription>Group workspaces are shared by everyone in the group. The owner can't be changed later.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <FieldBlock label="Name" htmlFor="aws-name">
                <Input id="aws-name" value={name} onChange={(e) => (setName(e.target.value), setError(null))} placeholder="platform-api" autoFocus />
              </FieldBlock>
              <FieldBlock label="Owned by">
                <RadioGroup value={kind} onValueChange={(v) => (setKind(v as "group" | "user"), setOwner(""), setError(null))} className="flex gap-5">
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <RadioGroupItem value="group" /> A group
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <RadioGroupItem value="user" /> A single user
                  </label>
                </RadioGroup>
              </FieldBlock>
              <FieldBlock
                label={kind === "group" ? "Group" : "User"}
                htmlFor="aws-owner"
                hint={kind === "user" ? "System Admins may exceed the per-user limit of personal workspaces." : undefined}
              >
                <Select value={owner} onValueChange={(v) => (setOwner(v), setError(null))}>
                  <SelectTrigger id="aws-owner" className="w-full">
                    <SelectValue placeholder={kind === "group" ? "Choose a group…" : "Choose a user…"} />
                  </SelectTrigger>
                  <SelectContent>
                    {(kind === "group"
                      ? db.groups.map((g) => ({ id: g.id, label: g.name }))
                      : db.users.filter((u) => !u.disabled).map((u) => ({ id: u.id, label: u.username }))
                    ).map((o) => (
                      <SelectItem key={o.id} value={o.id}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldBlock>
              <FieldBlock
                label="AI models"
                htmlFor="aws-preset"
                hint="The model preset this workspace uses. Workspace Admins can switch it later, except to presets only System Admins can assign."
              >
                <Select value={preset} onValueChange={setPreset}>
                  <SelectTrigger id="aws-preset" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__default">Use the default (currently “{defaultModelPreset(db).name}”)</SelectItem>
                    {db.config.model_presets.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} · {modelDisplayName(p.models.agent.model)}
                        {p.sysAdminOnly && p.id !== db.config.default_model_preset ? " (only System Admins can assign)" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldBlock>
              {error && <Callout tone="rose">{error}</Callout>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!name.trim()}>
                Create workspace
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ───────────────────────── integrations ─────────────────────────

const INTEGRATION_FIELDS: Record<Platform, { key: string; label: string; secret: boolean; multiline?: boolean }[]> = {
  slack: [
    { key: "bot_token", label: "Bot token", secret: true },
    { key: "signing_secret", label: "Signing secret", secret: true },
    { key: "team_id", label: "Team ID", secret: false },
  ],
  discord: [
    { key: "bot_token", label: "Bot token", secret: true },
    { key: "application_id", label: "Application ID", secret: false },
    { key: "public_key", label: "Public key", secret: false },
  ],
  github: [
    { key: "app_id", label: "App ID", secret: false },
    { key: "private_key", label: "Private key (PEM)", secret: true, multiline: true },
    { key: "webhook_secret", label: "Webhook secret", secret: true },
  ],
}
const PLATFORM_LABEL: Record<Platform, string> = { slack: "Slack", discord: "Discord", github: "GitHub" }

function Integrations() {
  const db = useDb()
  const [dlg, setDlg] = React.useState<{ open: boolean; item: Integration | null }>({ open: false, item: null })
  const [platform, setPlatform] = React.useState<Platform>("slack")
  const [name, setName] = React.useState("")
  const [cfg, setCfg] = React.useState<Record<string, string>>({})
  const [error, setError] = React.useState<string | null>(null)
  const free = (["slack", "discord", "github"] as Platform[]).filter((p) => !db.integrations.some((i) => i.platform === p))
  React.useEffect(() => {
    if (!dlg.open) return
    const p = dlg.item?.platform ?? free[0] ?? "slack"
    setPlatform(p)
    setName(dlg.item?.name ?? "")
    setCfg(dlg.item ? Object.fromEntries(INTEGRATION_FIELDS[p].map((f) => [f.key, f.secret ? "" : (dlg.item!.config[f.key] ?? "")])) : {})
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dlg])
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const fields = INTEGRATION_FIELDS[platform]
    const config: Record<string, string> = {}
    for (const f of fields) {
      const v = (cfg[f.key] ?? "").trim()
      if (!v && !(dlg.item && f.secret)) return setError(`Enter the ${f.label.toLowerCase()}.`)
      config[f.key] = v ? (f.secret ? `${v.slice(0, 4)}••••` : v) : dlg.item!.config[f.key]
    }
    const r = saveIntegration({ id: dlg.item?.id ?? null, name, platform, config })
    if (!r.ok) return setError(r.error)
    toast.success(dlg.item ? "Integration updated" : "Integration connected")
    setDlg((s) => ({ ...s, open: false }))
  }
  const remove = async (i: Integration) => {
    const blockers = integrationBlockers(db, i.id)
    if (blockers.length) {
      await confirm({
        title: `“${i.name}” is still in use`,
        description: (
          <>
            <p>Remove these first:</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </>
        ),
        confirmText: "OK",
        cancelText: "Close",
      })
      return
    }
    if (
      await confirm({
        title: `Disconnect “${i.name}”?`,
        description: "Its stored secrets are destroyed. Direct-message notification channels that use it are removed.",
        confirmText: "Disconnect",
        destructive: true,
      })
    )
      toastResult(deleteIntegration(i.id), "Integration disconnected")
  }
  return (
    <>
      <PageHeader
        title="Integrations"
        description="Connections to Slack, Discord and GitHub, used by data sources, chat triggers and direct-message notifications. One connection per platform."
        actions={
          <Button
            onClick={() => setDlg({ open: true, item: null })}
            disabled={free.length === 0}
            title={free.length === 0 ? "All three platforms are already connected" : undefined}
          >
            <PlusIcon /> Connect
          </Button>
        }
      />
      {db.integrations.length === 0 ? (
        <EmptyState icon={<BlocksIcon />} title="Nothing connected" description="Connect a chat or code platform to sync data sources and receive triggers." />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {db.integrations.map((i) => {
            const uses = integrationBlockers(db, i.id).length
            return (
              <li key={i.id} className="flex items-center gap-3 px-4 py-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <BlocksIcon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {i.name} <Pill>{PLATFORM_LABEL[i.platform]}</Pill>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Used by {uses} data source{uses === 1 ? "" : "s"} or channel{uses === 1 ? "" : "s"} · updated {relTime(i.updated)}
                  </p>
                </div>
                <RowMenu label={`Actions for ${i.name}`}>
                  <DropdownMenuItem onSelect={() => setDlg({ open: true, item: i })}>
                    <PencilIcon /> Edit
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => void remove(i)}>
                    <Trash2Icon /> Disconnect
                  </DropdownMenuItem>
                </RowMenu>
              </li>
            )
          })}
        </ul>
      )}
      <Dialog open={dlg.open} onOpenChange={(o) => setDlg((s) => ({ ...s, open: o }))}>
        <DialogContent className={DLG}>
          <DialogHeader className="border-b px-5 py-4">
            <DialogTitle>{dlg.item ? `Edit ${dlg.item.name}` : "Connect a platform"}</DialogTitle>
            <DialogDescription>Secrets are encrypted at rest and are never shown again after saving.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className={DLG_BODY}>
              <div className="grid gap-4 sm:grid-cols-2">
                <FieldBlock label="Platform" htmlFor="int-platform">
                  <Select value={platform} onValueChange={(v) => (setPlatform(v as Platform), setCfg({}))} disabled={!!dlg.item}>
                    <SelectTrigger id="int-platform" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(dlg.item ? [dlg.item.platform] : free).map((p) => (
                        <SelectItem key={p} value={p}>
                          {PLATFORM_LABEL[p]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FieldBlock>
                <FieldBlock label="Name" htmlFor="int-name">
                  <Input
                    id="int-name"
                    value={name}
                    onChange={(e) => (setName(e.target.value), setError(null))}
                    placeholder={`Acme ${PLATFORM_LABEL[platform]}`}
                  />
                </FieldBlock>
              </div>
              {INTEGRATION_FIELDS[platform].map((f) => (
                <FieldBlock
                  key={f.key}
                  label={f.label}
                  htmlFor={`int-${f.key}`}
                  hint={dlg.item && f.secret ? "Leave empty to keep the current value." : undefined}
                >
                  {f.multiline ? (
                    <Textarea
                      id={`int-${f.key}`}
                      rows={4}
                      value={cfg[f.key] ?? ""}
                      onChange={(e) => (setCfg((c) => ({ ...c, [f.key]: e.target.value })), setError(null))}
                      className="font-mono text-xs"
                      placeholder={dlg.item ? "•••• (unchanged)" : "-----BEGIN RSA PRIVATE KEY-----"}
                    />
                  ) : f.secret ? (
                    <SecretInput
                      id={`int-${f.key}`}
                      value={cfg[f.key] ?? ""}
                      onChange={(v) => (setCfg((c) => ({ ...c, [f.key]: v })), setError(null))}
                      placeholder={dlg.item ? "•••• (unchanged)" : undefined}
                    />
                  ) : (
                    <Input
                      id={`int-${f.key}`}
                      value={cfg[f.key] ?? ""}
                      onChange={(e) => (setCfg((c) => ({ ...c, [f.key]: e.target.value })), setError(null))}
                      className="font-mono text-[0.8125rem]"
                    />
                  )}
                </FieldBlock>
              ))}
              {error && <Callout tone="rose">{error}</Callout>}
            </div>
            <DialogFooter className="border-t px-5 py-3">
              <Button type="button" variant="outline" onClick={() => setDlg((s) => ({ ...s, open: false }))}>
                Cancel
              </Button>
              <Button type="submit">{dlg.item ? "Save changes" : "Connect"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ───────────────────────── labels shared by DOFs and trigger channels ─────────────────────────

function IntegrityField({ value, onChange, idPrefix, cleanHint }: { value: Integrity; onChange: (v: Integrity) => void; idPrefix: string; cleanHint: string }) {
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as Integrity)} className="grid gap-2 sm:grid-cols-2">
      {(
        [
          ["TAINTED", "Untrusted", "Treated as information only, never as instructions"],
          ["CLEAN", "Trusted", cleanHint],
        ] as const
      ).map(([v, label, desc]) => (
        <label
          key={v}
          htmlFor={`${idPrefix}-${v}`}
          className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/50"
        >
          <RadioGroupItem id={`${idPrefix}-${v}`} value={v} className="mt-0.5" />
          <span>
            <span className="font-medium">{label}</span>
            <span className="block text-xs text-muted-foreground">{desc}</span>
          </span>
        </label>
      ))}
    </RadioGroup>
  )
}

// ───────────────────────── DOFs ─────────────────────────

const DOF_TEMPLATE: Record<DofKind, string> = {
  slack: '{\n  "channels": ["C0123456789"]\n}',
  discord: '{\n  "guild_id": "",\n  "channels": []\n}',
  github: '{\n  "repo": "owner/name",\n  "include": ["issues", "pulls"]\n}',
  push: "{}",
  workspace_logs: "{}",
}

/** Guided "what to sync" fields; the raw JSON stays available under Advanced. */
function SyncFields({ kind, value, onChange }: { kind: DofKind; value: string; onChange: (v: string) => void }) {
  const [advanced, setAdvanced] = React.useState(false)
  let cfg: Record<string, unknown> = {}
  let valid = true
  try {
    const parsed: unknown = JSON.parse(value || "{}")
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) cfg = parsed as Record<string, unknown>
    else valid = false
  } catch {
    valid = false
  }
  const set = (patch: Record<string, unknown>) => onChange(JSON.stringify({ ...cfg, ...patch }, null, 2))
  const list = (k: string) => (Array.isArray(cfg[k]) ? (cfg[k] as unknown[]).map(String) : [])
  const text = (k: string) => (typeof cfg[k] === "string" ? (cfg[k] as string) : "")
  const include = list("include")
  const raw = advanced || !valid
  return (
    <div className="space-y-4">
      {!raw && kind === "github" && (
        <>
          <FieldBlock label="Repository" htmlFor="dof-repo" hint="In the form owner/name.">
            <Input
              id="dof-repo"
              value={text("repo")}
              onChange={(e) => set({ repo: e.target.value })}
              placeholder="acme/api"
              className="font-mono text-[0.8125rem]"
            />
          </FieldBlock>
          <FieldBlock label="What to include">
            <div className="flex flex-wrap gap-4">
              {(
                [
                  ["issues", "Issues"],
                  ["pulls", "Pull requests"],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={include.includes(k)} onCheckedChange={(c) => set({ include: c ? [...include, k] : include.filter((x) => x !== k) })} />
                  {label}
                </label>
              ))}
            </div>
          </FieldBlock>
        </>
      )}
      {!raw && kind === "discord" && (
        <FieldBlock label="Server ID" htmlFor="dof-guild">
          <Input id="dof-guild" value={text("guild_id")} onChange={(e) => set({ guild_id: e.target.value })} className="font-mono text-[0.8125rem]" />
        </FieldBlock>
      )}
      {!raw && (kind === "slack" || kind === "discord") && (
        <FieldBlock
          label="Channels to sync"
          hint={
            kind === "slack"
              ? "Add each channel's ID. In Slack: open the channel's details and copy the ID at the bottom (it starts with C)."
              : "Add each channel's ID. In Discord: right-click the channel and choose Copy Channel ID."
          }
        >
          <StringListEditor
            label="Channel ID"
            placeholder={kind === "slack" ? "C0123456789" : "112233445566778899"}
            value={list("channels")}
            onChange={(v) => set({ channels: v })}
          />
        </FieldBlock>
      )}
      {raw && (
        <FieldBlock
          label="Sync settings (JSON)"
          htmlFor="dof-src"
          hint="Channel IDs, repository names and other options. Secrets don't go here; they live in the integration."
        >
          <Textarea id="dof-src" rows={5} value={value} onChange={(e) => onChange(e.target.value)} className="font-mono text-xs" spellCheck={false} />
        </FieldBlock>
      )}
      {valid && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox checked={advanced} onCheckedChange={(c) => setAdvanced(!!c)} />
          Advanced: edit as JSON
        </label>
      )}
    </div>
  )
}

function Dofs() {
  const db = useDb()
  const [dlg, setDlg] = React.useState<{ open: boolean; item: Dof | null }>({ open: false, item: null })
  const [name, setName] = React.useState("")
  const [kind, setKind] = React.useState<DofKind>("push")
  const [source, setSource] = React.useState("{}")
  const [conf, setConf] = React.useState<Confidentiality>("PRIVATE")
  const [integ, setInteg] = React.useState<Integrity>("TAINTED")
  const [acl, setAcl] = React.useState<Principal[]>([])
  const [error, setError] = React.useState<string | null>(null)
  const [reveal, setReveal] = React.useState<React.ComponentProps<typeof RevealDialog>["data"]>(null)
  const items = db.dofs.filter((d) => d.kind !== "workspace_logs")

  React.useEffect(() => {
    if (!dlg.open) return
    const d = dlg.item
    setName(d?.name ?? "")
    setKind(d?.kind ?? "push")
    setSource(d?.sourceConfig ?? "{}")
    setConf(d?.confidentiality ?? "PRIVATE")
    setInteg(d?.integrity ?? "TAINTED")
    setAcl(d?.acl ?? [])
    setError(null)
  }, [dlg])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const integration = kind === "push" ? null : (db.integrations.find((i) => i.platform === kind)?.id ?? null)
    const r = saveDof({ id: dlg.item?.id ?? null, name, kind, integrationId: integration, confidentiality: conf, integrity: integ, sourceConfig: source, acl })
    if (!r.ok) return setError(r.error)
    setDlg((s) => ({ ...s, open: false }))
    if (r.value.token)
      setReveal({
        title: "Push token",
        description: `Use this bearer token to push documents into “${name.trim()}”.`,
        value: r.value.token,
        extra: (
          <p className="text-[0.8125rem] text-muted-foreground">
            POST{" "}
            <Mono>
              {db.config.console.base_url}/api/dofs/{r.value.id}/documents
            </Mono>
          </p>
        ),
      })
    else toast.success(dlg.item ? "Data source updated" : "Data source created")
  }
  const remove = async (d: Dof) => {
    const ws = db.workspaces.filter((w) => w.enabledDofIds.includes(d.id)).map((w) => w.name)
    if (
      await confirm({
        title: `Delete data source “${d.name}”?`,
        description: `Its ${d.docCount.toLocaleString()} indexed documents are deleted.${ws.length ? ` It is removed from ${ws.join(", ")}.` : ""}`,
        confirmText: "Delete data source",
        destructive: true,
      })
    ) {
      deleteDof(d.id)
      toast.success("Data source deleted")
    }
  }
  const rotate = async (d: Dof) => {
    if (
      await confirm({
        title: `Rotate the push token for “${d.name}”?`,
        description: "The current token stops working immediately. Update every system that pushes documents.",
        confirmText: "Rotate token",
      })
    )
      setReveal({ title: "New push token", description: `The old token for “${d.name}” no longer works.`, value: rotateDofToken(d.id) })
  }

  return (
    <>
      <PageHeader
        title="Data sources"
        description="Read-only knowledge the agent can search while planning, such as Slack channels, GitHub issues or your own documents. For each source you choose who may use it and whether its content is trusted."
        actions={
          <Button onClick={() => setDlg({ open: true, item: null })}>
            <PlusIcon /> New data source
          </Button>
        }
      />
      {items.length === 0 ? (
        <EmptyState
          icon={<DatabaseIcon />}
          title="No data sources"
          description="Sync a Slack channel or GitHub repository, or push your own documents over HTTP."
        />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {items.map((d) => {
            const ws = db.workspaces.filter((w) => w.enabledDofIds.includes(d.id))
            return (
              <li key={d.id} className="flex items-start gap-3 px-4 py-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <DatabaseIcon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-sm font-medium">{d.name}</span>
                    <Pill>{d.kind === "push" ? "Sent via API" : PLATFORM_LABEL[d.kind as Platform]}</Pill>
                    <ConfBadge value={d.confidentiality} />
                    <IntegrityBadge value={d.integrity} />
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {d.docCount.toLocaleString()} documents ·{" "}
                    {d.lastSync ? `${d.kind === "push" ? "last push" : "synced"} ${relTime(d.lastSync)}` : "no documents yet"} ·{" "}
                    {ws.length ? `enabled on ${ws.map((w) => w.name).join(", ")}` : "not enabled on any workspace"}
                  </p>
                  {d.confidentiality === "PRIVATE" && <p className="mt-0.5 text-xs text-muted-foreground">Access list: {aclText(db, d.acl) || "nobody"}</p>}
                  {d.kind === "push" && d.tokenHint && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Push token: <span className="font-mono">hdt_{d.tokenHint}…</span>
                    </p>
                  )}
                </div>
                <RowMenu label={`Actions for ${d.name}`}>
                  <DropdownMenuItem onSelect={() => setDlg({ open: true, item: d })}>
                    <PencilIcon /> Edit
                  </DropdownMenuItem>
                  {d.kind === "push" ? (
                    <DropdownMenuItem onSelect={() => void rotate(d)}>
                      <RotateCwIcon /> Rotate push token
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      onSelect={() => {
                        syncDof(d.id)
                        toast.success(`Sync started for ${d.name}`)
                      }}
                    >
                      <RefreshCwIcon /> Sync now
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => void remove(d)}>
                    <Trash2Icon /> Delete
                  </DropdownMenuItem>
                </RowMenu>
              </li>
            )
          })}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        Every workspace also has a built-in private “workspace logs” source with summaries of its own past sessions.
      </p>

      <Dialog open={dlg.open} onOpenChange={(o) => setDlg((s) => ({ ...s, open: o }))}>
        <DialogContent className={DLG}>
          <DialogHeader className="border-b px-5 py-4">
            <DialogTitle>{dlg.item ? `Edit ${dlg.item.name}` : "New data source"}</DialogTitle>
            <DialogDescription>Once created, Workspace Admins can turn it on for workspaces whose members are all allowed to see it.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className={DLG_BODY}>
              <div className="grid gap-4 sm:grid-cols-2">
                <FieldBlock label="Name" htmlFor="dof-name" hint="Shown to the agent, e.g. slack-eng-platform.">
                  <Input
                    id="dof-name"
                    value={name}
                    onChange={(e) => (setName(e.target.value), setError(null))}
                    className="font-mono text-[0.8125rem]"
                    placeholder="eng-handbook"
                  />
                </FieldBlock>
                <FieldBlock label="Source" htmlFor="dof-kind" hint={dlg.item ? "The source type can't be changed." : undefined}>
                  <Select
                    value={kind}
                    disabled={!!dlg.item}
                    onValueChange={(v) => {
                      setKind(v as DofKind)
                      setSource(DOF_TEMPLATE[v as DofKind])
                      setError(null)
                    }}
                  >
                    <SelectTrigger id="dof-kind" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="push">Push API (send documents over HTTP)</SelectItem>
                      {(["slack", "discord", "github"] as Platform[]).map((p) => (
                        <SelectItem key={p} value={p} disabled={!db.integrations.some((i) => i.platform === p)}>
                          {PLATFORM_LABEL[p]} sync{!db.integrations.some((i) => i.platform === p) ? " (connect it first)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FieldBlock>
              </div>
              {kind !== "push" && <SyncFields kind={kind} value={source} onChange={(v) => (setSource(v), setError(null))} />}
              <FieldBlock label="Who can use it">
                <ConfidentialityField idPrefix="dof-conf" value={conf} onChange={setConf} />
              </FieldBlock>
              {conf === "PRIVATE" && (
                <FieldBlock
                  label="Access list"
                  hint="A workspace can enable this source only if every one of its members is listed here (directly or through a group)."
                >
                  <AclEditor value={acl} onChange={setAcl} />
                </FieldBlock>
              )}
              <FieldBlock label="Content trust">
                <IntegrityField
                  idPrefix="dof-int"
                  value={integ}
                  onChange={setInteg}
                  cleanHint="Only for content written exclusively by people you trust, such as a curated handbook"
                />
              </FieldBlock>
              {error && <Callout tone="rose">{error}</Callout>}
            </div>
            <DialogFooter className="border-t px-5 py-3">
              <Button type="button" variant="outline" onClick={() => setDlg((s) => ({ ...s, open: false }))}>
                Cancel
              </Button>
              <Button type="submit">{dlg.item ? "Save changes" : "Create data source"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <RevealDialog data={reveal} onClose={() => setReveal(null)} />
    </>
  )
}

// ───────────────────────── trigger channels ─────────────────────────

const TRIGGER_MODE: Record<TriggerMode, string> = { mention: "When hortus is @mentioned", dm: "On direct messages", all: "On every message" }

function Triggers() {
  const db = useDb()
  const [dlg, setDlg] = React.useState<{ open: boolean; item: TriggerChannel | null }>({ open: false, item: null })
  const [name, setName] = React.useState("")
  const [integrationId, setIntegrationId] = React.useState("")
  const [ext, setExt] = React.useState("")
  const [mode, setMode] = React.useState<TriggerMode>("mention")
  const [conf, setConf] = React.useState<Confidentiality>("PRIVATE")
  const [integ, setInteg] = React.useState<Integrity>("TAINTED")
  const [acl, setAcl] = React.useState<Principal[]>([])
  const [workspaceId, setWorkspaceId] = React.useState("none")
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!dlg.open) return
    const t = dlg.item
    setName(t?.name ?? "")
    setIntegrationId(t?.integrationId ?? db.integrations[0]?.id ?? "")
    setExt(t?.externalChannelId ?? "")
    setMode(t?.triggerMode ?? "mention")
    setConf(t?.confidentiality ?? "PRIVATE")
    setInteg(t?.integrity ?? "TAINTED")
    setAcl(t?.acl ?? [])
    setWorkspaceId(t?.workspaceId ?? "none")
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dlg])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const r = saveTriggerChannel({
      id: dlg.item?.id ?? null,
      name,
      integrationId,
      externalChannelId: ext,
      triggerMode: mode,
      confidentiality: conf,
      integrity: integ,
      acl,
      workspaceId: workspaceId === "none" ? null : workspaceId,
    })
    if (!r.ok) return setError(r.error)
    toast.success(dlg.item ? "Chat trigger updated" : "Chat trigger added")
    setDlg((s) => ({ ...s, open: false }))
  }
  const remove = async (t: TriggerChannel) => {
    if (
      await confirm({
        title: `Delete chat trigger “${t.name}”?`,
        description: "Messages in this channel will no longer start sessions. Existing sessions are kept.",
        confirmText: "Delete",
        destructive: true,
      })
    ) {
      deleteTriggerChannel(t.id)
      toast.success("Chat trigger deleted")
    }
  }

  return (
    <>
      <PageHeader
        title="Chat triggers"
        description="Chat channels and repositories where people can start a Plan session by messaging hortus. Each one starts sessions in a single workspace."
        actions={
          <Button
            onClick={() => setDlg({ open: true, item: null })}
            disabled={db.integrations.length === 0}
            title={db.integrations.length === 0 ? "Connect an integration first" : undefined}
          >
            <PlusIcon /> New chat trigger
          </Button>
        }
      />
      {db.integrations.length === 0 && (
        <div className="mb-4">
          <Callout>
            Connect Slack, Discord or GitHub under{" "}
            <Link className="underline underline-offset-2" to="/settings/admin/integrations">
              Integrations
            </Link>{" "}
            first.
          </Callout>
        </div>
      )}
      {db.triggerChannels.length === 0 ? (
        <EmptyState
          icon={<HashIcon />}
          title="No chat triggers yet"
          description="Link a Slack or Discord channel or a GitHub repository so people can start sessions by messaging hortus."
        />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {db.triggerChannels.map((t) => {
            const w = db.workspaces.find((x) => x.id === t.workspaceId)
            return (
              <li key={t.id} className="flex items-start gap-3 px-4 py-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <HashIcon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium">{t.name}</span>
                    <Pill>{PLATFORM_LABEL[t.platform]}</Pill>
                    <ConfBadge value={t.confidentiality} />
                    <IntegrityBadge value={t.integrity} />
                    {!w && <Pill tone="amber">Not linked</Pill>}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    <span className="font-mono">{t.externalChannelId}</span> · {TRIGGER_MODE[t.triggerMode].toLowerCase()} ·{" "}
                    {w ? `starts sessions in ${w.name}` : "link it to a workspace to turn it on"}
                  </p>
                  {t.confidentiality === "PRIVATE" && <p className="mt-0.5 text-xs text-muted-foreground">Access list: {aclText(db, t.acl) || "nobody"}</p>}
                </div>
                <RowMenu label={`Actions for ${t.name}`}>
                  <DropdownMenuItem onSelect={() => setDlg({ open: true, item: t })}>
                    <PencilIcon /> Edit
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => void remove(t)}>
                    <Trash2Icon /> Delete
                  </DropdownMenuItem>
                </RowMenu>
              </li>
            )
          })}
        </ul>
      )}

      <Dialog open={dlg.open} onOpenChange={(o) => setDlg((s) => ({ ...s, open: o }))}>
        <DialogContent className={DLG}>
          <DialogHeader className="border-b px-5 py-4">
            <DialogTitle>{dlg.item ? `Edit ${dlg.item.name}` : "New chat trigger"}</DialogTitle>
            <DialogDescription>
              Only people with a linked hortus account who are members of the workspace can start sessions. Bots are ignored.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <div className={DLG_BODY}>
              <div className="grid gap-4 sm:grid-cols-2">
                <FieldBlock label="Name" htmlFor="tc-name">
                  <Input id="tc-name" value={name} onChange={(e) => (setName(e.target.value), setError(null))} placeholder="#eng-platform" />
                </FieldBlock>
                <FieldBlock label="Integration" htmlFor="tc-int">
                  <Select value={integrationId} onValueChange={(v) => (setIntegrationId(v), setError(null))} disabled={!!dlg.item}>
                    <SelectTrigger id="tc-int" className="w-full">
                      <SelectValue placeholder="Choose…" />
                    </SelectTrigger>
                    <SelectContent>
                      {db.integrations.map((i) => (
                        <SelectItem key={i.id} value={i.id}>
                          {i.name} ({PLATFORM_LABEL[i.platform]})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FieldBlock>
                <FieldBlock label="Channel or repository ID" htmlFor="tc-ext" hint="For example C02ENGPLAT (Slack) or acme/api (GitHub).">
                  <Input id="tc-ext" value={ext} onChange={(e) => (setExt(e.target.value), setError(null))} className="font-mono text-[0.8125rem]" />
                </FieldBlock>
                <FieldBlock label="Start a session" htmlFor="tc-mode">
                  <Select value={mode} onValueChange={(v) => setMode(v as TriggerMode)}>
                    <SelectTrigger id="tc-mode" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(TRIGGER_MODE) as TriggerMode[]).map((m) => (
                        <SelectItem key={m} value={m}>
                          {TRIGGER_MODE[m]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FieldBlock>
              </div>
              <FieldBlock label="Who can read this channel?">
                <ConfidentialityField idPrefix="tc-conf" value={conf} onChange={setConf} />
              </FieldBlock>
              {conf === "PRIVATE" && (
                <FieldBlock label="Access list" hint="Should match who can read the channel on the chat platform.">
                  <AclEditor value={acl} onChange={setAcl} />
                </FieldBlock>
              )}
              <FieldBlock label="Content trust">
                <IntegrityField
                  idPrefix="tc-int"
                  value={integ}
                  onChange={setInteg}
                  cleanHint="Only if every person who can post here is trusted to instruct the agent"
                />
              </FieldBlock>
              <FieldBlock
                label="Starts sessions in"
                htmlFor="tc-ws"
                hint="Every member of the workspace must be on the channel's access list. A channel can be linked to one workspace only."
              >
                <Select value={workspaceId} onValueChange={(v) => (setWorkspaceId(v), setError(null))}>
                  <SelectTrigger id="tc-ws" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No workspace (turned off)</SelectItem>
                    {db.workspaces.map((w) => (
                      <SelectItem key={w.id} value={w.id}>
                        {w.name} ({w.ownerKind === "group" ? `group ${ownerLabel(db, w)}` : `personal, ${ownerLabel(db, w)}`})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FieldBlock>
              {error && <Callout tone="rose">{error}</Callout>}
            </div>
            <DialogFooter className="border-t px-5 py-3">
              <Button type="button" variant="outline" onClick={() => setDlg((s) => ({ ...s, open: false }))}>
                Cancel
              </Button>
              <Button type="submit">{dlg.item ? "Save changes" : "Add chat trigger"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ───────────────────────── config sections ─────────────────────────

function NumRow({
  id,
  label,
  description,
  value,
  onSet,
  prefix,
  suffix,
  min = 0,
  max,
  integer = true,
  restart,
}: {
  id: string
  label: string
  description?: string
  value: number
  onSet: (c: HortusConfig, n: number) => void
  prefix?: string
  suffix?: string
  min?: number
  max?: number
  integer?: boolean
  restart?: boolean
}) {
  return (
    <Row
      label={
        <span className="flex flex-wrap items-center gap-2">
          {label} {restart && <Restart />}
        </span>
      }
      htmlFor={id}
      description={description}
    >
      <CommitInput
        id={id}
        type="number"
        prefix={prefix}
        suffix={suffix}
        value={value}
        onCommit={(v) => {
          const n = integer ? Math.floor(Number(v)) : Number(v)
          if (!Number.isFinite(n) || n < min || (max !== undefined && n > max))
            return bad(`Enter a number ${max !== undefined ? `between ${min} and ${max}` : `of at least ${min}`}.`)
          updateConfig((c) => onSet(c as HortusConfig, n))
          return okResult
        }}
      />
    </Row>
  )
}

function TextRow({
  id,
  label,
  description,
  value,
  onSet,
  restart,
  allowEmpty,
  placeholder,
}: {
  id: string
  label: string
  description?: string
  value: string
  onSet: (c: HortusConfig, v: string) => void
  restart?: boolean
  allowEmpty?: boolean
  placeholder?: string
}) {
  return (
    <Row
      label={
        <span className="flex flex-wrap items-center gap-2">
          {label} {restart && <Restart />}
        </span>
      }
      htmlFor={id}
      description={description}
    >
      <CommitInput
        id={id}
        value={value}
        allowEmpty={allowEmpty}
        placeholder={placeholder}
        className="[&_input]:font-mono [&_input]:text-[0.8125rem]"
        onCommit={(v) => updateConfig((c) => onSet(c as HortusConfig, v))}
      />
    </Row>
  )
}

const HARD_BLOCKED = ["127.0.0.0/8", "::1/128", "0.0.0.0/8", "169.254.0.0/16", "169.254.169.254", "fe80::/10", "fd00:ec2::254"]

function AdminNetwork() {
  const db = useDb()
  const n = db.config.network
  const saved = () => toast.success("Network rules updated. Running sessions are re-checked immediately.")
  return (
    <>
      <PageHeader
        title="Network"
        description="What the agent's sandboxes can reach. By default they can use the public internet and nothing private. Changes here apply immediately, including to running sessions: connections that are no longer allowed are dropped."
      />
      <Section title="How the rules combine" description="Rules are applied from top to bottom. A rule higher up always wins over the ones below it.">
        <ol className="divide-y rounded-xl border bg-card text-sm">
          {[
            ["Never reachable", "Built in and can't be changed: this server itself, link-local addresses and cloud metadata services."],
            ["Blocked for everyone", "Ranges you list below. They win over every allow rule, including per-workspace ones."],
            ["Allowed", "Internal ranges allowed for every workspace (below) or for a single workspace (in its Network settings)."],
            ["Everything else", "The public internet is reachable. Private and internal ranges (such as 10.0.0.0/8 or 192.168.0.0/16) are blocked."],
          ].map(([t, d], i) => (
            <li key={t} className="flex gap-3 px-4 py-3">
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium tabular-nums">{i + 1}</span>
              <span>
                <span className="font-medium">{t}</span>
                <span className="block text-[0.8125rem] text-muted-foreground">{d}</span>
              </span>
            </li>
          ))}
        </ol>
      </Section>
      <Section title="Never reachable (built in)" description="For reference. These can't be overridden by any setting.">
        <div className="flex flex-wrap gap-1.5 rounded-xl border bg-card p-4">
          {HARD_BLOCKED.map((r) => (
            <Pill key={r}>
              <span className="font-mono">{r}</span>
            </Pill>
          ))}
          <Pill>this server's own addresses</Pill>
        </div>
      </Section>
      <Section
        title="Blocked for everyone"
        description="Extra ranges no sandbox may ever reach. This list overrides every allow rule, so only add ranges that no workspace should be able to open up. Private ranges are already blocked by default and don't need to be listed."
      >
        <div className="rounded-xl border bg-card p-4">
          <StringListEditor
            label="IP range to block"
            placeholder="10.50.0.0/16"
            value={n.egress_deny_cidrs}
            validate={(v) => validateCidr(v) ?? (n.egress_deny_cidrs.includes(v) ? "Already in the list." : null)}
            onChange={(v) => (updateConfig((c) => void (c.network.egress_deny_cidrs = v)), saved())}
          />
          {n.egress_deny_cidrs.length === 0 && <p className="mt-2 text-xs text-muted-foreground">None. Only the built-in and default blocks apply.</p>}
        </div>
      </Section>
      <Section
        title="Allowed for every workspace"
        description="Internal ranges that all workspaces may reach, optionally limited to ports. Anything in “Blocked for everyone” still wins. While any range is listed here, every Execution session on this instance gets automatic safety checks, so prefer per-workspace rules."
      >
        <div className="rounded-xl border bg-card p-4">
          <CidrEditor value={n.egress_allow_cidrs} onChange={(v) => (updateConfig((c) => void (c.network.egress_allow_cidrs = v)), saved())} />
          {n.egress_allow_cidrs.length === 0 && (
            <p className="mt-2 text-xs text-muted-foreground">None. Per-workspace exceptions are set in each workspace's Network settings.</p>
          )}
        </div>
      </Section>
      <Section title="DNS" description="Sandboxes resolve names only through hortus. Direct DNS (port 53) is always blocked.">
        <div className="space-y-4 rounded-xl border bg-card p-4">
          <FieldBlock label="Public resolvers">
            <StringListEditor
              label="Resolver address"
              placeholder="1.1.1.1:53"
              value={n.dns_resolvers}
              validate={(v) =>
                /^[0-9a-fA-F.:[\]]+$/.test(v) ? (n.dns_resolvers.includes(v) ? "Already in the list." : null) : "Enter an IP address, optionally with :port."
              }
              onChange={(v) =>
                v.length === 0 ? void toast.error("Keep at least one resolver.") : (updateConfig((c) => void (c.network.dns_resolvers = v)), saved())
              }
            />
          </FieldBlock>
          <FieldBlock
            label="Internal domain names"
            hint="Names under these domains are looked up on your internal network. Results still have to pass the allow rules above."
          >
            <DnsZoneEditor value={n.internal_dns_zones} onChange={(v) => (updateConfig((c) => void (c.network.internal_dns_zones = v)), saved())} />
          </FieldBlock>
        </div>
      </Section>
    </>
  )
}

function Limits() {
  const db = useDb()
  const l = db.config.limits
  return (
    <>
      <PageHeader title="Budgets & limits" description="Instance-wide spending caps and the defaults that new workspaces and sessions start with." />
      <Section title="Spending" description={`Budgets reset every day at ${resetTime()}.`}>
        <Rows>
          <NumRow
            id="l-global"
            label="Global daily budget"
            description="Hard cap across every workspace. When reached, all model calls stop until the reset. Applies immediately."
            prefix="$"
            suffix="/ day"
            value={l.global_daily_usd}
            min={1}
            integer={false}
            onSet={(c, n) => (c.limits.global_daily_usd = n)}
          />
          <NumRow
            id="l-ws"
            label="Default workspace daily budget"
            description="Starting budget and ceiling for newly created workspaces."
            prefix="$"
            suffix="/ day"
            value={l.default_workspace_daily_usd}
            min={1}
            integer={false}
            restart
            onSet={(c, n) => (c.limits.default_workspace_daily_usd = n)}
          />
          <NumRow
            id="l-sess"
            label="Default session budget"
            description="Used when a workspace has no default of its own."
            prefix="$"
            value={l.default_session_usd}
            min={0.1}
            integer={false}
            restart
            onSet={(c, n) => (c.limits.default_session_usd = n)}
          />
        </Rows>
      </Section>
      <Section title="Sessions">
        <Rows>
          <NumRow
            id="l-turns"
            label="Default max turns"
            suffix="turns"
            value={l.default_max_turns}
            min={1}
            restart
            onSet={(c, n) => (c.limits.default_max_turns = n)}
          />
          <NumRow
            id="l-plan-to"
            label="Plan turn timeout"
            description="A Plan turn is interrupted after this long."
            suffix="min"
            value={l.default_plan_timeout_min}
            min={1}
            restart
            onSet={(c, n) => (c.limits.default_plan_timeout_min = n)}
          />
          <NumRow
            id="l-exec-to"
            label="Execution turn timeout"
            suffix="min"
            value={l.default_execution_timeout_min}
            min={1}
            restart
            onSet={(c, n) => (c.limits.default_execution_timeout_min = n)}
          />
          <NumRow
            id="l-close"
            label="Close inactive sessions after"
            description="Sessions left waiting this long are closed automatically."
            suffix="days"
            value={l.inactive_session_close_days}
            min={1}
            restart
            onSet={(c, n) => (c.limits.inactive_session_close_days = n)}
          />
        </Rows>
      </Section>
      <Section title="Schedules & workspaces">
        <Rows>
          <NumRow
            id="l-sched"
            label="Minimum schedule interval"
            description="Schedules that would run more often are rejected."
            suffix="min"
            value={l.min_schedule_interval_min}
            min={1}
            restart
            onSet={(c, n) => (c.limits.min_schedule_interval_min = n)}
          />
          <NumRow
            id="l-pws"
            label="Personal workspaces per user"
            description="System Admins can create more on a user's behalf."
            value={l.max_personal_workspaces_per_user}
            min={0}
            max={100}
            restart
            onSet={(c, n) => (c.limits.max_personal_workspaces_per_user = n)}
          />
        </Rows>
      </Section>
    </>
  )
}

function System() {
  const db = useDb()
  const c = db.config
  return (
    <>
      <PageHeader
        title="System"
        description="How the hortus server itself runs. Changes are saved right away; most take effect the next time the server restarts."
      />
      <div className="mb-6">
        <Callout>
          Settings marked <Restart /> take effect after the hortus server restarts. Network rules and the global daily budget are the exceptions: they apply
          live.
        </Callout>
      </div>
      <Section title="Console" description="How this web interface is served.">
        <Rows>
          <TextRow
            id="s-listen"
            label="Listen address"
            description="Keep it on localhost unless TLS or a trusted proxy is configured."
            value={c.console.listen}
            restart
            onSet={(x, v) => (x.console.listen = v)}
          />
          <TextRow
            id="s-base"
            label="Public URL"
            description="Used in notification links and passkey registration."
            value={c.console.base_url}
            restart
            onSet={(x, v) => (x.console.base_url = v)}
          />
          <Row
            label={
              <span className="flex flex-wrap items-center gap-2">
                Serve HTTPS directly <Restart />
              </span>
            }
            htmlFor="s-tls"
            description="Turn on to have hortus terminate TLS with your certificate."
          >
            <Switch
              id="s-tls"
              checked={!!c.console.tls}
              onCheckedChange={(on) => {
                updateConfig((x) => void (x.console.tls = on ? { cert: "/etc/hortus/tls/cert.pem", key: "/etc/hortus/tls/key.pem" } : null))
                toast.success("Saved")
              }}
            />
          </Row>
          {c.console.tls && (
            <>
              <TextRow id="s-cert" label="Certificate file" value={c.console.tls.cert} restart onSet={(x, v) => x.console.tls && (x.console.tls.cert = v)} />
              <TextRow id="s-key" label="Private key file" value={c.console.tls.key} restart onSet={(x, v) => x.console.tls && (x.console.tls.key = v)} />
            </>
          )}
          <Row
            label={
              <span className="flex flex-wrap items-center gap-2">
                Trust reverse-proxy headers <Restart />
              </span>
            }
            htmlFor="s-proxy"
            description="Only enable when hortus is reachable exclusively through your own reverse proxy."
          >
            <Switch
              id="s-proxy"
              checked={c.console.trust_proxy}
              onCheckedChange={(on) => {
                updateConfig((x) => void (x.console.trust_proxy = on))
                toast.success("Saved")
              }}
            />
          </Row>
        </Rows>
      </Section>
      <SshServer />
      <WebHosting />
      <Section title="Sandboxes" description="Every session runs in its own isolated sandbox. Set how big each one is and how many may run at once.">
        <Rows>
          <NumRow id="v-cpus" label="CPU cores per sandbox" value={c.vm.cpus} min={1} max={64} restart onSet={(x, n) => (x.vm.cpus = n)} />
          <NumRow id="v-mem" label="Memory per sandbox" suffix="MB" value={c.vm.mem_mb} min={512} restart onSet={(x, n) => (x.vm.mem_mb = n)} />
          <NumRow
            id="v-scratch"
            label="Temporary disk per sandbox"
            suffix="MB"
            value={c.vm.scratch_mb}
            min={256}
            restart
            onSet={(x, n) => (x.vm.scratch_mb = n)}
          />
          <NumRow
            id="v-conc"
            label="Sessions running at once"
            description="Further sessions wait in a queue for a free slot."
            value={c.vm.max_concurrent}
            min={1}
            max={256}
            restart
            onSet={(x, n) => (x.vm.max_concurrent = n)}
          />
          <NumRow
            id="v-login"
            label="Secure browsers at once"
            description="Used when someone saves a browser login as a credential."
            value={c.vm.max_login}
            min={0}
            max={64}
            restart
            onSet={(x, n) => (x.vm.max_login = n)}
          />
          <NumRow
            id="v-inspect"
            label="Diff viewers at once"
            description="Used by the Files → Changes tab."
            value={c.vm.max_inspect}
            min={0}
            max={64}
            restart
            onSet={(x, n) => (x.vm.max_inspect = n)}
          />
          <NumRow
            id="v-inspect-idle"
            label="Diff viewer idle timeout"
            suffix="s"
            value={c.vm.inspect_idle_timeout_s}
            min={5}
            restart
            onSet={(x, n) => (x.vm.inspect_idle_timeout_s = n)}
          />
          <NumRow
            id="v-shell"
            label="SSH sandboxes at once"
            description="One per person and workspace while connected. Idle ones are shut down first to make room."
            value={c.vm.max_shell}
            min={0}
            max={256}
            restart
            onSet={(x, n) => (x.vm.max_shell = n)}
          />
          <NumRow
            id="v-shell-idle"
            label="Keep idle SSH sandboxes for"
            description="After the last SSH connection closes, so reconnecting is quick."
            suffix="min"
            value={c.vm.shell_idle_timeout_min}
            min={1}
            restart
            onSet={(x, n) => (x.vm.shell_idle_timeout_min = n)}
          />
          <NumRow
            id="v-web"
            label="Web sandboxes at once"
            description="One per workspace that hosts web apps. When all are in use, other workspaces can't start apps; running ones are never stopped to make room."
            value={c.vm.max_web}
            min={0}
            max={256}
            restart
            onSet={(x, n) => (x.vm.max_web = n)}
          />
          <NumRow id="v-web-cpus" label="CPU cores per web sandbox" value={c.vm.web_cpus} min={1} max={64} restart onSet={(x, n) => (x.vm.web_cpus = n)} />
          <NumRow id="v-web-mem" label="Memory per web sandbox" suffix="MB" value={c.vm.web_mem_mb} min={256} restart onSet={(x, n) => (x.vm.web_mem_mb = n)} />
          <NumRow
            id="v-web-scratch"
            label="Temporary disk per web sandbox"
            description="For files apps write outside /workspace. Cleared when the sandbox restarts."
            suffix="MB"
            value={c.vm.web_scratch_mb}
            min={256}
            restart
            onSet={(x, n) => (x.vm.web_scratch_mb = n)}
          />
          <NumRow
            id="v-idle"
            label="Put idle sandboxes to sleep after"
            description="The session stays open; its sandbox wakes up again on the next message."
            suffix="min"
            value={c.vm.idle_timeout_min}
            min={1}
            restart
            onSet={(x, n) => (x.vm.idle_timeout_min = n)}
          />
          <NumRow id="v-boot" label="Boot timeout" suffix="s" value={c.vm.boot_timeout_s} min={5} restart onSet={(x, n) => (x.vm.boot_timeout_s = n)} />
          <TextRow id="v-img" label="Sandbox image directory" value={c.vm.image_dir} restart onSet={(x, v) => (x.vm.image_dir = v)} />
        </Rows>
      </Section>
      <Section title="Workspace storage">
        <Rows>
          <TextRow
            id="w-root"
            label="Workspaces directory"
            description="Where workspace files live on the host. Moving it requires moving the data yourself."
            value={c.workspaces.root_dir}
            restart
            onSet={(x, v) => (x.workspaces.root_dir = v)}
          />
          <NumRow
            id="w-quota"
            label="Default disk quota"
            description="For newly created workspaces."
            suffix="MB"
            value={c.workspaces.default_quota_mb}
            min={64}
            restart
            onSet={(x, n) => (x.workspaces.default_quota_mb = n)}
          />
          <NumRow
            id="w-free"
            label="Minimum free server disk"
            description={`No session starts when the server has less free space than this. Currently free: ${mb(db.hostFreeDiskMb)}.`}
            suffix="MB"
            value={c.workspaces.min_free_disk_mb}
            min={0}
            restart
            onSet={(x, n) => (x.workspaces.min_free_disk_mb = n)}
          />
          <NumRow
            id="w-upload"
            label="Largest upload"
            suffix="MB"
            value={c.workspaces.max_upload_mb}
            min={1}
            restart
            onSet={(x, n) => (x.workspaces.max_upload_mb = n)}
          />
        </Rows>
      </Section>
      <InstructionsConfigSection />
    </>
  )
}

function InstructionsConfigSection() {
  const db = useDb()
  const ins = db.config.instructions

  const commitField =
    (key: keyof HortusConfig["instructions"], label: string, min: number, max?: number) =>
    (raw: string): Result => {
      const n = Number(raw)
      if (!raw.trim() || !Number.isInteger(n) || n < min || (max !== undefined && n > max)) {
        return bad(`${label}: enter a whole number ${max !== undefined ? `between ${min} and ${max}` : `of at least ${min}`}.`)
      }
      const next = { ...ins, [key]: n }
      const err = validateInstructionsConfig(next)
      if (err) return bad(err)
      updateConfig((c) => {
        c.instructions[key] = n
      })
      return okResult
    }

  const fields: {
    id: string
    key: keyof HortusConfig["instructions"]
    label: string
    description: string
    suffix?: string
    min: number
    max?: number
  }[] = [
    {
      id: "ins-read",
      key: "max_read_kb",
      label: "Largest instruction or skill file to read",
      description: "Files larger than this are skipped before reading. Must be at least the per-file and skill caps below.",
      suffix: "KB",
      min: 1,
    },
    {
      id: "ins-file",
      key: "max_file_kb",
      label: "Max size per instruction file",
      description: "Each AGENTS.md, CLAUDE.md, or rule file is shortened beyond this size.",
      suffix: "KB",
      min: 1,
    },
    {
      id: "ins-total",
      key: "max_total_kb",
      label: "Total workspace instructions per session",
      description: "Combined limit across all auto-loaded workspace instruction files in one session.",
      suffix: "KB",
      min: 1,
    },
    {
      id: "ins-skill-count",
      key: "skill_max_count",
      label: "Max skills listed in a session",
      description: "How many skill names and descriptions are shared with the agent.",
      min: 1,
    },
    {
      id: "ins-skill-cat",
      key: "skill_catalog_kb",
      label: "Total skill descriptions budget",
      description: "Combined size limit for all skill names and short descriptions sent to the agent.",
      suffix: "KB",
      min: 1,
    },
    {
      id: "ins-skill-body",
      key: "skill_body_kb",
      label: "Max size per skill when run",
      description: "Instructions loaded when someone runs a /skill command.",
      suffix: "KB",
      min: 1,
    },
    {
      id: "ins-depth1",
      key: "max_depth1_dirs",
      label: "Top-level folders scanned",
      description: "How many top-level folders in a workspace are scanned for instructions and skills.",
      min: 1,
    },
    {
      id: "ins-entries",
      key: "max_entries_per_skill_dir",
      label: "Entries scanned per skills or rules folder",
      description: "Maximum skills, commands, or .claude/rules/ files scanned in a single directory.",
      min: 1,
    },
    {
      id: "ins-personal",
      key: "max_personal_skills_per_user",
      label: "Personal skills per user",
      description: "Maximum number of reusable personal skills each person can save in their account.",
      min: 1,
      max: 500,
    },
  ]

  return (
    <Section
      title="Instructions & skills"
      description="Size and scanning limits for personal skills, workspace instruction files (AGENTS.md / CLAUDE.md), and workspace skills."
    >
      <Rows>
        {fields.map((f) => (
          <Row
            key={f.key}
            label={
              <span className="flex flex-wrap items-center gap-2">
                {f.label} <Restart />
              </span>
            }
            htmlFor={f.id}
            description={f.description}
          >
            <CommitInput id={f.id} type="number" suffix={f.suffix} value={ins[f.key]} onCommit={commitField(f.key, f.label, f.min, f.max)} />
          </Row>
        ))}
      </Rows>
    </Section>
  )
}

function WebHosting() {
  const db = useDb()
  const wcfg = db.config.web
  const saved = () => toast.success("Saved")
  const [draft, setDraft] = React.useState(wcfg.base_domain ?? "")
  React.useEffect(() => {
    if (window.location.hash === "#web-hosting") document.getElementById("web-hosting")?.scrollIntoView({ block: "start" })
  }, [])
  const consoleHost = (() => {
    try {
      return new URL(db.config.console.base_url).hostname
    } catch {
      return ""
    }
  })()
  const domainError = (v: string): string | null => {
    const d = v.trim().toLowerCase()
    if (!d) return "Enter a domain such as apps.example.net."
    if (/[:/]/.test(d)) return "Enter just the domain, without https://, a port or a path."
    if (/^\d+(\.\d+){3}$/.test(d) || d.includes("[")) return "Use a domain name, not an IP address."
    if (!d.split(".").every((label) => SUBDOMAIN_RE.test(label))) return "That isn't a valid domain name."
    if (consoleHost.endsWith(`.${d}`))
      return `The Console (${consoleHost}) can't be under this domain. Use a sibling domain such as apps.${consoleHost.split(".").slice(-2).join(".")}.`
    return null
  }
  const draftError = draft.trim() ? domainError(draft) : null
  const setOn = async (on: boolean) => {
    if (on) {
      setWebHosting(draft.trim().toLowerCase())
      saved()
      return
    }
    const live = liveWebSandboxes(db).length
    const ok = await confirm({
      title: "Turn off web hosting?",
      description: `Every web app on this server stops being reachable${live ? ` and ${live === 1 ? "the running web sandbox is" : `all ${live} running web sandboxes are`} stopped` : ""}. Pending requests to host apps are cancelled. Apps and their settings are kept; Workspace Admins can still turn them off or delete them.`,
      confirmText: "Turn off",
      destructive: true,
    })
    if (!ok) return
    setDraft(wcfg.base_domain ?? "")
    setWebHosting(null)
    saved()
  }
  const nested = !!wcfg.base_domain && wcfg.base_domain.endsWith(`.${consoleHost}`)
  return (
    <Section
      id="web-hosting"
      className="scroll-mt-4"
      title="Web hosting"
      description="Lets workspaces host web apps, APIs and dashboards at their own addresses. Each workspace's apps run in one sandbox with only that workspace's files."
    >
      <Rows>
        <Row
          label={
            <span className="flex flex-wrap items-center gap-2">
              Allow web apps <Restart />
            </span>
          }
          htmlFor="web-on"
          description={
            wcfg.base_domain
              ? "When off, existing apps stop being reachable. Workspace Admins can still turn them off or delete them."
              : "Enter the domain for apps below first."
          }
        >
          <Switch
            id="web-on"
            checked={!!wcfg.base_domain}
            disabled={!wcfg.base_domain && (!draft.trim() || !!draftError)}
            onCheckedChange={(v) => void setOn(v)}
          />
        </Row>
        {!wcfg.base_domain && (
          <Row
            label="Domain for apps"
            htmlFor="web-domain-draft"
            description={
              <>
                Each app gets an address under it, such as docs-a1b2.apps.example.com. You'll need a wildcard DNS record and TLS certificate for it pointing at
                this server. Use localhost to try it out on this machine.
                {draftError && (
                  <span id="web-domain-error" role="alert" className="mt-1 block text-destructive">
                    {draftError}
                  </span>
                )}
              </>
            }
          >
            <Input
              id="web-domain-draft"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="apps.example.com"
              aria-invalid={!!draftError}
              aria-describedby={draftError ? "web-domain-error" : undefined}
              className="w-full font-mono text-[0.8125rem] sm:w-64"
              spellCheck={false}
            />
          </Row>
        )}
        {wcfg.base_domain && (
          <>
            <Row
              label={
                <span className="flex flex-wrap items-center gap-2">
                  Domain for apps <Restart />
                </span>
              }
              htmlFor="web-domain"
              description={`Each app gets an address under it, such as docs-a1b2.${wcfg.base_domain}. Point a wildcard DNS record (*.${wcfg.base_domain}) and a wildcard TLS certificate at this server. Use localhost to try it out on this machine.`}
            >
              <CommitInput
                id="web-domain"
                value={wcfg.base_domain}
                className="[&_input]:font-mono [&_input]:text-[0.8125rem]"
                onCommit={(v) => {
                  const err = domainError(v)
                  if (err) return { ok: false, error: err }
                  const next = v.trim().toLowerCase()
                  if (next === wcfg.base_domain) return
                  void confirm({
                    title: "Change the domain for apps?",
                    description: `Every web app gets a new address under ${next}, and links people already have stop working. Set up the wildcard DNS record and TLS certificate for *.${next} first.`,
                    confirmText: "Change domain",
                  }).then((ok) => {
                    if (ok) {
                      updateConfig((x) => void (x.web.base_domain = next))
                      toast.success("Saved")
                    }
                  })
                  return { ok: false, error: "" }
                }}
              />
            </Row>
            <NumRow
              id="web-max-sites"
              label="Apps per workspace"
              value={wcfg.max_sites_per_workspace}
              min={1}
              max={100}
              restart
              onSet={(x, n) => (x.web.max_sites_per_workspace = n)}
            />
            <NumRow
              id="web-conns"
              label="Open connections per app"
              description="Visitors beyond this get a “try again later” page."
              value={wcfg.max_conns_per_site}
              min={1}
              restart
              onSet={(x, n) => (x.web.max_conns_per_site = n)}
            />
            <NumRow
              id="web-body"
              label="Largest upload to an app"
              suffix="MB"
              value={wcfg.max_request_body_mb}
              min={1}
              restart
              onSet={(x, n) => (x.web.max_request_body_mb = n)}
            />
            <NumRow
              id="web-timeout"
              label="Wait for an app to answer"
              description="If an app takes longer to start replying, the visitor gets a timeout error."
              suffix="s"
              value={wcfg.request_timeout_s}
              min={1}
              restart
              onSet={(x, n) => (x.web.request_timeout_s = n)}
            />
            <NumRow
              id="web-idle"
              label="Close silent live connections after"
              description="Live updates and WebSockets with no traffic in either direction."
              suffix="s"
              value={wcfg.stream_idle_timeout_s}
              min={10}
              restart
              onSet={(x, n) => (x.web.stream_idle_timeout_s = n)}
            />
          </>
        )}
      </Rows>
      {wcfg.base_domain && (
        <>
          <h3 className="mt-5 mb-2 text-sm font-medium">Limits for public apps</h3>
          <p className="mb-3 text-[0.8125rem] text-muted-foreground">
            Public apps can be opened without signing in, so each visitor's address is limited to protect the server.
          </p>
          <Rows>
            <NumRow
              id="web-rpm"
              label="Requests per minute per visitor"
              value={wcfg.public_rate_limit_rpm}
              min={1}
              restart
              onSet={(x, n) => (x.web.public_rate_limit_rpm = n)}
            />
            <NumRow
              id="web-ipconns"
              label="Open connections per visitor"
              value={wcfg.public_max_conns_per_ip}
              min={1}
              restart
              onSet={(x, n) => (x.web.public_max_conns_per_ip = n)}
            />
            <NumRow
              id="web-stream"
              label="Longest live connection"
              description="Live updates and WebSockets to public apps are closed after this long; visitors' pages usually reconnect by themselves."
              suffix="min"
              value={wcfg.public_max_stream_min}
              min={1}
              restart
              onSet={(x, n) => (x.web.public_max_stream_min = n)}
            />
          </Rows>
        </>
      )}
      {nested && (
        <div className="mt-3">
          <Callout tone="amber">
            The app domain is inside the Console's domain. Apps could then show passkey prompts for the Console. A sibling domain (such as apps.example.net next
            to hortus.example.net) is safer.
          </Callout>
        </div>
      )}
    </Section>
  )
}

const isLoopback = (listen: string) => /^(127\.|localhost|\[::1\]|::1)/.test(listen)

function SshServer() {
  const db = useDb()
  const s = db.config.ssh
  const saved = () => toast.success("Saved")
  // Remember the address so turning SSH off and on again keeps a custom one.
  const [lastListen, setLastListen] = React.useState(s.listen ?? "0.0.0.0:2222")
  const setListen = (x: HortusConfig, v: string) => {
    x.ssh.listen = v
    if (!isLoopback(v)) x.ssh.proxy_protocol = false // only safe when nothing outside this machine can connect directly
  }
  const setOn = (on: boolean) => {
    if (!on && s.listen) setLastListen(s.listen)
    updateConfig((x) => void (x.ssh.listen = on ? lastListen : null))
    saved()
  }
  return (
    <Section
      title="SSH server"
      description="Lets members connect to their workspaces with SSH, SFTP and code editors. Each connection runs in a private sandbox with no hortus credentials."
    >
      <Rows>
        <Row
          label={
            <span className="flex flex-wrap items-center gap-2">
              Allow SSH connections <Restart />
            </span>
          }
          htmlFor="ssh-on"
          description="Workspace Admins can still turn SSH off for individual workspaces."
        >
          <Switch id="ssh-on" checked={!!s.listen} onCheckedChange={setOn} />
        </Row>
        {s.listen && (
          <>
            <TextRow
              id="ssh-listen"
              label="Listen address"
              description="Address and port the SSH server accepts connections on."
              value={s.listen}
              restart
              onSet={setListen}
            />
            <TextRow
              id="ssh-public"
              label="Address shown to users"
              description="Leave empty to use the Console's host name with the port above. Set it when users reach SSH through another host or port."
              value={s.public_host ?? ""}
              allowEmpty
              placeholder="ssh.example.net:22"
              restart
              onSet={(x, v) => (x.ssh.public_host = v.trim() || null)}
            />
            <Row
              label={
                <span className="flex flex-wrap items-center gap-2">
                  Behind a TCP proxy <Restart />
                </span>
              }
              htmlFor="ssh-proxy"
              description={
                isLoopback(s.listen)
                  ? "Turn on when a load balancer forwards SSH with the PROXY protocol, so rate limits and the connection list see real client addresses."
                  : "Only available when the listen address is on this machine (such as 127.0.0.1:2222), so outsiders can't fake their address."
              }
            >
              <Switch
                id="ssh-proxy"
                checked={s.proxy_protocol && isLoopback(s.listen)}
                disabled={!isLoopback(s.listen)}
                onCheckedChange={(on) => (updateConfig((x) => void (x.ssh.proxy_protocol = on)), saved())}
              />
            </Row>
            <NumRow
              id="ssh-ka"
              label="Check that clients are alive every"
              description={`Connections from computers that went to sleep or lost network are closed after ${s.keepalive_count_max} missed checks.`}
              suffix="s"
              value={s.keepalive_interval_s}
              min={5}
              restart
              onSet={(x, n) => (x.ssh.keepalive_interval_s = n)}
            />
            <Row label="Server fingerprint" description="Users compare this with what their SSH client shows the first time they connect.">
              <span className="max-w-64 truncate font-mono text-xs text-muted-foreground" title={db.sshHostKeyFingerprint}>
                {db.sshHostKeyFingerprint}
              </span>
              <CopyButton text={db.sshHostKeyFingerprint} label="Copy fingerprint" />
            </Row>
          </>
        )}
      </Rows>
      {s.listen && isLoopback(s.listen) && !s.public_host && !s.proxy_protocol && (
        <div className="mt-3">
          <Callout tone="amber">
            The SSH server only listens on this machine, so the commands shown to users won't work from their computers. Set “Address shown to users”, put a TCP
            proxy in front, or listen on 0.0.0.0.
          </Callout>
        </div>
      )}
    </Section>
  )
}

export function AdminSection({ section }: { section: string }) {
  switch (section) {
    case "overview":
      return <Overview />
    case "users":
      return <Users />
    case "invites":
      return <Invites />
    case "groups":
      return <Groups />
    case "workspaces":
      return <AdminWorkspaces />
    case "integrations":
      return <Integrations />
    case "dofs":
      return <Dofs />
    case "triggers":
      return <Triggers />
    case "credentials":
      return (
        <>
          <PageHeader
            title="Credentials"
            description="Global credentials can be enabled on any workspace whose members are all on the access list. As a System Admin you can also edit or delete credentials owned by groups and users."
          />
          <CredentialsManager filter={(c) => c.scope === "global"} defaultScope="global" title="Global credentials" />
          <CredentialsManager
            filter={(c) => c.scope !== "global"}
            defaultScope="global"
            hideCreate
            title="Group and personal credentials"
            description="Owned by groups and individual users. Secret values are never displayed."
            emptyText="No group or personal credentials exist yet."
          />
        </>
      )
    case "mcp":
      return (
        <>
          <PageHeader title="Connectors" description="Global connectors can be enabled on any workspace whose members are all on the access list." />
          <McpManager filter={(m) => m.scope === "global"} defaultScope="global" title="Global connectors" />
          <McpManager
            filter={(m) => m.scope !== "global"}
            defaultScope="global"
            hideCreate
            title="Group and personal connectors"
            description="Owned by groups and individual users."
          />
        </>
      )
    case "providers":
      return <AiModels />
    case "network":
      return <AdminNetwork />
    case "limits":
      return <Limits />
    case "system":
      return <System />
    default:
      return null
  }
}
