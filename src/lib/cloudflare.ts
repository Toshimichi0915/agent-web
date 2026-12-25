// One-time Cloudflare DNS setup for custom domains. The real server calls Cloudflare's API; this mockup keeps a pretend zone in memory.
// The API token is only ever a function argument: it is never put in the store, in a log or in an error message.
import { verifyCustomDomain, type VerifySimOutcome } from "./actions"
import { isWorkspaceAdmin } from "./perms"
import {
  customDomainVerifyTxt,
  isActiveCustomDomainStatus,
  isLikelyApexDomain,
  relayConnected,
  relayCustomDomainsCapable,
  relayRestartRequired,
  wwwRedirectError,
} from "./relay"
import { sha256Hex } from "./skills"
import { getDb } from "./store"
import type { Db, EdgeDnsTargets, ID, WebSite } from "./types"

export type CloudflareRecordType = "A" | "AAAA" | "CNAME" | "HTTPS" | "TXT" | "MX"
export type CloudflareRecord = { type: CloudflareRecordType; name: string; content: string; proxied: boolean }

export type CloudflarePlan = {
  zoneName: string
  keep: CloudflareRecord[]
  remove: CloudflareRecord[]
  create: CloudflareRecord[]
  hash: string
}

export type CloudflareFailure = {
  reason: "unavailable" | "global_key" | "no_zone" | "no_target" | "cloudflare_error" | "timeout" | "plan_changed"
  message: string
  /** Cloudflare's own error code, when it sent one. */
  code?: number
  /** The new plan to review, when the records changed after the last review. */
  plan?: CloudflarePlan
}

export type CloudflareResult<T> = { ok: true; value: T } | { ok: false; failure: CloudflareFailure }

export type CloudflareApplied = {
  plan: CloudflarePlan
  /** Why the first DNS check could not run, or null when it ran. */
  checkProblem: string | null
}

export type CloudflareScenario = "existing" | "empty" | "ready" | "email" | "dns_pending" | "changed" | "bad_token" | "no_zone" | "read_only_token" | "timeout"

export const CLOUDFLARE_SCENARIOS: { value: CloudflareScenario; label: string }[] = [
  { value: "existing", label: "Domain points to an old website" },
  { value: "empty", label: "No records for this domain yet" },
  { value: "ready", label: "Records are already correct" },
  { value: "email", label: "Domain also receives email" },
  { value: "dns_pending", label: "Records saved, DNS not updated yet" },
  { value: "changed", label: "Records change during review" },
  { value: "bad_token", label: "Token is invalid" },
  { value: "no_zone", label: "Token can't see this domain" },
  { value: "read_only_token", label: "Token can't edit DNS" },
  { value: "timeout", label: "Cloudflare doesn't respond in time" },
]

/** Cloudflare's token form with the two needed permissions already selected. */
export const CLOUDFLARE_TOKEN_URL = `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${encodeURIComponent(
  JSON.stringify([
    { key: "zone", type: "read" },
    { key: "dns", type: "edit" },
  ]),
)}&accountId=*&zoneId=all&name=${encodeURIComponent("hortus one-time DNS setup")}`

const TRAFFIC_TYPES: CloudflareRecordType[] = ["A", "AAAA", "CNAME", "HTTPS"]

const sameRecord = (a: CloudflareRecord, b: CloudflareRecord) => a.type === b.type && a.name === b.name && a.content === b.content && a.proxied === b.proxied

const failed = (failure: CloudflareFailure): { ok: false; failure: CloudflareFailure } => ({ ok: false, failure })

/** Best guess at the Cloudflare zone holding a domain. The real server asks Cloudflare for the longest parent the token can see. */
export function likelyZoneName(domain: string): string {
  let name = domain
  while (!isLikelyApexDomain(name)) name = name.slice(name.indexOf(".") + 1)
  return name
}

export function buildCloudflarePlan(
  zoneName: string,
  current: CloudflareRecord[],
  want: { domain: string; www: boolean; txtValue: string; targets: EdgeDnsTargets | null },
): CloudflareResult<CloudflarePlan> {
  const { domain, www, txtValue, targets } = want
  const verifyName = `_hortus-verify.${domain}`
  const desired: CloudflareRecord[] = [{ type: "TXT", name: verifyName, content: txtValue, proxied: false }]

  const traffic: { name: string; cname: string | null }[] = [{ name: domain, cname: targets?.cnameTarget ?? null }]
  if (www) traffic.push({ name: `www.${domain}`, cname: domain })
  for (const { name, cname } of traffic) {
    // Cloudflare can serve a CNAME next to other records only at the top of the zone.
    const hasOtherRecords = name !== zoneName && current.some((r) => r.name === name && !TRAFFIC_TYPES.includes(r.type))
    if (cname && !hasOtherRecords) {
      desired.push({ type: "CNAME", name, content: cname, proxied: false })
      continue
    }
    const addresses: CloudflareRecord[] = [
      ...(targets?.ipv4 ?? []).map((content) => ({ type: "A" as const, name, content, proxied: false })),
      ...(targets?.ipv6 ?? []).map((content) => ({ type: "AAAA" as const, name, content, proxied: false })),
    ]
    if (addresses.length === 0) {
      return failed({
        reason: "no_target",
        message: hasOtherRecords
          ? `${name} has other records, such as email records, so it needs the Relay's IP addresses. The Relay hasn't provided any.`
          : `The Relay hasn't provided an address that ${name} can point to.`,
      })
    }
    desired.push(...addresses)
  }

  const trafficNames = traffic.map((t) => t.name)
  const replaceable = (r: CloudflareRecord) =>
    r.name === verifyName
      ? r.type === "CNAME" || (r.type === "TXT" && r.content.startsWith("hortus-verify="))
      : trafficNames.includes(r.name) && TRAFFIC_TYPES.includes(r.type)

  const keep = current.filter((r) => desired.some((d) => sameRecord(d, r)))
  const remove = current.filter((r) => replaceable(r) && !keep.includes(r))
  const create = desired.filter((d) => !keep.some((r) => sameRecord(d, r)))
  return { ok: true, value: { zoneName, keep, remove, create, hash: sha256Hex(JSON.stringify([zoneName, keep, remove, create])) } }
}

// ───────────────────────── pretend Cloudflare zones (memory only) ─────────────────────────

type PretendZone = { scenario: CloudflareScenario; records: CloudflareRecord[]; changedDuringReview: boolean }
const zones = new Map<string, PretendZone>()

function pretendZone(domain: string, scenario: CloudflareScenario, desired: CloudflareRecord[]): PretendZone {
  const existing = zones.get(domain)
  if (existing?.scenario === scenario) return existing
  const old: CloudflareRecord[] = [
    { type: "A", name: domain, content: "198.51.100.22", proxied: true },
    { type: "CNAME", name: `www.${domain}`, content: domain, proxied: true },
  ]
  const email: CloudflareRecord[] = [
    { type: "MX", name: domain, content: "mx1.mail-provider.net", proxied: false },
    { type: "TXT", name: domain, content: "v=spf1 include:mail-provider.net ~all", proxied: false },
  ]
  const records = scenario === "empty" ? [] : scenario === "ready" ? desired : scenario === "email" ? [...old, ...email] : old
  const zone = { scenario, records, changedDuringReview: false }
  zones.set(domain, zone)
  return zone
}

// ───────────────────────── preview & apply ─────────────────────────

/** Why the setup can't run for this app right now, or null. Same conditions as checking DNS on demand. */
function setupProblem(db: Db, site: WebSite | undefined, userId: ID): string | null {
  const w = site && db.workspaces.find((x) => x.id === site.workspaceId)
  const actor = db.users.find((u) => u.id === userId)
  if (!site || !w) return "This app no longer exists."
  if (!actor || !isWorkspaceAdmin(db, actor, w)) return "Only a Workspace Admin can set up DNS for a custom domain."
  if (relayRestartRequired(db)) return "Relay settings changed. Restart hortus, then try again."
  if (!relayConnected(db)) return "The Relay is disconnected. Reconnect it, then try again."
  if (!relayCustomDomainsCapable(db)) return "The connected Relay does not support custom domains."
  if (!site.customDomain) return "Save a custom domain first."
  if (!isActiveCustomDomainStatus(site.customDomainStatus)) return "Activate the custom domain first."
  return null
}

function readPlan(siteId: ID, token: string, scenario: CloudflareScenario, userId: ID): CloudflareResult<{ plan: CloudflarePlan; zone: PretendZone }> {
  const db = getDb()
  const site = db.webSites.find((x) => x.id === siteId)
  const problem = setupProblem(db, site, userId)
  if (problem || !site?.customDomain || !db.relay) return failed({ reason: "unavailable", message: problem ?? "The Relay isn't set up." })
  if (/^[0-9a-f]{37}$/i.test(token)) {
    return failed({ reason: "global_key", message: "This looks like a Global API Key. Create an API token instead." })
  }
  if (!token || scenario === "bad_token") return failed({ reason: "cloudflare_error", code: 1000, message: "Invalid API Token" })
  const domain = site.customDomain
  const zoneName = likelyZoneName(domain)
  if (scenario === "no_zone") return failed({ reason: "no_zone", message: `This token can't see an active Cloudflare zone for ${domain}.` })

  const want = {
    domain,
    www: site.customDomainWwwRedirect && !wwwRedirectError(db, domain),
    txtValue: customDomainVerifyTxt(db.relay.tunnelPublicKey, domain).value,
    targets: db.relay.edgeDnsTargets,
  }
  const fresh = buildCloudflarePlan(zoneName, [], want)
  if (!fresh.ok) return fresh
  const zone = pretendZone(domain, scenario, fresh.value.create)
  const plan = buildCloudflarePlan(zoneName, zone.records, want)
  return plan.ok ? { ok: true, value: { plan: plan.value, zone } } : plan
}

/** Reads the domain's records and returns what would change. Changes nothing. */
export function previewCloudflareSetup(siteId: ID, token: string, scenario: CloudflareScenario, userId: ID): CloudflareResult<CloudflarePlan> {
  const r = readPlan(siteId, token.trim(), scenario, userId)
  return r.ok ? { ok: true, value: r.value.plan } : r
}

/** Saves the reviewed changes, all or none, then checks DNS once. Refuses if the records changed since the review. */
export function applyCloudflareSetup(
  siteId: ID,
  token: string,
  reviewedHash: string,
  scenario: CloudflareScenario,
  userId: ID,
): CloudflareResult<CloudflareApplied> {
  const first = readPlan(siteId, token.trim(), scenario, userId)
  if (!first.ok) return first
  const { zone } = first.value
  const domain = getDb().webSites.find((x) => x.id === siteId)!.customDomain!
  if (scenario === "changed" && !zone.changedDuringReview) {
    zone.changedDuringReview = true
    zone.records = [...zone.records, { type: "AAAA", name: domain, content: "2001:db8:99::7", proxied: false }]
  }
  const latest = readPlan(siteId, token.trim(), scenario, userId)
  if (!latest.ok) return latest
  const { plan } = latest.value
  if (plan.hash !== reviewedHash) {
    return failed({ reason: "plan_changed", message: "The DNS records changed after you reviewed them.", plan })
  }

  if (plan.remove.length + plan.create.length > 0) {
    if (scenario === "read_only_token") return failed({ reason: "cloudflare_error", code: 10000, message: "Authentication error" })
    zone.records = [...zone.records.filter((r) => !plan.remove.includes(r)), ...plan.create]
    if (scenario === "timeout") return failed({ reason: "timeout", message: "Cloudflare didn't respond in time." })
  }

  const outcome: VerifySimOutcome = scenario === "dns_pending" ? "dns_txt_missing" : "verified"
  const check = verifyCustomDomain(siteId, outcome)
  return { ok: true, value: { plan, checkProblem: check.ok ? null : check.error } }
}
