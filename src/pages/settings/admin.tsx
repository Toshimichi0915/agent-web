import { cn } from "cn"
import {
  CirclePauseIcon,
  CirclePlayIcon,
  ContainerIcon,
  CpuIcon,
  GlobeIcon,
  KeyRoundIcon,
  PencilIcon,
  PlusIcon,
  RadioIcon,
  RotateCwIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SquareTerminalIcon,
  TicketIcon,
  Trash2Icon,
  UserIcon,
  UsersIcon,
} from "lucide-react"
import * as React from "react"
import { Link } from "react-router"

import {
  CidrEditor,
  DialogForm,
  DnsZoneEditor,
  FieldBlock,
  FormDialog,
  RadioCards,
  StringListEditor,
  useEdit,
  validateCidr,
  type Pending,
} from "@/components/editors"
import { AdminRelay } from "@/components/relay"
import { CredentialsManager, McpManager } from "@/components/resources"
import { CheckSandboxesList } from "@/components/schedule-checks"
import { ServiceSandboxesList } from "@/components/services"
import { BlockedNotice } from "@/components/sessions"
import {
  BlockedDialog,
  Callout,
  CommitInput,
  CopyButton,
  CopyField,
  EmptyState,
  IconBtn,
  NOT_BLOCKED,
  PageHeader,
  Pill,
  PLATFORM_NAME,
  PLATFORMS,
  RevealDialog,
  Row,
  RowButton,
  RowMenu,
  Rows,
  Section,
  toastResult,
  UnavailableMenuItem,
  type Reveal,
} from "@/components/shared"
import { ShellsList, SshKeysList } from "@/components/ssh"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { WebSandboxesList } from "@/components/web"
import { useBusy } from "@/hooks/use-busy"
import {
  addGroupMember,
  createInvite,
  createWorkspace,
  deleteGroup,
  removeGroupMember,
  resetUserPassword,
  revokeInvite,
  saveGroup,
  setExternalId,
  setGlobalDailyUsd,
  setGroupAdmin,
  setPaused,
  setUserDisabled,
  setUserRole,
  setWebHosting,
  updateConfig,
  updateWorkspace,
  validateInstructionsConfig,
  type Result,
} from "@/lib/actions"
import { fullTime, isPast, listAnd, mb, plural, relTime, resetTime, usd } from "@/lib/format"
import { activeAdmins, dailyUsage, isOnlyAdmin, ownerLabel, uncoveredFor, userName } from "@/lib/perms"
import { defaultPreset, presetNeedsSetup, workspacePreset } from "@/lib/presets"
import {
  effectiveSiteCap,
  eligibleActiveSites,
  isActiveCustomDomainStatus,
  isLikelyApexDomain,
  RELAY_STATUS_META,
  relayConnected,
  relayControlHost,
  relayEnabled,
  relayPlanLabel,
  relaySshActive,
} from "@/lib/relay"
import { purgeImageCache, setServicesFeature } from "@/lib/service-actions"
import { isHostedHere, liveServiceSandboxes, servicesOn } from "@/lib/services"
import { startBlocked } from "@/lib/sessions"
import { liveSshSandboxes, sshEndpoint } from "@/lib/ssh"
import { confirm, getMe, useDb, useMe } from "@/lib/store"
import { toast } from "@/lib/toast"
import type { CidrRule, Db, Group, HortusConfig, ID, Platform, RegistryMirror, Role, User, Workspace } from "@/lib/types"
import { liveWebSandboxes, SUBDOMAIN_RE, webHostingOn } from "@/lib/web"
import { confirmDeleteWorkspace } from "./account"
import { AiModels } from "./providers"
import { ChatTriggers, DataSources, Integrations } from "./sources"

function onlyAdminNote(db: Db, userId: ID, groups: Group[] = db.groups): string {
  const only = groups.filter((g) => isOnlyAdmin(db, g.id, userId))
  if (!only.length) return ""
  const one = only.length === 1
  const owning = db.workspaces.some((w) => w.ownerKind === "group" && only.some((g) => g.id === w.ownerId))
  return `${userName(db, userId)} is the only admin of ${listAnd(only.map((g) => g.name))}. ${
    owning
      ? `Web apps and services in ${one ? "its" : "their"} workspaces stop, scheduled runs there are blocked and nobody can manage those workspaces until someone else is made an admin. That admin then has to start the web apps and services again.`
      : `Until someone else is made an admin, nobody can manage ${one ? "that group" : "those groups"}.`
  }`
}

function ExternalIdsForm({ user, onDone }: { user: User; onDone: () => void }) {
  const [vals, setVals] = React.useState<Record<Platform, string>>({
    slack: user.externalIds.slack ?? "",
    discord: user.externalIds.discord ?? "",
    github: user.externalIds.github ?? "",
  })
  return (
    <DialogForm
      title={`Linked chat accounts for ${user.username}`}
      description="hortus uses these IDs to recognise the user in Slack, Discord and GitHub. Leave a field empty to unlink."
      submitLabel="Save"
      save={async (): Promise<Result> => {
        for (const p of PLATFORMS) {
          if (vals[p].trim() === (user.externalIds[p] ?? "")) continue
          const r = setExternalId(user.id, p, vals[p])
          if (!r.ok) return { ...r, error: `${PLATFORM_NAME[p]}: ${r.error}` }
        }
        return { ok: true, value: undefined }
      }}
      onSaved={() => {
        toast.success("Linked accounts updated")
        onDone()
      }}
      onCancel={onDone}
    >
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
            maxLength={200}
            onChange={(e) => setVals((v) => ({ ...v, [p]: e.target.value }))}
            className="font-mono text-[0.8125rem]"
          />
        </FieldBlock>
      ))}
    </DialogForm>
  )
}

function Users() {
  const db = useDb()
  const me = useMe()
  const ext = useEdit<User>()
  const keysOf = useEdit<User>()
  const [reveal, setReveal] = React.useState<Reveal>(null)
  const [, run] = useBusy()

  const disable = (u: User) =>
    run(async () => {
      if (u.disabled) return toastResult(setUserDisabled(u.id, false), `${u.username} enabled`)
      const personal = db.workspaces.filter((w) => w.ownerKind === "user" && w.ownerId === u.id).length
      const onlyAdmin = onlyAdminNote(db, u.id)
      const okd = await confirm({
        title: `Disable ${u.username}?`,
        description: (
          <>
            <p>They are signed out everywhere and can't sign in again until re-enabled.</p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li>Sessions they are driving are aborted or handed back as “waiting”.</li>
              <li>Their SSH connections are closed and their SSH keys stop working.</li>
              {personal > 0 && <li>Sessions in their {plural(personal, "personal workspace")} are aborted, and web apps and services there stop.</li>}
              <li>Their pending approvals are voided. Their data is kept.</li>
              {onlyAdmin && <li>{onlyAdmin}</li>}
            </ul>
          </>
        ),
        confirmText: "Disable user",
        destructive: true,
      })
      if (okd) toastResult(setUserDisabled(u.id, true), `${u.username} disabled`)
    })
  const promote = (u: User) =>
    run(async () => {
      if (
        await confirm({
          title: `Make ${u.username} a System Admin?`,
          description: "System Admins can manage every user, workspace, credential and system setting.",
          confirmText: "Make System Admin",
        })
      )
        toastResult(setUserRole(u.id, "system_admin"), "Role updated")
    })
  const demote = (u: User) =>
    run(async () => {
      const okd = await confirm(
        u.id === me.id
          ? {
              title: "Remove your own System Admin role?",
              description: "You will lose the admin pages immediately and can't undo this yourself. Only another System Admin can give the role back.",
              confirmText: "Remove my admin role",
              destructive: true,
            }
          : {
              title: `Remove ${u.username}'s System Admin role?`,
              description: `${u.username} will no longer be able to manage users, workspaces, credentials or system settings.`,
              confirmText: "Remove role",
            },
      )
      if (okd) toastResult(setUserRole(u.id, "member"), "Role updated")
    })
  const reset = (u: User) =>
    run(async () => {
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
    })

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
              const ids = PLATFORMS.filter((p) => u.externalIds[p])
              const sshKeys = db.sshKeys.filter((k) => k.userId === u.id).length
              const passkeys = db.passkeys.filter((p) => p.userId === u.id).length
              const admin = u.role === "system_admin"
              const self = u.id === me.id
              return (
                <TableRow key={u.id} className={cn(u.disabled && "text-muted-foreground")}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{u.username}</span>
                      {self && <span className="text-xs text-muted-foreground">(you)</span>}
                      {admin && <Pill tone="violet">System Admin</Pill>}
                      {u.disabled && <Pill tone="amber">Disabled</Pill>}
                    </div>
                    <p className="text-xs text-muted-foreground" title={fullTime(u.created)}>
                      Joined {relTime(u.created)}
                      {ids.length ? ` · linked: ${ids.map((p) => PLATFORM_NAME[p]).join(", ")}` : ""}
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
                    {[u.hasPassword && "Password", passkeys ? plural(passkeys, "passkey") : ""].filter(Boolean).join(" + ") || "None"}
                    {sshKeys > 0 && <span className="block text-xs text-muted-foreground">{plural(sshKeys, "SSH key")}</span>}
                  </TableCell>
                  <TableCell>
                    <RowMenu label={`Actions for ${u.username}`}>
                      <DropdownMenuItem onSelect={() => ext.open(u)}>
                        <PencilIcon /> Linked chat accounts
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => keysOf.open(u)}>
                        <KeyRoundIcon /> SSH keys
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void (admin ? demote(u) : promote(u))}>
                        <UserIcon /> {admin ? "Remove System Admin role" : "Make System Admin"}
                      </DropdownMenuItem>
                      {self ? (
                        <UnavailableMenuItem why="To change your own password, go to Security → Change password.">
                          <RotateCwIcon /> Reset password
                        </UnavailableMenuItem>
                      ) : (
                        <DropdownMenuItem onSelect={() => void reset(u)}>
                          <RotateCwIcon /> Reset password
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      {self ? (
                        <UnavailableMenuItem why="You can't disable your own account.">Disable user</UnavailableMenuItem>
                      ) : (
                        <DropdownMenuItem variant={u.disabled ? "default" : "destructive"} onSelect={() => void disable(u)}>
                          {u.disabled ? "Enable user" : "Disable user"}
                        </DropdownMenuItem>
                      )}
                    </RowMenu>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Users can't be deleted, only disabled, so that session history keeps its author.</p>
      <FormDialog className="sm:max-w-md" {...ext.dialog}>
        {ext.item && <ExternalIdsForm user={ext.item} onDone={ext.close} />}
      </FormDialog>
      <Dialog {...keysOf.dialog}>
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>SSH keys of {keysOf.item?.username}</DialogTitle>
            <DialogDescription>
              Delete a key if it may be lost or stolen. Every SSH connection that signed in with it is closed immediately. Only {keysOf.item?.username} can add
              keys.
            </DialogDescription>
          </DialogHeader>
          {keysOf.item && <SshKeysList userId={keysOf.item.id} asAdmin />}
        </DialogContent>
      </Dialog>
      <RevealDialog data={reveal} onClose={() => setReveal(null)} />
    </>
  )
}

function InviteForm({ onDone, onCreated }: { onDone: () => void; onCreated: (code: string, days: number) => void }) {
  const [role, setRole] = React.useState<Role>("member")
  const [days, setDays] = React.useState("7")
  return (
    <DialogForm
      title="New invite"
      description="The person chooses their own username and sign-in method when they enroll."
      submitLabel="Create invite"
      save={() => createInvite(role, Number(days), getMe().id)}
      onSaved={(code) => {
        onDone()
        onCreated(code, Number(days))
      }}
      onCancel={onDone}
    >
      <FieldBlock label="Role">
        <RadioCards
          idPrefix="inv"
          className="sm:grid-cols-2"
          value={role}
          onChange={setRole}
          options={[
            ["member", "Member", "Uses workspaces they're added to"],
            ["system_admin", "System Admin", "Full control of this hortus instance"],
          ]}
        />
      </FieldBlock>
      <FieldBlock label="Valid for (days)" htmlFor="inv-days" hint="1 to 30 days.">
        <Input id="inv-days" type="number" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} className="w-28" />
      </FieldBlock>
    </DialogForm>
  )
}

function Invites() {
  const db = useDb()
  const [open, setOpen] = React.useState(false)
  const [reveal, setReveal] = React.useState<Reveal>(null)
  const [, run] = useBusy()
  const remove = (id: ID, title: string, expired: boolean) =>
    run(async () => {
      if (
        !expired &&
        !(await confirm({
          title: `Revoke the ${title}?`,
          description: "Its code stops working at once. If you already sent it to someone, they will need a new invite.",
          confirmText: "Revoke invite",
          destructive: true,
        }))
      )
        return
      revokeInvite(id)
      toast.success(expired ? "Invite removed" : "Invite revoked")
    })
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
            const expired = isPast(c.expiresAt)
            const what = `${c.role === "system_admin" ? "System Admin" : "Member"} invite`
            const when = `${expired ? "expired" : "expires"} ${relTime(c.expiresAt)}`
            return (
              <li key={c.id} className="flex items-center gap-3 px-4 py-3">
                <TicketIcon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    <span title={fullTime(c.expiresAt)}>
                      {what}, {when}
                    </span>
                    {expired && <Pill tone="amber">Expired</Pill>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Created by {c.createdBy ? userName(db, c.createdBy) : "the operator"} · ID <span className="font-mono">{c.id}</span> (not the invite code,
                    which is shown only once)
                  </p>
                </div>
                <RowButton
                  variant="outline"
                  size="sm"
                  aria-label={`${expired ? "Remove" : "Revoke"} the ${what} that ${when}`}
                  onClick={() => void remove(c.id, `${what} that ${when}`, expired)}
                >
                  {expired ? "Remove" : "Revoke"}
                </RowButton>
              </li>
            )
          })}
        </ul>
      )}
      <FormDialog className="sm:max-w-md" open={open} onOpenChange={setOpen}>
        <InviteForm
          onDone={() => setOpen(false)}
          onCreated={(code, days) =>
            setReveal({
              title: "Invite code created",
              description: `Send this code to the new user. It works once and expires in ${plural(days, "day")}.`,
              value: code,
              extra: (
                <div className="space-y-1.5">
                  <p className="text-[0.8125rem] text-muted-foreground">
                    Or send this link instead. It opens the sign-up page with the code already filled in.
                  </p>
                  <CopyField value={`${db.config.console.base_url}/enroll?code=${code}`} label="Copy link" />
                </div>
              ),
            })
          }
        />
      </FormDialog>
      <RevealDialog data={reveal} onClose={() => setReveal(null)} />
    </>
  )
}

function GroupNameForm({ group, onDone }: { group: Group | null; onDone: () => void }) {
  const [name, setName] = React.useState(group?.name ?? "")
  return (
    <DialogForm
      title={group ? "Rename group" : "New group"}
      description={group ? "The new name appears everywhere the group is referenced." : "Add members after creating the group."}
      submitLabel={group ? "Rename" : "Create group"}
      canSubmit={!!name.trim()}
      save={() => saveGroup(group?.id ?? null, name)}
      onSaved={() => {
        toast.success(group ? "Group renamed" : "Group created")
        onDone()
      }}
      onCancel={onDone}
    >
      <FieldBlock label="Group name" htmlFor="group-name">
        <Input id="group-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="platform" autoFocus />
      </FieldBlock>
    </DialogForm>
  )
}

function Groups() {
  const db = useDb()
  const name = useEdit<Group>()
  const [blocked, setBlocked] = React.useState(NOT_BLOCKED)
  const [adding, setAdding] = React.useState<Record<ID, string>>({})
  const [busy, run] = useBusy()
  const workspacesOf = (g: Group) => db.workspaces.filter((w) => w.ownerKind === "group" && w.ownerId === g.id)

  const remove = (g: Group) => {
    const scope = `group:${g.id}`
    const items = [
      ...workspacesOf(g).map((w) => `Workspace “${w.name}”`),
      ...db.credentials.filter((c) => c.scope === scope).map((c) => `Credential “${c.name}”`),
      ...db.mcpServers.filter((m) => m.scope === scope).map((m) => `Connector “${m.name}”`),
    ]
    if (items.length)
      return setBlocked({
        open: true,
        title: `“${g.name}” can't be deleted yet`,
        description: "The group still owns the items below. Delete them first, then delete the group.",
        items,
      })
    void run(async () => {
      if (
        await confirm({
          title: `Delete group “${g.name}”?`,
          description: "Its members lose access granted through this group, and it is removed from every access list. This cannot be undone.",
          confirmText: "Delete group",
          destructive: true,
        })
      )
        toastResult(deleteGroup(g.id), "Group deleted")
    })
  }

  const addMember = (g: Group, uid: ID) =>
    run(async () => {
      const who = userName(db, uid)
      const ws = workspacesOf(g)
      const broken = ws.flatMap((w) => uncoveredFor(db, w, uid).map((resource) => `“${resource}” on ${w.name}`))
      const okd = await confirm({
        title: `Add ${who} to ${g.name}?`,
        description: ws.length ? (
          <>
            <p>
              {who} will immediately get access to everything in {listAnd(ws.map((w) => w.name))}:
            </p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li>all files, caches and uploads already there</li>
              <li>the history and logs of past sessions</li>
              <li>the credentials and connectors enabled on {ws.length === 1 ? "it" : "them"}</li>
            </ul>
            {broken.length > 0 && (
              <p className="rounded-lg border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">
                {who} isn't on the access list of:
                <span className="my-1 block">
                  {broken.map((b) => (
                    <span key={b} className="block">
                      • {b}
                    </span>
                  ))}
                </span>
                Until that is fixed, {ws.length === 1 ? "that workspace" : "those workspaces"} will need setup and can't run sessions.
              </p>
            )}
          </>
        ) : (
          `${g.name} doesn't own any workspaces yet. ${who} will get access to the ones it owns in the future.`
        ),
        confirmText: "Add member",
      })
      if (!okd) return
      addGroupMember(g.id, uid, false)
      toast.success(`${who} added to ${g.name}`)
      setAdding((a) => ({ ...a, [g.id]: "" }))
    })

  const toggleAdmin = (g: Group, uid: ID, on: boolean) =>
    run(async () => {
      const who = userName(db, uid)
      if (!on) {
        const onlyAdmin = onlyAdminNote(db, uid, [g])
        const okd = await confirm({
          title: `Remove ${who} as an admin of ${g.name}?`,
          description: `${who} stays a member but can no longer change settings, approve schedules or manage shared credentials in this group's workspaces. ${onlyAdmin}`,
          confirmText: "Remove admin rights",
          destructive: !!onlyAdmin,
        })
        if (!okd) return
      }
      setGroupAdmin(g.id, uid, on)
      toast.success(on ? `${who} is now an admin of ${g.name}` : `${who} is no longer an admin of ${g.name}`)
    })

  const removeMember = (g: Group, uid: ID) =>
    run(async () => {
      const ws = workspacesOf(g).map((w) => w.name)
      const okd = await confirm({
        title: `Remove ${userName(db, uid)} from ${g.name}?`,
        description: `${ws.length ? `They lose access to ${ws.join(", ")} immediately. Sessions they are driving there are aborted or handed back, their pending approvals are voided, their SSH connections there are closed and their SSH home folders on those workspaces are deleted.` : "They lose access granted through this group."} ${onlyAdminNote(db, uid, [g])}`,
        confirmText: "Remove member",
        destructive: true,
      })
      if (!okd) return
      removeGroupMember(g.id, uid)
      toast.success("Member removed")
    })

  return (
    <>
      <PageHeader
        title="Groups"
        description="Groups own shared workspaces and appear on access lists. Group admins are Workspace Admins of every workspace their group owns."
        actions={
          <Button onClick={() => name.open()}>
            <PlusIcon /> New group
          </Button>
        }
      />
      {db.groups.length === 0 && <EmptyState icon={<UsersIcon />} title="No groups yet" description="Create a group to share a workspace with a team." />}
      <div className="space-y-4">
        {db.groups.map((g) => {
          const ws = workspacesOf(g)
          const candidates = db.users.filter((u) => !u.disabled && !g.members.some((m) => m.userId === u.id))
          return (
            <section key={g.id} aria-label={`Group ${g.name}`} className="rounded-xl border bg-card">
              <header className="flex items-center gap-3 border-b px-4 py-3">
                <UsersIcon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <h2 className="text-sm font-semibold">{g.name}</h2>
                  <p className="truncate text-xs text-muted-foreground">
                    {plural(g.members.length, "member")} · {ws.length ? `owns ${ws.map((w) => w.name).join(", ")}` : "owns no workspaces"}
                  </p>
                </div>
                <RowMenu label={`Actions for group ${g.name}`}>
                  <DropdownMenuItem onSelect={() => name.open(g)}>
                    <PencilIcon /> Rename
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => remove(g)}>
                    <Trash2Icon /> Delete group
                  </DropdownMenuItem>
                </RowMenu>
              </header>
              {activeAdmins(db, g.id).length === 0 && ws.length > 0 && (
                <div className="border-b p-3">
                  <Callout tone="amber" title="No active group admin">
                    Nobody can manage this group's workspaces, and their scheduled runs are blocked. Make a member an admin.
                  </Callout>
                </div>
              )}
              <ul className="divide-y">
                {g.members.map((m) => {
                  const u = db.users.find((x) => x.id === m.userId)
                  const username = u?.username ?? m.userId
                  return (
                    <li key={m.userId} className="flex items-center gap-3 px-4 py-2">
                      <span className="min-w-0 flex-1 truncate text-sm">
                        {username} {u?.disabled && <span className="text-xs text-muted-foreground">(disabled)</span>}
                      </span>
                      <label className="flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
                        <Checkbox
                          checked={m.isAdmin}
                          aria-disabled={busy || undefined}
                          aria-label={`${username} is an admin of ${g.name}`}
                          onCheckedChange={(c) => void toggleAdmin(g, m.userId, !!c)}
                        />
                        Admin
                      </label>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground hover:text-destructive"
                        aria-disabled={busy || undefined}
                        aria-label={`Remove ${username} from ${g.name}`}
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
                  if (uid) void addMember(g, uid)
                }}
              >
                <NativeSelect
                  className="w-52"
                  aria-label={`User to add to ${g.name}`}
                  value={adding[g.id] ?? ""}
                  onChange={(e) => setAdding((a) => ({ ...a, [g.id]: e.target.value }))}
                  disabled={candidates.length === 0}
                >
                  <NativeSelectOption value="">{candidates.length ? "Choose a user…" : "Everyone is a member"}</NativeSelectOption>
                  {candidates.map((u) => (
                    <NativeSelectOption key={u.id} value={u.id}>
                      {u.username}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button type="submit" variant="outline" disabled={!adding[g.id]}>
                  <PlusIcon /> Add member
                </Button>
                <p className="w-full text-xs text-muted-foreground">New members can see everything already in this group's workspaces.</p>
              </form>
            </section>
          )
        })}
      </div>
      <BlockedDialog state={blocked} onOpenChange={(open) => setBlocked((s) => ({ ...s, open }))} />
      <FormDialog className="sm:max-w-md" {...name.dialog}>
        <GroupNameForm group={name.item} onDone={name.close} />
      </FormDialog>
    </>
  )
}

function WorkspaceLimitsForm({ workspace, onDone }: { workspace: Workspace; onDone: () => void }) {
  const [quota, setQuota] = React.useState(String(workspace.quotaMb))
  const [ceiling, setCeiling] = React.useState(String(workspace.maxDailyUsd))
  const [cidrs, setCidrs] = React.useState(workspace.egressAllowCidrs)
  const ranges = React.useRef<Pending<CidrRule>>(null)
  return (
    <DialogForm
      title={`Limits for ${workspace.name}`}
      description="Only System Admins can change these. They apply immediately."
      submitLabel="Save"
      save={() => {
        const egressAllowCidrs = ranges.current?.flush()
        return egressAllowCidrs ? updateWorkspace(workspace.id, { quotaMb: Number(quota), maxDailyUsd: Number(ceiling), egressAllowCidrs }) : null
      }}
      onSaved={() => {
        toast.success(`Limits for “${workspace.name}” updated`)
        onDone()
      }}
      onCancel={onDone}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FieldBlock label="Disk quota (MB)" htmlFor="wl-quota" hint="Sessions stop with an out-of-space error when the workspace grows past this.">
          <Input id="wl-quota" type="number" min={1} step={1} value={quota} onChange={(e) => setQuota(e.target.value)} required />
        </FieldBlock>
        <FieldBlock
          label="Daily ceiling ($ per day)"
          htmlFor="wl-ceiling"
          hint="The most a Workspace Admin may set as the daily budget. Lowering it also lowers the budget."
        >
          <Input id="wl-ceiling" type="number" min={0} step="any" value={ceiling} onChange={(e) => setCeiling(e.target.value)} required />
        </FieldBlock>
      </div>
      <FieldBlock
        label="Internal networks this workspace may reach"
        hint="Private and internal address ranges are blocked unless listed here (optionally limited to ports). While any range is listed, every session in this workspace gets automatic safety checks: on its actions in Execution and on its web lookups in Plan."
      >
        <CidrEditor ref={ranges} value={cidrs} onChange={setCidrs} />
      </FieldBlock>
    </DialogForm>
  )
}

function WorkspaceForm({ onDone }: { onDone: () => void }) {
  const db = useDb()
  const [name, setName] = React.useState("")
  const [kind, setKind] = React.useState<"group" | "user">(db.groups.length ? "group" : "user")
  const [owner, setOwner] = React.useState("")
  const [missing, setMissing] = React.useState(false)
  const [preset, setPreset] = React.useState("")
  const owners =
    kind === "group" ? db.groups.map((g) => ({ id: g.id, label: g.name })) : db.users.filter((u) => !u.disabled).map((u) => ({ id: u.id, label: u.username }))
  return (
    <DialogForm
      title="New workspace"
      description="Group workspaces are shared by everyone in the group. The owner can't be changed later."
      submitLabel="Create workspace"
      canSubmit={!!name.trim()}
      save={() => {
        setMissing(!owner)
        return owner ? createWorkspace({ name, ownerKind: kind, ownerId: owner, modelPresetId: preset || null, bySysAdmin: true }) : null
      }}
      onSaved={() => {
        toast.success(`Workspace “${name.trim()}” created`)
        onDone()
      }}
      onCancel={onDone}
    >
      <FieldBlock label="Name" htmlFor="aws-name">
        <Input id="aws-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="platform-api" autoFocus />
      </FieldBlock>
      <FieldBlock
        label="Owned by"
        hint={db.groups.length ? undefined : "There are no groups yet. To share a workspace with a team, first create a group under Admin → Groups."}
      >
        <RadioCards
          idPrefix="aws-kind"
          className="grid-cols-2"
          value={kind}
          onChange={(v) => (setKind(v), setOwner(""))}
          options={[
            ["group", "A group"],
            ["user", "A single user"],
          ]}
        />
      </FieldBlock>
      <FieldBlock
        label={kind === "group" ? "Group" : "User"}
        htmlFor="aws-owner"
        hint={kind === "user" ? "System Admins may exceed the per-user limit of personal workspaces." : undefined}
        error={missing && !owner ? (kind === "group" ? "Choose the owning group." : "Choose the owning user.") : null}
      >
        <NativeSelect id="aws-owner" className="w-full" value={owner} onChange={(e) => setOwner(e.target.value)}>
          <NativeSelectOption value="">{kind === "user" ? "Choose a user…" : db.groups.length ? "Choose a group…" : "No groups yet"}</NativeSelectOption>
          {owners.map((o) => (
            <NativeSelectOption key={o.id} value={o.id}>
              {o.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FieldBlock>
      <FieldBlock
        label="AI models"
        htmlFor="aws-preset"
        hint="The model preset this workspace uses. Its Workspace Admins can change it later, except to presets only System Admins can choose."
      >
        <NativeSelect id="aws-preset" className="w-full" value={preset} onChange={(e) => setPreset(e.target.value)}>
          <NativeSelectOption value="">Use the default (now “{defaultPreset(db).name}”)</NativeSelectOption>
          {db.config.model_presets.map((p) => (
            <NativeSelectOption key={p.id} value={p.id} disabled={presetNeedsSetup(db, p)}>
              {p.name}
              {presetNeedsSetup(db, p) ? " (needs setup)" : ""}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </FieldBlock>
    </DialogForm>
  )
}

function AdminWorkspaces() {
  const db = useDb()
  const [open, setOpen] = React.useState(false)
  const limits = useEdit<Workspace>()
  const [, run] = useBusy()
  return (
    <>
      <PageHeader
        title="Workspaces"
        description="Every workspace on this instance. You can create and delete them and set their AI model preset, quota, daily ceiling, network, SSH, web app and service rules; workspace-level settings belong to each workspace's admins."
        actions={
          <Button onClick={() => setOpen(true)}>
            <PlusIcon /> New workspace
          </Button>
        }
      />
      {db.workspaces.length === 0 ? (
        <EmptyState icon={<UsersIcon />} title="No workspaces yet" description="Create a workspace for a group, or let users create their own personal ones." />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Workspace</TableHead>
                <TableHead className="hidden w-28 sm:table-cell">Disk quota</TableHead>
                <TableHead className="hidden w-52 md:table-cell">Daily budget</TableHead>
                <TableHead className="w-12">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {db.workspaces.map((w) => (
                <TableRow key={w.id}>
                  <TableCell className="max-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link to={`/settings/workspace/${w.id}/general`} className="truncate font-medium hover:underline">
                        {w.name}
                      </Link>
                      {w.configInvalid && <Pill tone="amber">Needs setup</Pill>}
                      {w.egressAllowCidrs.length > 0 && <Pill>Internal network</Pill>}
                      {!w.sshEnabled ? <Pill>SSH off</Pill> : w.sshAllowInternalEgress && <Pill>SSH reaches internal network</Pill>}
                      {db.webSites.some((s) => s.workspaceId === w.id && s.enabled && s.visibility === "public") && <Pill tone="amber">Public web app</Pill>}
                      {w.webAllowInternalEgress && <Pill>Web apps reach internal network</Pill>}
                      {w.serviceAllowInternalEgress && <Pill>Services reach internal network</Pill>}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {w.ownerKind === "group" ? `Group · ${ownerLabel(db, w)}` : `Personal · ${ownerLabel(db, w)}`} · Models: {workspacePreset(db, w).name}
                      {workspacePreset(db, w).id === w.modelPresetId ? "" : " (default)"}
                    </p>
                  </TableCell>
                  <TableCell className="hidden text-[0.8125rem] tabular-nums sm:table-cell">{mb(w.quotaMb)}</TableCell>
                  <TableCell className="hidden text-[0.8125rem] tabular-nums md:table-cell">
                    {usd(w.dailyUsd)} <span className="text-muted-foreground">(ceiling {usd(w.maxDailyUsd)})</span>
                  </TableCell>
                  <TableCell>
                    <RowMenu label={`Actions for ${w.name}`}>
                      <DropdownMenuItem onSelect={() => limits.open(w)}>
                        <SlidersHorizontalIcon /> Quota, ceiling & network
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild>
                        <Link to={`/settings/workspace/${w.id}/models`}>
                          <CpuIcon /> AI models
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
                      <DropdownMenuItem asChild>
                        <Link to={`/settings/workspace/${w.id}/services`}>
                          <ContainerIcon /> Services & volumes
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuItem asChild>
                        <Link to={`/settings/workspace/${w.id}/general`}>
                          <SettingsIcon /> Workspace settings
                        </Link>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => void run(() => confirmDeleteWorkspace(w))}>
                        <Trash2Icon /> Delete workspace
                      </DropdownMenuItem>
                    </RowMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Section
        className="mt-8"
        title="SSH sandboxes"
        description={`Private sandboxes of people working on a workspace through SSH, SFTP or a code editor. Each stops by itself ${plural(db.config.vm.shell_idle_timeout_min, "minute")} after its last connection closes.`}
      >
        <ShellsList />
      </Section>
      <Section
        title="Web sandboxes"
        description={
          db.config.web.base_domain ? (
            "One per workspace that hosts web apps. They keep running until their apps are turned off or someone stops them."
          ) : (
            <>
              Web hosting is turned off. To turn it on, go to{" "}
              <Link className="underline underline-offset-2" to="/settings/admin/system#web-hosting">
                System → Web hosting
              </Link>
              .
            </>
          )
        }
      >
        <WebSandboxesList />
      </Section>
      <Section
        title="Service sandboxes"
        description={
          servicesOn(db) ? (
            "One per workspace that runs container services such as databases. They keep running until their services are turned off or someone stops them."
          ) : (
            <>
              Container services are turned off. To turn them on, go to{" "}
              <Link className="underline underline-offset-2" to="/settings/admin/system#services">
                System → Container services
              </Link>
              .
            </>
          )
        }
      >
        <ServiceSandboxesList />
      </Section>
      <Section
        title="Check sandboxes"
        description="One per workspace whose schedules run Command checks. Each shuts down by itself when no checks have run for a while. Other kinds of checks run on the hortus server without a sandbox."
      >
        <CheckSandboxesList />
      </Section>
      <FormDialog {...limits.dialog}>{limits.item && <WorkspaceLimitsForm workspace={limits.item} onDone={limits.close} />}</FormDialog>
      <FormDialog className="sm:max-w-md" open={open} onOpenChange={setOpen}>
        <WorkspaceForm onDone={() => setOpen(false)} />
      </FormDialog>
    </>
  )
}

const PAUSE_EFFECT =
  "No model requests or new runs start while it is paused. A session someone is working in stops at its next step and can be continued after resuming. A scheduled run in progress ends as failed and can't be continued. Notify only schedules keep running, since they never use the AI."

function usePause() {
  const [busy, run] = useBusy()
  const pause = (paused: boolean) =>
    run(async () => {
      const sure = !paused || (await confirm({ title: "Pause hortus?", description: PAUSE_EFFECT, confirmText: "Pause hortus" }))
      if (sure) toastResult(setPaused(paused), paused ? "hortus is paused" : "hortus is running again")
    })
  return [busy, pause] as const
}

function Restart() {
  return <Pill title="The change is saved now and takes effect the next time the hortus server restarts.">Applies after restart</Pill>
}

const bad = (error: string): Result => ({ ok: false, error })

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
          const n = Number(v)
          if (!v.trim() || !Number.isFinite(n) || (integer && !Number.isInteger(n)) || n < min || (max !== undefined && n > max))
            return bad(`Enter ${integer ? "a whole number" : "a number"} ${max !== undefined ? `from ${min} to ${max}` : `of at least ${min}`}.`)
          updateConfig((c) => onSet(c as HortusConfig, n))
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

function Spending() {
  const db = useDb()
  const l = db.config.limits
  const [busy, pause] = usePause()
  return (
    <>
      <PageHeader
        title="Spending & pause"
        description={`What all workspaces together may spend in a day, and a switch that stops all agent work. Spending resets every day at ${resetTime()}.`}
      />
      <BlockedNotice block={startBlocked(db)} title="No agent can work right now" className="mb-6" />
      <Section title="Spending">
        <Rows>
          <Row label="Spent today" description="By all workspaces together.">
            <span className="text-sm tabular-nums">
              {usd(dailyUsage(db, "global"))} of {usd(l.global_daily_usd)}
            </span>
          </Row>
          <Row
            label="Server-wide daily limit"
            htmlFor="g-daily"
            description="When it's used up, no agent can work in any workspace until the reset or until you raise it."
          >
            <CommitInput id="g-daily" type="number" prefix="$" suffix="/ day" value={l.global_daily_usd} onCommit={(v) => setGlobalDailyUsd(Number(v))} />
          </Row>
        </Rows>
      </Section>
      <Section title="Pause">
        <Rows>
          <Row
            label="Pause hortus"
            htmlFor="g-paused"
            description="While paused, no model requests or new runs start. A session someone is working in stops at its next step; a scheduled run in progress ends as failed. Notify only schedules keep running. Turn it off to resume."
          >
            <Switch id="g-paused" checked={db.paused} aria-disabled={busy || undefined} onCheckedChange={(v) => void pause(v)} />
          </Row>
        </Rows>
      </Section>
      <Section
        title="Defaults for new workspaces and sessions"
        description="Workspace Admins can change a workspace's own budgets and limits within these. Settings marked “Applies after restart” are read when hortus starts."
      >
        <Rows>
          <NumRow
            id="l-ws"
            label="Workspace daily budget"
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
            label="Session budget"
            description="Used when a workspace has no default of its own."
            prefix="$"
            value={l.default_session_usd}
            min={0.1}
            integer={false}
            restart
            onSet={(c, n) => (c.limits.default_session_usd = n)}
          />
          <NumRow
            id="l-plan-to"
            label="Plan time limit"
            description="Working time a Plan session gets when its workspace sets none."
            suffix="min"
            value={l.default_plan_timeout_min}
            min={1}
            max={24 * 60}
            restart
            onSet={(c, n) => (c.limits.default_plan_timeout_min = n)}
          />
          <NumRow
            id="l-exec-to"
            label="Execution time limit"
            description="Working time an Execution session gets when its workspace sets none."
            suffix="min"
            value={l.default_execution_timeout_min}
            min={1}
            max={24 * 60}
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

function Overview() {
  const db = useDb()
  const today = dailyUsage(db, "global")
  const cap = db.config.limits.global_daily_usd
  const pct = cap > 0 ? Math.min(100, (today / cap) * 100) : 100
  const [busy, pause] = usePause()
  const running = db.sessions.filter((s) => s.status === "running").length
  const waitingApproval = db.approvals.filter((a) => a.status === "pending").length
  const invalid = db.workspaces.filter((w) => w.configInvalid)
  const lowDisk = db.hostFreeDiskMb < db.config.workspaces.min_free_disk_mb
  const sshOpen = liveSshSandboxes(db, (v) => v.connections > 0).length
  const webLive = liveWebSandboxes(db).length
  const servicesLive = liveServiceSandboxes(db).length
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
  const stats = [
    { k: "Running sessions", v: `${running} of ${db.config.vm.max_concurrent}`, sub: "sandboxes in use" },
    { k: "Pending approvals", v: String(waitingApproval), sub: "across all workspaces" },
    { k: "SSH sandboxes", v: `${sshOpen} of ${db.config.vm.max_shell}`, sub: sshEndpoint(db) ? "with open connections" : "SSH server is off" },
    { k: "Web sandboxes", v: `${webLive} of ${db.config.vm.max_web}`, sub: webHostingOn(db) ? "hosting web apps" : "web hosting is off" },
    { k: "Service sandboxes", v: `${servicesLive} of ${db.config.vm.max_service}`, sub: servicesOn(db) ? "running containers" : "container services are off" },
    { k: "Active users", v: String(db.users.filter((u) => !u.disabled).length), sub: plural(db.workspaces.length, "workspace") },
    {
      k: "Server free disk",
      v: mb(db.hostFreeDiskMb),
      sub: lowDisk ? "below the minimum, so sessions can't start" : `minimum ${mb(db.config.workspaces.min_free_disk_mb)}`,
      warn: lowDisk,
    },
  ]

  return (
    <>
      <PageHeader title="Overview" description="How this hortus server is doing: activity, spending and what needs attention." />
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
              {db.paused ? "No model requests or new runs start until you resume." : "Pause to stop all agent work in every workspace at once."}
            </p>
          </div>
          <Button variant={db.paused ? "default" : "outline"} disabled={busy} onClick={() => void pause(!db.paused)}>
            {db.paused ? <CirclePlayIcon /> : <CirclePauseIcon />}
            {db.paused ? "Resume" : "Pause hortus"}
          </Button>
        </div>
      </Section>

      {relayEnabled(db) &&
        db.relay &&
        (() => {
          const r = db.relay
          const st = RELAY_STATUS_META[r.connectionStatus]
          const connected = relayConnected(db)
          const severe = r.connectionStatus === "disconnected" || r.connectionStatus === "config_mismatch"
          const published = eligibleActiveSites(db).length
          const cap = effectiveSiteCap(db)
          return (
            <Section>
              <div
                className={cn(
                  "flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4",
                  severe ? "border-rose-600/35" : !connected && "border-amber-600/35",
                )}
              >
                <div
                  className={cn(
                    "flex size-10 shrink-0 items-center justify-center rounded-full",
                    severe
                      ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                      : connected
                        ? "bg-sky-500/15 text-sky-700 dark:text-sky-300"
                        : "bg-amber-500/15 text-amber-800 dark:text-amber-300",
                  )}
                >
                  <RadioIcon className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">Relay · {st.label}</p>
                    <Pill tone={r.plan === "paid" ? "violet" : r.plan === "free" ? "amber" : "neutral"}>{relayPlanLabel(r.plan)}</Pill>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {db.config.relay.endpoint}
                    {r.rttMs !== null ? ` · ${r.rttMs} ms` : ""}
                    {" · "}
                    {r.maxWebSites > 0 ? `${published} of ${cap} published apps` : `${published} published ${published === 1 ? "app" : "apps"}`}
                  </p>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link to="/settings/admin/relay">Manage Relay</Link>
                </Button>
              </div>
            </Section>
          )
        })()}

      <Section>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {stats.map((s) => (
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
            <Link to="/settings/admin/spending">Spending & pause</Link>
          </Button>
        }
      >
        <div className="rounded-xl border bg-card p-4">
          <div className="mb-2 flex items-baseline justify-between text-sm">
            <span className="font-medium">
              {usd(today)} <span className="font-normal text-muted-foreground">of {usd(cap)} server-wide daily limit</span>
            </span>
            <span className="text-xs text-muted-foreground tabular-nums">{Math.round(pct)}%</span>
          </div>
          <div
            className="mb-4 h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={Math.round(pct)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Server-wide daily limit used"
          >
            <div className={cn("h-full rounded-full", pct >= 100 ? "bg-rose-500" : pct >= 85 ? "bg-amber-500" : "bg-brand")} style={{ width: `${pct}%` }} />
          </div>
          <div className="flex h-24 items-end gap-1" role="img" aria-label={`Spending per day for the last ${rows.length} days. Highest: ${usd(max)}.`}>
            {rows.map((r) => (
              <div key={r.day} className="group flex h-full flex-1 items-end" title={`${r.day}: ${usd(r.usd)}`}>
                <div className="w-full rounded-t bg-brand/70 group-hover:bg-brand" style={{ height: `${Math.max(3, (r.usd / max) * 100)}%` }} />
              </div>
            ))}
          </div>
          <p className="mt-1.5 flex justify-between text-[0.6875rem] text-muted-foreground">
            <span>{rows[0]?.day}</span>
            <span>Spending per day, all workspaces</span>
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

      {invalid.length > 0 && (
        <Section title="Needs attention">
          <ul className="divide-y rounded-xl border border-amber-600/30 bg-card">
            {invalid.map((w) => (
              <li key={w.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {w.name} <Pill tone="amber">Needs setup</Pill>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{(w.configInvalidReason ?? "").split("\n")[0].replace(/`/g, "")}</p>
                </div>
                <RowButton asChild variant="outline" size="sm">
                  <Link to={`/settings/workspace/${w.id}/resources`} aria-label={`Review ${w.name}`}>
                    Review
                  </Link>
                </RowButton>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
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
          Settings marked <Restart /> take effect after the hortus server restarts. Network rules and the server-wide daily limit are the exceptions: they apply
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
      <ContainerServices />
      <TemporaryContainers />
      <Section title="Sandboxes" description="Every session runs in its own isolated sandbox. Set how big each one is and how many may run at once.">
        <Rows>
          <NumRow id="v-cpus" label="CPU cores per sandbox" value={c.vm.cpus} min={1} max={64} restart onSet={(x, n) => (x.vm.cpus = n)} />
          <NumRow id="v-mem" label="Memory per sandbox" suffix="MB" value={c.vm.mem_mb} min={512} restart onSet={(x, n) => (x.vm.mem_mb = n)} />
          <NumRow
            id="v-scratch"
            label="Temporary disk per sandbox"
            description={c.containers.execution_podman_enabled ? "Also holds images and data of temporary containers." : undefined}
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
            id="v-service"
            label="Service sandboxes at once"
            description="One per workspace that runs container services. When all are in use, other workspaces can't start services; running ones are never stopped to make room."
            value={c.vm.max_service}
            min={1}
            max={256}
            restart
            onSet={(x, n) => (x.vm.max_service = n)}
          />
          <NumRow
            id="v-service-cpus"
            label="CPU cores per service sandbox"
            value={c.vm.service_cpus}
            min={1}
            max={64}
            restart
            onSet={(x, n) => (x.vm.service_cpus = n)}
          />
          <NumRow
            id="v-service-mem"
            label="Memory per service sandbox"
            description="Shared by all services of a workspace. About 256 MB of it is kept for the sandbox itself."
            suffix="MB"
            value={c.vm.service_mem_mb}
            min={512}
            restart
            onSet={(x, n) => (x.vm.service_mem_mb = n)}
          />
          <NumRow
            id="v-service-scratch"
            label="Temporary disk per service sandbox"
            description="For what services store outside volumes. Cleared when the sandbox restarts."
            suffix="MB"
            value={c.vm.service_scratch_mb}
            min={2048}
            restart
            onSet={(x, n) => (x.vm.service_scratch_mb = n)}
          />
          <NumRow
            id="v-service-disk"
            label="Services disk per workspace"
            description="For volumes and downloaded images. A workspace with a larger disk quota gets a disk as large as its quota. Space is only taken up as it's needed, and counts toward the quota."
            suffix="MB"
            value={c.vm.service_disk_mb}
            min={2048}
            restart
            onSet={(x, n) => (x.vm.service_disk_mb = n)}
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
      <SubagentsConfigSection />
    </>
  )
}

type SubagentsConfig = HortusConfig["subagents"]

function SubagentsConfigSection() {
  const db = useDb()
  const sa = db.config.subagents
  const fields: { id: string; key: Exclude<keyof SubagentsConfig, "enabled">; label: string; description: string; suffix?: string; max: number }[] = [
    {
      id: "sa-conc",
      key: "max_concurrent_per_session",
      label: "Subagents at once per session",
      description: "How many subagents one session may have working at the same time, waited for or in the background. They share the session's sandbox.",
      max: 16,
    },
    {
      id: "sa-default-turns",
      key: "default_max_turns",
      label: "Default step limit",
      description: "How many steps a subagent may take when the agent or its agent file doesn't say.",
      max: 500,
    },
    {
      id: "sa-run-turns",
      key: "max_turns_per_run",
      label: "Most steps per task",
      description: "The upper limit for one task, whatever the agent asks for.",
      max: 500,
    },
    {
      id: "sa-total-turns",
      key: "max_total_turns_per_run",
      label: "Most steps over all follow-ups",
      description: "A subagent can be given follow-up tasks; this caps its steps over all of them.",
      max: 2000,
    },
    {
      id: "sa-runtime",
      key: "max_background_runtime_min",
      label: "Time limit for a background subagent",
      description: "A background subagent that runs longer is stopped, and the agent is told.",
      suffix: "min",
      max: 1440,
    },
    {
      id: "sa-custom",
      key: "max_custom_agents",
      label: "Agent files offered per workspace",
      description: "How many subagents defined by workspace files (.claude/agents/ and similar) the agent is told about.",
      max: 500,
    },
    {
      id: "sa-catalog",
      key: "catalog_kb",
      label: "Agent descriptions budget",
      description: "Combined size of the names and descriptions of workspace agents sent to the agent.",
      suffix: "KB",
      max: 256,
    },
  ]
  const commit =
    (key: Exclude<keyof SubagentsConfig, "enabled">, label: string, max: number) =>
    (raw: string): Result | void => {
      const n = Number(raw)
      if (!raw.trim() || !Number.isInteger(n) || n < 1 || n > max) return bad(`${label}: enter a whole number from 1 to ${max}.`)
      const next = { ...sa, [key]: n }
      if (next.default_max_turns > next.max_turns_per_run) return bad("The default step limit can't be higher than the most steps per task.")
      if (next.max_turns_per_run > next.max_total_turns_per_run) return bad("The most steps per task can't be higher than the most steps over all follow-ups.")
      updateConfig((c) => {
        c.subagents[key] = n
      })
    }
  return (
    <Section
      title="Subagents"
      description="The agent can hand tasks to subagents that work at the same time, either while it waits or in the background while you keep chatting. They run in the session's own sandbox and count toward its budget."
    >
      <Rows>
        <Row
          label={
            <span className="flex flex-wrap items-center gap-2">
              Let the agent start subagents <Restart />
            </span>
          }
          htmlFor="sa-enabled"
          description="When off, the agent always works on its own, and workspace agent files are ignored."
        >
          <Switch
            id="sa-enabled"
            checked={sa.enabled}
            onCheckedChange={(on) => {
              updateConfig((c) => void (c.subagents.enabled = on))
              toast.success("Saved")
            }}
          />
        </Row>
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
            <CommitInput id={f.id} type="number" suffix={f.suffix} value={sa[f.key]} disabled={!sa.enabled} onCommit={commit(f.key, f.label, f.max)} />
          </Row>
        ))}
      </Rows>
    </Section>
  )
}

function InstructionsConfigSection() {
  const db = useDb()
  const ins = db.config.instructions

  const commitField =
    (key: keyof HortusConfig["instructions"], label: string, min: number, max?: number) =>
    (raw: string): Result | void => {
      const n = Number(raw)
      if (!raw.trim() || !Number.isInteger(n) || n < min || (max !== undefined && n > max)) {
        return bad(`${label}: enter a whole number ${max !== undefined ? `from ${min} to ${max}` : `of at least ${min}`}.`)
      }
      const next = { ...ins, [key]: n }
      const err = validateInstructionsConfig(next)
      if (err) return bad(err)
      updateConfig((c) => {
        c.instructions[key] = n
      })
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
      label: "Largest AGENTS.md or SKILL.md file to read",
      description: "Larger files are skipped and listed under Problems. Must be at least the two size limits below.",
      suffix: "KB",
      min: 1,
    },
    {
      id: "ins-file",
      key: "max_file_kb",
      label: "Max size per AGENTS.md file",
      description: "Longer AGENTS.md files are shortened; the agent can still read the full file.",
      suffix: "KB",
      min: 1,
    },
    {
      id: "ins-total",
      key: "max_total_kb",
      label: "Total size of AGENTS.md files per session",
      description: "Combined size of the AGENTS.md files a session reads, at the start and as it opens folders. Files past this are skipped.",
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
      description: "How many top-level folders are checked for AGENTS.md files and skills when a session works in /workspace.",
      min: 1,
    },
    {
      id: "ins-entries",
      key: "max_entries_per_skill_dir",
      label: "Skills scanned per skills folder",
      description: "Maximum skills read from one .agents/skills/ or .claude/skills/ folder.",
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
    <Section title="Instructions & skills" description="Size and scanning limits for personal skills, AGENTS.md files, and skills in workspace files.">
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
    if (relayEnabled(db) && consoleHost === d) return `The Console already uses ${d}. Use a different domain for apps.`
    const relayHost = relayEnabled(db) ? relayControlHost(db) : null
    if (relayHost && (relayHost === d || relayHost.endsWith(`.${d}`) || d.endsWith(`.${relayHost}`)))
      return `This overlaps with the Relay address (${relayHost}). Use a different domain for apps.`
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
  const onRelay = relayEnabled(db)
  /** What changing the domain for apps does to custom domains people already set up. */
  const customDomainImpact = (next: string) => {
    const active = db.webSites.filter((s) => s.customDomain && isActiveCustomDomainStatus(s.customDomainStatus))
    const lost = active.filter((s) => s.customDomain!.endsWith(`.${next}`)).map((s) => s.customDomain!)
    const www = active.some((s) => s.customDomain === next && s.customDomainWwwRedirect)
    return [
      lost.length
        ? ` ${listAnd(lost)} will stop working as ${lost.length === 1 ? "a custom domain" : "custom domains"}, because names under ${next} become app addresses.`
        : "",
      www ? ` The redirect from www.${next} stops working, but ${next} itself isn't affected.` : "",
    ].join("")
  }
  const isWholeDomain = (d: string) => d.includes(".") && isLikelyApexDomain(d)
  const unreachableNote = (d: string) =>
    `Sandboxes, the agent's web tools, webhooks, scheduled web checks and remote connectors can't reach any address under ${d}, even sites you host elsewhere.`
  const currentDomain = wcfg.base_domain ?? (draftError ? "" : draft.trim().toLowerCase())
  const wholeDomainNote = isWholeDomain(currentDomain) && (
    <div className="px-4 py-3">
      <Callout title={`Apps use all of ${currentDomain}`}>
        {unreachableNote(currentDomain)} If you need those, use a subdomain such as apps.{currentDomain} instead.
        {onRelay && ` One public app can also use ${currentDomain} itself as its custom domain.`}
      </Callout>
    </div>
  )
  return (
    <Section
      id="web-hosting"
      className="scroll-mt-4"
      title="Web hosting"
      description="Lets workspaces host web apps, APIs and dashboards at their own addresses. Each workspace's apps run in one sandbox with only that workspace's files."
    >
      {onRelay && (
        <div className="mb-3">
          <Callout
            tone="sky"
            icon={<RadioIcon />}
            title="Managed through your connected Relay"
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/settings/admin/relay">Relay settings</Link>
              </Button>
            }
          >
            Automatic HTTPS certificates, public edge caching, and custom domains are configured under Admin → Relay.
          </Callout>
        </div>
      )}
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
                {onRelay
                  ? "Each app gets a default address under it, such as docs-a1b2.acme.hortus.app. Wildcard DNS and HTTPS certificates are handled automatically by your Relay."
                  : "Each app gets an address under it, such as docs-a1b2.apps.example.com. You'll need a wildcard DNS record and TLS certificate for it pointing at this server. Use localhost to try it out on this machine."}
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
        {!wcfg.base_domain && wholeDomainNote}
        {wcfg.base_domain && (
          <>
            <Row
              label={
                <span className="flex flex-wrap items-center gap-2">
                  Domain for apps <Restart />
                </span>
              }
              htmlFor="web-domain"
              description={
                onRelay
                  ? `Each app gets a default address under it, such as docs-a1b2.${wcfg.base_domain}. Wildcard DNS and HTTPS certificates are handled automatically by your Relay.`
                  : `Each app gets an address under it, such as docs-a1b2.${wcfg.base_domain}. Point a wildcard DNS record (*.${wcfg.base_domain}) and a wildcard TLS certificate at this server. Use localhost to try it out on this machine.`
              }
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
                    description: onRelay
                      ? `Every web app gets a new default address under ${next}, and links people already have stop working.${customDomainImpact(next)} Make sure ${next} matches your Relay enrollment.${isWholeDomain(next) ? ` ${unreachableNote(next)}` : ""}`
                      : `Every web app gets a new address under ${next}, and links people already have stop working. Set up the wildcard DNS record and TLS certificate for *.${next} first.${isWholeDomain(next) ? ` ${unreachableNote(next)}` : ""}`,
                    confirmText: "Change domain",
                  }).then((ok) => {
                    if (ok) {
                      setWebHosting(next)
                      toast.success("Saved")
                    }
                  })
                  return { ok: false, error: "" }
                }}
              />
            </Row>
            {wholeDomainNote}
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

const registryProblem = (v: string) =>
  /^(?:localhost|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)(?::\d{1,5})?$/.test(v)
    ? null
    : "Enter just the host in lowercase, such as ghcr.io or registry.example.com:5000."

function RestartLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      {children} <Restart />
    </span>
  )
}

function ContainerServices() {
  const db = useDb()
  const cfg = db.config.services
  const setOn = async (on: boolean) => {
    if (!on) {
      const live = liveServiceSandboxes(db).length
      const ok = await confirm({
        title: "Turn off container services?",
        description: `Every service on this server stops${live ? `, including ${live === 1 ? "the one running service sandbox" : `all ${live} running service sandboxes`}` : ""}, and web apps that use one can't connect. Pending requests to add services are cancelled. Services, settings and volumes are kept.`,
        confirmText: "Turn off",
        destructive: true,
      })
      if (!ok) return
    }
    setServicesFeature(on)
    toast.success("Saved")
  }
  const any = cfg.allowed_registries === null
  return (
    <Section
      id="services"
      className="scroll-mt-4"
      title="Container services"
      description="Lets workspaces keep databases, caches and other containers running, with volumes for their data. Each workspace's services run in one sandbox of their own."
    >
      <Rows>
        <Row
          label={<RestartLabel>Allow container services</RestartLabel>}
          htmlFor="svc-on"
          description="When off, services don't run. Workspace Admins can still turn them off, delete them and delete their volumes."
        >
          <Switch id="svc-on" checked={cfg.enabled} onCheckedChange={(v) => void setOn(v)} />
        </Row>
        {cfg.enabled && (
          <>
            <NumRow
              id="svc-max"
              label="Services per workspace"
              value={cfg.max_services_per_workspace}
              min={1}
              max={16}
              restart
              onSet={(x, n) => (x.services.max_services_per_workspace = n)}
            />
            <NumRow
              id="svc-max-volumes"
              label="Volumes per workspace"
              description="Including volumes no service uses."
              value={cfg.max_volumes_per_workspace}
              min={1}
              max={64}
              restart
              onSet={(x, n) => (x.services.max_volumes_per_workspace = n)}
            />
            <NumRow
              id="svc-pull"
              label="Time limit for image downloads"
              description="A download that takes longer fails, and the version already running is kept."
              suffix="s"
              value={cfg.pull_timeout_s}
              min={30}
              max={1800}
              restart
              onSet={(x, n) => (x.services.pull_timeout_s = n)}
            />
            <Row
              label={<RestartLabel>Allow images from any registry</RestartLabel>}
              htmlFor="svc-any-registry"
              description="Turn off to only allow the registries you list. Services that already run keep their image."
            >
              <Switch
                id="svc-any-registry"
                checked={any}
                onCheckedChange={(v) => {
                  updateConfig((x) => void (x.services.allowed_registries = v ? null : ["docker.io"]))
                  toast.success("Saved")
                }}
              />
            </Row>
            {cfg.allowed_registries && (
              <div className="space-y-2 px-4 py-3">
                <p className="text-sm font-medium">Allowed registries</p>
                <StringListEditor
                  value={cfg.allowed_registries}
                  label="Registry to allow"
                  placeholder="ghcr.io"
                  validate={registryProblem}
                  onChange={(v) => {
                    if (!v.length) return void toast.error("Keep at least one registry. To stop limiting them, turn on “Allow images from any registry”.")
                    updateConfig((x) => void (x.services.allowed_registries = v))
                    toast.success("Saved")
                  }}
                />
                <p className="text-xs text-muted-foreground">Docker Hub is docker.io. At least one registry has to stay on the list.</p>
              </div>
            )}
          </>
        )}
      </Rows>
    </Section>
  )
}

function MirrorEditor() {
  const db = useDb()
  const { registry_mirrors: mirrors } = db.config.containers
  const [draft, setDraft] = React.useState<RegistryMirror>({ prefix: "", location: "", insecure: false })
  const [error, setError] = React.useState<string | null>(null)
  const errorId = React.useId()
  const save = (next: RegistryMirror[]) => {
    updateConfig((x) => void (x.containers.registry_mirrors = next))
    toast.success("Saved")
  }
  const add = () => {
    const prefix = draft.prefix.trim().toLowerCase()
    const location = draft.location.trim().toLowerCase()
    const problem =
      registryProblem(prefix.split("/")[0]) ??
      registryProblem(location.split("/")[0]) ??
      (isHostedHere(db, location.split("/")[0]) ? "A mirror can't be a service or web app that runs on this hortus server." : null) ??
      (mirrors.some((m) => m.prefix === prefix) ? `${prefix} already has a mirror.` : null)
    setError(problem)
    if (problem) return
    save([...mirrors, { prefix, location, insecure: draft.insecure }])
    setDraft({ prefix: "", location: "", insecure: false })
  }
  const field = (key: "prefix" | "location", label: string, placeholder: string) => (
    <Input
      aria-label={label}
      aria-invalid={!!error}
      aria-describedby={error ? errorId : undefined}
      value={draft[key]}
      placeholder={placeholder}
      onChange={(e) => {
        setDraft((d) => ({ ...d, [key]: e.target.value }))
        setError(null)
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())}
      className="w-full font-mono text-[0.8125rem] sm:w-56"
      spellCheck={false}
      autoComplete="off"
    />
  )
  return (
    <div className="space-y-2 px-4 py-3">
      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
        Registry mirrors <Restart />
      </p>
      <p className="text-xs text-muted-foreground">Download images from your own copy of a registry instead of the original.</p>
      {mirrors.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {mirrors.map((m) => (
            <li key={m.prefix} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-sm">
              <span className="font-mono text-[0.8125rem] break-all">{m.prefix}</span>
              <span className="font-mono text-xs break-all text-muted-foreground">→ {m.location}</span>
              {m.insecure && <Pill tone="amber">Not encrypted</Pill>}
              <IconBtn
                label={`Remove the mirror for ${m.prefix}`}
                size="icon-sm"
                className="ml-auto"
                onClick={() => save(mirrors.filter((x) => x.prefix !== m.prefix))}
              >
                <Trash2Icon />
              </IconBtn>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {field("prefix", "Registry to replace", "docker.io")}
        {field("location", "Mirror to use instead", "mirror.example.com")}
        <Button type="button" variant="outline" onClick={add} disabled={!draft.prefix.trim() || !draft.location.trim()}>
          Add
        </Button>
      </div>
      <label className="flex w-fit items-center gap-2 text-[0.8125rem]">
        <Checkbox checked={draft.insecure} onCheckedChange={(v) => setDraft((d) => ({ ...d, insecure: v === true }))} />
        The mirror doesn't use HTTPS
      </label>
      {error && (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function TemporaryContainers() {
  const db = useDb()
  const cfg = db.config.containers
  const [busy, run] = useBusy()
  const purge = () =>
    run(async () => {
      const ok = await confirm({
        title: "Empty the image cache?",
        description:
          "Public images are downloaded from the internet again the next time they're needed, which takes longer. Running containers and volumes aren't touched.",
        confirmText: "Empty cache",
      })
      if (ok) toast.success(`Freed ${mb(purgeImageCache())}`)
    })
  const toggle = (apply: (c: HortusConfig["containers"], on: boolean) => void) => (on: boolean) => {
    updateConfig((x) => apply(x.containers, on))
    toast.success("Saved")
  }
  return (
    <Section
      title="Docker in sandboxes & image cache"
      description="Temporary containers in sessions, and how this server downloads container images for sessions, SSH and services."
    >
      <Rows>
        <Row
          label={<RestartLabel>Allow Docker in sessions and over SSH</RestartLabel>}
          htmlFor="ct-docker"
          description="Lets the agent (in Execution) and people connected over SSH use docker and docker compose, for example to run tests. These containers and their data are deleted when the sandbox stops."
        >
          <Switch id="ct-docker" checked={cfg.execution_podman_enabled} onCheckedChange={toggle((c, on) => void (c.execution_podman_enabled = on))} />
        </Row>
        <Row
          label={<RestartLabel>Cache public images on this server</RestartLabel>}
          htmlFor="ct-cache"
          description="Images are downloaded once and shared by all sandboxes. Private images are never cached."
        >
          <Switch id="ct-cache" checked={cfg.registry_cache_enabled} onCheckedChange={toggle((c, on) => void (c.registry_cache_enabled = on))} />
        </Row>
        {cfg.registry_cache_enabled && (
          <>
            <NumRow
              id="ct-cache-max"
              label="Cache size"
              description="Images that weren't used for the longest time are removed first."
              suffix="MB"
              value={cfg.registry_cache_max_mb}
              min={256}
              restart
              onSet={(x, n) => {
                x.containers.registry_cache_max_mb = n
                x.containers.max_blob_mb = Math.min(x.containers.max_blob_mb, n)
              }}
            />
            <NumRow
              id="ct-blob-max"
              label="Largest cached image part"
              description="Images are downloaded in parts (layers). Bigger parts are downloaded directly instead of through the cache."
              suffix="MB"
              value={cfg.max_blob_mb}
              min={64}
              max={cfg.registry_cache_max_mb}
              restart
              onSet={(x, n) => (x.containers.max_blob_mb = n)}
            />
          </>
        )}
        {(cfg.registry_cache_enabled || db.imageCacheMb > 0) && (
          <Row
            label="Cache in use"
            description={`${mb(db.imageCacheMb)} of ${mb(cfg.registry_cache_max_mb)}. Doesn't count toward any workspace's disk quota.`}
          >
            <Button variant="outline" disabled={busy || db.imageCacheMb === 0} onClick={() => void purge()}>
              Empty cache
            </Button>
          </Row>
        )}
        <MirrorEditor />
      </Rows>
    </Section>
  )
}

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
              description={
                relaySshActive(db)
                  ? "Optional. Leave empty to show Relay (port 443) commands only, or set a direct host and port to offer both Relay and direct SSH."
                  : "Leave empty to use the Console's host name with the port above. Set it when users reach SSH through another host or port."
              }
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
              <CopyButton text={db.sshHostKeyFingerprint} label="Copy the server fingerprint" />
            </Row>
          </>
        )}
      </Rows>
      {s.listen && relaySshActive(db) && (
        <div className="mt-3">
          <Callout
            tone="sky"
            icon={<RadioIcon />}
            title="SSH over port 443 is active via Relay"
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/settings/admin/relay">Relay settings</Link>
              </Button>
            }
          >
            {isLoopback(s.listen)
              ? `Members can connect through your Relay even when SSH listens only on localhost (${s.listen}).`
              : `Members can connect through your Relay on port 443 (forwarding to ${s.listen}).`}{" "}
            Set “Address shown to users” above if you also expose direct SSH.
          </Callout>
        </div>
      )}
      {s.listen && isLoopback(s.listen) && !s.public_host && !s.proxy_protocol && !relaySshActive(db) && (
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
    case "providers":
      return <AiModels />
    case "integrations":
      return <Integrations />
    case "datasources":
      return <DataSources />
    case "triggers":
      return <ChatTriggers />
    case "spending":
    case "limits":
      return <Spending />
    case "network":
      return <AdminNetwork />
    case "system":
      return <System />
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
    case "relay":
      return <AdminRelay />
    default:
      return null
  }
}
