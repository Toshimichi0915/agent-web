import { Link, useParams } from "react-router"
import {
  ExternalLinkIcon,
  ShieldCheckIcon,
  SquareTerminalIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TopBar } from "@/components/layout/app-shell"
import {
  Callout,
  CopyButton,
  DemoTag,
  EmptyState,
  Mono,
  Section,
  toastResult,
} from "@/components/shared"
import { SshSandboxesList } from "@/components/ssh"
import { simulateSshConnect, simulateSshDisconnect } from "@/lib/actions"
import { isMember, isSysAdmin, isWorkspaceAdmin } from "@/lib/perms"
import { liveSshSandboxes, sshSnippets } from "@/lib/ssh"
import { useDb, useMe } from "@/lib/store"
import { WorkspaceMissing } from "@/pages/new-session"

function Snippet({
  label,
  copyLabel,
  text,
}: {
  label: string
  copyLabel: string
  text: string
}) {
  return (
    <div>
      <p className="mb-1 text-[0.8125rem] font-medium">{label}</p>
      <div className="flex items-start gap-1 rounded-lg border bg-muted/40 py-1 pr-1 pl-3">
        <pre className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs leading-relaxed whitespace-pre">
          {text}
        </pre>
        <CopyButton text={text} label={copyLabel} />
      </div>
    </div>
  )
}

export function SshPage() {
  const { wid } = useParams()
  const db = useDb()
  const me = useMe()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w || !isMember(db, me, w)) return <WorkspaceMissing />
  const snippets = sshSnippets(db, w)
  const admin = isWorkspaceAdmin(db, me, w)
  const hasKey = db.sshKeys.some((k) => k.userId === me.id)
  const mine = liveSshSandboxes(
    db,
    (v) => v.workspaceId === w.id && v.userId === me.id
  )[0]
  const internal = w.sshAllowInternalEgress

  let body: React.ReactNode
  if (!snippets)
    body = (
      <EmptyState
        icon={<SquareTerminalIcon />}
        title="SSH is turned off on this hortus server"
        description={
          isSysAdmin(me)
            ? "Turn it on under Admin → System → SSH server."
            : "Ask a System Admin if you need terminal or file-transfer access."
        }
      />
    )
  else if (!w.sshEnabled)
    body = (
      <EmptyState
        icon={<SquareTerminalIcon />}
        title="SSH is turned off for this workspace"
        description={
          admin
            ? "You can turn it on in this workspace's settings."
            : "A Workspace Admin turned it off. Ask one of them if you need it."
        }
        action={
          admin ? (
            <Button asChild variant="outline">
              <Link to={`/settings/workspace/${w.id}/ssh`}>
                Open SSH settings
              </Link>
            </Button>
          ) : undefined
        }
      />
    )
  else
    body = (
      <>
        {!hasKey && (
          <div className="mb-6">
            <Callout
              tone="amber"
              title="Add an SSH key to connect"
              action={
                <Button asChild size="sm" variant="outline">
                  <Link to="/settings/ssh-keys">Add SSH key</Link>
                </Button>
              }
            >
              hortus signs you in with SSH keys only, never passwords.
            </Callout>
          </div>
        )}
        <Section title="Connect">
          <Tabs defaultValue="terminal">
            <TabsList className="mb-3">
              <TabsTrigger value="terminal">Terminal</TabsTrigger>
              <TabsTrigger value="editor">Code editor</TabsTrigger>
              <TabsTrigger value="files">File transfer</TabsTrigger>
            </TabsList>
            <div className="rounded-xl border bg-card p-4">
              <TabsContent value="terminal" className="space-y-3">
                <Snippet
                  label="Command"
                  copyLabel="Copy ssh command"
                  text={snippets.ssh}
                />
                <p className="text-[0.8125rem] text-muted-foreground">
                  The user name is this workspace's ID. hortus knows who you are
                  from your SSH key.
                </p>
              </TabsContent>
              <TabsContent value="editor" className="space-y-3">
                <Snippet
                  label="Add to ~/.ssh/config"
                  copyLabel="Copy SSH config entry"
                  text={snippets.config}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild variant="outline" size="sm">
                    <a href={snippets.vscode}>
                      <ExternalLinkIcon /> Open in VS Code
                    </a>
                  </Button>
                  <span className="text-[0.8125rem] text-muted-foreground">
                    Needs the config above and the Remote - SSH extension. In
                    Cursor, Zed or JetBrains, connect to the host{" "}
                    <Mono>{snippets.alias}</Mono>.
                  </span>
                </div>
              </TabsContent>
              <TabsContent value="files" className="space-y-3">
                <Snippet
                  label="Browse and transfer files"
                  copyLabel="Copy sftp command"
                  text={snippets.sftp}
                />
                <Snippet
                  label="Copy a folder (uses the ~/.ssh/config entry from Code editor)"
                  copyLabel="Copy rsync command"
                  text={snippets.rsync}
                />
                <p className="text-[0.8125rem] text-muted-foreground">
                  scp, rsync and graphical apps such as FileZilla or Cyberduck
                  work too. Files you add this way skip the safety scan that
                  uploads get, so only add files you trust.
                </p>
              </TabsContent>
            </div>
          </Tabs>
          <div className="mt-3">
            <Callout icon={<ShieldCheckIcon />} title="First time connecting?">
              Your SSH client asks whether to trust this server. Continue only
              if the fingerprint it shows is{" "}
              <Mono className="break-all">{db.sshHostKeyFingerprint}</Mono>.
            </Callout>
          </div>
        </Section>

        <Section title="What you're connecting to">
          <ul className="list-disc space-y-1.5 rounded-xl border bg-card py-3 pr-4 pl-8 text-[0.8125rem]">
            <li>
              <strong>Your own sandbox.</strong> Each member gets a separate
              one; all your terminals, transfers and editor windows share it.
            </li>
            <li>
              <strong>/workspace</strong> is the same folder agent sessions and
              other members use. Their changes show up for you and yours for
              them.
            </li>
            <li>
              <strong>Your home folder (~)</strong> is private to you on this
              workspace and is kept between connections: editor extensions,
              shell history and dotfiles stay put.
            </li>
            <li>
              No credentials, connectors or data sources from hortus are
              available here. To push to Git, forward your own key with{" "}
              <Mono>ssh -A</Mono>.
            </li>
            <li>
              {internal
                ? "Internet access includes the internal networks this workspace is allowed to reach."
                : "Internet access is public only; internal company networks are blocked."}
            </li>
            <li>
              Port forwarding works for ports inside your sandbox, for example{" "}
              <Mono>ssh -L 3000:localhost:3000</Mono> to preview a dev server.
            </li>
            <li>
              After you disconnect, the sandbox stays ready for{" "}
              {db.config.vm.shell_idle_timeout_min} minutes so reconnecting is
              quick. Background programs stop when it shuts down.
            </li>
          </ul>
        </Section>

        <Section
          title="Your SSH sandbox"
          actions={
            <span className="flex items-center gap-2">
              <DemoTag />
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  toastResult(
                    simulateSshConnect(w.id, me.id),
                    "Connected (simulated)"
                  )
                }
              >
                Simulate connecting
              </Button>
              {mine && mine.connections > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => simulateSshDisconnect(w.id, me.id)}
                >
                  Simulate closing
                </Button>
              )}
            </span>
          }
        >
          <SshSandboxesList
            workspaceId={w.id}
            userId={me.id}
            emptyText="You're not connected, and you have no SSH sandbox running."
          />
          <p className="mt-2 text-xs text-muted-foreground">
            {admin
              ? "See everyone's SSH sandboxes and home folders"
              : "Reset your home folder"}{" "}
            in{" "}
            <Link
              className="underline underline-offset-2"
              to={`/settings/workspace/${w.id}/ssh`}
            >
              SSH settings
            </Link>
            .
          </p>
        </Section>
      </>
    )

  return (
    <>
      <TopBar>
        <span className="truncate text-sm text-muted-foreground">{w.name}</span>
      </TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-12 sm:px-6">
          <h1 className="mb-1 text-xl font-semibold tracking-tight">
            SSH & SFTP
          </h1>
          <p className="mb-6 text-sm text-muted-foreground">
            Work on this workspace's files from your own terminal, code editor
            or file-transfer app.
          </p>
          {body}
        </div>
      </div>
    </>
  )
}
