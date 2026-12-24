// Relay, public edge caching, custom domain validation, quotas, and HTTPS status helpers.
import type { Tone } from "@/components/shared"
import { isMember, isSysAdmin, isWorkspaceAdmin } from "./perms"
import { sha256Bytes } from "./skills"
import {
  EVENT_TYPES,
  type CacheMode,
  type CustomDomainError,
  type CustomDomainStatus,
  type CustomDomainWwwStatus,
  type Db,
  type EventType,
  type ID,
  type RelayConnectionStatus,
  type RelayPlan,
  type RelayTlsCert,
  type User,
  type WebSite,
  type Workspace,
} from "./types"
import { SUBDOMAIN_RE, webHostingOn, webOwnerProblem } from "./web"

export const WIRE_MAX_SITES = 256
export const WIRE_MAX_CUSTOM_DOMAINS = 48

export const relayEnabled = (db: Db): boolean => db.config.relay.enabled && !!db.relay

export const relayRestartRequired = (db: Db): boolean => db.relay?.connectionStatus === "restart_required"

export const relayConnected = (db: Db): boolean => {
  if (!relayEnabled(db)) return false
  const st = db.relay!.connectionStatus
  return st === "connected_quic" || st === "connected_ws" || st === "draining"
}

export const relayServerSupportsL7 = (db: Db): boolean => !!db.relay?.capabilities.includes("l7_public_edge")

export const relayServerSupportsWildcard = (db: Db): boolean => !!db.relay?.capabilities.includes("dns01_wildcard")

export const relayUsesWildcardCert = (db: Db): boolean => relayServerSupportsWildcard(db) && db.config.relay.acme.prefer_dns01_wildcard

export const relayL7EdgeActive = (db: Db): boolean =>
  relayEnabled(db) && !relayRestartRequired(db) && db.config.relay.l7_public_edge && relayServerSupportsL7(db) && !!db.relay?.l7PublicEdge

export const relayCustomDomainsCapable = (db: Db): boolean =>
  relayL7EdgeActive(db) && !!db.relay?.capabilities.includes("custom_domains") && !!db.relay?.customDomainsCapable

export const relaySshActive = (db: Db): boolean => relayEnabled(db) && db.config.relay.ssh_enabled && !!db.config.ssh.listen

export type SiteEdgeMode = "l7_edge" | "l4_e2ee" | "direct"

export function siteEdgeMode(db: Db, site: Pick<WebSite, "visibility">): SiteEdgeMode {
  if (!relayEnabled(db)) return "direct"
  if (site.visibility === "public" && relayL7EdgeActive(db)) return "l7_edge"
  return "l4_e2ee"
}

export function effectiveSiteCap(db: Db): number {
  const max = db.relay?.maxWebSites ?? 0
  return max > 0 ? Math.min(max, WIRE_MAX_SITES) : WIRE_MAX_SITES
}

export function effectiveCustomDomainCap(db: Db): number {
  if (!relayCustomDomainsCapable(db) || !db.relay?.customDomainsAllowed) return 0
  const max = db.relay.maxCustomDomains
  return max > 0 ? Math.min(max, WIRE_MAX_CUSTOM_DOMAINS) : WIRE_MAX_CUSTOM_DOMAINS
}

export const isActiveCustomDomainStatus = (status: CustomDomainStatus | null | undefined): boolean =>
  status === "pending_dns" || status === "provisioning_tls" || status === "active"

/** Eligible active workspaces (owner active or >= 1 active group Workspace Admin). */
export function isWorkspaceEligibleForRelay(db: Db, w: Workspace | undefined): boolean {
  return !!w && webOwnerProblem(db, w) === null
}

/** Enabled apps across eligible workspaces, ordered oldest first (Relay's authoritative order). */
export function eligibleActiveSites(db: Db): WebSite[] {
  if (!webHostingOn(db)) return []
  return db.webSites
    .filter(
      (s) =>
        s.enabled &&
        isWorkspaceEligibleForRelay(
          db,
          db.workspaces.find((w) => w.id === s.workspaceId),
        ),
    )
    .sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id))
}

/** Active custom domains across eligible workspaces, ordered oldest first. */
export function eligibleActiveCustomDomains(db: Db): WebSite[] {
  return eligibleActiveSites(db).filter((s) => s.visibility === "public" && !!s.customDomain && isActiveCustomDomainStatus(s.customDomainStatus))
}

export type AccessibleActiveSite = {
  workspaceId: ID
  workspaceName: string
  siteId: ID
  name: string
  subdomain: string
  canonicalHost: string
  /** Active or pending custom domain that will pause if this app is swapped out, or null. */
  customDomain: string | null
  canSwap: boolean
}

export type SiteQuotaInfo = {
  activeCount: number
  maxSites: number // 0 = unlimited
  effectiveCap: number
  atLimit: boolean
  plan: RelayPlan
  upgradeUrl: string | null
  accessibleActiveSites: AccessibleActiveSite[]
  inaccessibleActiveCount: number
}

export function siteQuotaInfo(db: Db, viewer: User | undefined, excludeSiteId?: ID): SiteQuotaInfo {
  const all = eligibleActiveSites(db)
  const activeCount = all.length
  const maxSites = db.relay?.maxWebSites ?? 0
  const effectiveCap = effectiveSiteCap(db)
  const sys = isSysAdmin(viewer)
  const cdCapable = relayCustomDomainsCapable(db)
  const accessibleActiveSites: AccessibleActiveSite[] = []
  let inaccessibleActiveCount = 0

  for (const s of all) {
    if (s.id === excludeSiteId) continue
    const w = db.workspaces.find((x) => x.id === s.workspaceId)
    if (!w) continue
    const visible = sys || isMember(db, viewer, w)
    if (visible) {
      const urls = siteCanonicalUrl(db, s)
      const canonicalHost =
        urls.primaryUrl?.replace(/^https?:\/\//, "") ?? (db.config.web.base_domain ? `${s.subdomain}.${db.config.web.base_domain}` : s.subdomain)
      const activeCustomDomain =
        cdCapable && s.visibility === "public" && !!s.customDomain && isActiveCustomDomainStatus(s.customDomainStatus) ? s.customDomain : null
      accessibleActiveSites.push({
        workspaceId: w.id,
        workspaceName: w.name,
        siteId: s.id,
        name: s.name,
        subdomain: s.subdomain,
        canonicalHost,
        customDomain: activeCustomDomain,
        canSwap: sys || isWorkspaceAdmin(db, viewer, w),
      })
    } else {
      inaccessibleActiveCount += 1
    }
  }

  return {
    activeCount,
    maxSites,
    effectiveCap,
    atLimit: relayEnabled(db) && activeCount >= effectiveCap,
    plan: db.relay?.plan ?? "oss",
    upgradeUrl: db.relay?.upgradeUrl ?? null,
    accessibleActiveSites,
    inaccessibleActiveCount,
  }
}

export type AccessibleActiveCustomDomain = {
  workspaceId: ID
  workspaceName: string
  siteId: ID
  name: string
  customDomain: string
  canPause: boolean
}

export type CustomDomainQuotaInfo = {
  activeCount: number
  maxCustomDomains: number // 0 = unlimited when allowed
  effectiveCap: number
  allowed: boolean
  capable: boolean
  atLimit: boolean
  plan: RelayPlan
  upgradeUrl: string | null
  accessibleActiveCustomDomains: AccessibleActiveCustomDomain[]
  inaccessibleActiveCount: number
}

export function customDomainQuotaInfo(db: Db, viewer: User | undefined, excludeSiteId?: ID): CustomDomainQuotaInfo {
  const all = eligibleActiveCustomDomains(db)
  const activeCount = all.length
  const capable = relayCustomDomainsCapable(db)
  const allowed = capable && !!db.relay?.customDomainsAllowed
  const maxCustomDomains = db.relay?.maxCustomDomains ?? 0
  const effectiveCap = effectiveCustomDomainCap(db)
  const sys = isSysAdmin(viewer)
  const accessibleActiveCustomDomains: AccessibleActiveCustomDomain[] = []
  let inaccessibleActiveCount = 0

  for (const s of all) {
    if (s.id === excludeSiteId || !s.customDomain) continue
    const w = db.workspaces.find((x) => x.id === s.workspaceId)
    if (!w) continue
    const visible = sys || isMember(db, viewer, w)
    if (visible) {
      accessibleActiveCustomDomains.push({
        workspaceId: w.id,
        workspaceName: w.name,
        siteId: s.id,
        name: s.name,
        customDomain: s.customDomain,
        canPause: sys || isWorkspaceAdmin(db, viewer, w),
      })
    } else {
      inaccessibleActiveCount += 1
    }
  }

  return {
    activeCount,
    maxCustomDomains,
    effectiveCap,
    allowed,
    capable,
    atLimit: !allowed || activeCount >= effectiveCap,
    plan: db.relay?.plan ?? "oss",
    upgradeUrl: db.relay?.upgradeUrl ?? null,
    accessibleActiveCustomDomains,
    inaccessibleActiveCount,
  }
}

export function isSubdomainBlocked(db: Db, subdomain: string): { subdomain: string; reason: string } | undefined {
  const s = subdomain.trim().toLowerCase()
  return db.relay?.blockedSni.find((b) => b.subdomain.toLowerCase() === s)
}

export function isDomainBlocked(db: Db, domain: string): { domain: string; reason: string } | undefined {
  const d = domain.trim().toLowerCase()
  return db.relay?.blockedDomains.find((b) => {
    const entry = b.domain.toLowerCase()
    return d === entry || d.endsWith(`.${entry}`)
  })
}

// ───────────────────────── stateless DNS TXT verification ─────────────────────────

function base64UrlDecode(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4))
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + pad
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return new TextEncoder().encode(s).slice(0, 32)
  }
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = ""
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/**
 * Stateless ownership TXT proof shared identically by hortusd and hortus-relay:
 *   txt_record = "_hortus-verify." + domain
 *   txt_value  = "hortus-verify=" + base64url_unpadded(SHA-256("hortus-domain-verify/1\n" || raw_32B(pubkey) || "\n" || domain)[0..16])
 */
export function customDomainVerifyTxt(tunnelPublicKey: string, domain: string): { recordName: string; value: string } {
  const d = domain.trim().toLowerCase()
  const enc = new TextEncoder()
  const prefix = enc.encode("hortus-domain-verify/1\n")
  const rawPub = base64UrlDecode(tunnelPublicKey)
  const nl = enc.encode("\n")
  const dom = enc.encode(d)
  const payload = new Uint8Array(prefix.length + rawPub.length + nl.length + dom.length)
  payload.set(prefix, 0)
  payload.set(rawPub, prefix.length)
  payload.set(nl, prefix.length + rawPub.length)
  payload.set(dom, prefix.length + rawPub.length + nl.length)
  const hash = sha256Bytes(payload)
  return {
    recordName: `_hortus-verify.${d}`,
    value: `hortus-verify=${base64UrlEncode(hash.subarray(0, 16))}`,
  }
}

// ───────────────────────── custom domain validation ─────────────────────────

const RESERVED_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "arpa",
  "home.arpa",
  "invalid",
  "test",
  "example",
  "example.com",
  "example.net",
  "example.org",
  "hortus.me",
  "hortus.app",
  "hortus.dev",
]

function matchesHostOrSubdomain(domain: string, host: string | null | undefined): boolean {
  if (!host) return false
  const h = host.trim().toLowerCase()
  return !!h && (domain === h || domain.endsWith(`.${h}`))
}

export function relayControlHost(db: Db): string | null {
  const ep = db.config.relay.endpoint?.trim().toLowerCase()
  if (!ep) return null
  if (ep.startsWith("[")) {
    const end = ep.indexOf("]")
    return end > 1 ? ep.slice(1, end) : null
  }
  const idx = ep.indexOf(":")
  return (idx === -1 ? ep : ep.slice(0, idx)) || null
}

function consoleHostname(db: Db): string | null {
  try {
    return new URL(db.config.console.base_url).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** Reserved, Console, web-app and Relay names that can't be served as a custom domain. The bare web apps domain is allowed. */
function reservedNameProblem(db: Db, candidate: string, label: string): string | null {
  for (const sfx of RESERVED_SUFFIXES) {
    if (matchesHostOrSubdomain(candidate, sfx)) return `${label} uses a reserved domain (${sfx}).`
  }
  const cHost = consoleHostname(db)
  if (matchesHostOrSubdomain(candidate, cHost)) return `${label} cannot use or be under the Console domain (${cHost}).`
  const wBase = db.config.web.base_domain
  if (candidate !== wBase && matchesHostOrSubdomain(candidate, wBase))
    return `${label} can't be a custom domain, because names under ${wBase} are used for app addresses. Edit the app and change its Address instead.`
  const rHost = relayControlHost(db)
  if (matchesHostOrSubdomain(candidate, rHost)) return `${label} cannot use or be under the Relay address (${rHost}).`
  return null
}

function checkHostCollisions(db: Db, candidate: string, label: string): string | null {
  const reserved = reservedNameProblem(db, candidate, label)
  if (reserved) return reserved
  const blocked = isDomainBlocked(db, candidate)
  if (blocked) return `${label} is blocked by the Relay${blocked.reason ? ` (${blocked.reason})` : ""}.`
  return null
}

/** Whether a name is this server's own bare web apps domain, such as mybrand.com when apps live at <name>.mybrand.com. */
export function isWebAppsDomain(db: Db, domain: string | null | undefined): boolean {
  return !!domain && domain.trim().toLowerCase() === db.config.web.base_domain
}

/** Why a saved custom domain became unusable, for example because the web apps domain changed to one above it, or null. */
export function savedCustomDomainProblem(db: Db, domain: string): string | null {
  return reservedNameProblem(db, domain, domain)
}

/** Why the www redirect of a saved custom domain can't work, or null. It never takes the main domain down. */
export function wwwRedirectError(db: Db, domain: string): CustomDomainError | null {
  const www = `www.${domain}`
  if (isDomainBlocked(db, www)) return "blocked_domain"
  return domain.startsWith("www.") || www.length > 253 || reservedNameProblem(db, www, www) ? "invalid_domain" : null
}

export function validateCustomDomain(db: Db, raw: string, wwwRedirect: boolean, siteId?: ID): string | null {
  const d = raw.trim().toLowerCase()
  if (!d) return "Enter a domain name such as app.yourdomain.com."
  if (/^https?:\/\//i.test(d) || /[/?#:\s]/.test(d)) return "Enter only the domain name, without https:// or a path."
  if (d.endsWith(".")) return "Remove the trailing dot at the end of the domain."
  if (d.includes("*")) return "Wildcard domains (*) aren't supported. Enter a single hostname."
  if (/^\d+(\.\d+){3}$/.test(d) || d.includes("[")) return "Use a domain name, not an IP address."
  if (d.length < 4 || d.length > 253) return "Domain name must be between 4 and 253 characters."
  if (!/^[a-z0-9.-]+$/.test(d) || d.includes("..")) return "Use only lowercase letters, numbers, hyphens, and dots."
  const labels = d.split(".")
  if (labels.length < 2) return "Enter a full domain name including its extension, such as app.yourdomain.com."
  if (!labels.every((l) => SUBDOMAIN_RE.test(l))) return "Each part of the domain must start and end with a letter or number."
  const tld = labels[labels.length - 1]
  if (tld.length < 2 || /^\d+$/.test(tld)) return "Enter a valid top-level domain."

  const colErr = checkHostCollisions(db, d, "This domain")
  if (colErr) return colErr

  if (wwwRedirect) {
    if (d.startsWith("www.")) return "Turn off the www redirect when your primary domain already starts with www."
    if (d.length > 249) return "This domain is too long to add a www. redirect (249 characters max)."
    if (isWebAppsDomain(db, d)) return `Turn off the www redirect. www.${d} is an app address on this server, so it can't redirect.`
    const wwwErr = checkHostCollisions(db, `www.${d}`, `www.${d}`)
    if (wwwErr) return wwwErr
  }

  // Cross-site collision checks
  const dup = db.webSites.find((s) => s.id !== siteId && s.customDomain === d)
  if (dup) return `${d} is already configured on “${dup.name}”.`

  if (d.startsWith("www.")) {
    const bare = d.slice(4)
    const owner = db.webSites.find((s) => s.id !== siteId && s.customDomain === bare && s.customDomainWwwRedirect)
    if (owner) return `${d} is already redirected by “${owner.name}” (${bare}).`
  }

  if (wwwRedirect) {
    const wwwDup = db.webSites.find((s) => s.id !== siteId && s.customDomain === `www.${d}`)
    if (wwwDup) return `www.${d} is already configured as the primary domain on “${wwwDup.name}”.`
  }

  return null
}

/** Notification event types relevant to the current Relay & billing configuration. */
export function visibleEventTypes(db: Db): EventType[] {
  const onRelay = relayEnabled(db)
  const hasBilling = onRelay && !!db.relay?.upgradeUrl
  return EVENT_TYPES.filter((e) => {
    if (e === "relay_plan_warning") return hasBilling
    if (e.startsWith("relay_")) return onRelay
    return true
  })
}

export function visibleActionableEventTypes(db: Db): EventType[] {
  return visibleEventTypes(db).filter((e) => e !== "turn_completed")
}

/** Validates a Relay endpoint `host[:port]` against SPEC startup invariants. */
export function validateRelayEndpoint(db: Db, raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const clean = raw.trim().toLowerCase()
  if (!clean) return { ok: false, error: "Enter a Relay host name (for example, tunnel.hortus.dev)." }
  if (/^https?:\/\//i.test(clean) || /[/?#\s]/.test(clean)) {
    return { ok: false, error: "Enter only the host name and optional port (without https:// or a path)." }
  }
  if (clean.startsWith("[") || clean.includes("]")) {
    return { ok: false, error: "Use a DNS host name, not an IP address." }
  }
  const colonIdx = clean.indexOf(":")
  let host = clean
  let portPart = ""
  if (colonIdx !== -1) {
    if (clean.indexOf(":", colonIdx + 1) !== -1) {
      return { ok: false, error: "Use a DNS host name (with an optional :port), not an IPv6 address." }
    }
    host = clean.slice(0, colonIdx)
    const rawPort = clean.slice(colonIdx + 1)
    if (!/^\d+$/.test(rawPort)) return { ok: false, error: "Port must be a number between 1 and 65535." }
    const port = Number(rawPort)
    if (port < 1 || port > 65535) return { ok: false, error: "Port must be between 1 and 65535." }
    portPart = `:${port}`
  }
  if (!host || host.endsWith(".")) return { ok: false, error: "Enter a valid DNS host name without a trailing dot." }
  if (/^\d+(\.\d+){3}$/.test(host)) return { ok: false, error: "Use a DNS host name, not an IP address." }
  if (host.length > 253 || !/^[a-z0-9.-]+$/.test(host) || host.includes("..")) {
    return { ok: false, error: "Use only letters, numbers, hyphens, and dots in the Relay host name." }
  }
  const labels = host.split(".")
  if (labels.length < 2 || !labels.every((l) => SUBDOMAIN_RE.test(l))) {
    return { ok: false, error: "Enter a full domain name such as tunnel.hortus.dev." }
  }
  const cHost = consoleHostname(db)
  if (matchesHostOrSubdomain(host, cHost) || (cHost && matchesHostOrSubdomain(cHost, host))) {
    return { ok: false, error: `The Relay address cannot collide with the Console domain (${cHost}).` }
  }
  const wBase = db.config.web.base_domain
  if (matchesHostOrSubdomain(host, wBase) || (wBase && matchesHostOrSubdomain(wBase, host))) {
    return { ok: false, error: `The Relay address cannot collide with the web apps domain (${wBase}).` }
  }
  return { ok: true, value: `${host}${portPart}` }
}

/** Is this domain an apex domain (e.g. acme.dev) vs a subdomain (e.g. status.acme.dev)? Best-effort UI hint for DNS instructions. */
export function isLikelyApexDomain(domain: string): boolean {
  const parts = domain.trim().toLowerCase().split(".")
  if (parts.length <= 2) return true
  // Common 2-part public suffixes like co.uk, com.au, co.jp
  const lastTwo = parts.slice(-2).join(".")
  return parts.length === 3 && /^(co|com|org|net|gov|edu|ac)\.[a-z]{2}$/.test(lastTwo)
}

// ───────────────────────── canonical URLs & TLS badges ─────────────────────────

export function siteCanonicalUrl(
  db: Db,
  site: Pick<WebSite, "subdomain" | "visibility" | "customDomain" | "customDomainStatus">,
): { primaryUrl: string | null; defaultUrl: string | null; usesCustomDomain: boolean } {
  if (!webHostingOn(db)) return { primaryUrl: null, defaultUrl: null, usesCustomDomain: false }
  let scheme = "https"
  let port = ""
  try {
    const u = new URL(db.config.console.base_url)
    scheme = u.protocol.replace(":", "")
    port = u.port ? `:${u.port}` : ""
  } catch {
    // keep defaults
  }
  const defaultUrl = `${scheme}://${site.subdomain}.${db.config.web.base_domain}${port}`
  const usesCustomDomain = relayCustomDomainsCapable(db) && site.visibility === "public" && !!site.customDomain && site.customDomainStatus === "active"
  const primaryUrl = usesCustomDomain ? `https://${site.customDomain}` : defaultUrl
  return { primaryUrl, defaultUrl, usesCustomDomain }
}

export type SiteTlsSummary = {
  state: "ready" | "provisioning" | "error" | "none"
  label: string
  tone: Tone
  detail: string
  certKey?: RelayTlsCert["certKey"]
  certSha256?: string | null
  notAfter?: string | null
  canRetryLocal: boolean
}

export function siteTlsSummary(db: Db, site: WebSite): SiteTlsSummary {
  if (!relayEnabled(db) || !site.enabled || !webHostingOn(db)) {
    return { state: "none", label: "", tone: "neutral", detail: "", canRetryLocal: false }
  }
  if (relayRestartRequired(db)) {
    return {
      state: "provisioning",
      label: "Restart required",
      tone: "amber",
      detail: "Relay settings changed. Restart the hortus server to apply them.",
      canRetryLocal: false,
    }
  }
  const mode = siteEdgeMode(db, site)
  if (mode === "l7_edge") {
    const edge = site.subdomainEdgeTls
    if (!edge || edge.status === "provisioning_tls") {
      return {
        state: "provisioning",
        label: "Setting up HTTPS…",
        tone: "sky",
        detail: "The Relay is requesting an HTTPS certificate for this public address.",
        canRetryLocal: false,
      }
    }
    if (edge.status === "error") {
      return {
        state: "error",
        label: "HTTPS error",
        tone: "rose",
        detail: edge.message || (edge.error ? customDomainErrorText(edge.error) : "Could not issue an edge HTTPS certificate."),
        canRetryLocal: false,
      }
    }
    return {
      state: "ready",
      label: "HTTPS ready",
      tone: "emerald",
      detail: "Protected by an automatic ECDSA P-384 HTTPS certificate on the Relay edge.",
      certSha256: edge.certSha256,
      notAfter: edge.certNotAfter,
      canRetryLocal: false,
    }
  }

  // Zone 1 E2EE: wildcard DNS-01 or per-site TLS-ALPN-01 stored locally on hortusd
  const usesWildcard = relayUsesWildcardCert(db)
  const certKey: RelayTlsCert["certKey"] = usesWildcard ? "web_wildcard" : `site:${site.subdomain}`
  const cert = db.relayTlsCerts.find((c) => c.certKey === certKey && c.directoryUrl === db.config.relay.acme.directory_url)
  if (!cert) {
    return {
      state: "provisioning",
      label: "Setting up HTTPS…",
      tone: "sky",
      detail: usesWildcard
        ? "Requesting a local wildcard HTTPS certificate. Private keys never leave your server."
        : "Requesting a local HTTPS certificate for this app. Private keys never leave your server.",
      certKey,
      canRetryLocal: true,
    }
  }
  if (!cert.certSha256 || cert.lastError) {
    return {
      state: "error",
      label: "HTTPS error",
      tone: "rose",
      detail: cert.lastError || "Certificate renewal failed.",
      certKey,
      certSha256: cert.certSha256,
      notAfter: cert.notAfter,
      canRetryLocal: true,
    }
  }
  return {
    state: "ready",
    label: "HTTPS ready",
    tone: "emerald",
    detail: usesWildcard
      ? "End-to-end encrypted with your server's local wildcard ECDSA P-384 certificate."
      : "End-to-end encrypted with a local ECDSA P-384 certificate stored on your server.",
    certKey,
    certSha256: cert.certSha256,
    notAfter: cert.notAfter,
    canRetryLocal: false,
  }
}

/** Active local (end-to-end encrypted) HTTPS certificates for the current Relay & ACME mode. */
export function activeLocalRelayCerts(db: Db): RelayTlsCert[] {
  if (!relayEnabled(db) || !db.relay) return []
  const dir = db.config.relay.acme.directory_url
  const hosting = webHostingOn(db)
  const usesWildcard = relayUsesWildcardCert(db)
  const l7 = relayL7EdgeActive(db)
  const allowedKeys = new Set<string>(["console"])
  if (hosting) {
    if (usesWildcard) {
      allowedKeys.add("web_wildcard")
    } else {
      for (const s of eligibleActiveSites(db)) {
        if (l7 && s.visibility === "public") continue
        allowedKeys.add(`site:${s.subdomain}`)
      }
    }
  }
  return db.relayTlsCerts.filter((c) => allowedKeys.has(c.certKey) && c.directoryUrl === dir)
}

// ───────────────────────── CAA records helper ─────────────────────────

export type CaaRecordGroup = {
  zoneLabel: string
  description: string
  records: { host: string; tag: "issue" | "issuewild"; value: string }[]
}

export function relayCaaRecords(db: Db): CaaRecordGroup[] {
  const r = db.relay
  if (!r) return []
  const groups: CaaRecordGroup[] = []
  const localUri = r.localAcmeAccountUrl
  if (localUri) {
    const usesWildcard = relayUsesWildcardCert(db)
    const recs: CaaRecordGroup["records"] = [{ host: r.consoleHost, tag: "issue", value: `letsencrypt.org; accounturi=${localUri}` }]
    if (r.webBaseDomain) {
      recs.push({
        host: r.webBaseDomain,
        tag: usesWildcard ? "issuewild" : "issue",
        value: `letsencrypt.org; accounturi=${localUri}`,
      })
    }
    groups.push({
      zoneLabel: "Console & Private apps (keys stay on this server)",
      description:
        "Optional DNS CAA records restricting certificate issuance for your Console and end-to-end encrypted private apps to this server's automatic HTTPS account.",
      records: recs,
    })
  }
  const edgeUri = r.edgeDnsTargets?.acmeAccountUri
  if (r.l7PublicEdge && edgeUri) {
    const recs: CaaRecordGroup["records"] = []
    if (r.webBaseDomain) {
      recs.push({ host: r.webBaseDomain, tag: "issue", value: `letsencrypt.org; accounturi=${edgeUri}` })
    }
    if (relayCustomDomainsCapable(db)) {
      recs.push({ host: "<your-custom-domain>", tag: "issue", value: `letsencrypt.org; accounturi=${edgeUri}` })
    }
    if (recs.length > 0) {
      groups.push({
        zoneLabel: "Public apps & custom domains (Relay edge HTTPS)",
        description:
          "If you publish CAA records on a custom domain, include this record so the Relay can issue and renew single-hostname edge certificates." +
          (r.webBaseDomain
            ? ` CAA records on ${r.webBaseDomain} also apply to every name under it, so if you host other sites there, allow their certificate authorities too.`
            : ""),
        records: recs,
      })
    }
  }
  return groups
}

// ───────────────────────── plain-language labels & metadata ─────────────────────────

export const CACHE_MODE_META: Record<CacheMode, { label: string; short: string; description: string }> = {
  static_assets: {
    label: "Static assets (Recommended)",
    short: "Caches static assets",
    description:
      "Automatically caches JS, CSS, images, and fonts while honoring your app's Cache-Control headers. Never caches responses with cookies or private headers.",
  },
  respect_origin: {
    label: "Follow app headers only",
    short: "Follows app headers",
    description: "Only caches responses when your app sends explicit Cache-Control or Expires headers. No automatic asset caching.",
  },
  bypass: {
    label: "No edge cache",
    short: "Cache off",
    description: "Sends every request straight to your app. Still includes HTTP/3, Brotli/gzip compression, and traffic limits.",
  },
}

export const CUSTOM_DOMAIN_STATUS_META: Record<CustomDomainStatus, { label: string; tone: Tone }> = {
  pending_dns: { label: "Waiting for DNS", tone: "amber" },
  provisioning_tls: { label: "Setting up HTTPS…", tone: "sky" },
  active: { label: "HTTPS active", tone: "emerald" },
  paused_quota: { label: "Paused (limit reached)", tone: "amber" },
  paused_private: { label: "Paused (private app)", tone: "neutral" },
  paused_disabled: { label: "Paused", tone: "neutral" },
  blocked: { label: "Blocked", tone: "rose" },
  error: { label: "Needs attention", tone: "rose" },
}

export const CUSTOM_DOMAIN_WWW_STATUS_META: Record<CustomDomainWwwStatus, { label: string; tone: Tone }> = {
  disabled: { label: "Off", tone: "neutral" },
  pending_dns: { label: "Waiting for DNS", tone: "amber" },
  provisioning_tls: { label: "Setting up HTTPS…", tone: "sky" },
  active: { label: "Redirecting", tone: "emerald" },
  error: { label: "Needs attention", tone: "rose" },
}

const CUSTOM_DOMAIN_ERRORS: Record<CustomDomainError, string> = {
  dns_txt_missing: "The verification TXT record wasn't found yet. Add the TXT record below and check again in a minute.",
  dns_target_mismatch: "DNS doesn't point to the Relay yet. Update your CNAME or A/AAAA records to match the targets below.",
  dns_mixed_ips: "DNS returns both Relay IPs and unexpected IP addresses. Remove old A/AAAA records from your DNS provider.",
  domain_in_use: "This domain is currently active on another hortus server. Remove the previous server's verification TXT record to transfer it here.",
  domain_reclaimed: "Another hortus server verified ownership of this domain after its verification TXT record was removed.",
  caa_forbidden: "Your domain's DNS CAA record blocks HTTPS certificate issuance. Update your CAA record to allow the Relay's certificate authority.",
  acme_failed: "The certificate authority couldn't verify this domain. Check that port 80/443 traffic reaches the Relay directly (turn off Cloudflare proxy).",
  acme_rate_limited: "Too many HTTPS certificate requests were made for this domain recently. hortus will retry automatically.",
  txt_expiring: "The ownership TXT record is missing during renewal. Re-add the verification TXT record within 7 days to keep HTTPS renewing.",
  blocked_domain: "This domain is blocked by the Relay operator.",
  custom_domains_disabled: "Custom domains aren't available on the current Relay configuration.",
  quota_exceeded: "Your Relay custom domain limit is full. Pause another custom domain to free a slot.",
  invalid_domain: "This domain name isn't valid or uses a reserved address.",
  duplicate_domain: "Another app on this server already uses this domain.",
  private_site_disallowed: "Custom domains are only available on public apps.",
}

export function customDomainErrorText(code: CustomDomainError | string | null | undefined, opts?: { hasUpgradeUrl?: boolean }): string {
  if (!code) return ""
  if (code === "quota_exceeded" && opts?.hasUpgradeUrl) {
    return "Your Relay custom domain limit is full. Pause another custom domain or upgrade your plan."
  }
  return (CUSTOM_DOMAIN_ERRORS as Record<string, string>)[code] ?? code.replace(/_/g, " ")
}

export function wwwRedirectErrorText(db: Db, site: Pick<WebSite, "customDomain" | "customDomainWwwError">, opts?: { hasUpgradeUrl?: boolean }): string {
  if (site.customDomainWwwError === "invalid_domain" && isWebAppsDomain(db, site.customDomain)) {
    return `www.${site.customDomain} is now an app address on this server, so it can't redirect. Turn off the www redirect. ${site.customDomain} itself isn't affected.`
  }
  return customDomainErrorText(site.customDomainWwwError, opts)
}

export const RELAY_STATUS_META: Record<RelayConnectionStatus, { label: string; tone: Tone; description: string }> = {
  connected_quic: {
    label: "Connected (QUIC)",
    tone: "emerald",
    description: "Connected over fast UDP (port 443) for low-latency web apps and SSH.",
  },
  connected_ws: {
    label: "Connected (WebSocket fallback)",
    tone: "sky",
    description:
      "UDP port 443 was unreachable, so hortus fell back automatically to encrypted WebSocket over TCP 443 and checks every 10 minutes to switch back to UDP.",
  },
  connecting: {
    label: "Connecting…",
    tone: "sky",
    description: "Establishing an encrypted tunnel to the Relay and syncing routes.",
  },
  draining: {
    label: "Switching tunnels…",
    tone: "sky",
    description: "Handing off cleanly to a fresh tunnel connection without dropping active streams.",
  },
  reconnecting: {
    label: "Reconnecting…",
    tone: "amber",
    description: "Connection interrupted. Retrying automatically with backoff.",
  },
  disconnected: {
    label: "Disconnected",
    tone: "rose",
    description: "Offline from the Relay. Local apps and cached public pages keep working while hortus retries.",
  },
  config_mismatch: {
    label: "Configuration mismatch",
    tone: "rose",
    description: "The Console or web apps domain in your server settings doesn't match this Relay enrollment.",
  },
  restart_required: {
    label: "Restart required",
    tone: "amber",
    description: "Relay configuration changed. Restart the hortus server to apply the new settings.",
  },
}

export function relayPlanLabel(plan: RelayPlan): string {
  if (plan === "free") return "Free plan"
  if (plan === "paid") return "Pro plan"
  return "Self-hosted"
}
