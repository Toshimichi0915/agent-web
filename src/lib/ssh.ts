// SSH & SFTP helpers: public-key validation, fingerprints, the endpoint shown in
// copyable snippets, and which SSH sandboxes are still alive.
import { isSysAdmin, isWorkspaceAdmin } from "./perms"
import type { Db, ID, ShellSandbox, SshSandbox, SshServer, User, Workspace } from "./types"

export const MAX_SSH_KEYS = 25
export const REAUTH_WINDOW_MS = 10 * 60_000

/** Accepted key types and how they are shown. */
export const KEY_TYPE_LABEL: Record<string, string> = {
  "ssh-ed25519": "Ed25519",
  "ecdsa-sha2-nistp256": "ECDSA",
  "ecdsa-sha2-nistp384": "ECDSA",
  "ecdsa-sha2-nistp521": "ECDSA",
  "ssh-rsa": "RSA",
  "sk-ssh-ed25519@openssh.com": "Security key (Ed25519)",
  "sk-ecdsa-sha2-nistp256@openssh.com": "Security key (ECDSA)",
}

const DAMAGED = "The key is incomplete or damaged. Copy the whole line from your .pub file."

export type ParsedKey = { type: string; blob: Uint8Array; comment: string }

/** Reads one SSH wire-format string (uint32 length + bytes) at `off`. */
function readString(b: Uint8Array, off: number): [Uint8Array, number] | null {
  if (off + 4 > b.length) return null
  const len = new DataView(b.buffer, b.byteOffset + off, 4).getUint32(0)
  if (off + 4 + len > b.length) return null
  return [b.subarray(off + 4, off + 4 + len), off + 4 + len]
}

function rsaBits(blob: Uint8Array): number {
  const t = readString(blob, 0)
  const e = t && readString(blob, t[1])
  const n = e && readString(blob, e[1])
  if (!n) return 0
  let bytes = n[0]
  while (bytes.length && bytes[0] === 0) bytes = bytes.subarray(1)
  return bytes.length ? (bytes.length - 1) * 8 + Math.floor(Math.log2(bytes[0])) + 1 : 0
}

/** Validates one line in OpenSSH public key format (the contents of a .pub file). */
export function parsePublicKey(text: string): { ok: true; key: ParsedKey } | { ok: false; error: string } {
  const line = text.trim()
  if (!line) return { ok: false, error: "Paste your public key." }
  if (/PRIVATE KEY/.test(line))
    return {
      ok: false,
      error: "That is a private key. Never share it. Paste the matching public key instead (the file ending in .pub).",
    }
  if (line.includes("\n")) return { ok: false, error: "Paste a single key on one line." }
  const [type, b64 = "", ...rest] = line.split(/\s+/)
  if (type === "ssh-dss")
    return {
      ok: false,
      error: "DSA keys are no longer considered safe. Create an Ed25519 key with: ssh-keygen -t ed25519",
    }
  if (!(type in KEY_TYPE_LABEL))
    return {
      ok: false,
      error: /[=,"]/.test(type)
        ? "Remove the options before the key type (such as from=… or command=…). Only the key itself is needed."
        : "This doesn't look like an SSH public key. It should start with ssh-ed25519, ecdsa-sha2-… or ssh-rsa.",
    }
  let blob: Uint8Array
  try {
    blob = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  } catch {
    return { ok: false, error: DAMAGED }
  }
  const embedded = readString(blob, 0)
  if (!embedded || new TextDecoder().decode(embedded[0]) !== type) return { ok: false, error: DAMAGED }
  if (type === "ssh-rsa" && rsaBits(blob) < 2048)
    return {
      ok: false,
      error: "RSA keys must be at least 2048 bits. Create an Ed25519 key instead with: ssh-keygen -t ed25519",
    }
  return { ok: true, key: { type, blob, comment: rest.join(" ") } }
}

/** OpenSSH-style SHA-256 fingerprint ("SHA256:" + unpadded base64). */
export async function fingerprint(blob: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", blob as BufferSource))
  return `SHA256:${btoa(String.fromCharCode(...digest)).replace(/=+$/, "")}`
}

/** Splits "host", "host:port", "[v6]:port" or a bare IPv6 address. */
function splitHostPort(v: string): { host: string; port: number | null } {
  const bracket = /^\[(.+)\](?::(\d+))?$/.exec(v)
  if (bracket) return { host: bracket[1], port: bracket[2] ? Number(bracket[2]) : null }
  if ((v.match(/:/g) ?? []).length > 1) return { host: v, port: null } // bare IPv6
  const [host, port] = v.split(":")
  return { host, port: port ? Number(port) : null }
}

/** Where users connect, as shown in Console snippets. Null when the SSH server is off. */
export function sshEndpoint(db: Db): { host: string; port: number } | null {
  const { listen, public_host } = db.config.ssh
  if (!listen) return null
  if (public_host) {
    const p = splitHostPort(public_host)
    return { host: p.host, port: p.port ?? 22 }
  }
  let host = "localhost"
  try {
    host = new URL(db.config.console.base_url).hostname
  } catch {
    // keep localhost
  }
  return { host, port: splitHostPort(listen).port ?? 22 }
}

/** The SSH server as the Console shows it, or null when it is off. */
export function sshServer(db: Db): SshServer | null {
  const ep = sshEndpoint(db)
  return ep && { ...ep, hostKeyFingerprint: db.sshHostKeyFingerprint || null }
}

export function sshAlias(w: Workspace): string {
  const slug = w.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
  return slug ? `hortus-${slug}-${w.id.slice(-6).toLowerCase()}` : `hortus-${w.id}`
}

export type SshSnippetSet = {
  alias: string
  ssh: string
  sftp: string
  rsync: string
  config: string
  vscode: string
  opensslFallback?: string
}

export type SshSnippetsResult = {
  alias: string
  mode: "relay" | "direct" | "both"
  primary: SshSnippetSet
  relay?: SshSnippetSet
  direct?: SshSnippetSet
  consoleHost?: string
}

export function sshSnippets(db: Db, w: Workspace): SshSnippetsResult | null {
  const ep = sshEndpoint(db)
  if (!ep) return null
  const alias = sshAlias(w)
  const relayOn = db.config.relay.enabled && db.config.relay.ssh_enabled && !!db.relay
  const directEp = ep
  const bracketed = directEp.host.includes(":") ? `[${directEp.host}]` : directEp.host // sftp needs [ ] around IPv6; ssh doesn't accept them
  const portFlag = (flag: string) => (directEp.port === 22 ? "" : ` ${flag} ${directEp.port}`)
  const direct: SshSnippetSet = {
    alias,
    ssh: `ssh${portFlag("-p")} ${w.id}@${directEp.host}`,
    sftp: `sftp${portFlag("-P")} ${w.id}@${bracketed}`,
    rsync: `rsync -av ./my-folder/ ${alias}:/workspace/my-folder/`,
    config: [`Host ${alias}`, `  HostName ${directEp.host}`, ...(directEp.port === 22 ? [] : [`  Port ${directEp.port}`]), `  User ${w.id}`].join("\n"),
    vscode: `vscode://vscode-remote/ssh-remote+${alias}/workspace`,
  }

  if (!relayOn) {
    return { alias, mode: "direct", primary: direct, direct }
  }

  const cHost = db.relay!.consoleHost
  const opensslProxy = "ProxyCommand openssl s_client -quiet -connect %h:443 -servername %h -alpn hortus-ssh/1 -verify_return_error -verify_hostname %h"
  const relay: SshSnippetSet = {
    alias,
    ssh: `ssh -o ProxyCommand="hortus relay ssh %h" ${w.id}@${cHost}`,
    sftp: `sftp -o ProxyCommand="hortus relay ssh %h" ${w.id}@${cHost}`,
    rsync: `rsync -av ./my-folder/ ${alias}:/workspace/my-folder/`,
    config: [
      `Host ${alias}`,
      `  HostName ${cHost}`,
      `  User ${w.id}`,
      `  ProxyCommand hortus relay ssh %h`,
      `  # Uncomment if you have more than 10 keys in ssh-agent:`,
      `  # IdentityFile ~/.ssh/id_ed25519`,
      `  # IdentitiesOnly yes`,
    ].join("\n"),
    vscode: `vscode://vscode-remote/ssh-remote+${alias}/workspace`,
    opensslFallback: [`Host ${alias}`, `  HostName ${cHost}`, `  User ${w.id}`, `  ${opensslProxy}`].join("\n"),
  }

  const hasDirectPublic = !!db.config.ssh.public_host
  if (hasDirectPublic) {
    const directAlias = `${alias}-direct`
    return {
      alias,
      mode: "both",
      primary: relay,
      relay,
      direct: {
        ...direct,
        alias: directAlias,
        rsync: `rsync -av ./my-folder/ ${directAlias}:/workspace/my-folder/`,
        config: [`Host ${directAlias}`, `  HostName ${directEp.host}`, ...(directEp.port === 22 ? [] : [`  Port ${directEp.port}`]), `  User ${w.id}`].join(
          "\n",
        ),
        vscode: `vscode://vscode-remote/ssh-remote+${directAlias}/workspace`,
      },
      consoleHost: cHost,
    }
  }

  return { alias, mode: "relay", primary: relay, relay, consoleHost: cHost }
}

/** Milliseconds until an idle sandbox shuts down (0 once it has). */
function idleMsLeft(db: Db, v: SshSandbox): number {
  if (!v.idleSince) return 0
  const keepMs = db.config.vm.shell_idle_timeout_min * 60_000
  return Math.max(0, keepMs - (Date.now() - new Date(v.idleSince).getTime()))
}

/** SSH sandboxes still running: connected, or idle within the keep-alive window. */
export function liveSshSandboxes(db: Db, filter?: (v: SshSandbox) => boolean): SshSandbox[] {
  return db.sshSandboxes.filter((v) => (v.connections > 0 || idleMsLeft(db, v) > 0) && (!filter || filter(v)))
}

/** Live SSH sandboxes as the Console shows them (state, open connections, when an idle one stops). */
export function shellsOf(db: Db, filter?: (v: SshSandbox) => boolean): ShellSandbox[] {
  const keepMs = db.config.vm.shell_idle_timeout_min * 60_000
  return liveSshSandboxes(db, filter).map((v) => {
    const keys = v.keyIds.map((id) => db.sshKeys.find((k) => k.id === id)?.name ?? "deleted key")
    return {
      workspaceId: v.workspaceId,
      userId: v.userId,
      state: v.connections > 0 ? "connected" : "idle",
      keyIds: v.keyIds,
      connections: Array.from({ length: v.connections }, (_, i) => ({
        id: i + 1,
        keyName: keys[Math.min(i, keys.length - 1)] ?? "unknown key",
        address: v.remoteIp,
        since: v.connectedAt,
      })),
      stopsAt: v.connections > 0 || !v.idleSince ? null : new Date(new Date(v.idleSince).getTime() + keepMs).toISOString(),
    }
  })
}

export const shellOf = (db: Db, workspaceId: ID, userId: ID): ShellSandbox | undefined =>
  shellsOf(db, (v) => v.workspaceId === workspaceId && v.userId === userId)[0]

/** Usernames ("you" for the signed-in user) with an open SSH connection to a workspace. */
export function sshConnectedUsers(db: Db, wid: ID): string[] {
  return db.sshSandboxes
    .filter((v) => v.workspaceId === wid && v.connections > 0)
    .map((v) => (v.userId === db.authUserId ? "you" : (db.users.find((u) => u.id === v.userId)?.username ?? "unknown")))
}

/** Members manage their own SSH sandbox; Workspace Admins and System Admins manage everyone's. */
export const canManageSshSandbox = (db: Db, me: User, w: Workspace | undefined, userId: ID) => userId === me.id || isSysAdmin(me) || isWorkspaceAdmin(db, me, w)

/** Whether the user signed in, or confirmed their password or passkey, within REAUTH_WINDOW_MS. */
export function recentlyAuthenticated(db: Db, userId: ID): boolean {
  const at = db.lastAuthAt[userId]
  return !!at && Date.now() - new Date(at).getTime() < REAUTH_WINDOW_MS
}

export const sshHomesTotal = (w: Workspace) => Object.values(w.sshHomesMb).reduce((a, b) => a + b, 0)

/** Total disk used by a workspace, including members' SSH home folders and container services. */
export const diskUsedMb = (w: Workspace) => w.usageMb.workspace + w.usageMb.cache + w.usageMb.uploads + w.usageMb.services + sshHomesTotal(w)
