import { envClashes } from "@/components/sessions"
import { usableCredentials, userById, workspaceAdmins } from "./perms"
import type { Credential, Db, ID, WebSandbox, WebSite, WebSiteSpec, Workspace } from "./types"

export const SUBDOMAIN_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
export const SITE_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/
export const MIN_SITE_PORT = 1024
export const MAX_COMMAND_BYTES = 4096
export const MAX_LOG_LINES = 2000

export function siteNameProblem(name: string): string | null {
  if (!name) return "Enter a name."
  return SITE_NAME_RE.test(name) ? null : "Use only letters, digits, - and _ (no spaces), at most 64 characters."
}

export function subdomainProblem(subdomain: string, baseDomain?: string | null): string | null {
  if (!subdomain) return null
  if (subdomain.length > 63) return "Use at most 63 characters."
  if (!SUBDOMAIN_RE.test(subdomain)) return "Use lowercase letters, digits and -, and don't start or end with -."
  if (baseDomain && subdomain.length + 1 + baseDomain.length > 253) {
    return `The full address (${subdomain}.${baseDomain}) must be 253 characters or shorter.`
  }
  return null
}

export function cwdProblem(cwd: string): string | null {
  if (!cwd.trim()) return "Enter a folder, or . for the top of the workspace."
  if (cwd.startsWith("/")) return "Use a folder inside /workspace without the leading /, such as web or apps/dashboard."
  if (cwd.includes("\\")) return "Use / to separate folders."
  if (cwd.includes("\0")) return "The folder name can't contain a NUL byte."
  if (cwd.split("/").includes("..")) return "The folder must be inside the workspace (no ..)."
  return null
}

export function portProblem(port: number): string | null {
  return Number.isInteger(port) && port >= MIN_SITE_PORT && port <= 65535 ? null : `Use a port from ${MIN_SITE_PORT} to 65535.`
}

export function commandProblem(command: string): string | null {
  if (!command.trim()) return "Enter the command that starts the app."
  if (command.includes("\0")) return "The command can't contain a NUL byte."
  return new TextEncoder().encode(command).length > MAX_COMMAND_BYTES ? "The command can be at most 4 KB. Put longer commands in a script file." : null
}

export const cwdError = (cwd: string) => cwdProblem(cwd.trim())
export const subdomainError = subdomainProblem

export type SiteState = "off" | "hosting_off" | "stopped" | "starting" | "running" | "restarting" | "crash_loop"

export const SITE_STATE_LABEL: Record<SiteState, string> = {
  off: "Off",
  hosting_off: "Web hosting off",
  stopped: "Stopped",
  starting: "Starting",
  running: "Running",
  restarting: "Restarting",
  crash_loop: "Keeps crashing",
}

export const hostingOn = (db: Db) => !!db.config.web.base_domain
export const webHostingOn = hostingOn
export const sitesOf = (db: Db, workspaceId: ID) => db.webSites.filter((s) => s.workspaceId === workspaceId)
export const webSandboxOf = (db: Db, workspaceId: ID): WebSandbox | undefined => db.webSandboxes.find((b) => b.workspaceId === workspaceId)
export const showWebApps = (db: Db, w: Workspace) => hostingOn(db) || sitesOf(db, w.id).length > 0
export const webAppsOn = (db: Db, w: Workspace) => sitesOf(db, w.id).filter((s) => s.enabled).length

export const liveWebSandboxes = (db: Db) => db.webSandboxes.filter((v) => v.status !== "stopped")

export function siteState(db: Db, site: WebSite): SiteState {
  if (!site.enabled) return "off"
  if (!hostingOn(db)) return "hosting_off"
  const box = webSandboxOf(db, site.workspaceId)
  if (!box || box.status === "stopped") return "stopped"
  if (box.status === "starting") return "starting"
  return site.process
}

export const canRestartSite = (state: SiteState) => state === "starting" || state === "running" || state === "restarting" || state === "crash_loop"

function consoleOrigin(db: Db): { scheme: string; port: string } {
  try {
    const u = new URL(db.config.console.base_url)
    return { scheme: u.protocol.replace(":", ""), port: u.port ? `:${u.port}` : "" }
  } catch {
    return { scheme: "https", port: "" }
  }
}

export function siteUrl(db: Db, site: Pick<WebSite, "subdomain">): string | null {
  if (!hostingOn(db)) return null
  const { scheme, port } = consoleOrigin(db)
  return `${scheme}://${site.subdomain}.${db.config.web.base_domain}${port}`
}

export function generateSubdomain(db: Db, name: string, exceptId?: ID): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 58)
    .replace(/-+$/, "")
  for (;;) {
    const sub = `${slug || "site"}-${Math.random().toString(36).slice(2, 6)}`
    if (!db.webSites.some((s) => s.subdomain === sub && s.id !== exceptId)) return sub
  }
}

export function webOwnerProblem(db: Db, w: Workspace): "user_disabled" | "no_active_admin" | null {
  if (w.ownerKind === "user") return userById(db, w.ownerId)?.disabled ? "user_disabled" : null
  const active = workspaceAdmins(db, w).filter((id) => !userById(db, id)?.disabled)
  return active.length ? null : "no_active_admin"
}

export const emptySpec = (port = 3000): WebSiteSpec => ({
  name: "",
  subdomain: "",
  command: "",
  port,
  cwd: ".",
  visibility: "private",
  cacheMode: "static_assets",
  credentialIds: [],
})

export const specOf = ({ name, subdomain, command, port, cwd, visibility, cacheMode, credentialIds }: WebSiteSpec): WebSiteSpec => ({
  name,
  subdomain,
  command,
  port,
  cwd,
  visibility,
  cacheMode: cacheMode ?? "static_assets",
  credentialIds: [...credentialIds],
})

export function freePort(db: Db, workspaceId: ID): number {
  const used = new Set(sitesOf(db, workspaceId).map((s) => s.port))
  let port = 3000
  while (used.has(port)) port++
  return port
}

export const siteCredentials = (db: Db, w: Workspace): Credential[] => usableCredentials(db, w).filter((c) => c.kind === "env")

export type SpecProblems = Partial<Record<"name" | "command" | "cwd" | "port" | "subdomain" | "credentials", string>>

export function specProblems(db: Db, w: Workspace, spec: WebSiteSpec, siteId?: ID): SpecProblems {
  const others = sitesOf(db, w.id).filter((s) => s.id !== siteId)
  const name = spec.name.trim()
  const subdomain = spec.subdomain.trim().toLowerCase()
  const usable = siteCredentials(db, w)
  const portOwner = others.find((s) => s.port === spec.port)
  const problems: SpecProblems = {
    name: siteNameProblem(name) ?? (others.some((s) => s.name === name) ? `This workspace already has an app named ${name}.` : undefined),
    command: commandProblem(spec.command) ?? undefined,
    cwd: cwdProblem(spec.cwd) ?? undefined,
    port: portProblem(spec.port) ?? (portOwner ? `${portOwner.name} already uses this port.` : undefined),
    subdomain:
      subdomainProblem(subdomain, db.config.web.base_domain) ??
      (subdomain && db.webSites.some((s) => s.id !== siteId && s.subdomain === subdomain)
        ? "Another app already uses this address."
        : subdomain && db.config.relay.enabled && db.relay?.blockedSni.some((b) => b.subdomain.toLowerCase() === subdomain)
          ? "This address is blocked by the Relay."
          : undefined),
    credentials: spec.credentialIds.some((id) => !usable.some((c) => c.id === id))
      ? "A credential is no longer available in this workspace. Untick it."
      : envClashes(usable.filter((c) => spec.credentialIds.includes(c.id))).length
        ? "Two credentials set the same variable. Untick one of them."
        : undefined,
  }
  return Object.fromEntries(Object.entries(problems).filter(([, v]) => v)) as SpecProblems
}

export const hasProblems = (problems: SpecProblems) => Object.keys(problems).length > 0

export const shortUrl = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "")
