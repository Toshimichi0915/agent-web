// Access-control helpers that mirror the spec rules: workspace member sets V(W),
// BLP inclusion V(W) ⊆ V(D), scope containment, and live scope-based authorization.
import { plural } from "./format"
import type { Approval, Credential, Db, ID, McpServer, Principal, SafetyReason, Scope, Session, User, Workspace } from "./types"

export const isSysAdmin = (u: User | undefined | null) => u?.role === "system_admin"

export function userById(db: Db, id: ID | null | undefined): User | undefined {
  return id ? db.users.find((u) => u.id === id) : undefined
}

export function userName(db: Db, id: ID | null | undefined): string {
  return userById(db, id)?.username ?? "unknown"
}

export function groupName(db: Db, id: ID): string {
  return db.groups.find((g) => g.id === id)?.name ?? "deleted group"
}

/** V(W): the member set of a workspace. */
export function workspaceMembers(db: Db, w: Workspace): ID[] {
  if (w.ownerKind === "user") return [w.ownerId]
  return db.groups.find((g) => g.id === w.ownerId)?.members.map((m) => m.userId) ?? []
}

export function isMember(db: Db, u: User | undefined, w: Workspace | undefined): boolean {
  if (!u || !w) return false
  return workspaceMembers(db, w).includes(u.id)
}

export function isWorkspaceAdmin(db: Db, u: User | undefined, w: Workspace | undefined): boolean {
  if (!u || !w) return false
  if (w.ownerKind === "user") return w.ownerId === u.id
  return !!db.groups.find((g) => g.id === w.ownerId)?.members.find((m) => m.userId === u.id && m.isAdmin)
}

export function workspaceAdmins(db: Db, w: Workspace): ID[] {
  if (w.ownerKind === "user") return [w.ownerId]
  return (
    db.groups
      .find((g) => g.id === w.ownerId)
      ?.members.filter((m) => m.isAdmin)
      .map((m) => m.userId) ?? []
  )
}

export const workspaceAdminNames = (db: Db, w: Workspace): string[] =>
  workspaceAdmins(db, w)
    .filter((id) => !db.users.find((u) => u.id === id)?.disabled)
    .map((id) => userName(db, id))

export function activeAdmins(db: Db, groupId: ID): ID[] {
  const members = db.groups.find((g) => g.id === groupId)?.members ?? []
  return members.filter((m) => m.isAdmin && !db.users.find((u) => u.id === m.userId)?.disabled).map((m) => m.userId)
}

export function isOnlyAdmin(db: Db, groupId: ID, userId: ID): boolean {
  const admins = activeAdmins(db, groupId)
  return admins.length === 1 && admins[0] === userId
}

export function uncoveredFor(db: Db, w: Workspace, userId: ID): string[] {
  return [
    ...db.datasources.filter((d) => d.ownerWorkspaceId === null && w.enabledDatasourceIds.includes(d.id)),
    ...db.credentials.filter((c) => w.enabledCredentialIds.includes(c.id)),
    ...db.mcpServers.filter((m) => w.enabledMcpServerIds.includes(m.id)),
    ...db.triggerChannels.filter((t) => t.workspaceId === w.id),
  ]
    .filter((r) => r.confidentiality === "PRIVATE" && !r.acl.some((p) => p.kind === "group" && p.id === w.ownerId) && !aclUsers(db, r.acl).has(userId))
    .map((r) => r.name)
}

export function ownerLabel(db: Db, w: Workspace): string {
  return w.ownerKind === "user" ? userName(db, w.ownerId) : groupName(db, w.ownerId)
}

export function myWorkspaces(db: Db, u: User | undefined): Workspace[] {
  return db.workspaces.filter((w) => isMember(db, u, w))
}

/** V(D): expands an ACL (users + groups) into a user-id set. */
export function aclUsers(db: Db, acl: Principal[]): Set<ID> {
  const out = new Set<ID>()
  for (const p of acl) {
    if (p.kind === "user") out.add(p.id)
    else db.groups.find((g) => g.id === p.id)?.members.forEach((m) => out.add(m.userId))
  }
  return out
}

export function scopeOk(w: Workspace, scope: Scope): boolean {
  if (scope === "global") return true
  if (scope.startsWith("group:")) return w.ownerKind === "group" && scope === `group:${w.ownerId}`
  return w.ownerKind === "user" && scope === `user:${w.ownerId}`
}

type Labeled = { confidentiality: "PUBLIC" | "PRIVATE"; acl: Principal[] }

export function blpOk(db: Db, w: Workspace, d: Labeled): boolean {
  if (d.confidentiality === "PUBLIC") return true
  const vd = aclUsers(db, d.acl)
  return workspaceMembers(db, w).every((u) => vd.has(u))
}

/** Scoped resources carry their owner implicitly: user:<U> ⇒ {U}, group:<G> ⇒ members(G). */
export function effectiveAcl(res: { scope: Scope; acl: Principal[] }): Principal[] {
  if (res.scope.startsWith("user:")) return [{ kind: "user", id: res.scope.slice(5) }]
  if (res.scope.startsWith("group:") && res.acl.length === 0) return [{ kind: "group", id: res.scope.slice(6) }]
  return res.acl
}

export function resourceEligible(db: Db, w: Workspace, res: Credential | McpServer): boolean {
  return scopeOk(w, res.scope) && blpOk(db, w, { confidentiality: res.confidentiality, acl: effectiveAcl(res) })
}

export function whyIneligible(db: Db, w: Workspace, res: { scope?: Scope; confidentiality: "PUBLIC" | "PRIVATE"; acl: Principal[] }): string | null {
  if (res.scope && !scopeOk(w, res.scope)) return `it is ${scopeOwner(db, res.scope)}, so it can't be used on this workspace`
  const acl = res.scope ? effectiveAcl({ scope: res.scope, acl: res.acl }) : res.acl
  if (!blpOk(db, w, { confidentiality: res.confidentiality, acl })) return "not every workspace member is on its access list"
  return null
}

/** "owned by the growth group" style phrase for a scope. */
export function scopeOwner(db: Db, scope: Scope, sentence = false): string {
  const p =
    scope === "global"
      ? "shared with everyone"
      : scope.startsWith("group:")
        ? `owned by the ${groupName(db, scope.slice(6))} group`
        : `owned by ${userName(db, scope.slice(5))}`
  return sentence ? `It is ${p}` : p
}

export function scopeLabel(db: Db, scope: Scope): string {
  if (scope === "global") return "Global"
  if (scope.startsWith("group:")) return `Group · ${groupName(db, scope.slice(6))}`
  return `Personal · ${userName(db, scope.slice(5))}`
}

export const principalName = (db: Db, p: Principal) => (p.kind === "group" ? groupName(db, p.id) : userName(db, p.id))

const isGroupAdmin = (db: Db, u: User, groupId: ID) => !!db.groups.find((g) => g.id === groupId)?.members.some((m) => m.userId === u.id && m.isAdmin)

/** Live scope-based edit/refresh/delete authorization for credentials & connectors. */
export function canWriteScoped(db: Db, u: User | undefined, res: { scope: Scope; confidentiality: string; acl: Principal[] }): boolean {
  if (!u || u.disabled) return false
  if (isSysAdmin(u)) return true
  if (res.scope === "global" || res.confidentiality === "PUBLIC") return false
  if (res.scope.startsWith("user:")) return res.scope === `user:${u.id}`
  const acl = effectiveAcl(res)
  return isGroupAdmin(db, u, res.scope.slice(6)) && acl.length > 0 && acl.every((p) => p.kind === "group" && isGroupAdmin(db, u, p.id))
}

/** Scopes this user may create credentials / connectors in. */
export function creatableScopes(db: Db, u: User | undefined): Scope[] {
  if (!u) return []
  const scopes: Scope[] = [`user:${u.id}`]
  for (const g of db.groups) {
    if (isSysAdmin(u) || g.members.find((m) => m.userId === u.id && m.isAdmin)) scopes.push(`group:${g.id}`)
  }
  if (isSysAdmin(u)) scopes.push("global")
  return scopes
}

export function gateCReasons(db: Db, s: Session): string[] {
  const w = db.workspaces.find((x) => x.id === s.workspaceId)
  const reasons: string[] = []
  if (s.approvedCredentialIds.length) reasons.push(`${plural(s.approvedCredentialIds.length, "credential")} in use`)
  if (s.approvedMcpServerIds.length) reasons.push(`${plural(s.approvedMcpServerIds.length, "connector")} in use`)
  if (s.accesses.some((a) => a.confidentiality === "PRIVATE")) reasons.push("private data was read")
  if (w && (w.egressAllowCidrs.length || db.config.network.egress_allow_cidrs.length)) reasons.push("this workspace can reach internal networks")
  if (w?.alwaysEnableSafetyChecks) reasons.push("this workspace always uses safety checks")
  return reasons
}

export const gateCActive = (db: Db, s: Session) => gateCReasons(db, s).length > 0

/** Clean Plan fast-switch: waiting Plan session with zero PRIVATE and zero TAINTED sources. */
export function isCleanPlan(s: Session): boolean {
  return s.mode === "plan" && s.status === "waiting" && !s.isScheduled && s.accesses.every((a) => a.confidentiality === "PUBLIC" && a.integrity === "CLEAN")
}

export const TERMINAL = ["done", "failed", "aborted"] as const
export const isTerminal = (s: Session) => (TERMINAL as readonly string[]).includes(s.status)

export function eligibleApprovers(db: Db, s: Session, w: Workspace): ID[] {
  const active = (id: ID) => !userById(db, id)?.disabled && workspaceMembers(db, w).includes(id)
  if (w.approvalPolicy === "any_member") return workspaceMembers(db, w).filter(active)
  const set = new Set<ID>(workspaceAdmins(db, w))
  const actor = s.currentActorUserId ?? s.initiatorUserId
  if (actor) set.add(actor)
  return [...set].filter(active)
}

export function canDecide(db: Db, u: User | undefined, s: Session, a: Approval): { approve: boolean; reject: boolean; why?: string } {
  const w = db.workspaces.find((x) => x.id === s.workspaceId)
  if (!u || !w || u.disabled) return { approve: false, reject: false, why: "No access" }
  const policyOk = eligibleApprovers(db, s, w).includes(u.id)
  if (a.kind === "schedule_register" || a.kind === "web_site_register" || a.kind === "service_register") {
    const admin = isWorkspaceAdmin(db, u, w)
    const what = a.kind === "schedule_register" ? "schedules" : a.kind === "web_site_register" ? "web apps" : "services"
    return {
      approve: admin,
      reject: admin || policyOk,
      why: admin
        ? undefined
        : policyOk
          ? `Only a Workspace Admin can approve ${what}. You can still reject this request.`
          : `Only a Workspace Admin can approve ${what}.`,
    }
  }
  return {
    approve: policyOk,
    reject: policyOk,
    why: policyOk ? undefined : "Only the person driving this session (whoever sent the last message) or a Workspace Admin can decide.",
  }
}

/** Env-key collisions among a set of credentials mounted together. */
export function envCollisions(creds: Credential[]): { key: string; names: string[] }[] {
  const byKey = new Map<string, string[]>()
  for (const c of creds) {
    if (c.kind !== "env") continue
    for (const e of c.env) byKey.set(e.key, [...(byKey.get(e.key) ?? []), c.name])
  }
  return [...byKey.entries()].filter(([, names]) => names.length > 1).map(([key, names]) => ({ key, names }))
}

function domainCovers(a: string, b: string): boolean {
  const x = a.replace(/^\./, "")
  const y = b.replace(/^\./, "")
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`)
}

/** Overlapping storage_state target_domains among credentials mounted together. */
export function domainOverlaps(creds: Credential[]): { a: string; b: string; domain: string }[] {
  const ss = creds.filter((c) => c.kind === "storage_state")
  const out: { a: string; b: string; domain: string }[] = []
  for (let i = 0; i < ss.length; i++)
    for (let j = i + 1; j < ss.length; j++)
      for (const da of ss[i].targetDomains)
        for (const dbm of ss[j].targetDomains) if (domainCovers(da, dbm)) out.push({ a: ss[i].name, b: ss[j].name, domain: da.length >= dbm.length ? da : dbm })
  return out
}

export function dailyUsage(db: Db, bucket: string): number {
  const day = new Date().toISOString().slice(0, 10)
  return db.usageDaily.find((u) => u.day === day && u.bucket === bucket)?.usd ?? 0
}

export function dailyHeadroom(db: Db, w: Workspace): number {
  const ws = w.dailyUsd - dailyUsage(db, `workspace:${w.id}`)
  const gl = db.config.limits.global_daily_usd - dailyUsage(db, "global")
  return Math.max(0, Math.min(ws, gl))
}

export const personalWorkspaces = (db: Db, u: User) => db.workspaces.filter((w) => w.ownerKind === "user" && w.ownerId === u.id)
export const personalWorkspaceLimit = (db: Db, u: User) => (isSysAdmin(u) ? Infinity : db.config.limits.max_personal_workspaces_per_user)
export const atWorkspaceLimit = (db: Db, u: User) => personalWorkspaces(db, u).length >= personalWorkspaceLimit(db, u)

export const usableCredentials = (db: Db, w: Workspace): Credential[] =>
  db.credentials.filter((c) => w.enabledCredentialIds.includes(c.id) && resourceEligible(db, w, c))
export const usableConnectors = (db: Db, w: Workspace): McpServer[] =>
  db.mcpServers.filter((m) => w.enabledMcpServerIds.includes(m.id) && resourceEligible(db, w, m))

export function unavailableAccess(db: Db, w: Workspace, credentialIds: ID[], mcpServerIds: ID[]): { id: ID; name: string }[] {
  const known = [...db.credentials, ...db.mcpServers]
  const off = (ids: ID[], enabled: ID[]) =>
    ids.filter((id) => {
      const r = known.find((x) => x.id === id)
      return !enabled.includes(id) || !r || !resourceEligible(db, w, r)
    })
  return [...off(credentialIds, w.enabledCredentialIds), ...off(mcpServerIds, w.enabledMcpServerIds)].map((id) => ({
    id,
    name: known.find((r) => r.id === id)?.name ?? "A credential or connector you can't see",
  }))
}

export function workspaceSafetyReasons(db: Db, w: Workspace): SafetyReason[] {
  const reasons: [SafetyReason, unknown][] = [
    ["always", w.alwaysEnableSafetyChecks],
    ["workspace_network", w.egressAllowCidrs.length],
    ["server_network", db.config.network.egress_allow_cidrs.length],
  ]
  return reasons.flatMap(([reason, applies]) => (applies ? [reason] : []))
}

export function sessionSafety(db: Db, s: Session): { safety: "on" | "off" | "web_restricted"; safetyReasons: SafetyReason[] } {
  if (s.safety) return { safety: s.safety, safetyReasons: s.safetyReasons ?? [] }
  const intent = !!s.schedulePrompt || s.events.some((e) => e.kind === "user_msg" || (e.kind === "trigger_msg" && e.payload.integrity === "CLEAN"))
  if (s.mode === "plan" && !intent && s.events.some((e) => e.kind === "trigger_msg")) return { safety: "web_restricted", safetyReasons: [] }
  const w = db.workspaces.find((x) => x.id === s.workspaceId)
  const reasons: [SafetyReason, unknown][] = [
    ["always", w?.alwaysEnableSafetyChecks],
    ["workspace_network", w?.egressAllowCidrs.length],
    ["server_network", db.config.network.egress_allow_cidrs.length],
    ["credentials", s.approvedCredentialIds.length],
    ["connectors", s.approvedMcpServerIds.length],
    ["private_data", s.accesses.some((a) => a.confidentiality === "PRIVATE" && a.sourceKind !== "rollback")],
    ["earlier_access", s.accesses.some((a) => a.confidentiality === "PRIVATE" && a.sourceKind === "rollback")],
  ]
  const safetyReasons = reasons.flatMap(([reason, applies]) => (applies ? [reason] : []))
  return { safety: safetyReasons.length ? "on" : "off", safetyReasons }
}
