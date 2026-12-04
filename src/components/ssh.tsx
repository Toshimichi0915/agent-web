// SSH & SFTP building blocks shared by the workspace SSH page, workspace settings,
// account settings and the admin panel.
import * as React from "react"
import { toast } from "sonner"
import {
  FingerprintIcon,
  HomeIcon,
  KeyRoundIcon,
  PlusIcon,
  SquareTerminalIcon,
  Trash2Icon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { FieldBlock } from "@/components/editors"
import { Callout, EmptyState, IconBtn, Pill } from "@/components/shared"
import {
  addSshKey,
  deleteSshKey,
  disconnectSshSandbox,
  reauthenticate,
  resetSshHome,
} from "@/lib/actions"
import { fullTime, mb, plural, relTime } from "@/lib/format"
import { userName, workspaceMembers } from "@/lib/perms"
import {
  canManageSshSandbox,
  idleMinutesLeft,
  KEY_TYPE_LABEL,
  liveSshSandboxes,
  MAX_SSH_KEYS,
  REAUTH_WINDOW_MS,
  recentlyAuthenticated,
} from "@/lib/ssh"
import { confirm, useDb, useMe } from "@/lib/store"
import type { ID, SshSandbox, Workspace } from "@/lib/types"

// ───────────────────────── SSH sandboxes ─────────────────────────

/** Live SSH sandboxes the viewer may manage, optionally limited to one workspace or user. */
export function SshSandboxesList({
  workspaceId,
  userId,
  emptyText = "No SSH sandboxes are running.",
}: {
  workspaceId?: ID
  userId?: ID
  emptyText?: string
}) {
  const db = useDb()
  const me = useMe()
  const sandboxes = liveSshSandboxes(
    db,
    (v) =>
      (!workspaceId || v.workspaceId === workspaceId) &&
      (!userId || v.userId === userId) &&
      canManageSshSandbox(
        db,
        me,
        db.workspaces.find((w) => w.id === v.workspaceId),
        v.userId
      )
  )

  const stop = async (v: SshSandbox, w: Workspace | undefined) => {
    const self = v.userId === me.id
    const whose = self ? "your" : `${userName(db, v.userId)}'s`
    const where = w ? `“${w.name}”` : "this workspace"
    const connected = v.connections > 0
    const ok = await confirm({
      title: connected
        ? `Disconnect ${whose} SSH sandbox?`
        : `Shut down ${whose} idle SSH sandbox?`,
      description: (
        <>
          {connected && (
            <p>
              Every terminal, file transfer and editor window{" "}
              {self ? "you have" : "they have"} open to {where} closes now.
            </p>
          )}
          <p>
            Programs still running in the sandbox, such as dev servers, are
            stopped. Files in /workspace and the home folder are kept, and{" "}
            {self ? "you" : "they"} can connect again at any time.
          </p>
        </>
      ),
      confirmText: connected ? "Disconnect" : "Shut down",
      destructive: true,
    })
    if (!ok) return
    disconnectSshSandbox(v.workspaceId, v.userId)
    toast.success(connected ? "Disconnected" : "SSH sandbox shut down")
  }

  if (sandboxes.length === 0)
    return <EmptyState icon={<SquareTerminalIcon />} title={emptyText} />
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {sandboxes.map((v) => {
        const w = db.workspaces.find((x) => x.id === v.workspaceId)
        const keys = v.keyIds
          .map((id) => db.sshKeys.find((k) => k.id === id)?.name)
          .filter(Boolean)
        const connected = v.connections > 0
        const self = v.userId === me.id
        const name = userName(db, v.userId)
        return (
          <li
            key={`${v.workspaceId}:${v.userId}`}
            className="flex flex-wrap items-center gap-3 px-4 py-3"
          >
            <SquareTerminalIcon className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                {name}
                {self && (
                  <span className="font-normal text-muted-foreground">
                    (you)
                  </span>
                )}
                {!workspaceId && w && (
                  <span className="font-normal text-muted-foreground">
                    on {w.name}
                  </span>
                )}
                {connected ? (
                  <Pill tone="emerald">
                    {plural(v.connections, "connection")} open
                  </Pill>
                ) : (
                  <Pill>Idle</Pill>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {connected ? (
                  <span title={fullTime(v.connectedAt)}>
                    Connected {relTime(v.connectedAt)}
                  </span>
                ) : (
                  `No connections open. Shuts down in ${plural(idleMinutesLeft(db, v), "min", "min")} unless ${self ? "you reconnect" : "they reconnect"}`
                )}
                {" · from "}
                {v.remoteIp}
                {keys.length > 0 && ` · key: ${keys.join(", ")}`}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              aria-label={`${connected ? "Disconnect" : "Shut down"} ${self ? "your" : `${name}'s`} SSH sandbox`}
              onClick={() => void stop(v, w)}
            >
              {connected ? "Disconnect" : "Shut down"}
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

// ───────────────────────── home folders ─────────────────────────

export function SshHomesList({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const members = workspaceMembers(db, w).filter((id) =>
    canManageSshSandbox(db, me, w, id)
  )

  const reset = async (userId: ID) => {
    const self = userId === me.id
    const name = userName(db, userId)
    const connected = liveSshSandboxes(
      db,
      (v) => v.workspaceId === w.id && v.userId === userId && v.connections > 0
    ).length
    const ok = await confirm({
      title: self ? "Reset your home folder?" : `Reset ${name}'s home folder?`,
      description: (
        <>
          <p>
            Deletes everything in {self ? "your" : "their"} home folder (~) on
            this workspace: editor servers and extensions, shell history,
            dotfiles such as ~/.gitconfig, and anything else saved there. It is
            recreated empty on the next connection. Files in /workspace are not
            touched.
          </p>
          {connected > 0 && (
            <Callout tone="amber">
              {self ? "You are" : `${name} is`} connected over SSH right now and
              will be disconnected first.
            </Callout>
          )}
        </>
      ),
      confirmText: connected ? "Disconnect and reset" : "Reset home folder",
      destructive: true,
    })
    if (!ok) return
    resetSshHome(w.id, userId)
    toast.success("Home folder reset")
  }

  return (
    <ul className="divide-y rounded-xl border bg-card">
      {members.map((id) => {
        const size = w.sshHomesMb[id]
        const self = id === me.id
        return (
          <li key={id} className="flex items-center gap-3 px-4 py-3">
            <HomeIcon className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                {userName(db, id)}{" "}
                {self && (
                  <span className="font-normal text-muted-foreground">
                    (you)
                  </span>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {size === undefined
                  ? "Not created yet: created on first SSH connection"
                  : `${mb(size)} used`}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={size === undefined}
              aria-label={`Reset ${self ? "your" : `${userName(db, id)}'s`} home folder`}
              onClick={() => void reset(id)}
            >
              Reset
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

// ───────────────────────── SSH keys ─────────────────────────

/** Adds a key; asks the user to confirm who they are first when their last sign-in is too old. */
function AddSshKeyDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const db = useDb()
  const me = useMe()
  const [name, setName] = React.useState("")
  const [key, setKey] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState(false)
  const fresh = recentlyAuthenticated(db, me.id)
  React.useEffect(() => {
    if (open) {
      setName("")
      setKey("")
      setPassword("")
      setError(null)
    }
  }, [open])

  const confirmIdentity = (pw: string | null) => {
    const r = reauthenticate(me.id, pw)
    if (!r.ok) return setError(r.error)
    setError(null)
  }
  const submit = async () => {
    setBusy(true)
    const r = await addSshKey(me.id, name, key)
    setBusy(false)
    if (!r.ok) return setError(r.error)
    toast.success("SSH key added")
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        {!fresh ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              confirmIdentity(password)
            }}
          >
            <DialogHeader>
              <DialogTitle>Confirm it's you</DialogTitle>
              <DialogDescription>
                An SSH key gives lasting access to your workspaces, so hortus
                asks you to sign in again before adding one. This is valid for{" "}
                {REAUTH_WINDOW_MS / 60_000} minutes.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              {me.hasPassword && (
                <FieldBlock label="Password" htmlFor="reauth-pw">
                  <Input
                    id="reauth-pw"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => (
                      setPassword(e.target.value),
                      setError(null)
                    )}
                    autoFocus
                  />
                </FieldBlock>
              )}
              {error && <Callout tone="rose">{error}</Callout>}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              {db.passkeys.some((p) => p.userId === me.id) && (
                <Button
                  type="button"
                  variant={me.hasPassword ? "outline" : "default"}
                  onClick={() => confirmIdentity(null)}
                >
                  <FingerprintIcon /> Use a passkey
                </Button>
              )}
              {me.hasPassword && <Button type="submit">Continue</Button>}
            </DialogFooter>
          </form>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <DialogHeader>
              <DialogTitle>Add an SSH key</DialogTitle>
              <DialogDescription>
                Paste the <strong>public</strong> half of your key: the contents
                of a file such as ~/.ssh/id_ed25519.pub. Don't have one? Run{" "}
                <code className="font-mono text-[0.8125rem]">
                  ssh-keygen -t ed25519
                </code>{" "}
                on your computer.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <FieldBlock
                label="Name"
                htmlFor="sk-name"
                hint="Helps you recognise the key later, for example the computer it's on."
              >
                <Input
                  id="sk-name"
                  value={name}
                  onChange={(e) => (setName(e.target.value), setError(null))}
                  placeholder="Work laptop"
                  autoFocus
                />
              </FieldBlock>
              <FieldBlock
                label="Public key"
                htmlFor="sk-key"
                hint="Starts with ssh-ed25519, ecdsa-sha2-… or ssh-rsa (2048 bits or more)."
              >
                <Textarea
                  id="sk-key"
                  value={key}
                  onChange={(e) => (setKey(e.target.value), setError(null))}
                  rows={4}
                  spellCheck={false}
                  className="font-mono text-xs break-all"
                  placeholder="ssh-ed25519 AAAAC3Nza… you@laptop"
                />
              </FieldBlock>
              {error && <Callout tone="rose">{error}</Callout>}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy || !name.trim() || !key.trim()}
              >
                Add key
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** A user's SSH keys. `asAdmin` shows someone else's keys to a System Admin (delete only). */
export function SshKeysList({
  userId,
  asAdmin = false,
}: {
  userId: ID
  asAdmin?: boolean
}) {
  const db = useDb()
  const [adding, setAdding] = React.useState(false)
  const keys = db.sshKeys.filter((k) => k.userId === userId)
  const owner = asAdmin ? userName(db, userId) : null

  const remove = async (id: ID, name: string) => {
    const inUse = liveSshSandboxes(db, (v) => v.keyIds.includes(id)).length
    const ok = await confirm({
      title: `Delete SSH key “${name}”?`,
      description: (
        <>
          <p>
            {owner ? `${owner} can` : "You can"} no longer sign in with this
            key.
          </p>
          {inUse > 0 && (
            <Callout tone="amber" title="It is in use right now">
              {plural(inUse, "SSH sandbox", "SSH sandboxes")} that signed in
              with it {inUse === 1 ? "is" : "are"} disconnected, and programs
              running there are stopped.
            </Callout>
          )}
        </>
      ),
      confirmText: "Delete key",
      destructive: true,
    })
    if (!ok) return
    deleteSshKey(id)
    toast.success("SSH key deleted")
  }

  return (
    <>
      {!asAdmin && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[0.8125rem] text-muted-foreground">
            {keys.length} of {MAX_SSH_KEYS} keys
          </p>
          <Button
            variant="outline"
            onClick={() => setAdding(true)}
            disabled={keys.length >= MAX_SSH_KEYS}
          >
            <PlusIcon /> Add SSH key
          </Button>
        </div>
      )}
      {keys.length === 0 ? (
        <EmptyState
          icon={<KeyRoundIcon />}
          title={owner ? `${owner} has no SSH keys` : "No SSH keys yet"}
          description={
            owner
              ? undefined
              : "Add the public key of each computer you want to connect from."
          }
        />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center gap-3 px-4 py-3">
              <KeyRoundIcon className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {k.name} <Pill>{KEY_TYPE_LABEL[k.type] ?? k.type}</Pill>
                </p>
                <p
                  className="truncate font-mono text-xs text-muted-foreground"
                  title={k.fingerprint}
                >
                  {k.fingerprint}
                </p>
                <p className="text-xs text-muted-foreground">
                  Added {relTime(k.created)} ·{" "}
                  {k.lastUse ? `last used ${relTime(k.lastUse)}` : "never used"}
                </p>
              </div>
              <IconBtn
                label={`Delete ${k.name}`}
                onClick={() => void remove(k.id, k.name)}
              >
                <Trash2Icon />
              </IconBtn>
            </li>
          ))}
        </ul>
      )}
      {!asAdmin && <AddSshKeyDialog open={adding} onOpenChange={setAdding} />}
    </>
  )
}
