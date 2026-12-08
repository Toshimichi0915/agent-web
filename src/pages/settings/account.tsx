import {
  FingerprintIcon,
  LaptopIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  PencilIcon,
  PlusIcon,
  SettingsIcon,
  SmartphoneIcon,
  SunIcon,
  Trash2Icon,
  UserIcon,
  UsersIcon,
} from "lucide-react"
import * as React from "react"
import { Link, useNavigate } from "react-router"
import { toast } from "sonner"

import { ChannelsManager } from "@/components/channels"
import { FieldBlock } from "@/components/editors"
import { CredentialsManager, McpManager } from "@/components/resources"
import { Callout, EmptyState, IconBtn, PageHeader, Pill, PLATFORM_NAME, Row, Rows, Section, toastResult } from "@/components/shared"
import { PersonalLibrarySection } from "@/components/skills"
import { SshKeysList } from "@/components/ssh"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import {
  addPasskey,
  deleteWorkspace,
  logout,
  removePasskey,
  removePassword,
  renamePasskey,
  revokeConsoleSession,
  revokeOtherConsoleSessions,
  setPassword,
} from "@/lib/actions"
import { fullTime, mb, relTime } from "@/lib/format"
import { isSysAdmin, isWorkspaceAdmin, myWorkspaces } from "@/lib/perms"
import { diskUsedMb, sshEndpoint } from "@/lib/ssh"
import { confirm, useDb, useMe } from "@/lib/store"
import { useTheme } from "@/lib/theme"
import type { Scope, Workspace } from "@/lib/types"
import { openNewWorkspace } from "@/lib/ui"
import { cn } from "@/lib/utils"

function Profile() {
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const groups = db.groups.filter((g) => g.members.some((m) => m.userId === me.id))
  const ids = Object.entries(me.externalIds)
  return (
    <>
      <PageHeader title="Profile" description="Your hortus account. Usernames are assigned at enrollment and can't be changed." />
      <Section>
        <Rows>
          <Row label="Username">
            <span className="font-mono text-sm">{me.username}</span>
          </Row>
          <Row
            label="Role"
            description={isSysAdmin(me) ? "You can manage users, workspaces and system settings." : "Workspace-level roles are listed under Groups below."}
          >
            <Pill>{isSysAdmin(me) ? "System Admin" : "Member"}</Pill>
          </Row>
          <Row label="Member since">
            <span className="text-sm text-muted-foreground" title={fullTime(me.created)}>
              {relTime(me.created)}
            </span>
          </Row>
        </Rows>
      </Section>
      <Section title="Groups" description="Groups own shared workspaces. Group admins are Workspace Admins of every workspace the group owns.">
        {groups.length === 0 ? (
          <EmptyState
            icon={<UsersIcon />}
            title="You're not in any group"
            description="A System Admin can add you to a group to share workspaces with your team."
          />
        ) : (
          <Rows>
            {groups.map((g) => {
              const admin = g.members.find((m) => m.userId === me.id)?.isAdmin
              const ws = db.workspaces.filter((w) => w.ownerKind === "group" && w.ownerId === g.id)
              return (
                <Row key={g.id} label={g.name} description={ws.length ? `Workspaces: ${ws.map((w) => w.name).join(", ")}` : "No workspaces yet"}>
                  <Pill tone={admin ? "sky" : "neutral"}>{admin ? "Workspace Admin" : "Member"}</Pill>
                </Row>
              )
            })}
          </Rows>
        )}
      </Section>
      <Section
        title="Linked chat accounts"
        description="Used to recognise you in Slack, Discord and GitHub triggers and to deliver direct-message notifications. A System Admin manages these mappings."
      >
        {ids.length === 0 ? (
          <EmptyState icon={<UserIcon />} title="No linked accounts" description="Ask a System Admin to map your Slack, Discord or GitHub ID to your user." />
        ) : (
          <Rows>
            {ids.map(([platform, id]) => (
              <Row key={platform} label={PLATFORM_NAME[platform] ?? platform}>
                <span className="font-mono text-[0.8125rem] text-muted-foreground">{id}</span>
              </Row>
            ))}
          </Rows>
        )}
      </Section>
      <Section>
        <Button
          variant="outline"
          onClick={() => {
            logout()
            navigate("/login")
          }}
        >
          <LogOutIcon /> Log out
        </Button>
      </Section>
    </>
  )
}

function PasswordDialog({ open, onOpenChange, has }: { open: boolean; onOpenChange: (o: boolean) => void; has: boolean }) {
  const me = useMe()
  const [cur, setCur] = React.useState("")
  const [pw, setPw] = React.useState("")
  const [pw2, setPw2] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (open) {
      setCur("")
      setPw("")
      setPw2("")
      setError(null)
    }
  }, [open])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (has && !cur) return setError("Enter your current password.")
            if (pw.length < 12) return setError("Choose a password with at least 12 characters.")
            if (pw !== pw2) return setError("The two passwords don't match.")
            setPassword(me.id)
            revokeOtherConsoleSessions(me.id)
            toast.success(has ? "Password changed. Other browsers were signed out." : "Password set")
            onOpenChange(false)
          }}
        >
          <DialogHeader>
            <DialogTitle>{has ? "Change password" : "Set a password"}</DialogTitle>
            <DialogDescription>Changing your password signs you out everywhere else.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            {has && (
              <FieldBlock label="Current password" htmlFor="pw-cur">
                <Input id="pw-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => (setCur(e.target.value), setError(null))} />
              </FieldBlock>
            )}
            <FieldBlock label="New password" htmlFor="pw-new" hint="At least 12 characters.">
              <Input id="pw-new" type="password" autoComplete="new-password" value={pw} onChange={(e) => (setPw(e.target.value), setError(null))} />
            </FieldBlock>
            <FieldBlock label="Confirm new password" htmlFor="pw-new2">
              <Input id="pw-new2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => (setPw2(e.target.value), setError(null))} />
            </FieldBlock>
            {error && <Callout tone="rose">{error}</Callout>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">{has ? "Change password" : "Set password"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function Security() {
  const db = useDb()
  const me = useMe()
  const [pwOpen, setPwOpen] = React.useState(false)
  const [pk, setPk] = React.useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: "" })
  const passkeys = db.passkeys.filter((p) => p.userId === me.id)
  const sessions = db.consoleSessions
    .filter((c) => c.userId === me.id)
    .sort((a, b) => Number(!!b.current) - Number(!!a.current) || b.lastSeen.localeCompare(a.lastSeen))
  return (
    <>
      <PageHeader
        title="Security"
        description="hortus signs you in with a password, a passkey, or both. There is no email recovery: if you lose every method, a System Admin must reset your password."
      />
      <Section title="Password">
        <Rows>
          <Row
            label={me.hasPassword ? "Password is set" : "No password"}
            description={me.hasPassword ? "Use a long, unique password." : "You sign in with passkeys only."}
          >
            <Button variant="outline" onClick={() => setPwOpen(true)}>
              {me.hasPassword ? "Change password" : "Set password"}
            </Button>
            {me.hasPassword && (
              <Button
                variant="ghost"
                className="text-muted-foreground"
                onClick={async () => {
                  if (!passkeys.length) return void toast.error("Add a passkey before removing your password.")
                  if (
                    await confirm({
                      title: "Remove your password?",
                      description:
                        "You'll sign in with passkeys only. Make sure you have more than one passkey, or a System Admin will need to reset your account if you lose it.",
                      confirmText: "Remove password",
                      destructive: true,
                    })
                  )
                    toastResult(removePassword(me.id), "Password removed")
                }}
              >
                Remove
              </Button>
            )}
          </Row>
        </Rows>
      </Section>
      <Section
        title="Passkeys"
        description="Sign in with your fingerprint, face or a hardware security key. Passkeys can't be phished."
        actions={
          <Button variant="outline" onClick={() => setPk({ open: true, id: null, name: "" })}>
            <PlusIcon /> Add passkey
          </Button>
        }
      >
        {passkeys.length === 0 ? (
          <EmptyState icon={<FingerprintIcon />} title="No passkeys yet" description="Add one to sign in faster and more securely." />
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {passkeys.map((p) => (
              <li key={p.id} className="flex items-center gap-3 px-4 py-3">
                <FingerprintIcon className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{p.device}</p>
                  <p className="text-xs text-muted-foreground">
                    Added {relTime(p.created)} · {p.lastUse ? `last used ${relTime(p.lastUse)}` : "never used"}
                  </p>
                </div>
                <IconBtn label={`Rename ${p.device}`} onClick={() => setPk({ open: true, id: p.id, name: p.device })}>
                  <PencilIcon />
                </IconBtn>
                <IconBtn
                  label={`Remove ${p.device}`}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: `Remove passkey “${p.device}”?`,
                        description: "You will no longer be able to sign in with it.",
                        confirmText: "Remove passkey",
                        destructive: true,
                      })
                    )
                      toastResult(removePasskey(p.id), "Passkey removed")
                  }}
                >
                  <Trash2Icon />
                </IconBtn>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section
        title="Where you're signed in"
        description="Console sessions on your browsers and devices."
        actions={
          sessions.length > 1 && (
            <Button
              variant="outline"
              onClick={async () => {
                if (
                  await confirm({
                    title: "Sign out of all other browsers?",
                    description: "Every Console session except this one is ended immediately.",
                    confirmText: "Sign out others",
                  })
                ) {
                  revokeOtherConsoleSessions(me.id)
                  toast.success("Signed out of other browsers")
                }
              }}
            >
              Sign out others
            </Button>
          )
        }
      >
        <ul className="divide-y rounded-xl border bg-card">
          {sessions.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-3">
              {/iphone|android|mobile/i.test(c.device) ? (
                <SmartphoneIcon className="size-4 shrink-0 text-muted-foreground" />
              ) : (
                <LaptopIcon className="size-4 shrink-0 text-muted-foreground" />
              )}
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {c.device} {c.current && <Pill tone="emerald">This browser</Pill>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {c.address} · signed in {relTime(c.created)} · active {relTime(c.lastSeen)}
                </p>
              </div>
              {!c.current && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    revokeConsoleSession(c.id)
                    toast.success("Signed out")
                  }}
                >
                  Sign out
                </Button>
              )}
            </li>
          ))}
          {sessions.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">No active Console sessions.</li>}
        </ul>
      </Section>

      <PasswordDialog open={pwOpen} onOpenChange={setPwOpen} has={me.hasPassword} />
      <Dialog open={pk.open} onOpenChange={(o) => setPk((s) => ({ ...s, open: o }))}>
        <DialogContent className="sm:max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (pk.id) renamePasskey(pk.id, pk.name)
              else addPasskey(me.id, pk.name)
              toast.success(pk.id ? "Passkey renamed" : "Passkey added")
              setPk((s) => ({ ...s, open: false }))
            }}
          >
            <DialogHeader>
              <DialogTitle>{pk.id ? "Rename passkey" : "Add a passkey"}</DialogTitle>
              <DialogDescription>
                {pk.id
                  ? "Give it a name you'll recognise."
                  : "Name this passkey, then your browser will ask you to confirm with your fingerprint, face or security key."}
              </DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <FieldBlock label="Name" htmlFor="pk-name">
                <Input id="pk-name" value={pk.name} onChange={(e) => setPk((s) => ({ ...s, name: e.target.value }))} placeholder="MacBook Touch ID" autoFocus />
              </FieldBlock>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPk((s) => ({ ...s, open: false }))}>
                Cancel
              </Button>
              <Button type="submit" disabled={!pk.name.trim()}>
                {pk.id ? "Rename" : "Continue"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

function SshKeys() {
  const db = useDb()
  const me = useMe()
  return (
    <>
      <PageHeader
        title="SSH keys"
        description="Public keys you use to connect to your workspaces with SSH, SFTP or a code editor. Each workspace shows the exact command under SSH & SFTP."
      />
      {!sshEndpoint(db) && (
        <div className="mb-5">
          <Callout tone="amber">SSH is turned off on this hortus server, so these keys can't be used right now.</Callout>
        </div>
      )}
      <Section>
        <SshKeysList userId={me.id} />
      </Section>
      <p className="text-xs text-muted-foreground">
        Deleting a key immediately disconnects every SSH connection that signed in with it. You may be asked for your password or passkey again before adding a
        key.
      </p>
    </>
  )
}

function Notifications() {
  const me = useMe()
  const missing = (["slack", "discord"] as const).filter((p) => !me.externalIds[p])
  return (
    <>
      <PageHeader
        title="Notifications"
        description="Everything that needs you shows up in your Console inbox. Add channels to also be notified outside the Console."
      />
      <Section>
        <Rows>
          <Row label="Console inbox" description="Always on. Approvals, finished turns and failures from every workspace you belong to.">
            <Button asChild variant="outline">
              <Link to="/inbox">Open inbox</Link>
            </Button>
          </Row>
        </Rows>
      </Section>
      <ChannelsManager
        ownerKind="user"
        ownerId={me.id}
        title="Your channels"
        description="Direct messages and personal webhooks. New DM channels start with “Actionable events”, so routine replies don't page you."
      />
      {missing.length > 0 && (
        <Callout>
          {missing.map((p) => p[0].toUpperCase() + p.slice(1)).join(" and ")} DMs need a System Admin to link your chat account to your user first.
        </Callout>
      )}
    </>
  )
}

function Appearance() {
  const { theme, setTheme } = useTheme()
  const options = [
    { v: "system", label: "System", icon: MonitorIcon, desc: "Follow your device setting" },
    { v: "light", label: "Light", icon: SunIcon, desc: "" },
    { v: "dark", label: "Dark", icon: MoonIcon, desc: "" },
  ]
  return (
    <>
      <PageHeader title="Appearance" description="Choose how the Console looks on this browser." />
      <Section title="Theme">
        <RadioGroup value={theme ?? "system"} onValueChange={setTheme} className="grid gap-3 sm:grid-cols-3" aria-label="Theme">
          {options.map((o) => (
            <label
              key={o.v}
              htmlFor={`theme-${o.v}`}
              className="cursor-pointer rounded-xl border p-3 has-data-[state=checked]:border-foreground/50 has-data-[state=checked]:bg-muted/40"
            >
              <div
                className={cn(
                  "mb-3 flex h-20 items-end gap-1.5 overflow-hidden rounded-lg border p-2",
                  o.v === "dark" ? "bg-neutral-900" : o.v === "light" ? "bg-white" : "bg-gradient-to-r from-white from-50% to-neutral-900 to-50%",
                )}
                aria-hidden
              >
                <span className={cn("h-full w-1/4 rounded", o.v === "dark" ? "bg-neutral-800" : "bg-neutral-100")} />
                <span className="flex h-full flex-1 flex-col justify-end gap-1">
                  <span className={cn("ml-auto h-2.5 w-1/2 rounded-full", o.v === "light" ? "bg-neutral-200" : "bg-neutral-700")} />
                  <span className={cn("h-2.5 w-3/4 rounded-full", o.v === "light" ? "bg-neutral-300" : "bg-neutral-600")} />
                </span>
              </div>
              <span className="flex items-center gap-2 text-sm font-medium">
                <RadioGroupItem id={`theme-${o.v}`} value={o.v} />
                <o.icon className="size-4 text-muted-foreground" /> {o.label}
              </span>
              {o.desc && <span className="mt-0.5 block pl-6 text-xs text-muted-foreground">{o.desc}</span>}
            </label>
          ))}
        </RadioGroup>
      </Section>
    </>
  )
}

export async function confirmDeleteWorkspace(db: ReturnType<typeof useDb>, w: Workspace): Promise<boolean> {
  const active = db.sessions.filter((s) => s.workspaceId === w.id && !["done", "failed", "aborted"].includes(s.status)).length
  const schedules = db.schedules.filter((s) => s.workspaceId === w.id).length
  const okd = await confirm({
    title: `Delete workspace “${w.name}”?`,
    description: (
      <>
        <p>
          All files ({mb(diskUsedMb(w))}), uploads, session history, logs{schedules ? `, ${schedules} schedule${schedules === 1 ? "" : "s"}` : ""} and settings
          of this workspace are permanently deleted.
        </p>
        {active > 0 && (
          <p className="rounded-lg border border-rose-600/30 bg-rose-500/10 px-3 py-2 text-rose-900 dark:text-rose-200">
            <strong>
              {active} active session{active === 1 ? "" : "s"}
            </strong>{" "}
            will be aborted immediately.
          </p>
        )}
        <p>This cannot be undone.</p>
      </>
    ),
    confirmText: "Delete workspace",
    destructive: true,
    requireText: w.name,
  })
  if (okd) {
    deleteWorkspace(w.id)
    toast.success(`Workspace “${w.name}” deleted`)
  }
  return okd
}

function Workspaces() {
  const db = useDb()
  const me = useMe()
  const personal = db.workspaces.filter((w) => w.ownerKind === "user" && w.ownerId === me.id)
  const group = myWorkspaces(db, me).filter((w) => w.ownerKind === "group")
  const max = db.config.limits.max_personal_workspaces_per_user
  const row = (w: Workspace, canDelete: boolean) => {
    const used = diskUsedMb(w)
    const sessions = db.sessions.filter((s) => s.workspaceId === w.id).length
    return (
      <li key={w.id} className="flex items-center gap-3 px-4 py-3">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          {w.ownerKind === "group" ? <UsersIcon className="size-4" /> : <UserIcon className="size-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
            <Link to={`/w/${w.id}`} className="truncate hover:underline">
              {w.name}
            </Link>
            {w.ownerKind === "group" && (
              <Pill tone={isWorkspaceAdmin(db, me, w) ? "sky" : "neutral"}>{isWorkspaceAdmin(db, me, w) ? "Workspace Admin" : "Member"}</Pill>
            )}
            {w.configInvalid && <Pill tone="amber">Needs setup</Pill>}
          </p>
          <p className="text-xs text-muted-foreground">
            {w.ownerKind === "group" ? `${db.groups.find((g) => g.id === w.ownerId)?.name} · ` : ""}
            {sessions} session{sessions === 1 ? "" : "s"} · {mb(used)} of {mb(w.quotaMb)} · created {relTime(w.created)}
          </p>
        </div>
        <IconBtn label={`Settings for ${w.name}`} asChild>
          <Link to={`/settings/workspace/${w.id}/general`}>
            <SettingsIcon />
          </Link>
        </IconBtn>
        {canDelete && (
          <IconBtn label={`Delete ${w.name}`} onClick={() => void confirmDeleteWorkspace(db, w)}>
            <Trash2Icon />
          </IconBtn>
        )}
      </li>
    )
  }
  return (
    <>
      <PageHeader
        title="Workspaces"
        description="A workspace is an isolated folder with its own files, credentials and session history. Keep work that shouldn't share secrets in separate workspaces."
      />
      <Section
        title={`Personal workspaces (${personal.length} of ${max})`}
        description="Only you can use these."
        actions={
          <Button
            onClick={() => openNewWorkspace()}
            disabled={personal.length >= max}
            title={personal.length >= max ? `You can have at most ${max} personal workspaces` : undefined}
          >
            <PlusIcon /> New workspace
          </Button>
        }
      >
        {personal.length === 0 ? (
          <EmptyState icon={<UserIcon />} title="No personal workspaces" description="Create one to start working with hortus on your own." />
        ) : (
          <ul className="divide-y rounded-xl border bg-card">{personal.map((w) => row(w, true))}</ul>
        )}
        {personal.length >= max && <p className="mt-2 text-xs text-muted-foreground">You've reached the limit of {max}. Delete one to create another.</p>}
      </Section>
      <Section title="Group workspaces" description="Shared with everyone in the owning group. System Admins create and delete these.">
        {group.length === 0 ? (
          <EmptyState
            icon={<UsersIcon />}
            title="No group workspaces"
            description="You'll see shared workspaces here once a System Admin adds you to a group."
          />
        ) : (
          <ul className="divide-y rounded-xl border bg-card">{group.map((w) => row(w, false))}</ul>
        )}
      </Section>
    </>
  )
}

export function AccountSection({ section }: { section: string }) {
  const me = useMe()
  const scope: Scope = `user:${me.id}`
  switch (section) {
    case "profile":
      return <Profile />
    case "security":
      return <Security />
    case "ssh-keys":
      return <SshKeys />
    case "notifications":
      return <Notifications />
    case "appearance":
      return <Appearance />
    case "instructions":
      return <PersonalLibrarySection />
    case "credentials":
      return (
        <>
          <PageHeader
            title="Credentials"
            description="Your personal secrets. They can be enabled only on your personal workspaces, and a session can use them only after you approve it."
          />
          <CredentialsManager
            filter={(c) => c.scope === scope}
            defaultScope={scope}
            title="Personal credentials"
            description="API keys and tokens, or a saved browser login for sites without an API."
          />
          <Callout>Credentials shared with a team live in a group workspace: open its settings and choose “Team credentials & connectors”.</Callout>
        </>
      )
    case "mcp":
      return (
        <>
          <PageHeader
            title="Connectors"
            description="Extra tools the agent can use in your personal workspaces. Connectors give the agent extra tools through a remote MCP server; their secrets never reach the agent."
          />
          <McpManager filter={(m) => m.scope === scope} defaultScope={scope} title="Personal connectors" />
          <Callout>Connectors shared with a team live in a group workspace: open its settings and choose “Team credentials & connectors”.</Callout>
        </>
      )
    case "workspaces":
      return <Workspaces />
    default:
      return null
  }
}
