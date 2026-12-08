// Web app hosting helpers: addresses, validation, and what state an app is in.
import { isWorkspaceAdmin, userById, workspaceAdmins } from "./perms"
import type { Db, ID, User, WebSandbox, WebSite, WebSiteSpec, Workspace } from "./types"

export const SUBDOMAIN_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
export const SITE_NAME_RE = /^[a-zA-Z0-9_-]+$/
export const MAX_LOG_LINES = 2000

/** Whether a System Admin has turned web hosting on for this server. */
export const webHostingOn = (db: Db) => !!db.config.web.base_domain

export const sitesOf = (db: Db, wid: ID) => db.webSites.filter((s) => s.workspaceId === wid)

export const webSandboxOf = (db: Db, wid: ID): WebSandbox | undefined => db.webSandboxes.find((v) => v.workspaceId === wid)

/** Web sandboxes that hold a slot in the server-wide pool. */
export const liveWebSandboxes = (db: Db) => db.webSandboxes.filter((v) => v.status !== "stopped")

/** Scheme and non-default port of the Console, which app addresses share. */
function consoleOrigin(db: Db): { scheme: string; port: string } {
  try {
    const u = new URL(db.config.console.base_url)
    return { scheme: u.protocol.replace(":", ""), port: u.port ? `:${u.port}` : "" }
  } catch {
    return { scheme: "https", port: "" }
  }
}

/** Host name an app is served on, e.g. docs-a1b2.apps.example.net. */
export function siteHost(db: Db, subdomain: string): string {
  return `${subdomain}.${db.config.web.base_domain ?? "(web hosting off)"}`
}

/** Full address of an app, or null while web hosting is off. */
export function siteUrl(db: Db, site: Pick<WebSite, "subdomain">): string | null {
  if (!webHostingOn(db)) return null
  const { scheme, port } = consoleOrigin(db)
  return `${scheme}://${siteHost(db, site.subdomain)}${port}`
}

/** "my-app-a1b2" from a name, as hortus does when no address is given. */
export function generateSubdomain(db: Db, name: string, exceptId?: ID): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56)
    .replace(/-+$/, "")
  for (;;) {
    const short = Math.random().toString(36).slice(2, 6)
    const sub = slug ? `${slug}-${short}` : `site-${short}`
    if (!db.webSites.some((s) => s.subdomain === sub && s.id !== exceptId)) return sub
  }
}

/** Problems with the folder an app starts in, or null if it's fine. */
export function cwdError(cwd: string): string | null {
  const v = cwd.trim()
  if (!v) return "Enter a folder, or . for the top of the workspace."
  if (v.startsWith("/")) return "Use a folder inside /workspace without the leading /, such as web or apps/dashboard."
  if (v.includes("\\")) return "Use / to separate folders."
  if (v.split("/").includes("..")) return "The folder must be inside the workspace (no ..)."
  return null
}

export function subdomainError(sub: string): string | null {
  if (!sub) return null // generated
  if (sub.length > 63) return "Use at most 63 characters."
  if (!SUBDOMAIN_RE.test(sub)) return "Use lowercase letters, digits and -, and don't start or end with -."
  return null
}

/** What an app is doing right now, combining its own state with its web sandbox. */
export type SiteState = "off" | "starting" | "running" | "crash_loop" | "stopped" | "hosting_off"

export function siteState(db: Db, site: WebSite): SiteState {
  if (!site.enabled) return "off"
  if (!webHostingOn(db)) return "hosting_off"
  const vm = webSandboxOf(db, site.workspaceId)
  if (!vm || vm.status === "stopped") return "stopped"
  if (vm.status === "starting") return "starting"
  return site.process
}

export const SITE_STATE_LABEL: Record<SiteState, string> = {
  off: "Off",
  starting: "Starting",
  running: "Running",
  crash_loop: "Keeps crashing",
  stopped: "Stopped",
  hosting_off: "Web hosting off",
}

/** Plain-language reasons hortus stopped a web sandbox or turned an app off. */
const WEB_ERROR_TEXT: Record<string, string> = {
  credential_revoked: "A credential it uses was turned off or deleted, so hortus turned the app off. Check its credentials, then turn it back on.",
  quota_exceeded: "The workspace ran out of disk space. Free up space, then start the web sandbox again.",
  host_disk_low: "The hortus server is low on disk space. Ask a System Admin to free some up, then start the web sandbox again.",
  vm_crash_loop: "The web sandbox crashed several times in a row and was stopped. Check the app logs, then start it again.",
  mux_protocol_violation:
    "The web sandbox sent unexpected data and was stopped as a precaution. Start it again; if it happens again, check what the apps are running.",
  user_disabled: "The workspace owner's account was disabled.",
  no_active_admin: "This group has no active Workspace Admin, so apps can't run until a System Admin assigns one.",
  stopped_manually: "Stopped by a Workspace Admin.",
  stopped_by_system_admin: "Stopped by a System Admin.",
  hosting_off: "Web hosting was turned off on this hortus server.",
  pool_full: "All web sandboxes on this server are in use.",
  boot_failed: "The web sandbox failed to start.",
}
export const webErrorText = (code: string | null | undefined) => (code ? (WEB_ERROR_TEXT[code] ?? code.replace(/_/g, " ")) : "")

/** Why a workspace may not run web apps right now (owner disabled, no active admin), or null. */
export function webOwnerProblem(db: Db, w: Workspace): "user_disabled" | "no_active_admin" | null {
  if (w.ownerKind === "user") return userById(db, w.ownerId)?.disabled ? "user_disabled" : null
  const active = workspaceAdmins(db, w).filter((id) => !userById(db, id)?.disabled)
  return active.length ? null : "no_active_admin"
}

/** Workspace Admins manage apps; System Admins can also stop or restart any web sandbox. */
export const canManageSites = (db: Db, me: User, w: Workspace | undefined) => isWorkspaceAdmin(db, me, w)

export const emptySiteSpec = (): WebSiteSpec => ({ name: "", subdomain: "", command: "", port: 3000, cwd: ".", visibility: "private", credentialIds: [] })
