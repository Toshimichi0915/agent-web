import { ChevronRightIcon, ExternalLinkIcon, ShieldCheckIcon, SquareTerminalIcon } from "lucide-react"
import * as React from "react"
import { Link, useParams } from "react-router"

import { TopBar } from "@/components/layout/app-shell"
import { Callout, CopyButton, DemoTag, EmptyState, Mono, PageHeader, Pill, Section, toastResult } from "@/components/shared"
import { ShellsList } from "@/components/ssh"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { simulateSshConnect, simulateSshDisconnect } from "@/lib/actions"
import { plural } from "@/lib/format"
import { isMember, isSysAdmin, isWorkspaceAdmin } from "@/lib/perms"
import { showServices } from "@/lib/services"
import { shellOf, sshServer, sshSnippets } from "@/lib/ssh"
import { useDb, useMe } from "@/lib/store"
import type { ShellSandbox, SshServer, Workspace } from "@/lib/types"
import { WorkspaceUnavailable } from "@/pages/workspace"

function Snippet({ label, copyLabel, text }: { label: string; copyLabel: string; text: string }) {
  const id = React.useId()
  return (
    <div>
      <p id={id} className="mb-1 text-[0.8125rem] font-medium">
        {label}
      </p>
      <div className="flex items-start gap-1 rounded-lg border bg-muted/40 py-1 pr-1 pl-3">
        <pre tabIndex={0} aria-labelledby={id} className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs leading-relaxed whitespace-pre">
          {text}
        </pre>
        <CopyButton text={text} label={copyLabel} />
      </div>
    </div>
  )
}

function shellStatus(shell: ShellSandbox | undefined): string {
  if (!shell) return "You have no SSH sandbox running."
  if (shell.state === "starting") return "Your SSH sandbox is starting."
  if (shell.state === "idle") return "Your SSH sandbox is idle."
  return `You have ${plural(shell.connections.length, "SSH connection")} open.`
}

function Connect({ server, w }: { server: SshServer; w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const [routeKind, setRouteKind] = React.useState<"relay" | "direct">("relay")
  const snippets = sshSnippets(db, w)
  const activeSet = snippets?.mode === "both" ? (routeKind === "direct" ? snippets.direct! : snippets.relay!) : snippets?.primary
  const usingRelay = snippets?.mode === "relay" || (snippets?.mode === "both" && routeKind === "relay")
  const hasKey = db.sshKeys.some((k) => k.userId === me.id)
  const shell = shellOf(db, w.id, me.id)
  return (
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
      <Section
        title="Connect"
        actions={
          snippets?.mode === "both" ? (
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={routeKind}
              onValueChange={(v) => v && setRouteKind(v as "relay" | "direct")}
              aria-label="Connection route"
            >
              <ToggleGroupItem value="relay" className="px-2.5">
                Via Relay (port 443)
              </ToggleGroupItem>
              <ToggleGroupItem value="direct" className="px-2.5">
                Direct SSH
              </ToggleGroupItem>
            </ToggleGroup>
          ) : usingRelay ? (
            <Pill tone="emerald" title="Connections travel through your Relay over port 443 with double end-to-end encryption.">
              Via Relay · Port 443
            </Pill>
          ) : undefined
        }
      >
        {activeSet && (
          <Tabs defaultValue="terminal">
            <TabsList className="mb-1">
              <TabsTrigger value="terminal">Terminal</TabsTrigger>
              <TabsTrigger value="editor">Code editor</TabsTrigger>
              <TabsTrigger value="files">File transfer</TabsTrigger>
            </TabsList>
            <div className="rounded-xl border bg-card p-4">
              <TabsContent value="terminal" className="space-y-3">
                <Snippet label="Command" copyLabel="Copy ssh command" text={activeSet.ssh} />
                <p className="text-[0.8125rem] text-muted-foreground">
                  The user name is this workspace's ID. hortus knows who you are from your SSH key.
                  {usingRelay && (
                    <>
                      {" "}
                      Requires the standalone <Mono>hortus</Mono> CLI on your computer (works through corporate proxies via <Mono>HTTPS_PROXY</Mono> with no
                      local daemon needed).
                    </>
                  )}
                </p>
              </TabsContent>
              <TabsContent value="editor" className="space-y-3">
                <Snippet label="Add to ~/.ssh/config" copyLabel="Copy SSH config entry" text={activeSet.config} />
                <div className="flex flex-wrap items-center gap-2">
                  <Button asChild variant="outline" size="sm">
                    <a href={activeSet.vscode}>
                      <ExternalLinkIcon /> Open in VS Code
                    </a>
                  </Button>
                  <span className="text-[0.8125rem] text-muted-foreground">
                    Needs the config above and the Remote - SSH extension. In Cursor, Zed or JetBrains, connect to the host <Mono>{activeSet.alias}</Mono>.
                  </span>
                </div>
                {usingRelay && (
                  <p className="text-xs text-muted-foreground">
                    Password managers and hardware keys (1Password, Secretive, YubiKey, <Mono>ssh-agent</Mono>) work out of the box. Uncomment{" "}
                    <Mono>IdentitiesOnly yes</Mono> only if your agent holds more than 10 keys.
                  </p>
                )}
              </TabsContent>
              <TabsContent value="files" className="space-y-3">
                <Snippet label="Browse and transfer files" copyLabel="Copy sftp command" text={activeSet.sftp} />
                <Snippet label="Copy a folder (uses the ~/.ssh/config entry from Code editor)" copyLabel="Copy rsync command" text={activeSet.rsync} />
                <p className="text-[0.8125rem] text-muted-foreground">
                  scp, rsync and apps such as FileZilla or Cyberduck work too. Files you add this way skip the safety scan that uploads get, so only add files
                  you trust.
                </p>
              </TabsContent>
            </div>
          </Tabs>
        )}
        {usingRelay && activeSet?.opensslFallback && (
          <Collapsible className="group/fb mt-3 overflow-hidden rounded-xl border bg-card">
            <CollapsibleTrigger className="flex w-full items-center gap-1.5 px-4 py-2.5 text-left text-xs font-medium text-muted-foreground outline-none hover:bg-muted/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronRightIcon className="size-3.5 shrink-0 transition-transform group-data-[state=open]/fb:rotate-90" />
              Connect without installing the hortus CLI (OpenSSL fallback)
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-2 border-t px-4 py-3">
              <p className="text-xs text-muted-foreground">
                Works with OpenSSL 1.1.1+ or 3.x on Linux and Windows. On macOS (which ships LibreSSL by default), install the <Mono>hortus</Mono> CLI or
                Homebrew OpenSSL instead.
              </p>
              <Snippet label="Alternative ~/.ssh/config entry" copyLabel="Copy OpenSSL SSH config" text={activeSet.opensslFallback} />
            </CollapsibleContent>
          </Collapsible>
        )}
        {server.hostKeyFingerprint && (
          <div className="mt-3">
            <Callout icon={<ShieldCheckIcon />} title="First time connecting?">
              <p>
                Your SSH client asks whether to trust this server. Continue only if the fingerprint it shows is{" "}
                <Mono className="break-all">{server.hostKeyFingerprint}</Mono>.
              </p>
              {usingRelay && (
                <p className="mt-2">
                  Connections through the Relay are double-encrypted — outer TLS encryption on port 443 plus inner SSH verified by this fingerprint — so the
                  Relay cannot read or tamper with your terminal or files.
                </p>
              )}
              <p className="mt-2">
                OpenSSH 10.1 and newer also warn that the connection is &ldquo;not using a post-quantum key exchange algorithm&rdquo;. hortus's SSH server
                doesn't offer one yet; the connection is still encrypted. To hide the warning, add <Mono>WarnWeakCrypto no-pq-kex</Mono> to the config entry
                (older versions don't know this option).
              </p>
            </Callout>
          </div>
        )}
      </Section>

      <Section title="What you're connecting to">
        <ul className="list-disc space-y-1.5 rounded-xl border bg-card py-3 pr-4 pl-8 text-[0.8125rem]">
          <li>
            <strong>Your own sandbox.</strong> Each member gets a separate one; all your terminals, transfers and editor windows share it.
          </li>
          <li>
            <strong>/workspace</strong> is the same folder agent sessions and other members use. Their changes show up for you and yours for them.
          </li>
          <li>
            <strong>Your home folder (~)</strong> is private to you on this workspace and is kept between connections: editor extensions, shell history and
            dotfiles stay put. It counts toward the workspace's disk quota.
          </li>
          <li>
            No credentials, connectors or data sources from hortus are available here. To push to Git, forward your own key with <Mono>ssh -A</Mono>.
          </li>
          <li>
            {w.sshAllowInternalEgress
              ? "Internet access includes the internal networks this workspace is allowed to reach."
              : "Internet access is public only; internal company networks are blocked."}
          </li>
          <li>
            Port forwarding works for ports inside your sandbox, for example <Mono>ssh -L 3000:localhost:3000</Mono> to preview a dev server.
            {showServices(db, w) && (
              <>
                {" "}
                You can also forward ports of this workspace's{" "}
                <Link className="underline underline-offset-2" to={`/w/${w.id}/services`}>
                  services
                </Link>
                , such as a database; choose Connect on a service to copy the command.
              </>
            )}
          </li>
          {db.config.containers.execution_podman_enabled && (
            <li>
              <Mono>docker</Mono> and <Mono>docker compose</Mono> work here for temporary containers. They and their data are gone when the sandbox stops; use a
              service for anything you want to keep.
            </li>
          )}
          <li>
            After you disconnect, the sandbox stays ready for {plural(db.config.vm.shell_idle_timeout_min, "minute")} so reconnecting is quick. Programs still
            running stop when it shuts down.
          </li>
        </ul>
      </Section>

      <Section
        title="Your SSH sandbox"
        actions={
          <span className="flex items-center gap-2">
            <DemoTag />
            <Button variant="outline" size="sm" onClick={() => toastResult(simulateSshConnect(w.id, me.id), "Connected (simulated)")}>
              Simulate connecting
            </Button>
            {shell?.state === "connected" && (
              <Button variant="outline" size="sm" onClick={() => simulateSshDisconnect(w.id, me.id)}>
                Simulate closing
              </Button>
            )}
          </span>
        }
      >
        <p role="status" className="sr-only">
          {shellStatus(shell)}
        </p>
        <ShellsList workspaceId={w.id} userId={me.id} emptyText="You're not connected, and you have no SSH sandbox running." />
        <p className="mt-2 text-xs text-muted-foreground">
          {isWorkspaceAdmin(db, me, w) ? "See everyone's SSH sandboxes and home folders" : "Reset your home folder"} in{" "}
          <Link className="underline underline-offset-2" to={`/settings/workspace/${w.id}/ssh`}>
            SSH access settings
          </Link>
          .
        </p>
      </Section>
    </>
  )
}

export function SshPage() {
  const { wid } = useParams()
  const db = useDb()
  const me = useMe()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w || !isMember(db, me, w)) return <WorkspaceUnavailable workspace={w} />
  const admin = isWorkspaceAdmin(db, me, w)
  const server = sshServer(db)
  return (
    <>
      <TopBar border>
        <span className="truncate text-sm font-medium">SSH & SFTP</span>
      </TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-8">
          <PageHeader title="SSH & SFTP" description={`Work on the files of ${w.name} from your own terminal, code editor or file-transfer app.`} />
          {!server ? (
            <EmptyState
              icon={<SquareTerminalIcon />}
              title="SSH is turned off on this hortus server"
              description={
                isSysAdmin(me) ? "To turn it on, open Admin → System → SSH server." : "Ask a System Admin if you need terminal or file-transfer access."
              }
              action={
                isSysAdmin(me) ? (
                  <Button asChild variant="outline">
                    <Link to="/settings/admin/system">Open system settings</Link>
                  </Button>
                ) : undefined
              }
            />
          ) : !w.sshEnabled ? (
            <EmptyState
              icon={<SquareTerminalIcon />}
              title="SSH is turned off for this workspace"
              description={admin ? "You can turn it on in this workspace's settings." : "A Workspace Admin turned it off. Ask one of them if you need it."}
              action={
                admin ? (
                  <Button asChild variant="outline">
                    <Link to={`/settings/workspace/${w.id}/ssh`}>Open SSH settings</Link>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <Connect server={server} w={w} />
          )}
        </div>
      </div>
    </>
  )
}
