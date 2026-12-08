// Mutations for the Console mock. Each action mirrors a Console API call and
// reproduces the spec's validation (409 conflicts, clamps, revocation) in memory.
import type { Draft } from "immer"

import { CHECK_DEFAULTS } from "./checks"
import { nowIso, plural, todayUtc, uid } from "./format"
import {
  effectiveBaseUrl,
  isSearchProvider,
  isValidLlmProviderName,
  knownModelPrice,
  LLM_ROLES,
  MAX_MODEL_PRICE,
  parseBaseUrl,
  SUGGESTED_MODELS,
  type ModelPrice,
} from "./llm"
import {
  blpOk,
  envCollisions,
  groupName,
  isMember,
  isSysAdmin,
  isTerminal,
  isWorkspaceAdmin,
  resourceEligible,
  scopeLabel,
  scopeOwner,
  whyIneligible,
  workspaceAdmins,
  workspaceMembers,
} from "./perms"
import {
  activeLocalRelayCerts,
  customDomainVerifyTxt,
  effectiveCustomDomainCap,
  effectiveSiteCap,
  eligibleActiveCustomDomains,
  eligibleActiveSites,
  isActiveCustomDomainStatus,
  isDomainBlocked,
  isSubdomainBlocked,
  relayConnected,
  relayCustomDomainsCapable,
  relayEnabled,
  relayL7EdgeActive,
  relayRestartRequired,
  relayServerSupportsL7,
  relayUsesWildcardCert,
  validateCustomDomain,
} from "./relay"
import { ruleEnded, ruleReadable, shortestGapMin } from "./rrule"
import { keyIsOptional, WEB_SERVICES, webServiceOf } from "./search"
import {
  isValidWorkspaceSkillPath,
  MAX_ARGUMENT_HINT_BYTES,
  MAX_CUSTOM_INSTRUCTIONS_BYTES,
  MAX_SKILL_BODY_BYTES,
  MAX_SKILL_DESCRIPTION_BYTES,
  readWorkspaceSkillFile,
  sha256Hex,
  SKILL_NAME_RE,
  utf8Bytes,
} from "./skills"
import { diskUsedMb, fingerprint, liveSshSandboxes, MAX_SSH_KEYS, parsePublicKey, recentlyAuthenticated, sshConnectedUsers, sshEndpoint } from "./ssh"
import { getDb, mutate } from "./store"
import {
  EVENT_TYPES,
  type CacheMode,
  type Credential,
  type Db,
  type Dof,
  type EventKind,
  type EventPayload,
  type EventType,
  type FsNode,
  type HortusConfig,
  type ID,
  type LlmApi,
  type LlmEffort,
  type LlmProvider,
  type LlmRole,
  type McpServer,
  type ModelConfig,
  type NotificationChannel,
  type Platform,
  type ProviderModelOption,
  type RelayTlsCert,
  type Role,
  type ScheduleBody,
  type ScheduleCheckRun,
  type Session,
  type SshSandbox,
  type TriggerChannel,
  type Upload,
  type User,
  type UserSkill,
  type WebLogLine,
  type WebSite,
  type WebSiteSpec,
  type Workspace,
} from "./types"
import {
  cwdError,
  generateSubdomain,
  liveWebSandboxes,
  MAX_LOG_LINES,
  SITE_NAME_RE,
  siteUrl,
  subdomainError,
  webHostingOn,
  webOwnerProblem,
  webSandboxOf,
} from "./web"
import { roleInPreset } from "./wording"

export type Result<T = undefined> = { ok: true; value: T } | { ok: false; error: string; code?: string }
const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const done = (): Result => ({ ok: true, value: undefined })
const fail = <T = undefined>(error: string): Result<T> => ({ ok: false, error })

type D = Draft<Db>

// ───────────────────────── shared helpers ─────────────────────────

export function addUsage(db: D, workspaceId: ID, usd: number, tokens: number) {
  if (usd <= 0) return
  const day = todayUtc()
  for (const bucket of [`workspace:${workspaceId}`, "global"]) {
    let row = db.usageDaily.find((u) => u.day === day && u.bucket === bucket)
    if (!row) {
      row = { day, bucket, tokens: 0, usd: 0 }
      db.usageDaily.push(row)
    }
    row.usd = Math.round((row.usd + usd) * 1000) / 1000
    row.tokens += tokens
  }
}

export function pushEvent(db: D, s: Draft<Session>, kind: EventKind, payload: EventPayload, usd = 0) {
  const seq = s.events.length ? s.events[s.events.length - 1].seq + 1 : 0
  const tokensIn = Math.round(usd * 42000)
  const tokensOut = Math.round(usd * 6500)
  s.events.push({ id: uid("ev"), seq, mode: s.mode, kind, payload, tokensIn, tokensOut, usd, created: nowIso() })
  s.usageUsd = Math.round((s.usageUsd + usd) * 1000) / 1000
  s.updated = nowIso()
  addUsage(db, s.workspaceId, usd, tokensIn + tokensOut)
}

export function notify(db: D, userIds: ID[], n: { workspaceId: ID | null; sessionId: ID | null; eventType: EventType; title: string }) {
  for (const userId of new Set(userIds)) {
    const u = db.users.find((x) => x.id === userId)
    if (!u || u.disabled) continue
    db.notifications.unshift({ id: uid("n"), userId, read: false, created: nowIso(), ...n })
  }
}

function closeUnanswered(db: D, s: Draft<Session>, output: "interrupted" | "voided" | "skipped: turn paused for approval/classifier") {
  const answered = new Set(s.events.filter((e) => e.kind === "tool_result").map((e) => e.payload.callId))
  for (const e of [...s.events]) {
    if (e.kind === "tool_call" && !answered.has(e.payload.callId)) {
      pushEvent(db, s, "tool_result", { callId: e.payload.callId, name: e.payload.name, output, synthetic: true, isError: true })
    }
  }
}

export function voidPendingApprovals(db: D, sessionId: ID) {
  for (const a of db.approvals) {
    if (a.sessionId === sessionId && a.status === "pending") {
      a.status = "voided"
      a.decidedAt = nowIso()
    }
  }
}

/** Terminal abort used by Abort Session and every revocation path. */
export function abortSessionDraft(db: D, s: Draft<Session>, error: string | null, notice?: string) {
  if (isTerminal(s)) return
  voidPendingApprovals(db, s.id)
  closeUnanswered(db, s, "interrupted")
  if (notice) pushEvent(db, s, "system_notice", { text: notice, tag: "revoked" })
  s.status = "aborted"
  s.error = error
  s.closed = nowIso()
  s.vmWarm = false
  s.queueReason = null
  s.runStarted = null
  const files = s.pendingMessages.flatMap((m) => m.attachmentIds)
  s.pendingMessages = []
  db.uploads = db.uploads.filter((u) => !files.includes(u.id))
  for (const sch of db.schedules) if (sch.activeSessionId === s.id) sch.activeSessionId = null
}

function revokeFromSessions(db: D, workspaceId: ID, kind: "credential" | "mcp_server", resourceId: ID, name: string) {
  for (const s of db.sessions) {
    if (s.workspaceId !== workspaceId || isTerminal(s)) continue
    const used = kind === "credential" ? s.approvedCredentialIds.includes(resourceId) : s.approvedMcpServerIds.includes(resourceId)
    const pendingRef = db.approvals.some(
      (a) =>
        a.sessionId === s.id &&
        a.status === "pending" &&
        (a.payload.credentialIds?.includes(resourceId) ||
          a.payload.mcpServerIds?.includes(resourceId) ||
          a.payload.credentialId === resourceId ||
          a.payload.mcpServerId === resourceId),
    )
    if (!used && !pendingRef) continue
    const label = kind === "credential" ? "Credential" : "Connector"
    if (s.mode === "execution" && used) {
      abortSessionDraft(
        db,
        s,
        kind === "credential" ? "credential_revoked" : "resource_revoked",
        `${label} “${name}” was turned off for this workspace, so this session was stopped.`,
      )
    } else {
      const planCard = db.approvals.find((a) => a.sessionId === s.id && a.status === "pending" && a.kind === "plan_to_execution")
      if (planCard) {
        abortSessionDraft(
          db,
          s,
          kind === "credential" ? "credential_revoked" : "resource_revoked",
          `${label} “${name}” was turned off for this workspace, so the plan waiting for approval was cancelled.`,
        )
      } else {
        voidPendingApprovals(db, s.id)
        closeUnanswered(db, s, "voided")
        pushEvent(db, s, "system_notice", {
          text: `${label} “${name}” was turned off for this workspace, so the pending request was cancelled.`,
          tag: "revoked",
        })
        s.status = "waiting"
        continue
      }
    }
    const w = db.workspaces.find((x) => x.id === workspaceId)
    if (w) {
      const targets = [...workspaceAdmins(db, w), ...(s.currentActorUserId ? [s.currentActorUserId] : [])]
      notify(db, targets, { workspaceId, sessionId: s.id, eventType: kind === "credential" ? "credential_revoked" : "resource_revoked", title: s.title })
    }
  }
}

/** Live re-validation of every workspace (BLP + scope + schedules). Sets config_invalid. */
export function revalidate(db: D) {
  for (const w of db.workspaces) {
    const reasons: string[] = []
    w.enabledCredentialIds = w.enabledCredentialIds.filter((id) => db.credentials.some((c) => c.id === id))
    w.enabledMcpServerIds = w.enabledMcpServerIds.filter((id) => db.mcpServers.some((c) => c.id === id))
    w.enabledDofIds = w.enabledDofIds.filter((id) => db.dofs.some((c) => c.id === id))
    for (const id of w.enabledCredentialIds) {
      const c = db.credentials.find((x) => x.id === id)!
      if (!resourceEligible(db, w, c)) {
        reasons.push(
          `Credential “${c.name}” (${scopeOwner(db, c.scope)}) is turned on here, but this workspace can't use it any more. Turn it off under Data & access.`,
        )
        revokeFromSessions(db, w.id, "credential", c.id, c.name)
      }
    }
    for (const id of w.enabledMcpServerIds) {
      const m = db.mcpServers.find((x) => x.id === id)!
      if (!resourceEligible(db, w, m)) {
        reasons.push(
          `Connector “${m.name}” (${scopeOwner(db, m.scope)}) is turned on here, but this workspace can't use it any more. Turn it off under Data & access.`,
        )
        revokeFromSessions(db, w.id, "mcp_server", m.id, m.name)
      }
    }
    for (const id of w.enabledDofIds) {
      const dof = db.dofs.find((x) => x.id === id)!
      if (dof.kind !== "workspace_logs" && !blpOk(db, w, dof))
        reasons.push(
          `Data source “${dof.name}” is private, and not every member of this workspace is on its access list. Turn it off under Data & access, or ask a System Admin to add the missing people.`,
        )
    }
    for (const t of db.triggerChannels) {
      if (t.workspaceId === w.id && !blpOk(db, w, t))
        reasons.push(
          `Chat trigger “${t.name}” is linked here, but not every workspace member is allowed to read that channel. A System Admin must fix its access list or unlink it.`,
        )
    }
    for (const sch of db.schedules) {
      if (sch.workspaceId !== w.id || !sch.enabled) continue
      const missing = [
        ...sch.credentialIds.filter((id) => !w.enabledCredentialIds.includes(id)),
        ...sch.mcpServerIds.filter((id) => !w.enabledMcpServerIds.includes(id)),
      ]
      if (missing.length)
        reasons.push(`Schedule “${sch.name}” uses a credential or connector that is no longer turned on. Edit the schedule or turn it back on.`)
    }
    revalidateWebApps(db, w)
    const wasInvalid = w.configInvalid
    w.configInvalid = reasons.length > 0
    w.configInvalidReason = reasons.length ? reasons.join("\n") : null
    if (w.configInvalid && !wasInvalid)
      notify(db, workspaceAdmins(db, w), { workspaceId: w.id, sessionId: null, eventType: "workspace_config_invalid", title: w.name })
  }
}

// ───────────────────────── auth & profile ─────────────────────────

export function login(username: string): Result {
  const u = getDb().users.find((x) => x.username.toLowerCase() === username.trim().toLowerCase())
  if (!u) return fail("Incorrect username or password.")
  if (u.disabled) return fail("This account is disabled. Contact a System Admin.")
  mutate((db) => {
    db.authUserId = u.id
    db.lastAuthAt[u.id] = nowIso()
  })
  return done()
}

export function logout() {
  mutate((db) => {
    db.authUserId = null
  })
}

export function switchUser(id: ID) {
  mutate((db) => {
    db.authUserId = id
  })
}

export function loginWithPasskey(username: string): Result<string> {
  const db = getDb()
  const name = username.trim().toLowerCase()
  const user = name
    ? db.users.find((u) => u.username === name)
    : db.users
        .filter((u) => !u.disabled && db.passkeys.some((p) => p.userId === u.id))
        .sort((a, b) => (db.lastAuthAt[b.id] ?? "").localeCompare(db.lastAuthAt[a.id] ?? ""))[0]
  if (!user || !db.passkeys.some((p) => p.userId === user.id)) return fail("No passkey for this account was found on this device. Sign in with your password.")
  const r = login(user.username)
  if (!r.ok) return r
  mutate((d) => {
    const pk = d.passkeys.find((p) => p.userId === user.id)
    if (pk) pk.lastUse = nowIso()
  })
  return ok(user.username)
}

export function enroll(code: string, username: string, password?: string): Result {
  const db = getDb()
  const name = username.trim().toLowerCase()
  const invite = db.enrollCodes.find((c) => code.trim().toLowerCase().startsWith(c.id))
  if (!code.trim()) return fail("Enter the invite code you were sent.")
  if (!invite) return fail("This invite code is not valid. Check it for typos, or ask a System Admin for a new invite.")
  if (new Date(invite.expiresAt).getTime() < Date.now()) return fail("This invite has expired. Ask a System Admin for a new one.")
  if (!/^[a-z0-9_-]{2,32}$/.test(name)) return fail("The username must be 2 to 32 lowercase letters, digits, - or _.")
  if (db.users.some((u) => u.username === name)) return fail("That username is already taken.")
  if (password !== undefined && password.length < 12) return fail("Choose a password with at least 12 characters.")
  mutate((d) => {
    const id = uid("u")
    d.users.push({
      id,
      username: name,
      role: invite.role,
      customInstructions: "",
      disabled: false,
      hasPassword: password !== undefined,
      externalIds: {},
      created: nowIso(),
    })
    if (password === undefined) d.passkeys.push({ id: uid("pk"), userId: id, device: "This device", created: nowIso(), lastUse: nowIso() })
    d.enrollCodes = d.enrollCodes.filter((c) => c.id !== invite.id)
    d.consoleSessions.push({ id: uid("cs"), userId: id, device: "This browser", address: "203.0.113.24", created: nowIso(), lastSeen: nowIso(), current: true })
    d.authUserId = id
    d.lastAuthAt[id] = nowIso()
  })
  return done()
}

export function setPassword(userId: ID, password: string, current?: string): Result {
  const u = getDb().users.find((x) => x.id === userId)
  if (!u) return fail("User not found.")
  if (u.hasPassword && !current) return fail("Enter your current password.")
  if (password.length < 12) return fail("Choose a password with at least 12 characters.")
  mutate((db) => {
    const x = db.users.find((y) => y.id === userId)
    if (x) x.hasPassword = true
    db.consoleSessions = db.consoleSessions.filter((c) => c.userId !== userId || c.current)
    db.lastAuthAt[userId] = nowIso()
  })
  return done()
}

export function removePassword(userId: ID, current?: string): Result {
  const db = getDb()
  if (current !== undefined && !current) return fail("Enter your current password.")
  if (!db.passkeys.some((p) => p.userId === userId)) return fail("Add a passkey before removing your password.")
  mutate((d) => {
    const u = d.users.find((x) => x.id === userId)
    if (u) u.hasPassword = false
  })
  return done()
}

export function addPasskey(userId: ID, device: string) {
  mutate((db) => {
    db.passkeys.push({ id: uid("pk"), userId, device: device.trim() || "Security key", created: nowIso(), lastUse: null })
  })
}

export function renamePasskey(id: ID, device: string) {
  mutate((db) => {
    const p = db.passkeys.find((x) => x.id === id)
    if (p) p.device = device.trim() || p.device
  })
}

export function removePasskey(id: ID): Result {
  const db = getDb()
  const pk = db.passkeys.find((p) => p.id === id)
  if (!pk) return done()
  const u = db.users.find((x) => x.id === pk.userId)
  if (u && !u.hasPassword && db.passkeys.filter((p) => p.userId === u.id).length <= 1)
    return fail("This is your only sign-in method. Set a password or add another passkey first.")
  mutate((d) => {
    d.passkeys = d.passkeys.filter((p) => p.id !== id)
  })
  return done()
}

export function revokeConsoleSession(id: ID) {
  mutate((db) => {
    db.consoleSessions = db.consoleSessions.filter((c) => c.id !== id)
  })
}

export function revokeOtherConsoleSessions(userId: ID) {
  mutate((db) => {
    db.consoleSessions = db.consoleSessions.filter((c) => c.userId !== userId || c.current)
  })
}

// ───────────────────────── users, invites, groups ─────────────────────────

const RELAY_WS_EVENTS = new Set<EventType>(["relay_quota_exceeded", "relay_site_blocked", "relay_cert_error"])

export function setUserRole(userId: ID, role: Role): Result {
  const db = getDb()
  if (
    role === "member" &&
    db.users.filter((u) => u.role === "system_admin" && !u.disabled).length <= 1 &&
    db.users.find((u) => u.id === userId)?.role === "system_admin"
  )
    return fail("At least one active System Admin is required.")
  mutate((d) => {
    const u = d.users.find((x) => x.id === userId)
    if (!u) return
    u.role = role
    if (role === "member") {
      // Remove System Admin-only notifications (global or non-member workspaces) so no ghost unread badges remain.
      d.notifications = d.notifications.filter((n) => {
        if (n.userId !== userId) return true
        if (!n.workspaceId) return false
        const w = d.workspaces.find((x) => x.id === n.workspaceId)
        return !!w && workspaceMembers(d as Db, w as Workspace).includes(userId)
      })
    }
  })
  return done()
}

export function setUserDisabled(userId: ID, disabled: boolean): Result {
  const db = getDb()
  const target = db.users.find((u) => u.id === userId)
  if (!target) return fail("User not found.")
  if (disabled && target.role === "system_admin" && db.users.filter((u) => u.role === "system_admin" && !u.disabled).length <= 1)
    return fail("At least one active System Admin is required.")
  if (!disabled && relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
  mutate((d) => {
    const u = d.users.find((x) => x.id === userId)!
    const wasDisabled = u.disabled
    const previouslyEligibleWids = new Set(d.workspaces.filter((w) => webOwnerProblem(d as Db, w as Workspace) === null).map((w) => w.id))
    u.disabled = disabled
    if (!disabled) {
      if (wasDisabled) {
        const newlyEligibleWids = d.workspaces
          .filter((w) => !previouslyEligibleWids.has(w.id) && webOwnerProblem(d as Db, w as Workspace) === null)
          .map((w) => w.id)
        if (newlyEligibleWids.length) clampNewlyEligibleRelayWorkspacesDraft(d, newlyEligibleWids)
      }
      return
    }
    d.consoleSessions = d.consoleSessions.filter((c) => c.userId !== userId)
    stopSshSandboxes(d, (v) => v.userId === userId)
    for (const s of d.sessions) {
      if (isTerminal(s)) continue
      const w = d.workspaces.find((x) => x.id === s.workspaceId)
      const personal = w?.ownerKind === "user" && w.ownerId === userId
      if (personal || (s.currentActorUserId === userId && (s.status === "running" || s.status === "queued"))) {
        abortSessionDraft(d, s, "user_disabled", `User ${u.username} was disabled. The session was aborted.`)
      } else if (s.currentActorUserId === userId) {
        const planCard = d.approvals.find((a) => a.sessionId === s.id && a.status === "pending" && a.kind === "plan_to_execution")
        if (planCard) abortSessionDraft(d, s, "user_disabled", `User ${u.username} was disabled; the pending plan approval was voided.`)
        else {
          voidPendingApprovals(d, s.id)
          s.status = "waiting"
          s.vmWarm = false
        }
      }
    }
    enforceGroupAdmins(d)
    revalidate(d)
  })
  return done()
}

function enforceGroupAdmins(db: D) {
  for (const g of db.groups) {
    const activeAdmins = g.members.filter((m) => m.isAdmin && !db.users.find((u) => u.id === m.userId)?.disabled)
    if (activeAdmins.length) continue
    for (const s of db.sessions) {
      const w = db.workspaces.find((x) => x.id === s.workspaceId)
      if (s.isScheduled && !isTerminal(s) && w?.ownerKind === "group" && w.ownerId === g.id) {
        abortSessionDraft(db, s, "schedule_unauthorized", `Group ${g.name} has no active Workspace Admin. Scheduled runs are blocked.`)
      }
    }
  }
}

export function resetUserPassword(userId: ID): string {
  const temp = `tmp-${Math.random().toString(36).slice(2, 6)}-${Math.random().toString(36).slice(2, 6)}`
  mutate((db) => {
    const u = db.users.find((x) => x.id === userId)
    if (u) u.hasPassword = true
    db.consoleSessions = db.consoleSessions.filter((c) => c.userId !== userId)
  })
  return temp
}

export function setExternalId(userId: ID, platform: Platform, value: string): Result {
  const v = value.trim()
  const db = getDb()
  if (v && db.users.some((u) => u.id !== userId && u.externalIds[platform] === v)) return fail(`That ${platform} ID is already mapped to another user.`)
  mutate((d) => {
    const u = d.users.find((x) => x.id === userId)
    if (!u) return
    if (v) u.externalIds[platform] = v
    else delete u.externalIds[platform]
  })
  return done()
}

export function createInvite(role: Role, days: number, createdBy: ID): Result<string> {
  if (!Number.isInteger(days) || days < 1 || days > 30) return fail("Enter a whole number of days from 1 to 30.")
  const hex = () =>
    Math.floor(Math.random() * 0xffffffff)
      .toString(16)
      .padStart(8, "0")
  const id = hex()
  const code = `${id}-${hex()}-${hex()}`
  mutate((db) => {
    db.enrollCodes.unshift({ id, role, createdBy, created: nowIso(), expiresAt: new Date(Date.now() + days * 86_400_000).toISOString() })
  })
  return ok(code)
}

export function revokeInvite(id: ID) {
  mutate((db) => {
    db.enrollCodes = db.enrollCodes.filter((c) => c.id !== id)
  })
}

export function saveGroup(id: ID | null, name: string): Result<ID> {
  const n = name.trim()
  if (!n) return fail("Enter a group name.")
  if (getDb().groups.some((g) => g.name.toLowerCase() === n.toLowerCase() && g.id !== id)) return fail("A group with that name already exists.")
  const gid = id ?? uid("g")
  mutate((db) => {
    const g = db.groups.find((x) => x.id === gid)
    if (g) g.name = n
    else db.groups.push({ id: gid, name: n, created: nowIso(), members: [] })
  })
  return ok(gid)
}

export function groupBlockers(db: Db, gid: ID): string[] {
  const scope = `group:${gid}`
  return [
    ...db.workspaces.filter((w) => w.ownerKind === "group" && w.ownerId === gid).map((w) => `Workspace “${w.name}”`),
    ...db.credentials.filter((c) => c.scope === scope).map((c) => `Credential “${c.name}”`),
    ...db.mcpServers.filter((m) => m.scope === scope).map((m) => `connector “${m.name}”`),
  ]
}

export function deleteGroup(gid: ID): Result {
  const blockers = groupBlockers(getDb(), gid)
  if (blockers.length) return fail(`Still in use by: ${blockers.join(", ")}.`)
  mutate((db) => {
    db.groups = db.groups.filter((g) => g.id !== gid)
    const strip = <T extends { acl: { kind: string; id: ID }[] }>(items: T[]) =>
      items.forEach((it) => (it.acl = it.acl.filter((p) => !(p.kind === "group" && p.id === gid))))
    strip(db.dofs)
    strip(db.triggerChannels)
    strip(db.credentials)
    strip(db.mcpServers)
    revalidate(db)
  })
  return done()
}

export function addGroupMember(gid: ID, userId: ID, isAdmin: boolean) {
  mutate((db) => {
    const g = db.groups.find((x) => x.id === gid)
    if (!g || g.members.some((m) => m.userId === userId)) return
    g.members.push({ userId, isAdmin })
    revalidate(db)
  })
}

export function removeGroupMember(gid: ID, userId: ID) {
  mutate((db) => {
    const g = db.groups.find((x) => x.id === gid)
    if (!g) return
    g.members = g.members.filter((m) => m.userId !== userId)
    const wids = db.workspaces.filter((w) => w.ownerKind === "group" && w.ownerId === gid).map((w) => w.id)
    const targetUser = db.users.find((u) => u.id === userId)
    db.notifications = db.notifications.filter((n) => {
      if (!(n.userId === userId && n.workspaceId && wids.includes(n.workspaceId))) return true
      // Keep System Admin Relay alerts if user is still a System Admin.
      return targetUser?.role === "system_admin" && RELAY_WS_EVENTS.has(n.eventType)
    })
    stopSshSandboxes(db, (v) => v.userId === userId && wids.includes(v.workspaceId))
    for (const w of db.workspaces) if (wids.includes(w.id)) delete w.sshHomesMb[userId]
    for (const s of db.sessions) {
      if (!wids.includes(s.workspaceId) || isTerminal(s) || s.currentActorUserId !== userId) continue
      if (s.status === "running" || s.status === "queued")
        abortSessionDraft(db, s, "access_revoked", "The acting user was removed from the group. The session was aborted.")
      else {
        const planCard = db.approvals.find((a) => a.sessionId === s.id && a.status === "pending" && a.kind === "plan_to_execution")
        if (planCard) abortSessionDraft(db, s, "access_revoked", "The acting user was removed from the group; the pending plan approval was voided.")
        else {
          voidPendingApprovals(db, s.id)
          s.status = "waiting"
          s.vmWarm = false
        }
      }
    }
    enforceGroupAdmins(db)
    revalidate(db)
  })
}

export function setGroupAdmin(gid: ID, userId: ID, isAdmin: boolean) {
  mutate((db) => {
    const m = db.groups.find((x) => x.id === gid)?.members.find((x) => x.userId === userId)
    if (!m) return
    const previouslyEligibleWids = new Set(db.workspaces.filter((w) => webOwnerProblem(db as Db, w as Workspace) === null).map((w) => w.id))
    m.isAdmin = isAdmin
    enforceGroupAdmins(db)
    if (isAdmin) {
      const newlyEligibleWids = db.workspaces
        .filter((w) => !previouslyEligibleWids.has(w.id) && webOwnerProblem(db as Db, w as Workspace) === null)
        .map((w) => w.id)
      if (newlyEligibleWids.length) clampNewlyEligibleRelayWorkspacesDraft(db, newlyEligibleWids)
    }
    revalidate(db)
  })
}

// ───────────────────────── providers, integrations, config ─────────────────────────

type ProviderBody = {
  api?: LlmApi | null
  apiKey?: string | null
  clearKey?: boolean
  baseUrl?: string | null
  readPages?: boolean
  options?: Record<string, string>
}

function searchProviderProblem(name: string, body: ProviderBody, existing: LlmProvider | undefined): string | null {
  const id = webServiceOf(name)
  if (!id) return "That search service isn't supported."
  const service = WEB_SERVICES[id]
  const url = parseBaseUrl(body.baseUrl ?? "")
  if (!url.ok) return url.error
  if (service.baseUrl === "required" && !url.value) return `Enter the address of your ${service.label} server.`
  const moved = !!existing && (url.value ?? null) !== existing.baseUrl
  const keeps = !!existing?.hasKey && !moved && !body.clearKey
  if (!keyIsOptional(service, url.value) && !keeps && !body.apiKey?.trim())
    return moved ? "Enter the API key again: the address changed." : "Enter the API key."
  const missing = (service.options ?? []).find((o) => o.required && !body.options?.[o.id]?.trim())
  if (missing) return `Enter the ${missing.label}.`
  return null
}

function writeSearchProvider(name: string, body: ProviderBody) {
  const id = webServiceOf(name)!
  const service = WEB_SERVICES[id]
  const url = parseBaseUrl(body.baseUrl ?? "")
  const baseUrl = service.baseUrl !== "none" && url.ok ? (url.value ?? null) : null
  mutate((db) => {
    let p = db.llmProviders.find((x) => x.name === name)
    if (!p) {
      p = { name, kind: "search", api: null, baseUrl: null, hasKey: false, readPages: false, options: {}, updated: nowIso() }
      db.llmProviders.push(p)
    }
    const moved = p.baseUrl !== baseUrl
    p.hasKey = body.clearKey ? false : body.apiKey?.trim() ? true : !!p.hasKey && !moved
    p.baseUrl = baseUrl
    p.readPages = service.canReadPages && service.searches ? !!body.readPages : !service.searches
    p.options = Object.fromEntries(Object.entries(body.options ?? {}).filter(([, v]) => v.trim()))
    p.updated = nowIso()
  })
}

export function createProvider(input: { name: string } & ProviderBody): Result {
  const name = input.name.trim()
  if (getDb().llmProviders.some((p) => p.name === name)) return fail(`A provider named “${name}” already exists. Edit it instead.`)
  if (isSearchProvider(name)) {
    const problem = searchProviderProblem(name, input, undefined)
    if (problem) return fail(problem)
    writeSearchProvider(name, input)
    return done()
  }
  if (!isValidLlmProviderName(name)) return fail("Use 1–64 lowercase letters, digits, - or _ for the name, starting with a letter or digit.")
  if (!input.api) return fail("Choose an API format.")
  if (!input.apiKey?.trim()) return fail("Enter the API key.")
  const url = parseBaseUrl(input.baseUrl ?? "")
  if (!url.ok) return fail(url.error)
  const api = input.api
  mutate((db) => {
    db.llmProviders.push({ name, kind: "llm", api, baseUrl: url.value ?? null, hasKey: true, updated: nowIso() })
  })
  return done()
}

export function saveProvider(name: string, input: ProviderBody): Result {
  const existing = getDb().llmProviders.find((p) => p.name === name)
  if (!existing) return fail("That provider no longer exists. Reload the page.")
  if (isSearchProvider(name)) {
    const problem = searchProviderProblem(name, input, existing)
    if (problem) return fail(problem)
    writeSearchProvider(name, input)
    return done()
  }
  const url = parseBaseUrl(input.baseUrl ?? "")
  if (!url.ok) return fail(url.error)
  const api = input.api ?? existing.api
  if (!api) return fail("Choose an API format.")
  const moved = !existing.api || effectiveBaseUrl(api, url.value) !== effectiveBaseUrl(existing.api, existing.baseUrl)
  if (moved && !input.apiKey?.trim()) return fail("Enter the API key again: the endpoint changed, and stored keys are never sent to a different server.")
  mutate((db) => {
    const p = db.llmProviders.find((x) => x.name === name)
    if (p) Object.assign(p, { api, baseUrl: url.value ?? null, hasKey: true, updated: nowIso() })
  })
  return done()
}

export const providerBlockers = (db: Db, name: string) =>
  db.config.model_presets.flatMap((p) => LLM_ROLES.filter((r) => p.models[r]?.provider === name).map((r) => roleInPreset(r, p.name)))

export function deleteProvider(name: string): Result {
  const blockers = providerBlockers(getDb(), name)
  if (blockers.length) return fail(`Still used by ${blockers.join(", ")}. Switch ${blockers.length === 1 ? "it" : "them"} to another provider first.`)
  mutate((d) => {
    d.llmProviders = d.llmProviders.filter((p) => p.name !== name)
  })
  return done()
}

const withCatalogPrice = (m: ProviderModelOption): ProviderModelOption => {
  if (m.usdPerMtok) return { ...m, priceSource: m.priceSource ?? "provider" }
  const known = knownModelPrice(m.id)
  return known ? { ...m, usdPerMtok: known, priceSource: "catalog" } : m
}

const MOCK_MODELS: Record<string, ProviderModelOption[]> = {
  anthropic: SUGGESTED_MODELS.anthropic.map((id) => ({ id, contextTokens: id.includes("opus-5") || id.includes("fable") ? 1000000 : 200000 })),
  openai: [...new Set([...SUGGESTED_MODELS.openai_responses, "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "text-embedding-3-large"])].map((id) => ({
    id,
    contextTokens: id.startsWith("gpt-5") ? 400000 : undefined,
  })),
  openrouter: [
    ...SUGGESTED_MODELS.anthropic.slice(0, 4).map((id) => ({ id: `anthropic/${id}`, contextTokens: 200000, usdPerMtok: knownModelPrice(id) ?? undefined })),
    ...["gpt-5.4", "gpt-5-mini", "gpt-4.1", "o4-mini"].map((id) => ({
      id: `openai/${id}`,
      contextTokens: 400000,
      usdPerMtok: knownModelPrice(id) ?? undefined,
    })),
    { id: "google/gemini-3-pro", contextTokens: 1048576, usdPerMtok: { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2.375 } },
    { id: "google/gemini-3-flash", contextTokens: 1048576, usdPerMtok: { input: 0.3, output: 2.5, cacheRead: 0.03 } },
    { id: "deepseek/deepseek-v3.2", contextTokens: 163840, usdPerMtok: { input: 0.27, output: 0.4, cacheRead: 0.027 } },
    { id: "meta-llama/llama-4-maverick", contextTokens: 1048576, usdPerMtok: { input: 0.15, output: 0.6 } },
    { id: "mistralai/mistral-large-2512", contextTokens: 262144, usdPerMtok: { input: 0.5, output: 1.5 } },
    { id: "moonshotai/kimi-k2-thinking", contextTokens: 262144, usdPerMtok: { input: 0.6, output: 2.5, cacheRead: 0.15 } },
    { id: "qwen/qwen3-30b-a3b", contextTokens: 131072, usdPerMtok: { input: 0.08, output: 0.28 } },
    { id: "qwen/qwen3-235b-a22b", contextTokens: 131072, usdPerMtok: { input: 0.2, output: 0.6 } },
    { id: "x-ai/grok-4.1-fast", contextTokens: 2000000, usdPerMtok: { input: 0.2, output: 0.5, cacheRead: 0.05 } },
    { id: "z-ai/glm-4.6", contextTokens: 202752, usdPerMtok: { input: 0.4, output: 1.75, cacheRead: 0.11 } },
  ],
  local: ["llama3.3:70b", "qwen3:32b", "gpt-oss:20b", "gemma3:27b"].map((id) => ({ id })),
}

export async function listProviderModels(name: string, signal?: AbortSignal): Promise<Result<ProviderModelOption[]>> {
  await new Promise((r) => setTimeout(r, 700))
  if (signal?.aborted) return fail("Cancelled.")
  const p = getDb().llmProviders.find((x) => x.name === name && x.kind === "llm")
  if (!p) return fail("That provider no longer exists. Reload the page.")
  if (!p.api) return fail(`Choose an API format for “${name}” first.`)
  const host = effectiveBaseUrl(p.api, p.baseUrl)
  if (/unreachable|invalid/.test(host)) return fail(`Could not reach “${name}” to list models. Check the base URL and network access.`)
  const list = host.includes("openrouter.ai")
    ? MOCK_MODELS.openrouter
    : /127\.0\.0\.1|localhost|:11434/.test(host)
      ? MOCK_MODELS.local
      : p.api === "anthropic"
        ? MOCK_MODELS.anthropic
        : MOCK_MODELS.openai
  return ok(list.map(withCatalogPrice))
}

export function updateModelRole(
  presetId: ID,
  role: LlmRole,
  input: {
    provider: string
    model: string
    effort: LlmEffort | null
    reasoning: boolean | null
    maxTokens: number | null
    contextTokens: number | null
    usdPerMtok: ModelPrice | null
  },
): Result {
  const provider = input.provider.trim()
  const model = input.model.trim()
  if (!provider || !model) return fail("Choose a provider and enter a model ID.")
  if (!input.usdPerMtok) return fail("Enter input and output prices (0 for local or free models).")
  const prices = [input.usdPerMtok.input, input.usdPerMtok.output, input.usdPerMtok.cacheRead, input.usdPerMtok.cacheWrite]
  if (prices.some((v) => v !== undefined && (!Number.isFinite(v) || v < 0 || v > MAX_MODEL_PRICE)))
    return fail(`Prices must be from 0 to ${MAX_MODEL_PRICE.toLocaleString()} per million tokens.`)
  if (!getDb().config.model_presets.some((p) => p.id === presetId)) return fail("That preset no longer exists. Reload the page.")
  mutate((db) => {
    const m: ModelConfig = { provider, model }
    if (input.effort) m.effort = input.effort
    if (input.reasoning !== null) m.reasoning = input.reasoning
    if (input.maxTokens) m.max_tokens = input.maxTokens
    if (input.contextTokens) m.context_tokens = input.contextTokens
    if (input.usdPerMtok) m.usd_per_mtok = input.usdPerMtok
    const preset = db.config.model_presets.find((p) => p.id === presetId)
    if (!preset) return
    preset.models[role] = m
    preset.updated = nowIso()
  })
  return done()
}

// ───────────────────────── model presets ─────────────────────────

export const defaultModelPreset = (db: Db) => db.config.model_presets.find((p) => p.id === db.config.default_model_preset) ?? db.config.model_presets[0]

/** The preset a workspace's sessions use: its chosen preset, or the instance default. */
export const workspaceModelPreset = (db: Db, w: Pick<Workspace, "modelPresetId">) =>
  (w.modelPresetId && db.config.model_presets.find((p) => p.id === w.modelPresetId)) || defaultModelPreset(db)

/** Workspaces that explicitly chose this preset (not counting those that follow the default). */
export const presetWorkspaces = (db: Db, presetId: ID) => db.workspaces.filter((w) => w.modelPresetId === presetId)

function presetNameError(db: Db, name: string, exceptId: ID | null): string | null {
  if (!name) return "Enter a name."
  if (name.length > 48) return "Use at most 48 characters."
  if (db.config.model_presets.some((p) => p.id !== exceptId && p.name.toLowerCase() === name.toLowerCase())) return `A preset named “${name}” already exists.`
  return null
}

export function createModelPreset(input: { name: string; description: string; sysAdminOnly: boolean; copyFrom: ID }): Result<ID> {
  const db = getDb()
  const name = input.name.trim()
  const description = input.description.trim()
  const nameError = presetNameError(db, name, null)
  if (nameError) return fail(nameError)
  if (description.length > 200) return fail("Use at most 200 characters for the description.")
  const source = db.config.model_presets.find((p) => p.id === input.copyFrom)
  if (!source) return fail("The preset to copy from no longer exists. Reload the page.")
  const id = uid("mp")
  mutate((d) => {
    d.config.model_presets.push({ id, name, description, sysAdminOnly: input.sysAdminOnly, models: structuredClone(source.models), updated: nowIso() })
  })
  return ok(id)
}

export function updateModelPreset(id: ID, input: { name: string; description: string; sysAdminOnly: boolean }): Result {
  const db = getDb()
  const name = input.name.trim()
  const description = input.description.trim()
  if (!db.config.model_presets.some((p) => p.id === id)) return fail("That preset no longer exists. Reload the page.")
  const nameError = presetNameError(db, name, id)
  if (nameError) return fail(nameError)
  if (description.length > 200) return fail("Use at most 200 characters for the description.")
  mutate((d) => {
    const p = d.config.model_presets.find((x) => x.id === id)
    if (p) Object.assign(p, { name, description, sysAdminOnly: input.sysAdminOnly, updated: nowIso() })
  })
  return done()
}

export function setDefaultModelPreset(id: ID): Result {
  if (!getDb().config.model_presets.some((p) => p.id === id)) return fail("That preset no longer exists. Reload the page.")
  mutate((d) => {
    d.config.default_model_preset = id
  })
  return done()
}

/** Choose the preset a workspace uses (null = follow the default). Workspace Admins can't pick System-Admin-only presets. */
export function setWorkspaceModelPreset(workspaceId: ID, presetId: ID | null, asSysAdmin: boolean): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === workspaceId)
  if (!w) return fail("Workspace not found.")
  if (presetId) {
    const p = db.config.model_presets.find((x) => x.id === presetId)
    if (!p) return fail("That model preset no longer exists. Reload the page.")
    if (p.sysAdminOnly && !asSysAdmin && w.modelPresetId !== presetId) return fail(`Only a System Admin can choose “${p.name}” for a workspace.`)
  }
  mutate((d) => {
    const x = d.workspaces.find((v) => v.id === workspaceId)
    if (x) x.modelPresetId = presetId
  })
  return done()
}

export function deleteModelPreset(id: ID): Result {
  const db = getDb()
  if (db.config.default_model_preset === id) return fail("The default preset can't be deleted. Make another preset the default first.")
  if (!db.config.model_presets.some((p) => p.id === id)) return fail("That preset no longer exists. Reload the page.")
  mutate((d) => {
    d.config.model_presets = d.config.model_presets.filter((p) => p.id !== id)
    for (const w of d.workspaces) if (w.modelPresetId === id) w.modelPresetId = null
  })
  return done()
}

const INTEGRATION_REQUIRED: Record<Platform, { key: string; label: string; secret?: boolean }[]> = {
  slack: [
    { key: "bot_token", label: "bot token", secret: true },
    { key: "signing_secret", label: "signing secret", secret: true },
  ],
  discord: [{ key: "bot_token", label: "bot token", secret: true }],
  github: [
    { key: "app_id", label: "App ID" },
    { key: "private_key", label: "private key", secret: true },
  ],
}
const INTEGRATION_SECRETS = new Set(["bot_token", "signing_secret", "private_key", "webhook_secret"])

export function saveIntegration(input: { id: ID | null; name: string; platform: Platform; config: Record<string, string | null> }): Result {
  const db = getDb()
  const name = input.name.trim()
  if (!name) return fail("Enter a name.")
  if (name.length > 64) return fail("Use at most 64 characters for the name.")
  if (db.integrations.some((i) => i.platform === input.platform && i.id !== input.id))
    return fail(`A ${input.platform} integration already exists (one per platform).`)
  if (db.integrations.some((i) => i.name.toLowerCase() === name.toLowerCase() && i.id !== input.id))
    return fail("An integration with that name already exists.")
  const cur = db.integrations.find((i) => i.id === input.id)
  const apiBase = input.config.api_base?.trim() ?? ""
  if (apiBase) {
    const url = parseBaseUrl(apiBase)
    if (!url.ok) return fail(url.error.replace("base URL", "API base URL"))
  }
  const moved = !!cur && (cur.config.api_base ?? "") !== apiBase
  const config: Record<string, string> = {}
  for (const [key, value] of Object.entries(input.config)) {
    if (value === null) {
      if (moved && INTEGRATION_SECRETS.has(key))
        return fail("The API base URL changed, so type the secrets again. Stored secrets are never sent to a different server.")
      if (cur?.config[key]) config[key] = cur.config[key]
    } else if (value.trim()) config[key] = INTEGRATION_SECRETS.has(key) ? "••••" : value.trim()
  }
  const missing = INTEGRATION_REQUIRED[input.platform].find((f) => !config[f.key])
  if (missing) return fail(`Enter the ${missing.label}.`)
  mutate((d) => {
    const x = d.integrations.find((i) => i.id === input.id)
    if (x) Object.assign(x, { name, config, updated: nowIso() })
    else d.integrations.push({ id: uid("i"), name, platform: input.platform, config, created: nowIso(), updated: nowIso() })
  })
  return done()
}

export function integrationBlockers(db: Db, id: ID): string[] {
  return [
    ...db.dofs.filter((x) => x.integrationId === id).map((x) => `data source “${x.name}”`),
    ...db.triggerChannels.filter((x) => x.integrationId === id).map((x) => `chat trigger “${x.name}”`),
  ]
}

export function deleteIntegration(id: ID): Result {
  const blockers = integrationBlockers(getDb(), id)
  if (blockers.length) return fail(`Still referenced by: ${blockers.join(", ")}.`)
  mutate((db) => {
    db.integrations = db.integrations.filter((i) => i.id !== id)
    db.notificationChannels = db.notificationChannels.filter((c) => c.integrationId !== id)
  })
  return done()
}

export function updateConfig(fn: (c: Draft<HortusConfig>) => void) {
  mutate((db) => {
    fn(db.config)
  })
}

export function setPaused(paused: boolean): Result {
  mutate((db) => {
    db.paused = paused
  })
  return done()
}

export function setGlobalDailyUsd(value: number): Result {
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) return fail("Enter an amount from $0 to $1,000,000.")
  mutate((db) => {
    db.config.limits.global_daily_usd = Math.round(value * 100) / 100
  })
  return done()
}

// ───────────────────────── workspaces ─────────────────────────

export function createWorkspace(input: {
  name: string
  ownerKind: "user" | "group"
  ownerId: ID
  bySysAdmin?: boolean
  modelPresetId?: ID | null
}): Result<ID> {
  const db = getDb()
  const name = input.name.trim()
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,47}$/.test(name)) return fail("Use 1–48 letters, digits, spaces, dots, - or _.")
  if (db.workspaces.some((w) => w.ownerKind === input.ownerKind && w.ownerId === input.ownerId && w.name.toLowerCase() === name.toLowerCase()))
    return fail("This owner already has a workspace with that name.")
  const limit = db.config.limits.max_personal_workspaces_per_user
  if (input.ownerKind === "user" && !input.bySysAdmin && db.workspaces.filter((w) => w.ownerKind === "user" && w.ownerId === input.ownerId).length >= limit)
    return fail(`You can have at most ${limit} personal workspaces.`)
  const id = uid("w")
  mutate((d) => {
    const daily = d.config.limits.default_workspace_daily_usd
    d.workspaces.push({
      id,
      name,
      ownerKind: input.ownerKind,
      ownerId: input.ownerId,
      quotaMb: d.config.workspaces.default_quota_mb,
      egressAllowCidrs: [],
      alwaysEnableSafetyChecks: false,
      loadWorkspaceInstructions: true,
      customInstructions: "",
      approvalPolicy: "actor_or_admin",
      sshEnabled: true,
      sshAllowInternalEgress: false,
      webAllowInternalEgress: false,
      maxDailyUsd: daily,
      dailyUsd: daily,
      defaultSessionUsd: null,
      modelPresetId: input.modelPresetId && d.config.model_presets.some((p) => p.id === input.modelPresetId) ? input.modelPresetId : null,
      configInvalid: false,
      configInvalidReason: null,
      created: nowIso(),
      enabledDofIds: [`d_logs_${id}`],
      enabledCredentialIds: [],
      enabledMcpServerIds: [],
      usageMb: { workspace: 0, cache: 0, uploads: 0 },
      sshHomesMb: {},
      files: { name: "workspace", type: "dir", children: [], modified: nowIso() },
      repos: [],
    })
    d.dofs.push({
      id: `d_logs_${id}`,
      name: `workspace-logs:${id}`,
      kind: "workspace_logs",
      ownerWorkspaceId: id,
      integrationId: null,
      confidentiality: "PRIVATE",
      integrity: "TAINTED",
      sourceConfig: "{}",
      tokenHint: null,
      lastSync: null,
      docCount: 0,
      acl: [],
      created: nowIso(),
    })
  })
  return ok(id)
}

const SYS_ADMIN_WORKSPACE_KEYS = new Set<keyof Workspace>(["maxDailyUsd", "quotaMb", "sshAllowInternalEgress", "webAllowInternalEgress", "egressAllowCidrs"])

function activeActor(db: Db, expectedUserId?: ID): User | null {
  if (!db.authUserId) return null
  if (expectedUserId && expectedUserId !== db.authUserId) return null
  const u = db.users.find((x) => x.id === db.authUserId)
  if (!u || u.disabled) return null
  return u
}

export function updateWorkspace(id: ID, patch: Partial<Workspace>): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === id)
  if (!w) return fail("Workspace not found.")
  const actor = activeActor(db)
  if (!actor) return fail("Your account is inactive or signed out.")
  const keys = Object.keys(patch) as (keyof Workspace)[]
  if (keys.some((k) => SYS_ADMIN_WORKSPACE_KEYS.has(k)) && !isSysAdmin(actor)) return fail("Only a System Admin can change this setting.")
  if (keys.some((k) => !SYS_ADMIN_WORKSPACE_KEYS.has(k)) && !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can change this setting.")
  const next = { ...w, ...patch }
  if (patch.name !== undefined) {
    next.name = patch.name.trim()
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,47}$/.test(next.name)) return fail("Use 1–48 letters, digits, spaces, dots, - or _.")
    if (db.workspaces.some((x) => x.id !== id && x.ownerKind === w.ownerKind && x.ownerId === w.ownerId && x.name.toLowerCase() === next.name.toLowerCase()))
      return fail("This owner already has a workspace with that name.")
  }
  if (!(next.quotaMb > 0)) return fail("Quota must be greater than 0 MB.")
  if (!(next.maxDailyUsd > 0)) return fail("The daily ceiling must be greater than $0.")
  if (!(next.dailyUsd > 0)) return fail("The daily budget must be greater than $0.")
  if (patch.dailyUsd !== undefined && patch.maxDailyUsd === undefined && next.dailyUsd > next.maxDailyUsd)
    return fail(`The daily budget cannot exceed the System Admin ceiling of $${next.maxDailyUsd}.`)
  if (patch.defaultSessionUsd != null && patch.dailyUsd === undefined && patch.maxDailyUsd === undefined) {
    if (!(patch.defaultSessionUsd > 0)) return fail("The per-session default must be greater than $0.")
    if (patch.defaultSessionUsd > next.dailyUsd) return fail(`The per-session default cannot exceed the daily budget of $${next.dailyUsd}.`)
  }
  for (const minutes of [patch.defaultPlanTimeLimitMin, patch.defaultExecutionTimeLimitMin])
    if (minutes != null && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 24 * 60))
      return fail("The time limit must be a whole number of minutes from 1 to 1440 (24 hours).")
  if (patch.customInstructions !== undefined) {
    if (patch.customInstructions.includes("\0")) return fail("Workspace instructions contain an invalid character.")
    if (utf8Bytes(patch.customInstructions) > MAX_CUSTOM_INSTRUCTIONS_BYTES) return fail("Workspace instructions must be 16 KB or smaller.")
  }
  if (patch.modelPresetId !== undefined && patch.modelPresetId !== w.modelPresetId) return fail("Change the model preset on the workspace's AI models page.")
  // Lowering a ceiling clamps everything beneath it.
  next.dailyUsd = Math.min(next.dailyUsd, next.maxDailyUsd)
  if (next.defaultSessionUsd != null) next.defaultSessionUsd = Math.min(next.defaultSessionUsd, next.dailyUsd)
  mutate((d) => {
    const i = d.workspaces.findIndex((x) => x.id === id)
    d.workspaces[i] = next as Draft<Workspace>
    if (!next.sshEnabled) stopSshSandboxes(d, (v) => v.workspaceId === id)
    if (patch.quotaMb !== undefined && diskUsedMb(next) >= next.quotaMb && d.webSandboxes.some((v) => v.workspaceId === id && v.status !== "stopped")) {
      stopWebSandboxDraft(d, id, "quota_exceeded")
      notify(d, workspaceAdmins(d, next), { workspaceId: id, sessionId: null, eventType: "quota_exceeded", title: next.name })
    }
  })
  return done()
}

export function deleteWorkspace(id: ID) {
  mutate((db) => {
    const sids = db.sessions.filter((s) => s.workspaceId === id).map((s) => s.id)
    db.sessions = db.sessions.filter((s) => s.workspaceId !== id)
    db.approvals = db.approvals.filter((a) => !sids.includes(a.sessionId))
    db.schedules = db.schedules.filter((s) => s.workspaceId !== id)
    db.uploads = db.uploads.filter((u) => u.workspaceId !== id)
    db.notifications = db.notifications.filter((n) => n.workspaceId !== id)
    db.notificationChannels = db.notificationChannels.filter((c) => !(c.ownerKind === "workspace" && c.ownerId === id))
    db.dofs = db.dofs.filter((x) => x.ownerWorkspaceId !== id)
    stopSshSandboxes(db, (v) => v.workspaceId === id)
    db.webSites = db.webSites.filter((x) => x.workspaceId !== id)
    db.webSandboxes = db.webSandboxes.filter((x) => x.workspaceId !== id)
    db.skillTrustPins = db.skillTrustPins.filter((x) => x.workspaceId !== id)
    for (const t of db.triggerChannels) if (t.workspaceId === id) t.workspaceId = null
    db.workspaces = db.workspaces.filter((w) => w.id !== id)
  })
}

/** What turning a credential or connector off on a workspace would interrupt. */
export function resourceUsage(db: Db, wid: ID, kind: "credential" | "mcp_server", rid: ID) {
  const uses = (ids: { credentialIds?: ID[]; mcpServerIds?: ID[]; credentialId?: ID; mcpServerId?: ID }) =>
    kind === "credential" ? ids.credentialIds?.includes(rid) || ids.credentialId === rid : ids.mcpServerIds?.includes(rid) || ids.mcpServerId === rid
  const sessions = db.sessions.filter(
    (s) =>
      s.workspaceId === wid &&
      !isTerminal(s) &&
      ((kind === "credential" ? s.approvedCredentialIds : s.approvedMcpServerIds).includes(rid) ||
        db.approvals.some((a) => a.sessionId === s.id && a.status === "pending" && uses(a.payload))),
  )
  const schedules = db.schedules.filter(
    (x) => x.workspaceId === wid && (kind === "credential" ? [...x.credentialIds, ...x.checkCredentialIds] : x.mcpServerIds).includes(rid),
  )
  const webSites = kind === "credential" ? db.webSites.filter((x) => x.workspaceId === wid && x.enabled && x.credentialIds.includes(rid)) : []
  return { sessions, schedules, webSites }
}

export function setResourceEnabled(wid: ID, kind: "dof" | "credential" | "mcp_server", rid: ID, enabled: boolean): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  if (enabled && kind !== "dof") {
    const list = kind === "credential" ? db.credentials : db.mcpServers
    const res = list.find((x) => x.id === rid)
    if (!res) return fail("Resource not found.")
    const why = whyIneligible(db, w, res)
    if (why) return fail(`Can't be enabled: ${why}.`)
    const enabledIds = kind === "credential" ? w.enabledCredentialIds : w.enabledMcpServerIds
    const clash = list.find((x) => x.id !== rid && enabledIds.includes(x.id) && x.name === res.name)
    if (clash)
      return fail(`Another enabled ${kind === "credential" ? "credential" : "connector"} is already named “${res.name}” (${scopeLabel(db, clash.scope)}).`)
  }
  if (enabled && kind === "dof") {
    const dof = db.dofs.find((x) => x.id === rid)
    if (dof && !blpOk(db, w, dof)) return fail("Not every workspace member is on this data source's access list.")
  }
  mutate((d) => {
    const dw = d.workspaces.find((x) => x.id === wid)!
    const key = kind === "dof" ? "enabledDofIds" : kind === "credential" ? "enabledCredentialIds" : "enabledMcpServerIds"
    dw[key] = enabled ? [...new Set([...dw[key], rid])] : dw[key].filter((x) => x !== rid)
    if (!enabled && kind !== "dof") {
      const name = (kind === "credential" ? d.credentials : d.mcpServers).find((x) => x.id === rid)?.name ?? rid
      revokeFromSessions(d, wid, kind, rid, name)
    }
    if (!enabled)
      for (const sch of d.schedules)
        if (
          sch.workspaceId === wid &&
          sch.enabled &&
          (kind === "credential"
            ? sch.credentialIds.includes(rid) || sch.checkCredentialIds.includes(rid)
            : kind === "mcp_server"
              ? sch.mcpServerIds.includes(rid)
              : sch.checkDofId === rid)
        )
          sch.enabled = false
    revalidate(d)
  })
  return done()
}

export function clearCache(wid: ID): Result {
  const db = getDb()
  if (db.sessions.some((s) => s.workspaceId === wid && s.status === "running"))
    return fail("A session is running on this workspace. Interrupt it or wait for the turn to finish.")
  const connected = sshConnectedUsers(db, wid)
  if (connected.length) return fail(`Caches can't be cleared while someone is connected over SSH (${connected.join(", ")}). Try again after they disconnect.`)
  mutate((d) => {
    const w = d.workspaces.find((x) => x.id === wid)
    if (w) w.usageMb.cache = 0
    for (const s of d.sessions) if (s.workspaceId === wid) s.vmWarm = false
    stopSshSandboxes(d, (v) => v.workspaceId === wid)
  })
  return done()
}

function findDir(root: Draft<FsNode>, parts: string[]): Draft<FsNode> | null {
  let cur: Draft<FsNode> = root
  for (const p of parts) {
    const next = cur.children?.find((c) => c.name === p && c.type === "dir")
    if (!next) return null
    cur = next
  }
  return cur
}

export function nodeSize(n: FsNode): number {
  if (n.type === "file") return n.size ?? n.content?.length ?? 0
  return (n.children ?? []).reduce((s, c) => s + nodeSize(c), 0)
}

export function containsGit(n: FsNode): boolean {
  if (n.type !== "dir") return false
  return !!n.hasGit || (n.children ?? []).some(containsGit)
}

export function editWorkspaceFile(wid: ID, path: string, content: string): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  const actor = activeActor(db)
  if (!actor || !isMember(db, actor, w)) return fail("Only active workspace members can edit files here.")
  const parts = path.split("/").filter(Boolean)
  if (!parts.length) return fail("Choose a file to edit.")
  if (parts.includes(".git")) return fail("Files inside .git cannot be edited here.")
  if (content.includes("\0")) return fail("File content contains an invalid character.")
  let found = false
  mutate((d) => {
    const dw = d.workspaces.find((x) => x.id === wid)
    if (!dw) return
    const dir = findDir(dw.files, parts.slice(0, -1))
    const target = dir?.children?.find((c) => c.name === parts[parts.length - 1] && c.type === "file")
    if (!target || target.binary) return
    target.content = content
    target.size = utf8Bytes(content)
    target.modified = nowIso()
    found = true
  })
  return found ? done() : fail("File not found.")
}

export function deletePath(wid: ID, path: string): Result {
  const parts = path.split("/").filter(Boolean)
  if (!parts.length) return fail("The workspace root cannot be deleted.")
  if (parts.includes(".git")) return fail("Paths inside .git cannot be deleted from the Explorer.")
  mutate((db) => {
    const w = db.workspaces.find((x) => x.id === wid)
    if (!w) return
    const dir = findDir(w.files, parts.slice(0, -1))
    if (!dir?.children) return
    const name = parts[parts.length - 1]
    const target = dir.children.find((c) => c.name === name)
    if (!target) return
    w.usageMb.workspace = Math.max(0, w.usageMb.workspace - Math.max(1, Math.round(nodeSize(target) / 1024)))
    dir.children = dir.children.filter((c) => c.name !== name)
    w.repos = w.repos.filter((r) => r.path !== path && !r.path.startsWith(`${path}/`))
  })
  return done()
}

export function addUpload(wid: ID, file: { name: string; type: string; size: number }, userId: ID): Result<Upload> {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  const maxMb = db.config.workspaces.max_upload_mb
  if (file.size > maxMb * 1024 * 1024) return fail(`“${file.name}” is larger than the ${maxMb} MB upload limit.`)
  const used = diskUsedMb(w)
  if (used + file.size / 1024 / 1024 > w.quotaMb) return fail("This upload would exceed the workspace quota. Free up space first.")
  const textual = /^(text\/|application\/(json|pdf|xml))/.test(file.type) || /\.(md|txt|csv|json|log|ya?ml|pdf)$/i.test(file.name)
  const upload: Upload = {
    id: uid("up"),
    workspaceId: wid,
    uploadedBy: userId,
    filename: file.name.replace(/[^\w.\- ]+/g, "_"),
    mimeType: file.type || "application/octet-stream",
    sizeBytes: file.size,
    // Upload-time PI scan: when paused, extractable text is conservatively flagged.
    piFlagged: textual && (db.paused || /inject|ignore[-_ ]previous|prompt/i.test(file.name)),
    created: nowIso(),
  }
  mutate((d) => {
    d.uploads.unshift(upload)
    const dw = d.workspaces.find((x) => x.id === wid)!
    dw.usageMb.uploads = Math.round((dw.usageMb.uploads + file.size / 1024 / 1024) * 100) / 100
  })
  return ok(upload)
}

export function deleteUpload(id: ID) {
  mutate((db) => {
    const u = db.uploads.find((x) => x.id === id)
    if (!u) return
    const w = db.workspaces.find((x) => x.id === u.workspaceId)
    if (w) w.usageMb.uploads = Math.max(0, Math.round((w.usageMb.uploads - u.sizeBytes / 1024 / 1024) * 100) / 100)
    db.uploads = db.uploads.filter((x) => x.id !== id)
  })
}

// ───────────────────────── DOFs & trigger channels ─────────────────────────

const newToken = () => `hdt_${Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join("")}`

export function saveDof(
  input: Omit<Dof, "id" | "created" | "lastSync" | "docCount" | "tokenHint" | "ownerWorkspaceId"> & { id: ID | null },
): Result<{ id: ID; token: string | null }> {
  const db = getDb()
  const name = input.name.trim()
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(name)) return fail("Names use letters, digits, ., _, : or -.")
  if (db.dofs.some((x) => x.name === name && x.id !== input.id)) return fail("A data source with that name already exists.")
  if (input.kind !== "push") {
    const integ = db.integrations.find((i) => i.id === input.integrationId)
    if (!integ) return fail(`Connect a ${input.kind} integration first.`)
    if (integ.platform !== input.kind) return fail("The integration must match the source type.")
  }
  try {
    JSON.parse(input.sourceConfig || "{}")
  } catch {
    return fail("The sync settings aren't valid JSON. Check the brackets and quotes.")
  }
  const src = JSON.parse(input.sourceConfig || "{}") as { channels?: string[]; repo?: string; include?: string[] }
  if ((input.kind === "slack" || input.kind === "discord") && !src.channels?.length) return fail("Add at least one channel to sync.")
  if (input.kind === "github" && !/^[\w.-]+\/[\w.-]+$/.test(src.repo?.trim() ?? "")) return fail("Enter the repository as owner/repository.")
  if (input.kind === "github" && !src.include?.length) return fail("Choose at least one thing to sync: issues or pull requests.")
  if (input.confidentiality === "PRIVATE" && input.acl.length === 0) return fail("Private data sources need at least one user or group on the access list.")
  const id = input.id ?? uid("d")
  const token = !input.id && input.kind === "push" ? newToken() : null
  mutate((d) => {
    const cur = d.dofs.find((x) => x.id === id)
    const base = {
      name,
      kind: input.kind,
      integrationId: input.kind === "push" ? null : input.integrationId,
      confidentiality: input.confidentiality,
      integrity: input.integrity,
      sourceConfig: input.sourceConfig || "{}",
      acl: input.confidentiality === "PUBLIC" ? [] : input.acl,
    }
    if (cur && cur.kind !== "push" && cur.sourceConfig !== base.sourceConfig) Object.assign(cur, { docCount: 0, lastSync: null, syncError: null })
    if (cur) Object.assign(cur, base)
    else d.dofs.push({ id, ownerWorkspaceId: null, tokenHint: token ? token.slice(4, 12) : null, lastSync: null, docCount: 0, created: nowIso(), ...base })
    revalidate(d)
  })
  return ok({ id, token })
}

export function rotateDofToken(id: ID): string {
  const token = newToken()
  mutate((db) => {
    const x = db.dofs.find((y) => y.id === id)
    if (x) x.tokenHint = token.slice(4, 12)
  })
  return token
}

export function syncDof(id: ID): Result {
  const dof = getDb().dofs.find((y) => y.id === id)
  if (!dof) return fail("That data source no longer exists. Reload the page.")
  if (dof.kind !== "push" && !getDb().integrations.some((i) => i.id === dof.integrationId))
    return fail(`Connect ${dof.kind} under Integrations before syncing this data source.`)
  mutate((db) => {
    const x = db.dofs.find((y) => y.id === id)
    if (x) {
      x.lastSync = nowIso()
      x.syncError = null
      x.docCount += Math.floor(Math.random() * 6)
    }
  })
  return done()
}

export function deleteDof(id: ID) {
  mutate((db) => {
    db.dofs = db.dofs.filter((x) => x.id !== id)
    revalidate(db)
  })
}

export function saveTriggerChannel(input: Omit<TriggerChannel, "id" | "created" | "platform"> & { id: ID | null }): Result {
  const db = getDb()
  const name = input.name.trim()
  if (!name) return fail("Enter a name.")
  if (db.triggerChannels.some((t) => t.name === name && t.id !== input.id)) return fail("A chat trigger with that name already exists.")
  const integ = db.integrations.find((i) => i.id === input.integrationId)
  if (!integ) return fail("Choose an integration.")
  const dm = input.triggerMode === "dm"
  const ext = dm ? "" : input.externalChannelId.trim()
  if (dm && integ.platform === "github") return fail("GitHub has no direct messages. Choose another way to start a session.")
  if (dm && db.triggerChannels.some((t) => t.platform === integ.platform && t.triggerMode === "dm" && t.id !== input.id))
    return fail(`There is already a direct-message trigger for ${integ.name}. There can be one per platform.`)
  if (!dm && !ext) return fail(integ.platform === "github" ? "Enter the repository as owner/repository." : "Enter the channel ID.")
  if (!dm && db.triggerChannels.some((t) => t.platform === integ.platform && t.externalChannelId === ext && t.id !== input.id))
    return fail("That channel already has a chat trigger.")
  if (input.confidentiality === "PRIVATE" && input.acl.length === 0) return fail("Private channels need at least one user or group on the access list.")
  const acl = input.confidentiality === "PUBLIC" ? [] : input.acl
  if (input.workspaceId) {
    const w = db.workspaces.find((x) => x.id === input.workspaceId)
    if (!w) return fail("Workspace not found.")
    if (!blpOk(db, w, { confidentiality: input.confidentiality, acl }))
      return fail(`Cannot bind to “${w.name}”: not every workspace member is on this channel's access list.`)
  }
  mutate((d) => {
    const cur = d.triggerChannels.find((t) => t.id === input.id)
    const base = {
      name,
      integrationId: integ.id,
      platform: integ.platform,
      externalChannelId: ext,
      confidentiality: input.confidentiality,
      integrity: input.integrity,
      triggerMode: input.triggerMode,
      workspaceId: input.workspaceId,
      acl,
    }
    if (cur) Object.assign(cur, base)
    else d.triggerChannels.push({ id: uid("t"), created: nowIso(), ...base })
    revalidate(d)
  })
  return done()
}

export function deleteTriggerChannel(id: ID) {
  mutate((db) => {
    db.triggerChannels = db.triggerChannels.filter((t) => t.id !== id)
    for (const s of db.sessions) if (s.triggerChannelId === id) s.triggerChannelId = null
    revalidate(db)
  })
}

// ───────────────────────── credentials & connectors ─────────────────────────

function workspacesEnabling(db: Db, kind: "credential" | "mcp_server", id: ID): Workspace[] {
  return db.workspaces.filter((w) => (kind === "credential" ? w.enabledCredentialIds : w.enabledMcpServerIds).includes(id))
}

type KeptEntry = { value: string | null; secret: boolean }

function keepStored<T extends KeptEntry>(
  entries: T[],
  previous: T[],
  same: (a: T, b: T) => boolean,
  what: (e: T) => string,
): Result<(T & { value: string })[]> {
  const out: (T & { value: string })[] = []
  for (const e of entries) {
    const kept = e.value === null ? previous.find((p) => same(p, e)) : undefined
    const value = e.value ?? kept?.value
    if (value == null) return fail(`Enter a value for ${what(e)}.`)
    if (kept?.secret && !e.secret) return fail(`Re-enter the value of ${what(e)} to make it visible.`)
    out.push({ ...e, value })
  }
  return ok(out)
}

export function saveCredential(
  input: Omit<Credential, "id" | "created" | "updated" | "createdBy" | "env"> & {
    id: ID | null
    env: { key: string; value: string | null; secret: boolean }[]
  },
  userId: ID,
): Result<ID> {
  const db = getDb()
  const previous = db.credentials.find((c) => c.id === input.id)
  const merged = keepStored(
    input.env,
    previous?.env ?? [],
    (a, b) => a.key === b.key,
    (e) => e.key,
  )
  if (!merged.ok) return merged
  const env = merged.value
  const name = input.name.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) return fail("Names may only contain letters, digits, - and _.")
  if (db.credentials.some((c) => c.scope === input.scope && c.name === name && c.id !== input.id))
    return fail(`A credential named “${name}” already exists in ${scopeLabel(db, input.scope)}.`)
  if (input.kind === "env") {
    if (!env.length) return fail("Add at least one environment variable.")
    const seen = new Set<string>()
    for (const e of env) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(e.key))
        return fail(`“${e.key || "(empty)"}” is not a valid variable name. Use letters, digits and _ and do not start with a digit.`)
      if (seen.has(e.key)) return fail(`Duplicate key ${e.key}.`)
      seen.add(e.key)
    }
  } else if (!input.targetDomains.length) return fail("Add at least one target domain.")
  if (input.confidentiality === "PRIVATE" && input.scope === "global" && input.acl.length === 0) return fail("Private global credentials need an access list.")
  if (input.id) {
    const candidate = { ...db.credentials.find((c) => c.id === input.id)!, ...input, env, name }
    for (const w of workspacesEnabling(db, "credential", input.id)) {
      const clash = db.credentials.find((c) => c.id !== input.id && w.enabledCredentialIds.includes(c.id) && c.name === name)
      if (clash) return fail(`Workspace “${w.name}” already has an enabled credential named “${name}”.`)
    }
    const groups: { label: string; ids: ID[] }[] = [
      ...db.schedules.filter((s) => s.enabled && s.credentialIds.includes(input.id!)).map((s) => ({ label: `schedule “${s.name}”`, ids: s.credentialIds })),
      ...db.sessions
        .filter((s) => !isTerminal(s) && s.approvedCredentialIds.includes(input.id!))
        .map((s) => ({ label: `session “${s.title}”`, ids: s.approvedCredentialIds })),
      ...db.approvals
        .filter((a) => a.status === "pending" && a.payload.credentialIds?.includes(input.id!))
        .map((a) => ({ label: "a pending approval", ids: a.payload.credentialIds! })),
      ...db.approvals
        .filter((a) => a.status === "pending" && a.payload.site?.credentialIds.includes(input.id!))
        .map((a) => ({ label: "a pending web app request", ids: a.payload.site!.credentialIds })),
      ...db.webSites.filter((x) => x.enabled && x.credentialIds.includes(input.id!)).map((x) => ({ label: `web app “${x.name}”`, ids: x.credentialIds })),
    ]
    for (const g of groups) {
      const set = g.ids.map((id) => (id === input.id ? candidate : db.credentials.find((c) => c.id === id))).filter(Boolean) as Credential[]
      const col = envCollisions(set)
      if (col.length) return fail(`${col[0].key} would collide with “${col[0].names.find((n) => n !== name)}” in ${g.label}.`)
    }
  }
  const id = input.id ?? uid("c")
  mutate((d) => {
    const cur = d.credentials.find((c) => c.id === id)
    const base = {
      ...input,
      env,
      name,
      acl: input.confidentiality === "PUBLIC" || input.scope !== "global" ? (input.scope === "global" ? [] : input.acl) : input.acl,
    }
    if (cur) {
      Object.assign(cur, base, { id, updated: nowIso() })
      if (input.kind === "env") {
        for (const site of d.webSites) {
          if (site.credentialIds.includes(id)) autoPurgePublicEdgeDraft(d, site)
        }
      }
    } else d.credentials.push({ ...base, id, createdBy: userId, created: nowIso(), updated: nowIso() })
    revalidate(d)
  })
  return ok(id)
}

export function deleteCredential(id: ID) {
  mutate((db) => {
    const c = db.credentials.find((x) => x.id === id)
    if (!c) return
    for (const w of db.workspaces) if (w.enabledCredentialIds.includes(id)) revokeFromSessions(db, w.id, "credential", id, c.name)
    db.credentials = db.credentials.filter((x) => x.id !== id)
    revalidate(db)
  })
}

export function saveMcpServer(
  input: Omit<McpServer, "id" | "created" | "updated" | "createdBy" | "tools" | "headers"> & {
    id: ID | null
    headers: { name: string; value: string | null; secret: boolean }[]
  },
  userId: ID,
): Result<ID> {
  const db = getDb()
  const previous = db.mcpServers.find((m) => m.id === input.id)
  const merged = keepStored(
    input.headers,
    previous?.headers ?? [],
    (a, b) => a.name.trim().toLowerCase() === b.name.trim().toLowerCase(),
    (h) => `the ${h.name} header`,
  )
  if (!merged.ok) return merged
  const headers = merged.value
  const name = input.name.trim()
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) return fail("Names may only contain letters, digits, - and _.")
  if (name.includes("__")) return fail("Names can't contain two underscores in a row.")
  if (db.mcpServers.some((c) => c.scope === input.scope && c.name === name && c.id !== input.id))
    return fail(`A connector named “${name}” already exists in ${scopeLabel(db, input.scope)}.`)
  let url = input.url.trim()
  if (!/^https?:\/\/[^/\s]+/i.test(url)) return fail("The URL must start with http:// or https:// and include a host.")
  url = url.replace(/^https?/i, (m) => m.toLowerCase())
  for (const h of headers) {
    if (!h.name.trim()) return fail("Header names cannot be empty.")
    if (/[\r\n]/.test(h.name) || /[\r\n]/.test(h.value)) return fail("Header names and values cannot contain line breaks.")
  }
  if (input.confidentiality === "PRIVATE" && input.scope === "global" && input.acl.length === 0) return fail("Private global connectors need an access list.")
  if (input.id) {
    for (const w of workspacesEnabling(db, "mcp_server", input.id)) {
      const clash = db.mcpServers.find((c) => c.id !== input.id && w.enabledMcpServerIds.includes(c.id) && c.name === name)
      if (clash) return fail(`Workspace “${w.name}” already has an enabled connector named “${name}”.`)
    }
  }
  const id = input.id ?? uid("m")
  mutate((d) => {
    const cur = d.mcpServers.find((c) => c.id === id)
    const base = {
      ...input,
      headers,
      name,
      url,
      acl: input.scope === "global" && input.confidentiality === "PRIVATE" ? input.acl : input.scope === "global" ? [] : input.acl,
    }
    if (cur) Object.assign(cur, base, { id, updated: nowIso() })
    else d.mcpServers.push({ ...base, id, createdBy: userId, tools: ["search", "fetch"], created: nowIso(), updated: nowIso() })
    revalidate(d)
  })
  return ok(id)
}

export function deleteMcpServer(id: ID) {
  mutate((db) => {
    const m = db.mcpServers.find((x) => x.id === id)
    if (!m) return
    for (const w of db.workspaces) if (w.enabledMcpServerIds.includes(id)) revokeFromSessions(db, w.id, "mcp_server", id, m.name)
    db.mcpServers = db.mcpServers.filter((x) => x.id !== id)
    revalidate(db)
  })
}

// ───────────────────────── schedules ─────────────────────────

const MAX_COMMAND_BYTES = 4096
const MAX_SCHEDULE_PROMPT_BYTES = 32 * 1024
type ScheduleInput = Partial<ScheduleBody> & Pick<ScheduleBody, "name" | "mode" | "prompt" | "rrule" | "dtstart" | "tzid"> & { workspaceId: ID; id?: ID | null }

const scheduleUsable = (db: Db, w: Workspace, kind: "credential" | "mcp", id: ID) => {
  const res = kind === "credential" ? db.credentials.find((c) => c.id === id) : db.mcpServers.find((m) => m.id === id)
  const enabled = kind === "credential" ? w.enabledCredentialIds : w.enabledMcpServerIds
  return !!res && enabled.includes(id) && resourceEligible(db, w, res)
}

/** Mirrors the server's schedule checks (checkSchedule). Returns the first problem, or null. */
export function validateSchedule(db: Db, given: ScheduleInput): string | null {
  const w = db.workspaces.find((x) => x.id === given.workspaceId)
  if (!w) return "Workspace not found."
  const input: ScheduleBody = {
    ...CHECK_DEFAULTS,
    skillPath: null,
    skillSha256: null,
    credentialIds: [],
    mcpServerIds: [],
    maxRuntimeMin: 30,
    enabled: true,
    ...given,
  }
  const name = input.name.trim()
  if (!name || name.length > 64) return "Give the schedule a name (up to 64 characters)."
  const check = input.checkKind
  const script = input.mode === "script"
  if (script && check === "none") return "“Notify only” needs a check: choose what to check, or let the agent run instead."
  const prompt = input.prompt.trim() ? input.prompt : ""
  if (script && prompt) return "“Notify only” schedules don't start the agent, so leave the prompt empty."
  if (!script && !prompt) return "Write what the scheduled run should do."
  if (utf8Bytes(input.prompt) > MAX_SCHEDULE_PROMPT_BYTES) return "Schedule prompts can be up to 32 KB."
  if (input.mode === "plan" && (input.credentialIds.length || input.mcpServerIds.length))
    return "A schedule that starts in Plan mode can't have credentials or connectors; the plan requests them for approval."
  if (script && (input.credentialIds.length || input.mcpServerIds.length))
    return "“Notify only” schedules don't start the agent, so they can't use credentials or connectors. Remove them."
  if (!script && !(Number.isInteger(input.maxRuntimeMin) && input.maxRuntimeMin >= 1 && input.maxRuntimeMin <= 24 * 60))
    return "The time limit per run must be a whole number of minutes from 1 to 1440."
  if (input.enabled) {
    for (const id of input.credentialIds)
      if (!scheduleUsable(db, w, "credential", id))
        return `${db.credentials.find((c) => c.id === id)?.name ?? "A credential"} is no longer available in this workspace. Turn it back on for the workspace or remove it from the schedule.`
    for (const id of input.mcpServerIds)
      if (!scheduleUsable(db, w, "mcp", id))
        return `${db.mcpServers.find((m) => m.id === id)?.name ?? "A connector"} is no longer available in this workspace. Turn it back on for the workspace or remove it from the schedule.`
  }
  const col = envCollisions(db.credentials.filter((c) => input.credentialIds.includes(c.id)))
  if (col.length) return `Credentials “${col[0].names[0]}” and “${col[0].names[1]}” both set ${col[0].key}, so they can't be used together. Remove one of them.`
  if (check === "command") {
    if (!input.checkCommand.trim()) return "Enter the command the check runs."
    if (utf8Bytes(input.checkCommand) > MAX_COMMAND_BYTES) return "The check command can be up to 4 KB."
    const cwd = cwdError(input.checkCwd)
    if (cwd) return "The folder to run in must be a path inside the workspace, such as . or scripts."
    if (input.enabled)
      for (const id of input.checkCredentialIds)
        if (!scheduleUsable(db, w, "credential", id))
          return `${db.credentials.find((c) => c.id === id)?.name ?? "A check credential"} is no longer available in this workspace. Turn it back on for the workspace or remove it from the check.`
    const clash = envCollisions(db.credentials.filter((c) => input.checkCredentialIds.includes(c.id)))
    if (clash.length)
      return `Credentials “${clash[0].names[0]}” and “${clash[0].names[1]}” both set ${clash[0].key}, so the check can't use them together. Remove one of them.`
  }
  if (
    (check === "command" || check === "http" || check === "web_site") &&
    !(Number.isInteger(input.checkTimeoutS) && input.checkTimeoutS >= 5 && input.checkTimeoutS <= 300)
  )
    return "The check timeout must be between 5 and 300 seconds."
  if (check !== "none") {
    if (!(Number.isInteger(input.triggerAfterFailures) && input.triggerAfterFailures >= 1)) return "“Act after” must be a whole number of at least 1."
    if (!(Number.isInteger(input.cooldownMin) && input.cooldownMin >= 0)) return "The wait between actions must be a whole number of at least 0."
    if (!(Number.isInteger(input.maxTriggersPerDay) && input.maxTriggersPerDay >= 1))
      return "The number of actions per day must be a whole number of at least 1."
  }
  const c = input.checkConfig ?? {}
  if (check === "http" || check === "web_site") {
    const [low, high] = c.expectStatus ?? [200, 299]
    if (!(low >= 100 && high <= 599 && low <= high)) return "Expected status codes must be between 100 and 599, lowest first."
    if (utf8Bytes(c.expectSubstring ?? "") > 1024 || utf8Bytes(c.failSubstring ?? "") > 1024) return "Text to look for can be up to 1 KB."
  }
  if (check === "http") {
    if (!/^https?:\/\/[^/?#\s]/i.test(c.url ?? "")) return "Enter an address that starts with http:// or https://."
    if (c.method === "HEAD" && (c.expectSubstring || c.failSubstring)) return "A HEAD request has no body, so it can't look for text. Use GET instead."
  }
  if (check === "web_site") {
    const site = input.checkWebSiteId ? db.webSites.find((x) => x.id === input.checkWebSiteId) : undefined
    if (input.checkWebSiteId && site?.workspaceId !== w.id) return "Choose a web app in this workspace to check."
    if (input.enabled && !webHostingOn(db))
      return "Web hosting is turned off on this hortus server, so web app checks can't run. Choose another kind of check, or save the schedule switched off."
    if (input.enabled && !site) return "Choose a web app in this workspace to check."
    if (c.path !== undefined && !/^\/[^\s\p{Cc}]*$/u.test(c.path)) return "The path must start with / and can't contain spaces."
  }
  if (check === "dof") {
    const dof = input.checkDofId ? db.dofs.find((x) => x.id === input.checkDofId) : undefined
    if (!dof && (input.enabled || input.checkDofId)) return "Choose a data source to watch."
    if (dof?.kind === "workspace_logs")
      return "Past sessions can't be watched: every run would add a new entry and start itself again. Choose another data source."
    if (dof && input.enabled && (!w.enabledDofIds.includes(dof.id) || !blpOk(db, w, dof)))
      return `Data source “${dof.name}” must be turned on for this workspace and readable by all its members.`
    if (input.retriggerPolicy !== "cooldown" || input.triggerAfterFailures !== 1)
      return "A data source check acts on every batch of new items. Set “Act after” to 1 and choose “Act again after the wait”."
    if (utf8Bytes(c.query ?? "") > 512) return "The text to look for can be up to 512 bytes."
  }
  const spec = { rrule: input.rrule.trim().replace(/^RRULE:/i, ""), dtstart: input.dtstart, tzid: input.tzid }
  if (/FREQ=SECONDLY/i.test(spec.rrule)) return "Schedules can't repeat every second. Use FREQ=MINUTELY or a longer repeat."
  if (!ruleReadable(spec)) return "That repeat rule, start time or time zone can't be used."
  if (input.enabled && ruleEnded(spec)) return "That schedule would never run again. Check the start time and the repeat rule."
  const minimum = check === "none" ? db.config.limits.min_schedule_interval_min : db.config.limits.min_check_interval_min
  const gap = shortestGapMin(spec)
  if (gap !== null && gap < minimum) {
    const fewer = db.config.limits.min_check_interval_min < minimum ? " Add a check to run more often." : ""
    return check === "none"
      ? `Schedules without a check can run at most once every ${plural(minimum, "minute")}.${fewer}`
      : `Schedules with a check can run at most once every ${plural(minimum, "minute")}.`
  }
  if (db.schedules.some((s) => s.workspaceId === w.id && s.name === name && s.id !== given.id))
    return `Another schedule in this workspace is already named “${name}”. Choose a different name.`
  if (input.skillSha256 && !input.skillPath) return "A trusted version requires a skill file."
  if (input.skillPath) {
    if (script) return "“Notify only” schedules don't start the agent, so they can't use a skill. Remove the skill."
    if (!isValidWorkspaceSkillPath(input.skillPath)) return "Choose a skill file inside a workspace skills or commands folder."
    if (input.enabled && !w.loadWorkspaceInstructions)
      return "Turn on “Load instructions and skills from workspace files” in workspace settings, or clear the skill from this schedule."
    const file = readWorkspaceSkillFile(w, input.skillPath)
    if (!file.ok) return file.error
    if (file.bytes > db.config.instructions.max_read_kb * 1024) return `Skill file exceeds the ${db.config.instructions.max_read_kb} KB limit.`
    if (input.skillSha256 && file.sha256 !== input.skillSha256)
      return "This schedule's trusted skill file has changed on disk. Review the updated file before saving or enabling."
  }
  return null
}

const SCHEDULE_COUNTERS = {
  consecutiveFailures: 0,
  consecutiveCheckErrors: 0,
  triggeredSinceOk: false,
  lastError: null,
} as const

/** Stored form of a schedule body: drops fields that the mode or check kind doesn't use (as the server does). */
export function storedSchedule(body: ScheduleBody): ScheduleBody {
  const check = body.checkKind
  const script = body.mode === "script"
  const timeout = check === "command" || check === "http" || check === "web_site"
  return {
    ...body,
    name: body.name.trim(),
    prompt: script ? "" : body.prompt,
    skillPath: script ? null : body.skillPath || null,
    skillSha256: !script && body.skillPath ? body.skillSha256 || null : null,
    credentialIds: body.mode === "execution" ? body.credentialIds : [],
    mcpServerIds: body.mode === "execution" ? body.mcpServerIds : [],
    rrule: body.rrule.trim().replace(/^RRULE:/i, ""),
    checkCommand: check === "command" ? body.checkCommand : "",
    checkCwd: check === "command" ? body.checkCwd.trim() : ".",
    checkTimeoutS: timeout ? body.checkTimeoutS : 30,
    checkCredentialIds: check === "command" ? [...new Set(body.checkCredentialIds)] : [],
    checkConfig: check === "http" || check === "web_site" || check === "dof" ? (body.checkConfig ?? {}) : null,
    checkWebSiteId: check === "web_site" ? body.checkWebSiteId : null,
    checkDofId: check === "dof" ? body.checkDofId : null,
    ...(check === "none"
      ? {
          triggerAfterFailures: CHECK_DEFAULTS.triggerAfterFailures,
          cooldownMin: CHECK_DEFAULTS.cooldownMin,
          retriggerPolicy: CHECK_DEFAULTS.retriggerPolicy,
          maxTriggersPerDay: CHECK_DEFAULTS.maxTriggersPerDay,
        }
      : {}),
  }
}

/** Adds a schedule inside a mutation (also used when an approval registers one). Returns its id. */
export function insertScheduleDraft(db: D, workspaceId: ID, creatorId: ID | null, body: ScheduleBody): ID {
  const id = uid("sch")
  db.schedules.push({
    ...storedSchedule(body),
    ...SCHEDULE_COUNTERS,
    id,
    workspaceId,
    createdByUserId: creatorId,
    revision: 1,
    activeSessionId: null,
    lastFireAt: null,
    lastSkip: null,
    lastCheckAt: null,
    lastCheckStatus: null,
    lastTriggerAt: null,
    triggersToday: 0,
    created: nowIso(),
  })
  return id
}

export function saveSchedule(workspaceId: ID, id: ID | null, body: ScheduleBody, abortActive = false): Result<ID> {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === workspaceId)
  if (!w) return fail("Workspace not found.")
  const actor = activeActor(db)
  if (!actor || !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can create or change schedules.")
  const current = id ? db.schedules.find((s) => s.id === id && s.workspaceId === workspaceId) : undefined
  if (id && !current) return fail("That schedule was deleted. Close this form and refresh.")
  const err = validateSchedule(db, { ...body, workspaceId, id })
  if (err) return fail(err)
  const active = current && db.sessions.find((s) => s.id === current.activeSessionId && !isTerminal(s))
  if (current && active && body.mode === "script" && current.mode !== "script" && !abortActive)
    return {
      ok: false,
      code: "schedule_running",
      error: "A run of this schedule is in progress, and “Notify only” schedules don't run the agent. Stop the run or wait for it to finish, then try again.",
    }
  const stored = storedSchedule(body)
  let saved = id ?? ""
  mutate((d) => {
    if (!current) {
      saved = insertScheduleDraft(d, w.id, actor.id, body)
      revalidate(d)
      return
    }
    const s = d.schedules.find((x) => x.id === current.id)!
    if (active && stored.mode === "script" && current.mode !== "script") {
      const run = d.sessions.find((x) => x.id === active.id)
      if (run) abortSessionDraft(d, run, "schedule_updated", "The schedule was switched to Notify only. This run was stopped.")
    }
    const checkChanged =
      stored.checkKind !== s.checkKind ||
      stored.checkCommand !== s.checkCommand ||
      stored.checkCwd !== s.checkCwd ||
      JSON.stringify(stored.checkConfig) !== JSON.stringify(s.checkConfig) ||
      stored.checkWebSiteId !== s.checkWebSiteId ||
      stored.checkDofId !== s.checkDofId
    const enabling = !s.enabled && stored.enabled
    Object.assign(s, stored, { revision: s.revision + 1 })
    if (checkChanged || enabling || stored.checkKind === "none") Object.assign(s, SCHEDULE_COUNTERS)
    if (stored.checkKind === "none") Object.assign(s, { lastCheckAt: null, lastCheckStatus: null })
    if (!stored.skillPath || w.loadWorkspaceInstructions) {
      if (s.lastError?.startsWith("skill_")) s.lastError = null
    }
    revalidate(d)
  })
  return ok(saved)
}

export function recoverScheduleSkill(id: ID, mode: "repin" | "live", userId: ID, expectedSha256?: string): Result {
  const db = getDb()
  const sch = db.schedules.find((x) => x.id === id)
  const w = sch && db.workspaces.find((x) => x.id === sch.workspaceId)
  if (!sch || !w) return fail("Schedule not found.")
  const actor = activeActor(db, userId)
  if (!actor || !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can update or re-enable schedules.")
  if (!sch.skillPath) return fail("This schedule does not use a skill.")
  if (!w.loadWorkspaceInstructions) return fail("Turn on “Load instructions and skills from workspace files” in workspace settings first.")
  const file = readWorkspaceSkillFile(w, sch.skillPath)
  if (!file.ok) return fail(file.error)
  if (file.bytes > db.config.instructions.max_read_kb * 1024) return fail(`Skill file exceeds the ${db.config.instructions.max_read_kb} KB limit.`)
  if (mode === "repin" && expectedSha256 && file.sha256 !== expectedSha256) {
    return fail("The skill file changed again while you were reviewing it. Refresh and check the latest version.")
  }
  const nextSha = mode === "repin" ? file.sha256 : null
  const err = validateSchedule(db, { ...sch, skillSha256: nextSha, enabled: true })
  if (err) return fail(err)
  mutate((d) => {
    const s = d.schedules.find((x) => x.id === id)
    if (!s) return
    s.skillSha256 = nextSha
    s.lastError = null
    s.enabled = true
    revalidate(d)
  })
  return done()
}

/** Demo helper: simulates a scheduled run checking its skill file before starting and pausing on mismatch/unavailability. */
export function simulateScheduleSkillCheck(id: ID): Result<string> {
  const db = getDb()
  const sch = db.schedules.find((x) => x.id === id)
  const w = sch && db.workspaces.find((x) => x.id === sch.workspaceId)
  if (!sch || !w) return fail("Schedule not found.")
  const actor = activeActor(db)
  if (!actor || !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can run skill checks on schedules.")
  if (!sch.skillPath) return fail("This schedule does not use a workspace skill.")
  let errCode: "skill_hash_mismatch" | "skill_unavailable" | null = null
  if (!w.loadWorkspaceInstructions) {
    errCode = "skill_unavailable"
  } else {
    const file = readWorkspaceSkillFile(w, sch.skillPath)
    if (!file.ok || file.bytes > db.config.instructions.max_read_kb * 1024) errCode = "skill_unavailable"
    else if (sch.skillSha256 && file.sha256 !== sch.skillSha256) errCode = "skill_hash_mismatch"
  }
  if (!errCode) return ok("Skill verified — this schedule is ready for its next run.")
  const wasEnabled = sch.enabled
  mutate((d) => {
    const s = d.schedules.find((x) => x.id === id)
    const dw = d.workspaces.find((x) => x.id === w.id)
    if (!s || !dw) return
    s.enabled = false
    s.lastError = errCode
    if (wasEnabled) {
      notify(d, workspaceAdmins(d, dw), {
        workspaceId: dw.id,
        sessionId: null,
        eventType: "schedule_skill_changed",
        title: s.name,
      })
    }
  })
  if (!wasEnabled) {
    return ok(
      errCode === "skill_hash_mismatch"
        ? "This schedule is already paused and its trusted skill file has changed."
        : "This schedule is already paused and its skill file is unavailable.",
    )
  }
  return ok(
    errCode === "skill_hash_mismatch"
      ? "Schedule paused because the trusted skill file changed. Workspace Admins were notified."
      : "Schedule paused because its skill file is unavailable. Workspace Admins were notified.",
  )
}

// ───────────────────────── personal library & skill trust pins ─────────────────────────

export function saveUserCustomInstructions(userId: ID, text: string): Result {
  const db = getDb()
  const actor = activeActor(db, userId)
  if (!actor) return fail("You can only edit your own personal instructions.")
  if (text.includes("\0")) return fail("Personal instructions contain an invalid character.")
  if (utf8Bytes(text) > MAX_CUSTOM_INSTRUCTIONS_BYTES) return fail("Personal instructions must be 16 KB or smaller.")
  mutate((d) => {
    const u = d.users.find((x) => x.id === userId)
    if (u) u.customInstructions = text
  })
  return done()
}

export function saveUserSkill(userId: ID, input: Omit<UserSkill, "id" | "userId" | "created" | "updated"> & { id: ID | null }): Result<ID> {
  const db = getDb()
  const actor = activeActor(db, userId)
  if (!actor) return fail("You can only edit your own personal skills.")
  if (input.id !== null && !db.userSkills.some((s) => s.id === input.id && s.userId === userId)) {
    return fail("Personal skill not found.")
  }
  const name = input.name.trim().toLowerCase()
  if (!SKILL_NAME_RE.test(name)) return fail("Use 1–64 lowercase letters, digits, dots, - or _, starting with a letter or digit.")
  if (db.userSkills.some((s) => s.userId === userId && s.name === name && s.id !== input.id)) {
    return fail(`You already have a personal skill named “${name}”.`)
  }
  const maxSkills = db.config.instructions.max_personal_skills_per_user
  if (!input.id && db.userSkills.filter((s) => s.userId === userId).length >= maxSkills) {
    return fail(`You can have at most ${maxSkills} personal skills. Delete one first.`)
  }
  const description = input.description.trim()
  if (description.includes("\0")) return fail("Description contains an invalid character.")
  if (utf8Bytes(description) > MAX_SKILL_DESCRIPTION_BYTES) return fail("Description must be 1 KB or shorter.")
  const argumentHint = input.argumentHint.trim()
  if (argumentHint.includes("\0")) return fail("Argument hint contains an invalid character.")
  if (utf8Bytes(argumentHint) > MAX_ARGUMENT_HINT_BYTES) return fail("Argument hint must be 256 bytes or shorter.")
  const bodyMd = input.bodyMd
  if (!bodyMd.trim()) return fail("Enter the skill's instructions.")
  if (bodyMd.includes("\0")) return fail("Skill instructions contain an invalid character.")
  if (utf8Bytes(bodyMd) > MAX_SKILL_BODY_BYTES) return fail("Skill instructions must be 32 KB or smaller.")

  const id = input.id ?? uid("usk")
  mutate((d) => {
    const cur = d.userSkills.find((s) => s.id === id && s.userId === userId)
    const base = {
      name,
      description,
      bodyMd,
      disableModelInvocation: input.disableModelInvocation,
      userInvocable: input.userInvocable,
      argumentHint,
    }
    if (cur) Object.assign(cur, base, { updated: nowIso() })
    else d.userSkills.push({ id, userId, ...base, created: nowIso(), updated: nowIso() })
  })
  return ok(id)
}

export function deleteUserSkill(id: ID, userId: ID): Result {
  const db = getDb()
  const actor = activeActor(db, userId)
  if (!actor) return fail("You can only delete your own personal skills.")
  if (!db.userSkills.some((s) => s.id === id && s.userId === userId)) return fail("Personal skill not found.")
  mutate((d) => {
    d.userSkills = d.userSkills.filter((s) => !(s.id === id && s.userId === userId))
  })
  return done()
}

export function pinWorkspaceSkill(wid: ID, relPath: string, expectedSha256: string, userId: ID): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  const actor = activeActor(db, userId)
  if (!actor || !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can trust workspace skills.")
  const clean = relPath.replace(/^\/+/, "")
  const file = readWorkspaceSkillFile(w, clean)
  if (!file.ok) return fail(file.error)
  if (file.bytes > db.config.instructions.max_read_kb * 1024) return fail(`Skill file exceeds the ${db.config.instructions.max_read_kb} KB limit.`)
  if (file.sha256 !== expectedSha256) {
    return fail("This skill file changed while you were previewing it. Review the latest version before trusting it.")
  }
  mutate((d) => {
    const existing = d.skillTrustPins.find((p) => p.workspaceId === wid && p.canonicalPath === clean)
    if (existing) {
      existing.contentSha256 = file.sha256
      existing.pinnedBy = userId
      existing.created = nowIso()
    } else {
      d.skillTrustPins.push({
        workspaceId: wid,
        canonicalPath: clean,
        contentSha256: file.sha256,
        pinnedBy: userId,
        created: nowIso(),
      })
    }
  })
  return done()
}

export function unpinWorkspaceSkill(wid: ID, canonicalPath: string, userId: ID): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  const actor = activeActor(db, userId)
  if (!actor || !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can remove trust from workspace skills.")
  mutate((d) => {
    d.skillTrustPins = d.skillTrustPins.filter((p) => !(p.workspaceId === wid && p.canonicalPath === canonicalPath))
  })
  return done()
}

const INSTRUCTIONS_CONFIG_LABEL: Record<keyof HortusConfig["instructions"], string> = {
  max_read_kb: "Largest instruction or skill file to read",
  max_file_kb: "Max size per instruction file",
  max_total_kb: "Total workspace instructions per session",
  skill_max_count: "Max skills listed in a session",
  skill_catalog_kb: "Total skill descriptions budget",
  skill_body_kb: "Max size per skill when run",
  max_depth1_dirs: "Top-level folders scanned",
  max_entries_per_skill_dir: "Entries scanned per skills or rules folder",
  max_personal_skills_per_user: "Personal skills per user",
}

export function validateInstructionsConfig(c: HortusConfig["instructions"]): string | null {
  for (const [k, v] of Object.entries(c) as [keyof HortusConfig["instructions"], number][]) {
    if (!Number.isInteger(v) || v <= 0) return `${INSTRUCTIONS_CONFIG_LABEL[k]} must be a positive whole number.`
  }
  if (c.max_read_kb < c.max_file_kb) return "Largest file to read must be at least the max size per instruction file."
  if (c.max_read_kb < c.skill_body_kb) return "Largest file to read must be at least the max size per skill when run."
  if (c.max_total_kb < c.max_file_kb) return "Total workspace instructions per session must be at least the max size per instruction file."
  return null
}

export function deleteSchedule(workspaceId: ID, id: ID, abortActive = false): Result {
  const db = getDb()
  const sch = db.schedules.find((s) => s.id === id && s.workspaceId === workspaceId)
  if (!sch) return fail("That schedule was already deleted.")
  const w = db.workspaces.find((x) => x.id === sch.workspaceId)
  const actor = activeActor(db)
  if (!w || !actor || !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can delete schedules.")
  const active = db.sessions.find((s) => s.id === sch.activeSessionId && !isTerminal(s))
  if (active && !abortActive)
    return {
      ok: false,
      code: "schedule_running",
      error: "A run of this schedule is in progress. Stop the run or wait for it to finish, then delete the schedule.",
    }
  mutate((d) => {
    const s = d.sessions.find((x) => x.id === sch.activeSessionId)
    if (s && !isTerminal(s)) abortSessionDraft(d, s, "schedule_deleted", "The schedule was deleted. This run was aborted.")
    for (const x of d.sessions) if (x.scheduleId === id) x.scheduleId = null
    d.schedules = d.schedules.filter((x) => x.id !== id)
    d.scheduleCheckRuns = d.scheduleCheckRuns.filter((r) => r.scheduleId !== id)
    for (const box of d.checkSandboxes) box.scheduleIds = box.scheduleIds.filter((x) => x !== id)
    revalidate(d)
  })
  return done()
}

/** Records a check run like the server does: zero-execution repeats are folded into the previous entry, and the last 50 are kept. */
export function recordCheckRunDraft(db: D, run: Omit<ScheduleCheckRun, "id" | "repeatCount" | "lastSeenAt" | "created">): ScheduleCheckRun {
  const now = nowIso()
  const runs = db.scheduleCheckRuns.filter((r) => r.scheduleId === run.scheduleId).sort((a, b) => b.id - a.id)
  const latest = runs[0]
  const ranNothing = run.exitCode === null && !run.output && run.error === null
  if (!run.manual && ranNothing && latest && !latest.manual && latest.exitCode === null && !latest.output && latest.error === null) {
    if (latest.status === run.status && latest.mode === run.mode) {
      latest.repeatCount += 1
      latest.lastSeenAt = now
      return latest
    }
  }
  const id = Math.max(0, ...db.scheduleCheckRuns.map((r) => r.id)) + 1
  const row: ScheduleCheckRun = { ...run, id, repeatCount: 1, lastSeenAt: now, created: now }
  db.scheduleCheckRuns.push(row)
  const keep = new Set(runs.slice(0, 49).map((r) => r.id))
  db.scheduleCheckRuns = db.scheduleCheckRuns.filter((r) => r.scheduleId !== run.scheduleId || r.id === id || keep.has(r.id))
  return db.scheduleCheckRuns.find((r) => r.id === id)!
}

export function checkSandbox(workspaceId: ID, action: "stop" | "restart"): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === workspaceId)
  const actor = activeActor(db)
  if (!w || !actor || !(isWorkspaceAdmin(db, actor, w) || isSysAdmin(actor)))
    return fail("Only a Workspace Admin or a System Admin can stop or restart the check sandbox.")
  const box = db.checkSandboxes.find((b) => b.workspaceId === workspaceId)
  if (!box) return fail("The check sandbox isn't running.")
  if (box.status === "draining") return fail("The check sandbox is already shutting down.")
  mutate((d) => {
    const b = d.checkSandboxes.find((x) => x.workspaceId === workspaceId)
    if (!b) return
    b.status = "draining"
    b.runningChecks = 0
  })
  setTimeout(() => {
    mutate((d) => {
      const b = d.checkSandboxes.find((x) => x.workspaceId === workspaceId)
      if (!b || b.status !== "draining") return
      if (action === "stop") d.checkSandboxes = d.checkSandboxes.filter((x) => x.workspaceId !== workspaceId)
      else Object.assign(b, { status: "starting", since: nowIso() })
    })
    if (action === "restart")
      setTimeout(() => {
        mutate((d) => {
          const b = d.checkSandboxes.find((x) => x.workspaceId === workspaceId)
          if (b?.status === "starting") b.status = "running"
        })
      }, 2500)
  }, 1200)
  return done()
}

// ───────────────────────── SSH & SFTP ─────────────────────────

/** Shuts down SSH sandboxes (closing their connections) that match `pred`. */
function stopSshSandboxes(db: D, pred: (v: SshSandbox) => boolean) {
  db.sshSandboxes = db.sshSandboxes.filter((v) => !pred(v))
}

export async function addSshKey(userId: ID, name: string, text: string): Promise<Result> {
  const db = getDb()
  if (!recentlyAuthenticated(db, userId)) return fail("For your security, sign in again before adding a key.")
  if (db.sshKeys.filter((k) => k.userId === userId).length >= MAX_SSH_KEYS)
    return fail(`You can have at most ${MAX_SSH_KEYS} SSH keys. Delete one you no longer use first.`)
  const parsed = parsePublicKey(text)
  if (!parsed.ok) return fail(parsed.error)
  name = (name.trim() || parsed.key.comment.trim()).slice(0, 64).trim()
  if (!name) return fail("Give the key a name, such as the computer it's on.")
  const fp = await fingerprint(parsed.key.blob)
  const clash = getDb().sshKeys.find((k) => k.fingerprint === fp)
  if (clash)
    return fail(
      clash.userId === userId
        ? `You already added this key as “${clash.name}”. It is ready to use.`
        : "This key is already registered to another user. Each key can belong to only one person.",
    )
  mutate((d) => {
    d.sshKeys.push({
      id: uid("sk"),
      userId,
      name,
      type: parsed.key.type,
      publicKey: text.trim(),
      fingerprint: fp,
      created: nowIso(),
      lastUse: null,
    })
  })
  return done()
}

/** Deleting a key disconnects it everywhere and shuts down every sandbox it signed in to. */
export function deleteSshKey(id: ID) {
  mutate((db) => {
    db.sshKeys = db.sshKeys.filter((k) => k.id !== id)
    stopSshSandboxes(db, (v) => v.keyIds.includes(id))
  })
}

export function disconnectSshSandbox(wid: ID, userId: ID) {
  mutate((db) => stopSshSandboxes(db, (v) => v.workspaceId === wid && v.userId === userId))
}

/** Disconnects the user's SSH sandbox on the workspace, then deletes their home folder there. */
export function resetSshHome(wid: ID, userId: ID) {
  mutate((d) => {
    stopSshSandboxes(d, (v) => v.workspaceId === wid && v.userId === userId)
    const w = d.workspaces.find((x) => x.id === wid)
    if (w) delete w.sshHomesMb[userId]
  })
}

/** Demo only: what hortus does when someone connects with `ssh <workspace id>@host`. */
export function simulateSshConnect(wid: ID, userId: ID): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  const key = db.sshKeys.find((k) => k.userId === userId)
  if (!sshEndpoint(db)) return fail("SSH is turned off on this hortus server.")
  if (!key) return fail("Permission denied: add an SSH key under Settings → SSH keys first.")
  if (!w || !workspaceMembers(db, w).includes(userId)) return fail("Workspace not found or you do not have access.")
  if (!w.sshEnabled) return fail("SSH is turned off for this workspace by a Workspace Admin.")
  if (db.hostFreeDiskMb < db.config.workspaces.min_free_disk_mb) return fail("The hortus server is low on disk space. Ask a System Admin to free some up.")
  const mine = liveSshSandboxes(db, (v) => v.workspaceId === wid && v.userId === userId)[0]
  if (!mine) {
    if (diskUsedMb(w) >= w.quotaMb) return fail("This workspace is over its disk quota. Free up space before connecting.")
    if (liveSshSandboxes(db, (v) => v.connections > 0).length >= db.config.vm.max_shell)
      return fail("All SSH sandboxes on this server are busy. Try again in a few minutes.")
  }
  mutate((d) => {
    d.sshSandboxes = liveSshSandboxes(d as Db).filter((v) => !(v.workspaceId === wid && v.userId === userId)) as Draft<SshSandbox>[]
    d.sshSandboxes.push({
      workspaceId: wid,
      userId,
      keyIds: [...new Set([...(mine?.keyIds ?? []), key.id])],
      remoteIp: "203.0.113.24",
      connections: (mine?.connections ?? 0) + 1,
      connectedAt: mine?.connections ? mine.connectedAt : nowIso(),
      idleSince: null,
    })
    const k = d.sshKeys.find((x) => x.id === key.id)
    if (k) k.lastUse = nowIso()
    const dw = d.workspaces.find((x) => x.id === wid)
    if (dw) dw.sshHomesMb[userId] ??= 1
  })
  return done()
}

/** Demo only: the user closes all their SSH connections; the sandbox idles before shutting down. */
export function simulateSshDisconnect(wid: ID, userId: ID) {
  mutate((db) => {
    const v = db.sshSandboxes.find((x) => x.workspaceId === wid && x.userId === userId)
    if (v) Object.assign(v, { connections: 0, idleSince: nowIso() })
  })
}

// ───────────────────────── web apps ─────────────────────────

const bootTokens = new Map<ID, number>()
let bootSeq = 0

function appendLogs(site: Draft<WebSite>, lines: { stream?: WebLogLine["stream"]; text: string }[]) {
  for (const l of lines) site.logs.push({ at: nowIso(), stream: l.stream ?? "out", text: l.text })
  if (site.logs.length > MAX_LOG_LINES) site.logs.splice(0, site.logs.length - MAX_LOG_LINES)
}

function startupLines(site: WebSite): { text: string }[] {
  return [
    { text: `$ cd /workspace/${site.cwd === "." ? "" : site.cwd} && ${site.command}`.replace("/workspace/ &&", "/workspace &&") },
    { text: `Listening on http://127.0.0.1:${site.port}` },
  ]
}

/** Marks the sandbox (or one app) as running a moment after it was started. */
function finishStarting(wid: ID, siteId?: ID) {
  const token = ++bootSeq
  bootTokens.set(siteId ?? wid, token)
  setTimeout(() => {
    if (bootTokens.get(siteId ?? wid) !== token) return
    bootTokens.delete(siteId ?? wid)
    mutate((db) => {
      const vm = db.webSandboxes.find((v) => v.workspaceId === wid)
      if (!vm || vm.status === "stopped") return
      if (vm.status === "starting") Object.assign(vm, { status: "running", since: nowIso(), error: null })
      for (const site of db.webSites) {
        if (site.workspaceId !== wid || !site.enabled || (site.process !== "starting" && site.process !== "restarting") || (siteId && site.id !== siteId))
          continue
        site.process = "running"
        site.exitCode = null
        appendLogs(site, startupLines(site as WebSite))
      }
    })
  }, 2200)
}

/** Starts (or restarts from scratch) a workspace's web sandbox for its turned-on apps. */
function bootWebSandboxDraft(db: D, wid: ID) {
  const vm = db.webSandboxes.find((v) => v.workspaceId === wid)
  if (vm) Object.assign(vm, { status: "starting", error: null, since: nowIso() })
  else db.webSandboxes.push({ workspaceId: wid, status: "starting", error: null, since: nowIso() })
  for (const site of db.webSites) if (site.workspaceId === wid && site.enabled) site.process = "starting"
  finishStarting(wid)
}

/** Stops a workspace's web sandbox. `error` says why when hortus (not a person) stopped it. */
function stopWebSandboxDraft(db: D, wid: ID, error: string | null, notifyAdmins = false) {
  const vm = db.webSandboxes.find((v) => v.workspaceId === wid)
  if (!vm || vm.status === "stopped") return
  bootTokens.delete(wid)
  for (const x of db.webSites) if (x.workspaceId === wid) bootTokens.delete(x.id)
  Object.assign(vm, { status: "stopped", error, since: nowIso() })
  const w = db.workspaces.find((x) => x.id === wid)
  if (notifyAdmins && w) notify(db, workspaceAdmins(db, w), { workspaceId: wid, sessionId: null, eventType: "web_vm_stopped", title: w.name })
}

/** After a change to apps: start the sandbox if an app is on, stop it if none is. */
function syncWebSandboxDraft(db: D, wid: ID) {
  const anyOn = db.webSites.some((x) => x.workspaceId === wid && x.enabled)
  const vm = db.webSandboxes.find((v) => v.workspaceId === wid)
  if (!anyOn) {
    if (vm && vm.status !== "stopped") stopWebSandboxDraft(db, wid, null)
    return
  }
  if (!vm || vm.status === "stopped") bootWebSandboxDraft(db, wid)
}

function sysAdminIds(db: D): ID[] {
  return db.users.filter((u) => u.role === "system_admin" && !u.disabled).map((u) => u.id)
}

/** SQLite CHECK-safe custom-domain pause when disabling a site. */
function pauseSiteCustomDomainDraft(site: Draft<WebSite>) {
  if (!site.customDomain) return
  site.customDomainWwwStatus = "disabled"
  site.customDomainCertNotAfter = null
  site.customDomainCertSha256 = null
  site.customDomainWwwError = null
  site.customDomainWwwCertNotAfter = null
  if (site.visibility === "public" && site.customDomainStatus !== "blocked") {
    site.customDomainStatus = "paused_disabled"
    site.customDomainError = null
  }
}

/** SQLite CHECK-safe clear of all dependent custom-domain fields. */
function clearSiteCustomDomainDraft(site: Draft<WebSite>) {
  site.customDomain = null
  site.customDomainWwwRedirect = false
  site.customDomainStatus = null
  site.customDomainWwwStatus = null
  site.customDomainError = null
  site.customDomainCertNotAfter = null
  site.customDomainCertSha256 = null
  site.customDomainWwwError = null
  site.customDomainWwwCertNotAfter = null
  site.customDomainObserved = null
  site.customDomainObservedWww = null
  site.customDomainCheckedAt = null
}

function makeMockCertSha(seed: string): string {
  return sha256Hex(`hortus-p384-cert:${seed}`)
}

function daysFromNowIso(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString()
}

function syncSubdomainEdgeTlsDraft(db: D, site: Draft<WebSite>) {
  if (site.enabled && site.visibility === "public" && relayL7EdgeActive(db as Db) && db.config.web.base_domain) {
    const fqdn = `${site.subdomain}.${db.config.web.base_domain}`
    if (!site.subdomainEdgeTls || site.subdomainEdgeTls.status !== "active") {
      site.subdomainEdgeTls = {
        status: "active",
        error: null,
        message: null,
        certSha256: makeMockCertSha(fqdn),
        certNotAfter: daysFromNowIso(84),
        checkedAt: nowIso(),
      }
    }
  } else {
    site.subdomainEdgeTls = null
  }
}

const PAUSE_REASON_LOG: Record<"relay_site_blocked" | "relay_public_unverified" | "relay_quota_exceeded", string> = {
  relay_site_blocked: "address blocked by Relay",
  relay_public_unverified: "account verification required for public apps",
  relay_quota_exceeded: "published app limit reached",
}

function upsertLocalCertDraft(db: D, certKey: RelayTlsCert["certKey"], kind: RelayTlsCert["kind"], sanDns: string, issuerMethod: RelayTlsCert["issuerMethod"]) {
  const dir = db.config.relay.acme.directory_url
  const now = nowIso()
  const existing = db.relayTlsCerts.find((c) => c.certKey === certKey)
  if (existing) {
    const changed = existing.sanDns !== sanDns || existing.directoryUrl !== dir || existing.issuerMethod !== issuerMethod
    existing.sanDns = sanDns
    existing.directoryUrl = dir
    existing.issuerMethod = issuerMethod
    if (changed || !existing.certSha256) {
      existing.certSha256 = makeMockCertSha(`${sanDns}:${dir}`)
      existing.notBefore = now
      existing.notAfter = daysFromNowIso(89)
      existing.lastError = null
      existing.nextRetryAt = null
      existing.updated = now
    }
  } else {
    db.relayTlsCerts.push({
      certKey,
      kind,
      directoryUrl: dir,
      sanDns,
      issuerMethod,
      certSha256: makeMockCertSha(`${sanDns}:${dir}`),
      notBefore: now,
      notAfter: daysFromNowIso(89),
      lastError: null,
      nextRetryAt: null,
      updated: now,
    })
  }
}

function ensureLocalSiteCertDraft(db: D, site: Draft<WebSite>) {
  if (!relayEnabled(db as Db) || !site.enabled || !db.config.web.base_domain) return
  if (site.visibility === "public" && relayL7EdgeActive(db as Db)) return
  if (relayUsesWildcardCert(db as Db)) return
  upsertLocalCertDraft(db, `site:${site.subdomain}`, "web_site", `${site.subdomain}.${db.config.web.base_domain}`, "tls-alpn-01")
}

function ensureActiveLocalCertsDraft(db: D) {
  if (!relayEnabled(db as Db) || !db.relay) return
  upsertLocalCertDraft(db, "console", "console", db.relay.consoleHost, "tls-alpn-01")
  const base = db.config.web.base_domain
  if (!base) return
  if (relayUsesWildcardCert(db as Db)) {
    upsertLocalCertDraft(db, "web_wildcard", "web_wildcard", `*.${base}`, "dns-01")
  } else {
    for (const site of db.webSites) ensureLocalSiteCertDraft(db, site)
  }
}

function autoPurgePublicEdgeDraft(db: D, site: Draft<WebSite>) {
  if (site.enabled && site.visibility === "public" && relayL7EdgeActive(db as Db)) {
    site.lastCachePurgeAt = nowIso()
  }
}

/** Unified re-eligibility headroom clamp when a disabled owner or group admin is restored. */
function clampNewlyEligibleRelayWorkspacesDraft(db: D, newlyEligibleWids: ID[]) {
  if (!relayEnabled(db as Db) || !webHostingOn(db as Db) || !db.relay) return
  const newlySet = new Set(newlyEligibleWids)
  const cap = effectiveSiteCap(db as Db)
  const currentActive = eligibleActiveSites(db as Db).filter((s) => !newlySet.has(s.workspaceId)).length
  let siteHeadroom = Math.max(0, cap - currentActive)

  const candidates = db.webSites
    .filter((s) => newlySet.has(s.workspaceId) && s.enabled)
    .sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id))

  for (const site of candidates) {
    const w = db.workspaces.find((x) => x.id === site.workspaceId)
    if (!w) continue
    let pauseReason: "relay_site_blocked" | "relay_public_unverified" | "relay_quota_exceeded" | null = null
    if (isSubdomainBlocked(db as Db, site.subdomain)) pauseReason = "relay_site_blocked"
    else if (site.visibility === "public" && !db.relay.allowPublicSites) pauseReason = "relay_public_unverified"
    else if (siteHeadroom <= 0) pauseReason = "relay_quota_exceeded"

    if (pauseReason) {
      site.enabled = false
      site.lastError = pauseReason
      site.updated = nowIso()
      site.subdomainEdgeTls = null
      pauseSiteCustomDomainDraft(site)
      appendLogs(site, [{ text: `Paused on re-enable (${PAUSE_REASON_LOG[pauseReason]})` }])
      notify(db, [...workspaceAdmins(db, w), ...sysAdminIds(db)], {
        workspaceId: w.id,
        sessionId: null,
        eventType: pauseReason === "relay_quota_exceeded" ? "relay_quota_exceeded" : "relay_site_blocked",
        title: `Web app “${site.name}” paused in ${w.name}`,
      })
      syncWebSandboxDraft(db, w.id)
    } else {
      siteHeadroom -= 1
      syncSubdomainEdgeTlsDraft(db, site)
    }
  }

  // Symmetric custom-domain headroom clamp across newly re-eligible surviving enabled public sites.
  const cdCap = effectiveCustomDomainCap(db as Db)
  const currentCdActive = eligibleActiveCustomDomains(db as Db).filter((s) => !newlySet.has(s.workspaceId)).length
  let cdHeadroom = Math.max(0, cdCap - currentCdActive)
  const cdCandidates = candidates.filter((s) => s.enabled && s.visibility === "public" && !!s.customDomain && isActiveCustomDomainStatus(s.customDomainStatus))
  for (const site of cdCandidates) {
    const w = db.workspaces.find((x) => x.id === site.workspaceId)
    if (!w || !site.customDomain) continue
    if (isDomainBlocked(db as Db, site.customDomain)) {
      site.customDomainStatus = "blocked"
      site.customDomainWwwStatus = "disabled"
      site.customDomainError = "blocked_domain"
      site.customDomainCertNotAfter = null
      site.customDomainCertSha256 = null
      site.customDomainWwwError = null
      site.customDomainWwwCertNotAfter = null
      notify(db, [...workspaceAdmins(db, w), ...sysAdminIds(db)], {
        workspaceId: w.id,
        sessionId: null,
        eventType: "relay_site_blocked",
        title: `Custom domain ${site.customDomain} blocked on “${site.name}”`,
      })
    } else if (cdHeadroom <= 0) {
      site.customDomainStatus = "paused_quota"
      site.customDomainWwwStatus = "disabled"
      site.customDomainError = db.relay.customDomainsAllowed ? "quota_exceeded" : "custom_domains_disabled"
      site.customDomainCertNotAfter = null
      site.customDomainCertSha256 = null
      site.customDomainWwwError = null
      site.customDomainWwwCertNotAfter = null
      notify(db, [...workspaceAdmins(db, w), ...sysAdminIds(db)], {
        workspaceId: w.id,
        sessionId: null,
        eventType: "relay_quota_exceeded",
        title: `Custom domain ${site.customDomain} paused on “${site.name}” (app stays live)`,
      })
    } else {
      cdHeadroom -= 1
      if (site.customDomainStatus === "active" || site.customDomainStatus === "provisioning_tls") {
        site.customDomainStatus = "pending_dns"
        site.customDomainWwwStatus = site.customDomainWwwRedirect ? "pending_dns" : "disabled"
        site.customDomainError = null
        site.customDomainCertNotAfter = null
        site.customDomainCertSha256 = null
        site.customDomainWwwError = null
        site.customDomainWwwCertNotAfter = null
      }
    }
  }
}

/** Decoupled Relay reconciliation on PLAN_UPDATE / downgrade / policy change (never sets W.configInvalid). */
function reconcileRelayPolicyDraft(db: D) {
  if (!relayEnabled(db as Db) || !db.relay) return
  const r = db.relay
  const siteCap = effectiveSiteCap(db as Db)
  const cdCap = effectiveCustomDomainCap(db as Db)
  const orderedIds = eligibleActiveSites(db as Db).map((s) => s.id)
  let keptSites = 0
  let keptDomains = 0
  const touchedWids = new Set<ID>()

  // If custom domains capability is absent (e.g. L7 off / pure-L4), pause any active custom domains.
  if (!relayCustomDomainsCapable(db as Db)) {
    for (const site of db.webSites) {
      if (site.customDomain && isActiveCustomDomainStatus(site.customDomainStatus)) {
        site.customDomainStatus = "paused_disabled"
        site.customDomainWwwStatus = "disabled"
        site.customDomainError = null
        site.customDomainCertNotAfter = null
        site.customDomainCertSha256 = null
        site.customDomainWwwError = null
        site.customDomainWwwCertNotAfter = null
      }
    }
  }

  for (const sid of orderedIds) {
    const site = db.webSites.find((x) => x.id === sid)
    if (!site || !site.enabled) continue
    const w = db.workspaces.find((x) => x.id === site.workspaceId)
    if (!w) continue

    let reject: "relay_site_blocked" | "relay_public_unverified" | "relay_quota_exceeded" | null = null
    if (isSubdomainBlocked(db as Db, site.subdomain)) reject = "relay_site_blocked"
    else if (site.visibility === "public" && !r.allowPublicSites) reject = "relay_public_unverified"
    else if (keptSites >= siteCap) reject = "relay_quota_exceeded"

    if (reject) {
      site.enabled = false
      site.lastError = reject
      site.updated = nowIso()
      site.subdomainEdgeTls = null
      pauseSiteCustomDomainDraft(site)
      appendLogs(site, [{ text: `Paused by Relay (${PAUSE_REASON_LOG[reject]})` }])
      touchedWids.add(w.id)
      notify(db, [...workspaceAdmins(db, w), ...sysAdminIds(db)], {
        workspaceId: w.id,
        sessionId: null,
        eventType: reject === "relay_quota_exceeded" ? "relay_quota_exceeded" : "relay_site_blocked",
        title: reject === "relay_quota_exceeded" ? `Web app “${site.name}” paused (Relay limit reached)` : `Web app “${site.name}” paused by Relay`,
      })
      continue
    }

    keptSites += 1
    syncSubdomainEdgeTlsDraft(db, site)
    ensureLocalSiteCertDraft(db, site)

    // Custom domain layer strictly across surviving enabled public sites (site stays enabled=1 with zero downtime!)
    if (site.visibility === "public" && site.customDomain && isActiveCustomDomainStatus(site.customDomainStatus)) {
      if (isDomainBlocked(db as Db, site.customDomain)) {
        site.customDomainStatus = "blocked"
        site.customDomainWwwStatus = "disabled"
        site.customDomainError = "blocked_domain"
        site.customDomainCertNotAfter = null
        site.customDomainCertSha256 = null
        site.customDomainWwwError = null
        site.customDomainWwwCertNotAfter = null
        site.updated = nowIso()
        notify(db, [...workspaceAdmins(db, w), ...sysAdminIds(db)], {
          workspaceId: w.id,
          sessionId: null,
          eventType: "relay_site_blocked",
          title: `Custom domain ${site.customDomain} blocked on “${site.name}”`,
        })
      } else if (!r.customDomainsAllowed || keptDomains >= cdCap) {
        site.customDomainStatus = "paused_quota"
        site.customDomainWwwStatus = "disabled"
        site.customDomainError = r.customDomainsAllowed ? "quota_exceeded" : "custom_domains_disabled"
        site.customDomainCertNotAfter = null
        site.customDomainCertSha256 = null
        site.customDomainWwwError = null
        site.customDomainWwwCertNotAfter = null
        site.updated = nowIso()
        notify(db, [...workspaceAdmins(db, w), ...sysAdminIds(db)], {
          workspaceId: w.id,
          sessionId: null,
          eventType: "relay_quota_exceeded",
          title: `Custom domain ${site.customDomain} paused on “${site.name}” — app stays online at its default address`,
        })
      } else {
        keptDomains += 1
        if (site.customDomainWwwRedirect && isDomainBlocked(db as Db, `www.${site.customDomain}`)) {
          site.customDomainWwwStatus = "error"
          site.customDomainWwwError = "blocked_domain"
        }
      }
    }
  }

  for (const wid of touchedWids) syncWebSandboxDraft(db, wid)
}

/** Runs from revalidate(): turns off apps whose credentials became unusable and stops sandboxes whose owner can't run them. */
function revalidateWebApps(db: D, w: Draft<Workspace>) {
  const vm = db.webSandboxes.find((v) => v.workspaceId === w.id)
  const live = !!vm && vm.status !== "stopped"
  let revoked = false
  for (const site of db.webSites) {
    if (site.workspaceId !== w.id || !site.enabled) continue
    const bad = site.credentialIds.some((cid) => {
      const c = db.credentials.find((x) => x.id === cid)
      return !c || c.kind !== "env" || !w.enabledCredentialIds.includes(cid) || !resourceEligible(db, w, c)
    })
    if (!bad) continue
    site.enabled = false
    site.lastError = "credential_revoked"
    site.subdomainEdgeTls = null
    pauseSiteCustomDomainDraft(site)
    revoked = true
    notify(db, workspaceAdmins(db, w), { workspaceId: w.id, sessionId: null, eventType: "credential_revoked", title: `Web app “${site.name}” in ${w.name}` })
  }
  const owner = webOwnerProblem(db, w as Workspace)
  if (live && owner) {
    stopWebSandboxDraft(db, w.id, owner)
    return
  }
  // Credentials may have been in the sandbox's memory: throw it away and start a clean one for the remaining apps.
  if (revoked && live) {
    stopWebSandboxDraft(db, w.id, null)
    if (webHostingOn(db as Db) && db.webSites.some((x) => x.workspaceId === w.id && x.enabled)) bootWebSandboxDraft(db, w.id)
  }
}

/** Why a workspace's web sandbox can't start right now, or null. */
function webAdmission(db: Db, w: Workspace, directTransferFromWid?: ID): string | null {
  if (!webHostingOn(db)) return "Web hosting is turned off on this hortus server."
  const owner = webOwnerProblem(db, w)
  if (owner === "user_disabled") return "The owner of this workspace is disabled, so its web apps can't run."
  if (owner === "no_active_admin") return "This group has no active Workspace Admin, so its web apps can't run."
  const vm = webSandboxOf(db, w.id)
  if (vm && vm.status !== "stopped") return null
  if (db.hostFreeDiskMb < db.config.workspaces.min_free_disk_mb) return "The hortus server is low on disk space. Ask a System Admin to free some up."
  if (diskUsedMb(w) >= w.quotaMb) return "This workspace is over its disk quota. Free up space first."
  const transferOk =
    !!directTransferFromWid &&
    directTransferFromWid !== w.id &&
    liveWebSandboxes(db).some((x) => x.workspaceId === directTransferFromWid) &&
    db.webSites.filter((x) => x.workspaceId === directTransferFromWid && x.enabled).length === 1
  if (!transferOk && liveWebSandboxes(db).length >= db.config.vm.max_web)
    return `All ${db.config.vm.max_web} web sandboxes on this server are in use by other workspaces. Ask a System Admin to raise the limit, or try again later.`
  return null
}

/** Checks Relay pre-commit rules when enabling or editing an enabled site. */
export function checkRelaySiteGate(
  db: Db,
  opts: {
    wid: ID
    siteId: ID | null
    subdomain: string
    visibility: WebSite["visibility"]
    enabling: boolean
    swapSiteId?: ID
    actorUserId?: ID
  },
): string | null {
  if (!relayEnabled(db) || !db.relay) return null
  if (relayRestartRequired(db)) return "Relay configuration changed; restart hortus to apply."
  const blocked = isSubdomainBlocked(db, opts.subdomain)
  if (blocked) return `The address ${opts.subdomain} is blocked by the Relay${blocked.reason ? ` (${blocked.reason})` : ""}.`
  if (opts.visibility === "public" && !db.relay.allowPublicSites) {
    return "Public apps require account verification on your Relay. Switch to Private or verify your Relay account."
  }
  if (!opts.enabling) return null

  const active = eligibleActiveSites(db)
  const alreadyCounted = opts.siteId ? active.some((s) => s.id === opts.siteId) : false
  let projected = active.length + (alreadyCounted ? 0 : 1)

  if (opts.swapSiteId) {
    const swapSite = db.webSites.find((x) => x.id === opts.swapSiteId)
    const swapWs = swapSite && db.workspaces.find((x) => x.id === swapSite.workspaceId)
    if (!swapSite || !swapWs || !swapSite.enabled) return "The selected app to swap out is no longer active."
    const actor = opts.actorUserId ? db.users.find((u) => u.id === opts.actorUserId) : undefined
    const targetWs = db.workspaces.find((x) => x.id === opts.wid)
    if (!actor || !targetWs || !isWorkspaceAdmin(db, actor, targetWs)) return "Only a Workspace Admin can swap active apps."
    if (!isSysAdmin(actor) && !isWorkspaceAdmin(db, actor, swapWs)) return `You don't have permission to turn off “${swapSite.name}” in ${swapWs.name}.`
    if (active.some((s) => s.id === swapSite.id)) projected -= 1
  }

  const cap = effectiveSiteCap(db)
  if (projected > cap) {
    return `Relay limit reached (${active.length} of ${cap} published ${cap === 1 ? "app" : "apps"}). Turn off or swap another app, or save this app as turned off.`
  }
  return null
}

/** Checks an app's settings; returns the cleaned-up spec or an error. */
export function validateSiteSpec(db: Db, wid: ID, spec: WebSiteSpec, id: ID | null): Result<WebSiteSpec> {
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  const name = spec.name.trim()
  if (!SITE_NAME_RE.test(name)) return fail("Name the app with letters, digits, - and _ only, such as docs or status-page.")
  if (db.webSites.some((x) => x.workspaceId === wid && x.id !== id && x.name === name)) return fail(`This workspace already has an app named “${name}”.`)
  const command = spec.command.trim()
  if (!command) return fail("Enter the command that starts the app, such as npm start.")
  if (new Blob([command]).size > 4096) return fail("The start command must be 4 KB or shorter.")
  if (command.includes("\0")) return fail("The start command contains an invalid character.")
  if (!Number.isInteger(spec.port) || spec.port < 1024 || spec.port > 65535) return fail("Use a port between 1024 and 65535.")
  const portClash = db.webSites.find((x) => x.workspaceId === wid && x.id !== id && x.port === spec.port)
  if (portClash) return fail(`Port ${spec.port} is already used by “${portClash.name}”. Each app in a workspace needs its own port.`)
  const cwd = spec.cwd.trim() || "."
  const cwdErr = cwdError(cwd)
  if (cwdErr) return fail(cwdErr)
  let subdomain = spec.subdomain.trim().toLowerCase()
  const subErr = subdomainError(subdomain, db.config.web.base_domain)
  if (subErr) return fail(subErr)
  if (subdomain && db.webSites.some((x) => x.id !== id && x.subdomain === subdomain))
    return fail(`The address ${subdomain} is already taken on this server. Pick another one.`)
  if (!subdomain) subdomain = generateSubdomain(db, name, id ?? undefined)
  if (!id && db.webSites.filter((x) => x.workspaceId === wid).length >= db.config.web.max_sites_per_workspace)
    return fail(`A workspace can have at most ${db.config.web.max_sites_per_workspace} web apps. Delete one first.`)
  const creds: Credential[] = []
  for (const cid of spec.credentialIds) {
    const c = db.credentials.find((x) => x.id === cid)
    if (!c) return fail("A selected credential no longer exists.")
    if (c.kind !== "env") return fail(`“${c.name}” is a browser login. Web apps can only use API key credentials.`)
    if (!w.enabledCredentialIds.includes(cid)) return fail(`“${c.name}” isn't turned on for this workspace. Turn it on under Data & access first.`)
    if (!resourceEligible(db, w, c)) return fail(`This workspace can't use “${c.name}”.`)
    creds.push(c)
  }
  const col = envCollisions(creds)
  if (col.length) return fail(`${col[0].key} is set by both “${col[0].names[0]}” and “${col[0].names[1]}”. Pick only one of them.`)
  const cacheMode: CacheMode = spec.cacheMode ?? "static_assets"
  return ok({ name, subdomain, command, port: spec.port, cwd, visibility: spec.visibility, cacheMode, credentialIds: [...spec.credentialIds] })
}

/** Creates or edits a web app (Workspace Admins). Turning it on starts the web sandbox if needed. */
export function saveSite(wid: ID, id: ID | null, spec: WebSiteSpec, enabled: boolean, userId: ID, opts?: { swapSiteId?: ID }): Result<ID> {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  if (!webHostingOn(db))
    return fail("Web hosting is turned off on this hortus server, so apps can't be added or changed. You can still turn apps off or delete them.")
  const v = validateSiteSpec(db, wid, spec, id)
  if (!v.ok) return v
  const cur = id ? db.webSites.find((x) => x.id === id) : undefined
  if (id && !cur) return fail("This app no longer exists.")

  const swapSite = opts?.swapSiteId ? db.webSites.find((x) => x.id === opts.swapSiteId) : undefined
  if (enabled) {
    const relayErr = checkRelaySiteGate(db, {
      wid,
      siteId: id,
      subdomain: v.value.subdomain,
      visibility: v.value.visibility,
      enabling: !cur?.enabled,
      swapSiteId: opts?.swapSiteId,
      actorUserId: userId,
    })
    if (relayErr) return fail(relayErr)
  }
  if (enabled && !cur?.enabled) {
    const why = webAdmission(db, w, swapSite?.workspaceId)
    if (why) return fail(why)
  }

  const siteId = id ?? uid("web")
  mutate((d) => {
    // Handle atomic swap of displaced site first.
    if (opts?.swapSiteId) {
      const oldSite = d.webSites.find((x) => x.id === opts.swapSiteId)
      if (oldSite && oldSite.enabled) {
        oldSite.enabled = false
        oldSite.lastError = null
        oldSite.updated = nowIso()
        oldSite.subdomainEdgeTls = null
        pauseSiteCustomDomainDraft(oldSite)
        appendLogs(oldSite, [{ text: `Stopped (swapped out for “${v.value.name}”)` }])
        syncWebSandboxDraft(d, oldSite.workspaceId)
      }
    }

    let site = d.webSites.find((x) => x.id === siteId)
    const restart =
      !!site &&
      site.enabled &&
      enabled &&
      (site.port !== v.value.port || site.command !== v.value.command || site.cwd !== v.value.cwd || site.credentialIds.join() !== v.value.credentialIds.join())
    const cacheModeChanged = !!site && site.cacheMode !== (v.value.cacheMode ?? "static_assets")
    const subdomainChanged = !!site && site.subdomain !== v.value.subdomain
    const visChangedToPrivate = !!site && site.visibility === "public" && v.value.visibility === "private"
    const visChangedToPublic = !!site && site.visibility === "private" && v.value.visibility === "public"

    if (site?.enabled && !enabled) {
      appendLogs(site, [{ text: "Stopped (app turned off)" }])
      pauseSiteCustomDomainDraft(site)
      site.subdomainEdgeTls = null
    }
    if (site) {
      Object.assign(site, v.value, {
        cacheMode: v.value.cacheMode ?? site.cacheMode ?? "static_assets",
        enabled,
        updated: nowIso(),
        ...(enabled ? { lastError: null } : {}),
      })
      if (visChangedToPrivate && site.customDomain) {
        site.customDomainStatus = "paused_private"
        site.customDomainWwwStatus = "disabled"
        site.customDomainError = null
        site.customDomainCertNotAfter = null
        site.customDomainCertSha256 = null
        site.customDomainWwwError = null
        site.customDomainWwwCertNotAfter = null
      } else if (visChangedToPublic && site.customDomain && site.customDomainStatus === "paused_private") {
        site.customDomainStatus = "paused_disabled"
        site.customDomainWwwStatus = "disabled"
        site.customDomainError = null
      }
      if (subdomainChanged) site.subdomainEdgeTls = null
    } else {
      d.webSites.push({
        ...v.value,
        cacheMode: v.value.cacheMode ?? "static_assets",
        customDomain: null,
        customDomainWwwRedirect: false,
        customDomainStatus: null,
        customDomainWwwStatus: null,
        customDomainError: null,
        customDomainCertNotAfter: null,
        customDomainCertSha256: null,
        id: siteId,
        workspaceId: wid,
        createdBy: userId,
        enabled,
        lastError: null,
        created: nowIso(),
        updated: nowIso(),
        process: "starting",
        exitCode: null,
        logs: [],
      })
      site = d.webSites[d.webSites.length - 1]
    }
    if (enabled && (restart || cacheModeChanged)) autoPurgePublicEdgeDraft(d, site)
    syncSubdomainEdgeTlsDraft(d, site)
    ensureLocalSiteCertDraft(d, site)

    const vm = d.webSandboxes.find((x) => x.workspaceId === wid)
    if (enabled && vm && vm.status !== "stopped" && (restart || site.process !== "running" || !cur?.enabled)) {
      site.process = "starting"
      if (vm.status === "running") finishStarting(wid, siteId)
    }
    syncWebSandboxDraft(d, wid)
  })
  return ok(siteId)
}

export function setSiteEnabled(id: ID, enabled: boolean, opts?: { swapSiteId?: ID; actorUserId?: ID }): Result {
  const db = getDb()
  const site = db.webSites.find((x) => x.id === id)
  const w = site && db.workspaces.find((x) => x.id === site.workspaceId)
  if (!site || !w) return fail("This app no longer exists.")
  const swapSite = opts?.swapSiteId ? db.webSites.find((x) => x.id === opts.swapSiteId) : undefined
  if (enabled) {
    if (!webHostingOn(db)) return fail("Web hosting is turned off on this hortus server, so apps can't be turned on.")
    const v = validateSiteSpec(db, w.id, site, id)
    if (!v.ok) return v
    const relayErr = checkRelaySiteGate(db, {
      wid: w.id,
      siteId: id,
      subdomain: site.subdomain,
      visibility: site.visibility,
      enabling: !site.enabled,
      swapSiteId: opts?.swapSiteId,
      actorUserId: opts?.actorUserId ?? db.authUserId ?? undefined,
    })
    if (relayErr) return fail(relayErr)
    const why = webAdmission(db, w, swapSite?.workspaceId)
    if (why) return fail(why)
  }
  mutate((d) => {
    if (enabled && opts?.swapSiteId) {
      const oldSite = d.webSites.find((y) => y.id === opts.swapSiteId)
      if (oldSite && oldSite.enabled) {
        oldSite.enabled = false
        oldSite.lastError = null
        oldSite.updated = nowIso()
        oldSite.subdomainEdgeTls = null
        pauseSiteCustomDomainDraft(oldSite)
        appendLogs(oldSite, [{ text: `Stopped (swapped out for “${site.name}”)` }])
        syncWebSandboxDraft(d, oldSite.workspaceId)
      }
    }
    const x = d.webSites.find((y) => y.id === id)!
    x.enabled = enabled
    x.updated = nowIso()
    if (enabled) {
      x.lastError = null
      x.process = "starting"
      syncSubdomainEdgeTlsDraft(d, x)
      ensureLocalSiteCertDraft(d, x)
      const vm = d.webSandboxes.find((y) => y.workspaceId === w.id)
      if (vm?.status === "running") finishStarting(w.id, id)
    } else {
      x.subdomainEdgeTls = null
      pauseSiteCustomDomainDraft(x)
      appendLogs(x, [{ text: "Stopped (app turned off)" }])
    }
    syncWebSandboxDraft(d, w.id)
  })
  return done()
}

export function deleteSite(id: ID) {
  mutate((d) => {
    const site = d.webSites.find((x) => x.id === id)
    if (!site) return
    d.webSites = d.webSites.filter((x) => x.id !== id)
    syncWebSandboxDraft(d, site.workspaceId)
  })
}

/** Restarts one turned-on app (any member), e.g. after editing its code. Purges public edge cache automatically. */
export function restartSite(id: ID): Result<{ cachePurged: boolean }> {
  const db = getDb()
  const site = db.webSites.find((x) => x.id === id)
  if (!site) return fail("This app no longer exists.")
  if (!webHostingOn(db)) return fail("Web hosting is turned off on this hortus server.")
  if (!site.enabled) return fail("This app is turned off. A Workspace Admin can turn it on.")
  const vm = webSandboxOf(db, site.workspaceId)
  if (!vm || vm.status === "stopped") return fail("The web sandbox is stopped. A Workspace Admin can start it.")
  const cachePurged = site.visibility === "public" && relayL7EdgeActive(db)
  mutate((d) => {
    const x = d.webSites.find((y) => y.id === id)!
    appendLogs(x, [{ text: cachePurged ? "Restarting… (edge cache cleared)" : "Restarting…" }])
    x.process = x.process === "running" ? "restarting" : "starting"
    if (cachePurged) x.lastCachePurgeAt = nowIso()
    if (vm.status === "running") finishStarting(site.workspaceId, id)
  })
  return ok({ cachePurged })
}

/** Manual Purge Cache (any Workspace Member on enabled public sites when L7 edge is active). */
export function purgeSiteCache(id: ID, prefix?: string): Result {
  const db = getDb()
  const site = db.webSites.find((x) => x.id === id)
  if (!site) return fail("This app no longer exists.")
  if (relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
  if (!relayConnected(db)) return fail("The Relay is currently disconnected. Try again once it reconnects.")
  if (!relayL7EdgeActive(db)) return fail("Edge caching isn't active on the connected Relay.")
  if (!site.enabled) return fail("Turn this app on before purging its cache.")
  if (site.visibility !== "public") return fail("Edge caching applies to public apps only.")
  const cleanPrefix = prefix?.trim()
  const hasControl =
    !!cleanPrefix &&
    Array.from(cleanPrefix).some((ch) => {
      const code = ch.charCodeAt(0)
      return code <= 0x1f || code === 0x7f
    })
  if (cleanPrefix && (!cleanPrefix.startsWith("/") || cleanPrefix.length > 256 || hasControl)) {
    return fail("Enter a path starting with / (for example, /assets/).")
  }
  mutate((d) => {
    const x = d.webSites.find((y) => y.id === id)!
    x.lastCachePurgeAt = nowIso()
    appendLogs(x, [{ text: cleanPrefix ? `Edge cache cleared for prefix ${cleanPrefix}` : "Edge cache cleared for all paths" }])
  })
  return done()
}

export function startWebSandbox(wid: ID): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  if (!db.webSites.some((x) => x.workspaceId === wid && x.enabled)) return fail("Turn on at least one app first.")
  const why = webAdmission(db, w)
  if (why) return fail(why)
  mutate((d) => {
    for (const x of d.webSites) if (x.workspaceId === wid) autoPurgePublicEdgeDraft(d, x)
    bootWebSandboxDraft(d, wid)
  })
  return done()
}

/** Stops a web sandbox by hand. When a System Admin from outside the workspace does it, its Workspace Admins are told. */
export function stopWebSandbox(wid: ID, byUserId: ID) {
  mutate((d) => {
    const w = d.workspaces.find((x) => x.id === wid)
    const byWsAdmin = !!w && workspaceAdmins(d, w).includes(byUserId)
    stopWebSandboxDraft(d, wid, byWsAdmin ? "stopped_manually" : "stopped_by_system_admin", !byWsAdmin)
    for (const x of d.webSites) if (x.workspaceId === wid && x.enabled) appendLogs(x, [{ text: "Stopped (web sandbox stopped)" }])
  })
}

export function restartWebSandbox(wid: ID): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  if (!webHostingOn(db)) return fail("Web hosting is turned off on this hortus server.")
  if (!db.webSites.some((x) => x.workspaceId === wid && x.enabled)) return fail("Turn on at least one app first.")
  const vm = webSandboxOf(db, wid)
  if (!vm || vm.status === "stopped") return startWebSandbox(wid)
  mutate((d) => {
    for (const x of d.webSites) {
      if (x.workspaceId === wid && x.enabled) {
        autoPurgePublicEdgeDraft(d, x)
        appendLogs(x, [{ text: "Restarting (web sandbox restarted)…" }])
      }
    }
    bootWebSandboxDraft(d, wid)
  })
  return done()
}

/** Turns web hosting on (with a domain) or off for the whole server. */
export function setWebHosting(domain: string | null) {
  mutate((d) => {
    const wasOn = !!d.config.web.base_domain
    const prevDomain = d.config.web.base_domain
    d.config.web.base_domain = domain
    if (d.relay) d.relay.webBaseDomain = domain
    if (!domain) {
      // Apps become unreachable: stop every web sandbox, pause active custom domains, clear edge TLS, and cancel pending requests.
      for (const vm of d.webSandboxes) if (vm.status !== "stopped") stopWebSandboxDraft(d, vm.workspaceId, "hosting_off")
      for (const s of d.webSites) {
        s.subdomainEdgeTls = null
        if (s.customDomain && isActiveCustomDomainStatus(s.customDomainStatus)) {
          pauseSiteCustomDomainDraft(s)
        }
      }
      for (const a of d.approvals) {
        if (a.status !== "pending" || a.kind !== "web_site_register") continue
        const s = d.sessions.find((x) => x.id === a.sessionId)
        a.status = "voided"
        a.decidedAt = nowIso()
        for (const n of d.notifications) if (n.sessionId === a.sessionId && n.eventType === "web_site_approval_needed") n.read = true
        if (!s) continue
        closeUnanswered(d, s, "voided")
        pushEvent(d, s, "system_notice", { text: "Web hosting was turned off on this server, so the request to host a web app was cancelled.", tag: "revoked" })
        s.status = "waiting"
      }
    } else {
      if (domain !== prevDomain) {
        for (const s of d.webSites) s.subdomainEdgeTls = null
      }
      if (!wasOn) {
        // Like a server start: bring back workspaces that have apps turned on.
        for (const w of d.workspaces) {
          const vm = d.webSandboxes.find((v) => v.workspaceId === w.id)
          const anyOn = d.webSites.some((x) => x.workspaceId === w.id && x.enabled)
          if (
            anyOn &&
            (!vm || (vm.status === "stopped" && (vm.error === "hosting_off" || !vm.error))) &&
            !webOwnerProblem(d as Db, w as Workspace) &&
            liveWebSandboxes(d as Db).length < d.config.vm.max_web
          )
            bootWebSandboxDraft(d, w.id)
        }
      }
      if (relayEnabled(d as Db)) {
        for (const s of d.webSites) syncSubdomainEdgeTlsDraft(d, s)
        ensureActiveLocalCertsDraft(d)
      }
    }
  })
}

/** Used by the simulated agent's web_restart: the app comes back up. */
export function markSiteRestartedDraft(db: D, id: ID) {
  const site = db.webSites.find((x) => x.id === id)
  if (!site || !site.enabled) return
  autoPurgePublicEdgeDraft(db, site)
  appendLogs(site, [{ text: "Restarting…" }, ...startupLines(site as WebSite)])
  site.process = "running"
  site.exitCode = null
}

/** Demo only: the whole web sandbox crashes repeatedly, so hortus stops it and tells Workspace Admins. */
export function simulateWebSandboxCrash(wid: ID) {
  mutate((d) => {
    stopWebSandboxDraft(d, wid, "vm_crash_loop", true)
    for (const x of d.webSites)
      if (x.workspaceId === wid && x.enabled) appendLogs(x, [{ stream: "err", text: "Web sandbox crashed 5 times in 10 minutes and was stopped." }])
  })
}

/** Demo only: an app exits over and over, so hortus stops restarting it. */
export function simulateSiteCrash(id: ID) {
  mutate((d) => {
    const site = d.webSites.find((x) => x.id === id)
    const w = site && d.workspaces.find((x) => x.id === site.workspaceId)
    if (!site || !w || !site.enabled) return
    bootTokens.delete(id)
    for (let i = 1; i <= 5; i++)
      appendLogs(site, [
        { stream: "err", text: `Error: Cannot find module './server'` },
        { stream: "err", text: `Exited with code 1 — restarting in ${2 ** (i - 1)}s (${i} of 5)` },
      ])
    appendLogs(site, [{ stream: "err", text: "Crashed 5 times in a row. Not restarting until someone restarts the app." }])
    site.process = "crash_loop"
    site.exitCode = 1
    notify(d, workspaceAdmins(d, w), { workspaceId: w.id, sessionId: null, eventType: "web_site_crashed", title: `Web app “${site.name}” in ${w.name}` })
  })
}

/** Turns an approved request_web_site into an app. Used by the approval flow. */
export function createSiteFromApproval(db: D, wid: ID, spec: WebSiteSpec, userId: ID, opts?: { asDraft?: boolean; swapSiteId?: ID }): ID {
  const id = uid("web")
  if (!opts?.asDraft && opts?.swapSiteId) {
    const oldSite = db.webSites.find((x) => x.id === opts.swapSiteId)
    if (oldSite && oldSite.enabled) {
      oldSite.enabled = false
      oldSite.lastError = null
      oldSite.updated = nowIso()
      oldSite.subdomainEdgeTls = null
      pauseSiteCustomDomainDraft(oldSite)
      appendLogs(oldSite, [{ text: `Stopped (swapped out for “${spec.name}”)` }])
      syncWebSandboxDraft(db, oldSite.workspaceId)
    }
  }
  const enabled = !opts?.asDraft
  db.webSites.push({
    ...spec,
    cacheMode: spec.cacheMode ?? "static_assets",
    customDomain: null,
    customDomainWwwRedirect: false,
    customDomainStatus: null,
    customDomainWwwStatus: null,
    customDomainError: null,
    customDomainCertNotAfter: null,
    customDomainCertSha256: null,
    id,
    workspaceId: wid,
    createdBy: userId,
    enabled,
    lastError: opts?.asDraft ? "relay_quota_exceeded" : null,
    created: nowIso(),
    updated: nowIso(),
    process: "starting",
    exitCode: null,
    logs: [],
  })
  const createdSite = db.webSites[db.webSites.length - 1]
  if (enabled) {
    syncSubdomainEdgeTlsDraft(db, createdSite)
    ensureLocalSiteCertDraft(db, createdSite)
    const vm = db.webSandboxes.find((x) => x.workspaceId === wid)
    if (vm?.status === "running") finishStarting(wid, id)
    syncWebSandboxDraft(db, wid)
  }
  return id
}

// ───────────────────────── Relay & custom domains ─────────────────────────

/** Sets, updates, or clears a public app's custom domain & www redirect. */
export function saveCustomDomain(siteId: ID, rawDomain: string | null, wwwRedirect: boolean, userId: ID): Result {
  const db = getDb()
  const site = db.webSites.find((x) => x.id === siteId)
  const w = site && db.workspaces.find((x) => x.id === site.workspaceId)
  const actor = db.users.find((u) => u.id === userId)
  if (!site || !w) return fail("This app no longer exists.")
  if (!actor || !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can change custom domains.")

  const domain = rawDomain ? rawDomain.trim().toLowerCase() : null
  if (!domain) {
    if (relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
    mutate((d) => {
      const s = d.webSites.find((x) => x.id === siteId)
      if (!s) return
      clearSiteCustomDomainDraft(s)
      s.updated = nowIso()
    })
    return done()
  }

  if (!webHostingOn(db)) return fail("Web hosting is turned off on this hortus server.")
  if (!relayEnabled(db)) return fail("Custom domains require a connected Relay.")
  if (relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
  if (site.visibility !== "public") return fail("Custom domains are available on public apps only.")

  const vErr = validateCustomDomain(db, domain, wwwRedirect, siteId)
  if (vErr) return fail(vErr)

  // On enabled sites, activating a custom domain checks Relay capability & quota.
  if (site.enabled) {
    if (!relayCustomDomainsCapable(db)) return fail("The connected Relay does not support custom domains.")
    if (!db.relay?.customDomainsAllowed) {
      return fail(db.relay?.plan === "free" ? "Custom domains aren't included on the Free plan." : "Custom domains aren't enabled on this Relay.")
    }
    const active = eligibleActiveCustomDomains(db)
    const alreadyActive = active.some((s) => s.id === siteId)
    const cap = effectiveCustomDomainCap(db)
    if (!alreadyActive && active.length >= cap) {
      return fail(
        db.relay?.upgradeUrl
          ? `Custom domain limit reached (${active.length} of ${cap}). Pause another custom domain or upgrade your plan.`
          : `Custom domain limit reached (${active.length} of ${cap}). Pause another custom domain to free a slot.`,
      )
    }
  }

  mutate((d) => {
    const s = d.webSites.find((x) => x.id === siteId)
    if (!s) return
    const domainChanged = s.customDomain !== domain
    const wwwChanged = s.customDomainWwwRedirect !== wwwRedirect
    s.customDomain = domain
    s.customDomainWwwRedirect = wwwRedirect
    s.updated = nowIso()
    if (!s.enabled) {
      s.customDomainStatus = "paused_disabled"
      s.customDomainWwwStatus = "disabled"
      s.customDomainError = null
      s.customDomainCertNotAfter = null
      s.customDomainCertSha256 = null
      s.customDomainWwwError = null
      s.customDomainWwwCertNotAfter = null
      if (domainChanged) {
        s.customDomainObserved = null
        s.customDomainObservedWww = null
        s.customDomainCheckedAt = null
      } else if (!wwwRedirect) {
        s.customDomainObservedWww = null
      }
    } else if (domainChanged || !isActiveCustomDomainStatus(s.customDomainStatus)) {
      s.customDomainStatus = "pending_dns"
      s.customDomainWwwStatus = wwwRedirect ? "pending_dns" : "disabled"
      s.customDomainError = null
      s.customDomainCertNotAfter = null
      s.customDomainCertSha256 = null
      s.customDomainWwwError = null
      s.customDomainWwwCertNotAfter = null
      s.customDomainObserved = null
      s.customDomainObservedWww = null
      s.customDomainCheckedAt = null
    } else if (wwwChanged) {
      s.customDomainWwwStatus = wwwRedirect ? "pending_dns" : "disabled"
      s.customDomainWwwError = null
      s.customDomainWwwCertNotAfter = null
      if (!wwwRedirect) s.customDomainObservedWww = null
    }
  })
  return done()
}

/** Pauses an active/pending custom domain (Workspace Admin OR System Admin metadata-only). */
export function pauseCustomDomain(siteId: ID, actorUserId: ID): Result {
  const db = getDb()
  const site = db.webSites.find((x) => x.id === siteId)
  const w = site && db.workspaces.find((x) => x.id === site.workspaceId)
  const actor = db.users.find((u) => u.id === actorUserId)
  if (!site || !w) return fail("This app no longer exists.")
  if (!actor || (!isWorkspaceAdmin(db, actor, w) && !isSysAdmin(actor))) return fail("You don't have permission to pause this custom domain.")
  if (relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
  if (!site.customDomain || site.visibility !== "public") return fail("No active custom domain to pause.")
  if (site.customDomainStatus === "blocked") return fail("This domain is blocked by the Relay and can't be paused manually.")
  mutate((d) => {
    const s = d.webSites.find((x) => x.id === siteId)
    if (!s) return
    s.customDomainStatus = "paused_disabled"
    s.customDomainWwwStatus = "disabled"
    s.customDomainError = null
    s.customDomainCertNotAfter = null
    s.customDomainCertSha256 = null
    s.customDomainWwwError = null
    s.customDomainWwwCertNotAfter = null
    s.updated = nowIso()
  })
  return done()
}

/** Re-activates a paused/blocked/error custom domain on an enabled public site (Workspace Admin). */
export function activateCustomDomain(siteId: ID, actorUserId: ID): Result {
  const db = getDb()
  const site = db.webSites.find((x) => x.id === siteId)
  const w = site && db.workspaces.find((x) => x.id === site.workspaceId)
  const actor = db.users.find((u) => u.id === actorUserId)
  if (!site || !w) return fail("This app no longer exists.")
  if (!actor || !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can activate custom domains.")
  if (!webHostingOn(db)) return fail("Web hosting is turned off on this hortus server.")
  if (!relayEnabled(db)) return fail("Custom domains require a connected Relay.")
  if (relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
  if (!site.enabled) return fail("Turn this app on before activating its custom domain.")
  if (site.visibility !== "public" || !site.customDomain) return fail("Custom domains are available on public apps only.")
  if (!relayCustomDomainsCapable(db)) return fail("The connected Relay does not support custom domains.")
  if (!db.relay?.customDomainsAllowed) {
    return fail(db.relay?.plan === "free" ? "Custom domains aren't included on the Free plan." : "Custom domains aren't enabled on this Relay.")
  }

  const blocked = isDomainBlocked(db, site.customDomain)
  if (blocked) return fail(`This domain is still blocked by the Relay${blocked.reason ? ` (${blocked.reason})` : ""}.`)
  if (site.customDomainWwwRedirect && isDomainBlocked(db, `www.${site.customDomain}`)) {
    return fail(`www.${site.customDomain} is blocked by the Relay. Turn off the www redirect to activate the main domain.`)
  }

  const active = eligibleActiveCustomDomains(db)
  const alreadyActive = active.some((s) => s.id === siteId)
  const cap = effectiveCustomDomainCap(db)
  if (!alreadyActive && active.length >= cap) {
    return fail(
      db.relay?.upgradeUrl
        ? `Custom domain limit reached (${active.length} of ${cap}). Pause another custom domain or upgrade your plan.`
        : `Custom domain limit reached (${active.length} of ${cap}). Pause another custom domain to free a slot.`,
    )
  }

  mutate((d) => {
    const s = d.webSites.find((x) => x.id === siteId)
    if (!s) return
    s.customDomainStatus = "pending_dns"
    s.customDomainWwwStatus = s.customDomainWwwRedirect ? "pending_dns" : "disabled"
    s.customDomainError = null
    s.customDomainCertNotAfter = null
    s.customDomainCertSha256 = null
    s.customDomainWwwError = null
    s.customDomainWwwCertNotAfter = null
    s.customDomainObserved = null
    s.customDomainObservedWww = null
    s.customDomainCheckedAt = null
    s.updated = nowIso()
  })
  return done()
}

export type VerifySimOutcome = "verified" | "dns_txt_missing" | "dns_target_mismatch" | "dns_mixed_ips" | "domain_in_use" | "caa_forbidden" | "www_mismatch"

/** On-demand Verify DNS Now (mirrors 0x29 / 0x2A CUSTOM_DOMAIN_VERIFY). */
export function verifyCustomDomain(siteId: ID, simOutcome: VerifySimOutcome = "verified"): Result {
  const db = getDb()
  const site = db.webSites.find((x) => x.id === siteId)
  const w = site && db.workspaces.find((x) => x.id === site.workspaceId)
  if (!site || !w) return fail("This app no longer exists.")
  if (relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
  if (!relayConnected(db)) return fail("The Relay is disconnected. Reconnect before verifying DNS.")
  if (!relayCustomDomainsCapable(db)) return fail("The connected Relay does not support custom domains.")
  if (!site.customDomain) return fail("Set a custom domain first.")
  if (!isActiveCustomDomainStatus(site.customDomainStatus)) {
    return fail("Activate the custom domain before verifying DNS.")
  }

  const targets = db.relay?.edgeDnsTargets
  const edgeIpv4 = targets?.ipv4 ?? ["203.0.113.40", "203.0.113.41"]
  const edgeIpv6 = targets?.ipv6 ?? ["2001:db8:40::1"]
  const cnameTarget = targets?.cnameTarget ?? "edge.hortus.app"
  const dom = site.customDomain
  const checkedAt = nowIso()

  mutate((d) => {
    const s = d.webSites.find((x) => x.id === siteId)
    if (!s) return
    s.customDomainCheckedAt = checkedAt
    s.updated = checkedAt

    switch (simOutcome) {
      case "verified": {
        s.customDomainStatus = "active"
        s.customDomainError = null
        s.customDomainCertSha256 = makeMockCertSha(dom)
        s.customDomainCertNotAfter = daysFromNowIso(89)
        s.customDomainObserved = {
          cname: dom.split(".").length > 2 ? cnameTarget : null,
          a: [...edgeIpv4],
          aaaa: [...edgeIpv6],
          txtMatched: true,
          unexpectedIps: [],
          caaWarning: null,
        }
        if (s.customDomainWwwRedirect) {
          s.customDomainWwwStatus = "active"
          s.customDomainWwwError = null
          s.customDomainWwwCertNotAfter = daysFromNowIso(89)
          s.customDomainObservedWww = {
            cname: dom,
            a: [...edgeIpv4],
            aaaa: [...edgeIpv6],
            txtMatched: true,
            unexpectedIps: [],
            caaWarning: null,
          }
        } else {
          s.customDomainWwwStatus = "disabled"
          s.customDomainWwwError = null
          s.customDomainWwwCertNotAfter = null
          s.customDomainObservedWww = null
        }
        break
      }
      case "dns_txt_missing": {
        s.customDomainStatus = "pending_dns"
        s.customDomainError = "dns_txt_missing"
        s.customDomainCertSha256 = null
        s.customDomainCertNotAfter = null
        s.customDomainObserved = {
          cname: dom.split(".").length > 2 ? cnameTarget : null,
          a: [...edgeIpv4],
          aaaa: [...edgeIpv6],
          txtMatched: false,
          unexpectedIps: [],
          caaWarning: null,
        }
        if (s.customDomainWwwRedirect) {
          s.customDomainWwwStatus = "pending_dns"
          s.customDomainWwwError = null
          s.customDomainWwwCertNotAfter = null
          s.customDomainObservedWww = {
            cname: dom,
            a: [...edgeIpv4],
            aaaa: [...edgeIpv6],
            txtMatched: false,
            unexpectedIps: [],
            caaWarning: null,
          }
        } else {
          s.customDomainObservedWww = null
          s.customDomainWwwCertNotAfter = null
        }
        break
      }
      case "dns_target_mismatch": {
        s.customDomainStatus = "pending_dns"
        s.customDomainError = "dns_target_mismatch"
        s.customDomainCertSha256 = null
        s.customDomainCertNotAfter = null
        s.customDomainObserved = {
          cname: null,
          a: ["198.51.100.22"],
          aaaa: [],
          txtMatched: true,
          unexpectedIps: ["198.51.100.22"],
          caaWarning: null,
        }
        s.customDomainWwwCertNotAfter = null
        s.customDomainObservedWww = null
        if (s.customDomainWwwRedirect) {
          s.customDomainWwwStatus = "pending_dns"
          s.customDomainWwwError = null
        }
        break
      }
      case "dns_mixed_ips": {
        s.customDomainStatus = "pending_dns"
        s.customDomainError = "dns_mixed_ips"
        s.customDomainCertSha256 = null
        s.customDomainCertNotAfter = null
        s.customDomainObserved = {
          cname: null,
          a: [edgeIpv4[0] ?? "203.0.113.40", "198.51.100.9"],
          aaaa: [],
          txtMatched: true,
          unexpectedIps: ["198.51.100.9"],
          caaWarning: null,
        }
        s.customDomainWwwCertNotAfter = null
        s.customDomainObservedWww = null
        if (s.customDomainWwwRedirect) {
          s.customDomainWwwStatus = "pending_dns"
          s.customDomainWwwError = null
        }
        break
      }
      case "domain_in_use": {
        s.customDomainStatus = "pending_dns"
        s.customDomainError = "domain_in_use"
        s.customDomainCertSha256 = null
        s.customDomainCertNotAfter = null
        s.customDomainObserved = {
          cname: cnameTarget,
          a: [...edgeIpv4],
          aaaa: [...edgeIpv6],
          txtMatched: true,
          unexpectedIps: [],
          caaWarning: null,
        }
        s.customDomainWwwCertNotAfter = null
        s.customDomainObservedWww = null
        if (s.customDomainWwwRedirect) {
          s.customDomainWwwStatus = "pending_dns"
          s.customDomainWwwError = null
        }
        break
      }
      case "caa_forbidden": {
        s.customDomainStatus = "provisioning_tls"
        s.customDomainError = "caa_forbidden"
        s.customDomainCertSha256 = null
        s.customDomainCertNotAfter = null
        s.customDomainObserved = {
          cname: cnameTarget,
          a: [...edgeIpv4],
          aaaa: [...edgeIpv6],
          txtMatched: true,
          unexpectedIps: [],
          caaWarning: `CAA record on ${dom} only allows digicert.com (add letsencrypt.org)`,
        }
        s.customDomainWwwCertNotAfter = null
        s.customDomainObservedWww = null
        if (s.customDomainWwwRedirect) {
          s.customDomainWwwStatus = "pending_dns"
          s.customDomainWwwError = null
        }
        break
      }
      case "www_mismatch": {
        // Apex activates cleanly even when www.<domain> DNS is missing or wrong!
        s.customDomainStatus = "active"
        s.customDomainError = null
        s.customDomainCertSha256 = makeMockCertSha(dom)
        s.customDomainCertNotAfter = daysFromNowIso(89)
        s.customDomainObserved = {
          cname: dom.split(".").length > 2 ? cnameTarget : null,
          a: [...edgeIpv4],
          aaaa: [...edgeIpv6],
          txtMatched: true,
          unexpectedIps: [],
          caaWarning: null,
        }
        if (s.customDomainWwwRedirect) {
          s.customDomainWwwStatus = "pending_dns"
          s.customDomainWwwError = "dns_target_mismatch"
          s.customDomainWwwCertNotAfter = null
          s.customDomainObservedWww = {
            cname: null,
            a: [],
            aaaa: [],
            txtMatched: true,
            unexpectedIps: [],
            caaWarning: null,
          }
        }
        break
      }
    }
  })
  return done()
}

/** 1-click Workspace Admin recovery banner: re-enable sites paused by Relay quota up to available headroom. */
export function reenablePausedSites(wid: ID, actorUserId: ID): Result<number> {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  const actor = db.users.find((u) => u.id === actorUserId)
  if (!w) return fail("Workspace not found.")
  if (!actor || !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can re-enable apps.")
  if (relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
  if (!webHostingOn(db)) return fail("Web hosting is turned off.")

  const paused = db.webSites
    .filter((s) => s.workspaceId === wid && !s.enabled && s.lastError === "relay_quota_exceeded")
    .sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id))
  if (paused.length === 0) return ok(0)

  const cap = effectiveSiteCap(db)
  let headroom = Math.max(0, cap - eligibleActiveSites(db).length)
  if (headroom <= 0) {
    return fail(
      db.relay?.upgradeUrl
        ? "No published app slots are available yet. Upgrade your plan or turn off another app."
        : "No published app slots are available yet. Turn off another app to free a slot.",
    )
  }

  const why = webAdmission(db, w)
  if (why) return fail(why)

  let count = 0
  mutate((d) => {
    for (const p of paused) {
      if (headroom <= 0) break
      const s = d.webSites.find((x) => x.id === p.id)
      if (!s) continue
      if (isSubdomainBlocked(d as Db, s.subdomain)) continue
      if (s.visibility === "public" && d.relay && !d.relay.allowPublicSites) continue
      s.enabled = true
      s.lastError = null
      s.process = "starting"
      s.updated = nowIso()
      syncSubdomainEdgeTlsDraft(d, s)
      ensureLocalSiteCertDraft(d, s)
      headroom -= 1
      count += 1
      const vm = d.webSandboxes.find((y) => y.workspaceId === wid)
      if (vm?.status === "running") finishStarting(wid, s.id)
    }
    if (count > 0) syncWebSandboxDraft(d, wid)
  })
  if (count === 0) return fail("None of the paused apps can be turned on right now (check if any are blocked or require account verification).")
  return ok(count)
}

/** 1-click Workspace Admin recovery banner: re-activate custom domains paused by Relay quota up to available headroom. */
export function reactivatePausedCustomDomains(wid: ID, actorUserId: ID): Result<number> {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  const actor = db.users.find((u) => u.id === actorUserId)
  if (!w) return fail("Workspace not found.")
  if (!actor || !isWorkspaceAdmin(db, actor, w)) return fail("Only a Workspace Admin can re-activate custom domains.")
  if (!webHostingOn(db)) return fail("Web hosting is turned off.")
  if (relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
  if (!relayCustomDomainsCapable(db) || !db.relay?.customDomainsAllowed) {
    return fail(db.relay?.plan === "free" ? "Custom domains aren't included on the Free plan." : "Custom domains aren't available on this Relay.")
  }

  const paused = db.webSites
    .filter((s) => s.workspaceId === wid && s.enabled && s.visibility === "public" && !!s.customDomain && s.customDomainStatus === "paused_quota")
    .sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id))
  if (paused.length === 0) return ok(0)

  const cap = effectiveCustomDomainCap(db)
  let headroom = Math.max(0, cap - eligibleActiveCustomDomains(db).length)
  if (headroom <= 0) return fail("No custom domain slots are available yet.")

  let count = 0
  mutate((d) => {
    for (const p of paused) {
      if (headroom <= 0) break
      const s = d.webSites.find((x) => x.id === p.id)
      if (!s || !s.customDomain) continue
      if (isDomainBlocked(d as Db, s.customDomain)) continue
      if (s.customDomainWwwRedirect && isDomainBlocked(d as Db, `www.${s.customDomain}`)) continue
      s.customDomainStatus = "pending_dns"
      s.customDomainWwwStatus = s.customDomainWwwRedirect ? "pending_dns" : "disabled"
      s.customDomainError = null
      s.customDomainWwwError = null
      s.customDomainWwwCertNotAfter = null
      s.customDomainObserved = null
      s.customDomainObservedWww = null
      s.customDomainCheckedAt = null
      s.updated = nowIso()
      headroom -= 1
      count += 1
    }
  })
  if (count === 0) return fail("None of the paused custom domains can be re-activated right now (they may be blocked by the Relay).")
  return ok(count)
}

/** Admin Panel: Reconnect the Relay tunnel. */
export function reconnectRelay(): Result {
  const db = getDb()
  if (!relayEnabled(db) || !db.relay) return fail("Relay is turned off.")
  if (relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
  if (db.relay.connectionStatus === "config_mismatch") {
    return fail("Fix the Console or web apps domain mismatch in server settings (or re-enroll) before reconnecting.")
  }
  mutate((d) => {
    if (!d.relay) return
    d.relay.connectionStatus = d.config.relay.transport === "ws" ? "connected_ws" : "connected_quic"
    d.relay.rttMs = d.config.relay.transport === "ws" ? 29 : 16
    d.relay.lastError = null
    d.relay.updated = nowIso()
  })
  return done()
}

/** Admin Panel / Web Apps: Retry local ECDSA P-384 HTTPS certificate issuance/renewal. */
export function retryRelayCert(certKey: RelayTlsCert["certKey"]): Result {
  const db = getDb()
  if (!relayEnabled(db) || !db.relay) return fail("Relay is turned off.")
  if (relayRestartRequired(db)) return fail("Relay configuration changed; restart hortus to apply.")
  if (!relayConnected(db)) return fail("Reconnect the Relay before retrying certificate issuance.")
  mutate((d) => {
    const dir = d.config.relay.acme.directory_url
    const now = nowIso()
    const cert = d.relayTlsCerts.find((c) => c.certKey === certKey)
    if (cert) {
      cert.directoryUrl = dir
      cert.certSha256 = makeMockCertSha(`${cert.sanDns}:${now}`)
      cert.notBefore = now
      cert.notAfter = daysFromNowIso(89)
      cert.lastError = null
      cert.nextRetryAt = null
      cert.updated = now
    } else if (d.relay) {
      const san =
        certKey === "console"
          ? d.relay.consoleHost
          : certKey === "web_wildcard"
            ? `*.${d.config.web.base_domain ?? d.relay.webBaseDomain ?? ""}`
            : `${certKey.replace(/^site:/, "")}.${d.config.web.base_domain ?? d.relay.webBaseDomain ?? ""}`
      const kind: RelayTlsCert["kind"] = certKey === "console" ? "console" : certKey === "web_wildcard" ? "web_wildcard" : "web_site"
      const method: RelayTlsCert["issuerMethod"] = certKey === "web_wildcard" ? "dns-01" : "tls-alpn-01"
      upsertLocalCertDraft(d, certKey, kind, san, method)
    }
  })
  return done()
}

/** Admin Panel: Update Relay static daemon configuration. */
export function updateRelayConfig(patch: Partial<Omit<HortusConfig["relay"], "acme">> & { acme?: Partial<HortusConfig["relay"]["acme"]> }): Result {
  mutate((d) => {
    const { acme, ...rest } = patch
    Object.assign(d.config.relay, rest)
    if (acme) Object.assign(d.config.relay.acme, acme)

    if (patch.enabled === false) {
      d.notifications = d.notifications.filter((n) => n.eventType !== "relay_plan_warning")
      for (const s of d.webSites) {
        s.subdomainEdgeTls = null
        if (s.customDomain && isActiveCustomDomainStatus(s.customDomainStatus)) {
          pauseSiteCustomDomainDraft(s)
        }
      }
      return
    }

    if (d.relay) {
      if (patch.enabled === true) {
        // Restore enrolled Console & web app domains (matching `hortus relay enable`).
        d.config.console.base_url = `https://${d.relay.consoleHost}`
        d.config.web.base_domain = d.relay.webBaseDomain
        const supportsL7 = relayServerSupportsL7(d as Db)
        d.relay.l7PublicEdge = d.config.relay.l7_public_edge && supportsL7
        d.relay.customDomainsCapable = d.relay.l7PublicEdge && d.relay.capabilities.includes("custom_domains")
        d.relay.connectionStatus = d.config.relay.transport === "ws" ? "connected_ws" : "connected_quic"
        d.relay.rttMs = d.config.relay.transport === "ws" ? 28 : 17
        d.relay.lastError = null
        reconcileRelayPolicyDraft(d)
        ensureActiveLocalCertsDraft(d)
      }
      if (patch.l7_public_edge !== undefined) {
        const supportsL7 = relayServerSupportsL7(d as Db)
        const nextL7 = patch.l7_public_edge && supportsL7
        d.relay.l7PublicEdge = nextL7
        d.relay.customDomainsCapable = nextL7 && d.relay.capabilities.includes("custom_domains")
        if (!nextL7) {
          reconcileRelayPolicyDraft(d)
          for (const s of d.webSites) syncSubdomainEdgeTlsDraft(d, s)
          ensureActiveLocalCertsDraft(d)
        } else {
          for (const s of d.webSites) syncSubdomainEdgeTlsDraft(d, s)
        }
      }
      if (patch.acme?.prefer_dns01_wildcard !== undefined || patch.acme?.directory_url !== undefined) {
        ensureActiveLocalCertsDraft(d)
      }
      if (patch.transport !== undefined) {
        if (patch.transport === "ws" && d.relay.connectionStatus === "connected_quic") {
          d.relay.connectionStatus = "connected_ws"
          d.relay.rttMs = 28
        } else if (patch.transport !== "ws" && d.relay.connectionStatus === "connected_ws") {
          d.relay.connectionStatus = "connected_quic"
          d.relay.rttMs = 17
        }
      }
      d.relay.updated = nowIso()
    }
  })
  return done()
}

export type RelayDemoPreset = "managed_paid" | "managed_free" | "oss_full" | "oss_l4" | "direct"

/** Demo only: switch between Managed Pro, Managed Free, Self-hosted OSS (Full / Pure-L4), and Direct hosting. */
export function applyRelayDemoPreset(preset: RelayDemoPreset) {
  mutate((d) => {
    const now = nowIso()
    if (preset === "direct") {
      d.config.relay.enabled = false
      d.config.console.base_url = "https://hortus.example.net"
      d.config.web.base_domain = "apps.example.net"
      d.config.ssh.listen = "0.0.0.0:2222"
      d.notifications = d.notifications.filter((n) => n.eventType !== "relay_plan_warning")
      for (const s of d.webSites) {
        s.subdomainEdgeTls = null
        if (s.customDomain && isActiveCustomDomainStatus(s.customDomainStatus)) {
          pauseSiteCustomDomainDraft(s)
        }
      }
      return
    }

    const prevEndpoint = d.config.relay.endpoint
    d.config.relay.enabled = true
    const pubkey = d.relay?.tunnelPublicKey ?? "x9K2mP7vQ4rT8wZ1bN6cJ3fH5yL0dS2uA8eV4nM1kX9"
    const enrolledAt = d.relay?.enrolledAt ?? now

    if (preset === "managed_paid") {
      d.config.relay.endpoint = "tunnel.hortus.dev"
      d.config.relay.l7_public_edge = true
      d.config.relay.acme.prefer_dns01_wildcard = true
      d.config.console.base_url = "https://acme.hortus.me"
      d.config.web.base_domain = "acme.hortus.app"
      d.config.ssh.listen = "127.0.0.1:2222"
      d.relay = {
        instanceId: "acme",
        consoleHost: "acme.hortus.me",
        webBaseDomain: "acme.hortus.app",
        tunnelPublicKey: pubkey,
        plan: "paid",
        maxWebSites: 10,
        allowPublicSites: true,
        l7PublicEdge: true,
        customDomainsCapable: true,
        customDomainsAllowed: true,
        maxCustomDomains: 5,
        blockedSni: [],
        blockedDomains: [],
        edgeDnsTargets: {
          cnameTarget: "edge.hortus.app",
          ipv4: ["203.0.113.40", "203.0.113.41"],
          ipv6: ["2001:db8:40::1"],
          acmeAccountUri: "https://acme-v02.api.letsencrypt.org/acme/acct/987654321",
        },
        upgradeUrl: "https://billing.hortus.dev/instances/acme",
        graceUntil: null,
        enrolledAt,
        updated: now,
        connectionStatus: "connected_quic",
        rttMs: 17,
        relayId: "relay-tyo-01",
        capabilities: ["dns01_wildcard", "tls_alpn01", "l7_public_edge", "custom_domains"],
        localAcmeAccountUrl: "https://acme-v02.api.letsencrypt.org/acme/acct/123456789",
        lastError: null,
      }
    } else if (preset === "managed_free") {
      d.config.relay.endpoint = "tunnel.hortus.dev"
      d.config.relay.l7_public_edge = true
      d.config.relay.acme.prefer_dns01_wildcard = true
      d.config.console.base_url = "https://acme.hortus.me"
      d.config.web.base_domain = "acme.hortus.app"
      d.config.ssh.listen = "127.0.0.1:2222"
      d.relay = {
        instanceId: "acme",
        consoleHost: "acme.hortus.me",
        webBaseDomain: "acme.hortus.app",
        tunnelPublicKey: pubkey,
        plan: "free",
        maxWebSites: 1,
        allowPublicSites: true,
        l7PublicEdge: true,
        customDomainsCapable: true,
        customDomainsAllowed: false,
        maxCustomDomains: 0,
        blockedSni: [],
        blockedDomains: [],
        edgeDnsTargets: {
          cnameTarget: "edge.hortus.app",
          ipv4: ["203.0.113.40", "203.0.113.41"],
          ipv6: ["2001:db8:40::1"],
          acmeAccountUri: "https://acme-v02.api.letsencrypt.org/acme/acct/987654321",
        },
        upgradeUrl: "https://billing.hortus.dev/instances/acme/upgrade",
        graceUntil: null,
        enrolledAt,
        updated: now,
        connectionStatus: "connected_quic",
        rttMs: 18,
        relayId: "relay-tyo-01",
        capabilities: ["dns01_wildcard", "tls_alpn01", "l7_public_edge", "custom_domains"],
        localAcmeAccountUrl: "https://acme-v02.api.letsencrypt.org/acme/acct/123456789",
        lastError: null,
      }
    } else if (preset === "oss_full") {
      d.config.relay.endpoint = "relay.example.net"
      d.config.relay.l7_public_edge = true
      d.config.relay.acme.prefer_dns01_wildcard = true
      d.config.console.base_url = "https://hortus.example.net"
      d.config.web.base_domain = "apps.example.net"
      d.config.ssh.listen = "127.0.0.1:2222"
      d.relay = {
        instanceId: "office-lab",
        consoleHost: "hortus.example.net",
        webBaseDomain: "apps.example.net",
        tunnelPublicKey: pubkey,
        plan: "oss",
        maxWebSites: 0,
        allowPublicSites: true,
        l7PublicEdge: true,
        customDomainsCapable: true,
        customDomainsAllowed: true,
        maxCustomDomains: 0,
        blockedSni: [],
        blockedDomains: [],
        edgeDnsTargets: {
          cnameTarget: "edge.example.net",
          ipv4: ["198.51.100.40"],
          ipv6: ["2001:db8:100::40"],
          acmeAccountUri: "https://acme-v02.api.letsencrypt.org/acme/acct/555666777",
        },
        upgradeUrl: null,
        graceUntil: null,
        enrolledAt,
        updated: now,
        connectionStatus: "connected_quic",
        rttMs: 11,
        relayId: "oss-relay-01",
        capabilities: ["dns01_wildcard", "tls_alpn01", "l7_public_edge", "custom_domains"],
        localAcmeAccountUrl: "https://acme-v02.api.letsencrypt.org/acme/acct/123456789",
        lastError: null,
      }
    } else {
      // oss_l4: minimal pure-L4 OSS Relay, per-site TLS-ALPN-01 fallback
      d.config.relay.endpoint = "relay.example.net"
      d.config.relay.l7_public_edge = false
      d.config.relay.acme.prefer_dns01_wildcard = false
      d.config.console.base_url = "https://hortus.example.net"
      d.config.web.base_domain = "apps.example.net"
      d.config.ssh.listen = "127.0.0.1:2222"
      d.relay = {
        instanceId: "office-lab",
        consoleHost: "hortus.example.net",
        webBaseDomain: "apps.example.net",
        tunnelPublicKey: pubkey,
        plan: "oss",
        maxWebSites: 0,
        allowPublicSites: true,
        l7PublicEdge: false,
        customDomainsCapable: false,
        customDomainsAllowed: false,
        maxCustomDomains: 0,
        blockedSni: [],
        blockedDomains: [],
        edgeDnsTargets: null,
        upgradeUrl: null,
        graceUntil: null,
        enrolledAt,
        updated: now,
        connectionStatus: "connected_quic",
        rttMs: 9,
        relayId: "oss-l4-01",
        capabilities: ["tls_alpn01"],
        localAcmeAccountUrl: "https://acme-v02.api.letsencrypt.org/acme/acct/123456789",
        lastError: null,
      }
    }

    // Clean up billing notifications & stale cross-relay DNS observations when switching presets
    if (!d.relay.upgradeUrl) {
      d.notifications = d.notifications.filter((n) => n.eventType !== "relay_plan_warning")
    }
    if (d.config.relay.endpoint !== prevEndpoint) {
      for (const s of d.webSites) {
        s.customDomainObserved = null
        s.customDomainObservedWww = null
        s.customDomainCheckedAt = null
      }
    }

    // Update local certs to match active consoleHost/webBaseDomain and ACME mode
    ensureActiveLocalCertsDraft(d)

    // Run authoritative reconciliation (Paid -> Free pauses excess sites & custom domains cleanly;
    // Free -> Paid NEVER silently re-enables paused sites or custom domains!)
    reconcileRelayPolicyDraft(d)
    ensureActiveLocalCertsDraft(d)
  })
}

export function toggleRelayGraceDemo() {
  mutate((d) => {
    if (!d.relay || !d.relay.upgradeUrl) return
    if (d.relay.graceUntil) {
      d.relay.graceUntil = null
    } else {
      d.relay.graceUntil = daysFromNowIso(5)
      notify(d, sysAdminIds(d), {
        workspaceId: null,
        sessionId: null,
        eventType: "relay_plan_warning",
        title: "Relay billing grace period active — update payment within 5 days",
      })
    }
    d.relay.updated = nowIso()
  })
}

export function toggleRelayTransportDemo() {
  mutate((d) => {
    if (!d.relay) return
    if (d.relay.connectionStatus === "connected_quic") {
      d.relay.connectionStatus = "connected_ws"
      d.relay.rttMs = 31
      d.relay.updated = nowIso()
    } else if (d.relay.connectionStatus === "connected_ws") {
      d.relay.connectionStatus = "connected_quic"
      d.relay.rttMs = 17
      d.relay.updated = nowIso()
    }
  })
}

export function toggleRelayDisconnectDemo() {
  mutate((d) => {
    if (!d.relay) return
    if (d.relay.connectionStatus === "disconnected") {
      d.relay.connectionStatus = "connected_quic"
      d.relay.rttMs = 17
      d.relay.lastError = null
    } else {
      d.relay.connectionStatus = "disconnected"
      d.relay.rttMs = null
      d.relay.lastError = "Connection lost (offline for > 5 min)"
      notify(d, sysAdminIds(d), {
        workspaceId: null,
        sessionId: null,
        eventType: "relay_disconnected",
        title: `Relay disconnected from ${d.config.relay.endpoint ?? "relay"}`,
      })
    }
    d.relay.updated = nowIso()
  })
}

export function simulateRelayCertErrorDemo() {
  mutate((d) => {
    if (!d.relay) return
    const active = activeLocalRelayCerts(d as Db)
    const targetKey = active.find((c) => c.certKey !== "console")?.certKey ?? active[0]?.certKey
    const target = targetKey ? d.relayTlsCerts.find((c) => c.certKey === targetKey) : undefined
    if (!target) return
    target.lastError = "Certificate verification timed out waiting for the DNS record to update."
    target.nextRetryAt = new Date(Date.now() + 10 * 60_000).toISOString()
    target.updated = nowIso()
    notify(d, sysAdminIds(d), {
      workspaceId: null,
      sessionId: null,
      eventType: "relay_cert_error",
      title: `HTTPS certificate renewal failed for ${target.sanDns}`,
    })
  })
}

export function toggleRelayAllowPublicDemo() {
  mutate((d) => {
    if (!d.relay) return
    d.relay.allowPublicSites = !d.relay.allowPublicSites
    d.relay.updated = nowIso()
    if (!d.relay.allowPublicSites) reconcileRelayPolicyDraft(d)
  })
}

export function simulateRelayConnectingDemo() {
  mutate((d) => {
    if (!d.relay) return
    d.relay.connectionStatus = d.relay.connectionStatus === "connecting" ? "connected_quic" : "connecting"
    d.relay.rttMs = d.relay.connectionStatus === "connecting" ? null : 17
    d.relay.updated = nowIso()
  })
}

/** After a page load: finish any web sandbox or app that was still starting. */
export function resumeWebSandboxes() {
  const db = getDb()
  for (const vm of db.webSandboxes) {
    if (vm.status === "starting") finishStarting(vm.workspaceId)
    else if (vm.status === "running")
      for (const x of db.webSites)
        if (x.workspaceId === vm.workspaceId && x.enabled && (x.process === "starting" || x.process === "restarting")) finishStarting(vm.workspaceId, x.id)
  }
}

export { webAdmission, siteUrl, customDomainVerifyTxt }

// ───────────────────────── notifications ─────────────────────────

export function markNotificationRead(id: ID, read = true) {
  mutate((db) => {
    const n = db.notifications.find((x) => x.id === id)
    if (n) n.read = read
  })
}

export function markAllNotificationsRead(userId: ID) {
  mutate((db) => {
    for (const n of db.notifications) if (n.userId === userId) n.read = true
  })
}

export function markSessionNotificationsRead(userId: ID, sessionId: ID) {
  const db = getDb()
  if (!db.notifications.some((n) => n.userId === userId && n.sessionId === sessionId && !n.read && n.eventType === "turn_completed")) return
  mutate((d) => {
    for (const n of d.notifications) if (n.userId === userId && n.sessionId === sessionId && n.eventType === "turn_completed") n.read = true
  })
}

const CHANNEL_KIND_LABEL: Record<NotificationChannel["kind"], string> = { webhook: "Webhook", slack_dm: "Slack DM", discord_dm: "Discord DM" }
const DM_PLATFORM: Partial<Record<NotificationChannel["kind"], Platform>> = { slack_dm: "slack", discord_dm: "discord" }

export type NotificationChannelInput = { label: string; url: string | null; events: string[]; enabled: boolean }

function channelEvents(events: string[]): Result<string[]> {
  const unique = [...new Set(events)]
  const known = unique.every((e) => (EVENT_TYPES as readonly string[]).includes(e))
  if (!unique.length || (!known && !(unique.length === 1 && unique[0] === "*"))) return fail("Choose at least one event, or all events.")
  return ok(unique)
}

function webhookUrl(url: string | null, previous: string): Result<string> {
  const next = url?.trim() || previous
  if (!next || !URL.canParse(next) || !/^https?:$/.test(new URL(next).protocol)) return fail("Enter the webhook's http(s) URL.")
  return ok(next)
}

function ownedChannel(db: Db, id: ID): NotificationChannel | null {
  const actor = activeActor(db)
  const c = db.notificationChannels.find((x) => x.id === id)
  if (!actor || !c) return null
  const w = c.ownerKind === "workspace" ? db.workspaces.find((x) => x.id === c.ownerId) : undefined
  return (c.ownerKind === "user" ? c.ownerId === actor.id : !!w && isWorkspaceAdmin(db, actor, w)) ? c : null
}

export function createNotificationChannel(
  input: NotificationChannelInput & { ownerKind: NotificationChannel["ownerKind"]; workspaceId: ID | null; kind: NotificationChannel["kind"] },
): Result<ID> {
  const db = getDb()
  const actor = activeActor(db)
  if (!actor) return fail("Your account is inactive or signed out.")
  const platform = DM_PLATFORM[input.kind]
  if (input.ownerKind === "workspace" && platform) return fail("Workspaces can only notify a webhook.")
  const w = input.ownerKind === "workspace" ? db.workspaces.find((x) => x.id === input.workspaceId) : undefined
  if (input.ownerKind === "workspace" && (!w || !isWorkspaceAdmin(db, actor, w))) return fail("Only a Workspace Admin can add workspace webhooks.")
  const ownerId = w ? w.id : actor.id
  const integration = platform ? db.integrations.find((i) => i.platform === platform) : undefined
  if (platform && !integration) return fail(`${CHANNEL_KIND_LABEL[input.kind].replace(" DM", "")} is not connected. Ask a System Admin to add the integration.`)
  if (platform && db.notificationChannels.some((c) => c.ownerKind === "user" && c.ownerId === ownerId && c.kind === input.kind))
    return fail(`You already have a ${CHANNEL_KIND_LABEL[input.kind]} channel.`)
  const url = platform ? ok("") : webhookUrl(input.url, "")
  if (!url.ok) return url
  const events = channelEvents(input.events)
  if (!events.ok) return events
  const id = uid("nch")
  mutate((d) => {
    d.notificationChannels.push({
      id,
      ownerKind: input.ownerKind,
      ownerId,
      kind: input.kind,
      integrationId: integration?.id ?? null,
      label: (!platform && input.label.trim().slice(0, 64)) || CHANNEL_KIND_LABEL[input.kind],
      url: url.value,
      events: events.value,
      enabled: input.enabled,
    })
  })
  return ok(id)
}

export function updateNotificationChannel(id: ID, input: NotificationChannelInput): Result {
  const db = getDb()
  const c = ownedChannel(db, id)
  if (!c) return fail("Notification channel not found.")
  const url = c.kind === "webhook" ? webhookUrl(input.url, c.url) : ok("")
  if (!url.ok) return url
  const events = channelEvents(input.events)
  if (!events.ok) return events
  mutate((d) => {
    const cur = d.notificationChannels.find((x) => x.id === id)!
    cur.url = url.value
    if (c.kind === "webhook") cur.label = input.label.trim().slice(0, 64) || CHANNEL_KIND_LABEL[c.kind]
    cur.events = events.value
    cur.enabled = input.enabled
  })
  return done()
}

export function deleteNotificationChannel(id: ID): Result {
  const db = getDb()
  if (!ownedChannel(db, id)) return fail("Notification channel not found.")
  mutate((d) => {
    d.notificationChannels = d.notificationChannels.filter((c) => c.id !== id)
  })
  return done()
}

/** Simulated delivery: hosts containing "fail" or "invalid" answer with an error, DMs need a linked account. */
export async function testNotificationChannel(id: ID): Promise<Result> {
  await new Promise((resolve) => setTimeout(resolve, 900))
  const db = getDb()
  const c = ownedChannel(db, id)
  if (!c) return fail("Notification channel not found.")
  const platform = DM_PLATFORM[c.kind]
  if (platform) {
    const owner = db.users.find((u) => u.id === c.ownerId)
    if (!db.integrations.some((i) => i.id === c.integrationId) || !owner?.externalIds[platform])
      return fail(`No ${CHANNEL_KIND_LABEL[c.kind].replace(" DM", "")} account is linked to this user yet. Ask a System Admin to link it.`)
    return done()
  }
  const host = URL.canParse(c.url) ? new URL(c.url).host : ""
  if (/fail|invalid/i.test(host)) return fail("The webhook answered 404.")
  return done()
}

export { groupName, workspaceMembers }
