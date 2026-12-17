// Mutations for container services and their volumes. Split from actions.ts; same rules apply.
import type { Draft } from "immer"

import { closeUnanswered, done, enforceQuotaDraft, fail, notify, ok, pushEvent, type Result } from "./actions"
import { nowIso, uid } from "./format"
import { resourceEligible, workspaceAdmins } from "./perms"
import {
  canUpdateService,
  diskReset,
  enabledServices,
  filledEnv,
  fullImage,
  hadCrashed,
  imageSizeMb,
  liveServiceSandboxes,
  missingSecrets,
  mountProblems,
  newDigest,
  presetFor,
  pruneProblem,
  registryCredentialProblem,
  serviceAdmission,
  serviceHost,
  serviceProblems,
  serviceSandboxOf,
  servicesOf,
  servicesOn,
  serviceSpecOf,
  serviceState,
  servicesUsageMb,
  shortDigest,
  volumeUsers,
} from "./services"
import { getDb, mutate } from "./store"
import type { ContainerService, Db, ID, ServiceSandbox, ServiceSpec, WebLogLine, Workspace } from "./types"
import { MAX_LOG_LINES, webOwnerProblem } from "./web"

type D = Draft<Db>
const DOWNLOAD_MS = 3600
const START_MS = 2400

const timers = new Map<ID, number>() // workspace id (whole sandbox) or service id → latest scheduled step
let seq = 0

const FEATURE_OFF = "Container services are turned off on this hortus server."

function log(service: Draft<ContainerService>, lines: { stream?: WebLogLine["stream"]; text: string }[]) {
  for (const l of lines) service.logs.push({ at: nowIso(), stream: l.stream ?? "out", text: l.text })
  if (service.logs.length > MAX_LOG_LINES) service.logs.splice(0, service.logs.length - MAX_LOG_LINES)
}

const startedLines = (s: Draft<ContainerService>) => [
  { text: `Starting ${s.image}${s.resolvedDigest ? ` (${shortDigest(s.resolvedDigest)})` : ""}` },
  { text: s.ports.length ? `Ready. Accepting connections on ${s.ports.map((p) => `${serviceHost(s.name)}:${p}`).join(", ")}` : "Ready." },
]

/** The sandbox row of a workspace, created stopped on first use. */
function boxOf(db: D, wid: ID): Draft<ServiceSandbox> {
  let box = db.serviceSandboxes.find((b) => b.workspaceId === wid)
  if (!box) {
    db.serviceSandboxes.push({ workspaceId: wid, status: "stopped", error: null, since: nowIso(), unusedImagesMb: 0 })
    box = db.serviceSandboxes[db.serviceSandboxes.length - 1]
  }
  return box
}

function syncDiskUsage(db: D, wid: ID) {
  const w = db.workspaces.find((x) => x.id === wid)
  if (w) w.usageMb.services = servicesUsageMb(db as Db, wid)
}

/** An image a service no longer uses stays on disk until someone removes unused images. */
function releaseImage(db: D, wid: ID, image: string) {
  const inUse = db.services.some((s) => s.workspaceId === wid && s.resolvedDigest && fullImage(s.image) === fullImage(image))
  if (!inUse) boxOf(db, wid).unusedImagesMb += imageSizeMb(image)
}

function crashDraft(db: D, s: Draft<ContainerService>, reason: string) {
  for (let i = 1; i <= 5; i++)
    log(s, [
      { stream: "err", text: reason },
      { stream: "err", text: `Exited with code 1. Restarting in ${2 ** (i - 1)}s (${i} of 5)` },
    ])
  log(s, [{ stream: "err", text: "Crashed 5 times within 5 minutes. Not restarting until someone restarts the service." }])
  s.process = "crash_loop"
  s.exitCode = 1
  const w = db.workspaces.find((x) => x.id === s.workspaceId)
  if (w) notify(db, workspaceAdmins(db, w), { workspaceId: w.id, sessionId: null, eventType: "service_crashed", title: `Service “${s.name}” in ${w.name}` })
}

/** The container was started: it's ready, or it keeps exiting because a password its image needs isn't set. */
function comeUpDraft(db: D, s: Draft<ContainerService>) {
  const missing = missingSecrets(db as Db, s)
  if (missing.length) return crashDraft(db, s, `${presetFor(s.image)?.label} can't start: ${missing.join(" and ")} is not set`)
  for (const v of db.serviceVolumes) if (!v.sizeMb && s.mounts.some((m) => m.volumeId === v.id && !m.readOnly)) v.sizeMb = 40
  s.process = "running"
  s.exitCode = null
  log(s, startedLines(s))
}

/** After a moment: a starting sandbox, or one starting service, is up. */
function finishStarting(wid: ID, serviceId?: ID) {
  const token = ++seq
  timers.set(serviceId ?? wid, token)
  setTimeout(() => {
    if (timers.get(serviceId ?? wid) !== token) return
    timers.delete(serviceId ?? wid)
    mutate((db) => {
      const box = db.serviceSandboxes.find((b) => b.workspaceId === wid)
      if (!box || box.status === "stopped") return
      if (box.status === "starting") Object.assign(box, { status: "running", since: nowIso(), error: null })
      for (const s of db.services) {
        if (s.workspaceId !== wid || !s.enabled || s.process !== "starting" || (serviceId && s.id !== serviceId)) continue
        if (!s.resolvedDigest) {
          s.resolvedDigest = newDigest(s.image)
          log(s, [{ text: `Downloaded ${fullImage(s.image)}` }])
        }
        if (s.lastError === "image_pull_failed") s.lastError = null
        comeUpDraft(db, s)
      }
      syncDiskUsage(db, wid)
      enforceQuotaDraft(db, wid)
    })
  }, START_MS)
}

/** Downloads an image while the current version keeps running, then swaps it in. The volumes stay attached. */
function download(wid: ID, serviceId: ID, failing = false) {
  const token = ++seq
  timers.set(serviceId, token)
  setTimeout(() => {
    if (timers.get(serviceId) !== token) return
    timers.delete(serviceId)
    mutate((db) => {
      const s = db.services.find((x) => x.id === serviceId)
      const w = db.workspaces.find((x) => x.id === wid)
      const box = db.serviceSandboxes.find((b) => b.workspaceId === wid)
      if (!s || !w || !s.enabled || !box || box.status !== "running" || s.process !== "updating") return
      if (failing) {
        const wasRunning = !hadCrashed(s)
        s.process = wasRunning ? "running" : "crash_loop"
        s.lastError = "image_pull_failed"
        log(s, [
          { stream: "err", text: `Could not download ${fullImage(s.image)}: not found, or sign-in required` },
          { stream: "err", text: wasRunning ? "The previous version keeps running." : "The service wasn't changed and still isn't running." },
        ])
        notify(db, workspaceAdmins(db, w), {
          workspaceId: wid,
          sessionId: null,
          eventType: "service_update_failed",
          title: `Service “${s.name}” in ${w.name}`,
        })
        return
      }
      // Until now the old version was in use, unless the image itself was changed (then it's already released).
      const replaced = !!s.resolvedDigest
      s.resolvedDigest = null
      if (replaced) releaseImage(db, wid, s.image)
      s.resolvedDigest = newDigest(s.image)
      s.lastError = null
      log(s, [{ text: `Downloaded ${fullImage(s.image)}. Replacing the container…` }])
      comeUpDraft(db, s)
      syncDiskUsage(db, wid)
      enforceQuotaDraft(db, wid)
    })
  }, DOWNLOAD_MS)
}

function bootDraft(db: D, wid: ID) {
  Object.assign(boxOf(db, wid), { status: "starting", error: null, since: nowIso() })
  for (const s of db.services)
    if (s.workspaceId === wid && s.enabled) {
      timers.delete(s.id)
      s.process = "starting"
    }
  finishStarting(wid)
}

/** Stops a workspace's service sandbox. `error` says why when hortus (not a person) stopped it. */
export function stopServiceSandboxDraft(db: D, wid: ID, error: string | null, notifyAdmins = false) {
  const box = db.serviceSandboxes.find((b) => b.workspaceId === wid)
  if (!box || box.status === "stopped") return
  timers.delete(wid)
  for (const s of db.services) if (s.workspaceId === wid) timers.delete(s.id)
  Object.assign(box, { status: "stopped", error, since: nowIso() })
  const w = db.workspaces.find((x) => x.id === wid)
  if (notifyAdmins && w) notify(db, workspaceAdmins(db, w), { workspaceId: wid, sessionId: null, eventType: "service_vm_stopped", title: w.name })
}

/** After a change: start the sandbox if a service was just turned on, stop it if none is on. */
function syncSandboxDraft(db: D, wid: ID, turnedOn: boolean) {
  const box = db.serviceSandboxes.find((b) => b.workspaceId === wid)
  const live = !!box && box.status !== "stopped"
  const on = db.services.some((s) => s.workspaceId === wid && s.enabled)
  if (turnedOn && on && !live) bootDraft(db, wid)
  else if (!on && live) stopServiceSandboxDraft(db, wid, null)
  syncDiskUsage(db, wid)
}

/** Runs from revalidate(): turns off services whose credentials became unusable and stops sandboxes whose owner can't run them. */
export function revalidateServices(db: D, w: Draft<Workspace>) {
  const box = db.serviceSandboxes.find((b) => b.workspaceId === w.id)
  const live = !!box && box.status !== "stopped"
  let revoked = false
  for (const s of db.services) {
    if (s.workspaceId !== w.id || !s.enabled) continue
    const usable = (id: ID) => {
      const c = db.credentials.find((x) => x.id === id)
      return c && c.kind === "env" && w.enabledCredentialIds.includes(id) && resourceEligible(db, w, c) ? c : null
    }
    const registry = s.registryCredentialId ? usable(s.registryCredentialId) : undefined
    if (s.credentialIds.every(usable) && registry !== null) continue
    s.enabled = false
    s.lastError = "credential_revoked"
    revoked = true
    log(s, [{ text: "Stopped (a credential it uses was turned off or deleted)" }])
    notify(db, workspaceAdmins(db, w), {
      workspaceId: w.id,
      sessionId: null,
      eventType: "credential_revoked",
      title: `Service “${s.name}” in ${w.name}`,
      consoleUrl: `/w/${w.id}/services`,
    })
  }
  const owner = webOwnerProblem(db as Db, w as Workspace)
  if (live && owner) return stopServiceSandboxDraft(db, w.id, owner)
  // The credential may still be in the sandbox's memory: start a clean one for the remaining services.
  if (revoked && live) {
    stopServiceSandboxDraft(db, w.id, null)
    if (servicesOn(db as Db) && db.services.some((s) => s.workspaceId === w.id && s.enabled)) bootDraft(db, w.id)
  }
}

/** Checks a service's settings; returns the cleaned-up spec or the first problem. */
export function validateService(db: Db, w: Workspace, spec: ServiceSpec, id: ID | null): Result<ServiceSpec> {
  const clean: ServiceSpec = {
    ...serviceSpecOf(spec),
    name: spec.name.trim(),
    image: spec.image.trim(),
    entrypoint: spec.entrypoint.trim(),
    command: spec.command.trim(),
    healthcheck: spec.healthcheck.trim(),
    ports: [...spec.ports].sort((a, b) => a - b),
    env: filledEnv(spec.env),
    mounts: spec.mounts.map((m) => ({ ...m, newName: m.volumeId ? "" : m.newName.trim(), mountPath: m.mountPath.trim() })),
  }
  const problems = serviceProblems(db, w, clean, id ?? undefined)
  if (problems.mounts)
    for (let i = 0; i < clean.mounts.length; i++) {
      const p = mountProblems(db, w, clean.mounts, i, id ?? undefined)
      const why = p.volume ?? p.path
      if (why) return fail(`Volume ${i + 1}: ${why}`)
    }
  const first = Object.values(problems)[0]
  if (first) return fail(first)
  const max = db.config.services.max_services_per_workspace
  if (!id && servicesOf(db, w.id).length >= max) return fail(`A workspace can have at most ${max} services. Delete one first.`)
  return ok(clean)
}

/** Writes a validated spec: creates new volumes, remembers who used detached ones. Returns the service's id. */
function writeServiceDraft(db: D, wid: ID, id: ID | null, spec: ServiceSpec, enabled: boolean, userId: ID | null): Draft<ContainerService> {
  const mounts = spec.mounts.map((m) => {
    if (m.volumeId) return { ...m }
    const volumeId = uid("vol")
    db.serviceVolumes.push({
      id: volumeId,
      workspaceId: wid,
      name: m.newName,
      lastServiceName: spec.name,
      createdBy: userId,
      created: nowIso(),
      updated: nowIso(),
      sizeMb: 0,
    })
    return { ...m, volumeId, newName: "" }
  })
  for (const m of mounts) {
    const volume = db.serviceVolumes.find((v) => v.id === m.volumeId)
    if (volume) volume.lastServiceName = spec.name
  }
  const cur = id ? db.services.find((s) => s.id === id) : undefined
  if (cur) {
    Object.assign(cur, spec, { mounts, enabled, updated: nowIso() })
    return cur
  }
  db.services.push({
    ...spec,
    mounts,
    id: uid("svc"),
    workspaceId: wid,
    createdBy: userId,
    enabled,
    resolvedDigest: null,
    lastError: null,
    created: nowIso(),
    updated: nowIso(),
    process: "starting",
    exitCode: null,
    logs: [],
  })
  return db.services[db.services.length - 1]
}

const startKey = (s: ServiceSpec) =>
  JSON.stringify([
    s.name,
    s.entrypoint,
    s.command,
    s.ports,
    s.env,
    s.credentialIds,
    s.healthcheck,
    s.memoryMb,
    s.mounts.map((m) => [m.volumeId, m.mountPath, m.readOnly]),
  ])

/** Creates or edits a service (Workspace Admins). Turning it on starts the service sandbox if needed. */
export function saveService(wid: ID, id: ID | null, spec: ServiceSpec, enabled: boolean, userId: ID): Result<ID> {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  if (!servicesOn(db)) return fail(`${FEATURE_OFF} You can still turn services off or delete them.`)
  const cur = id ? db.services.find((s) => s.id === id) : undefined
  if (id && !cur) return fail("This service no longer exists.")
  const v = validateService(db, w, spec, id)
  if (!v.ok) return v
  if (enabled && !cur?.enabled) {
    const why = serviceAdmission(db, w)
    if (why) return fail(why)
  }
  let savedId = id ?? ""
  mutate((d) => {
    const before = cur && serviceSpecOf(cur)
    const s = writeServiceDraft(d, wid, id, v.value, enabled, userId)
    savedId = s.id
    const imageChanged = !!before && before.image !== s.image
    const running = serviceSandboxOf(d as Db, wid)?.status === "running"
    if (cur?.enabled && !enabled) log(s, [{ text: "Stopped (service turned off)" }])
    if (enabled && !cur?.enabled) {
      s.lastError = null
      s.process = "starting"
      if (imageChanged) swapImage(d, s, before!.image)
      if (running) finishStarting(wid, s.id)
    } else if (enabled && running && imageChanged) {
      log(s, [{ text: `Downloading ${fullImage(s.image)}…${hadCrashed(s) ? "" : " The previous version keeps running."}` }])
      swapImage(d, s, before!.image)
      s.process = "updating"
      download(wid, s.id)
    } else if (enabled && running && (startKey(before!) !== startKey(s) || s.process === "crash_loop")) {
      log(s, [{ text: "Settings changed. Restarting…" }])
      s.process = "starting"
      finishStarting(wid, s.id)
    } else if (imageChanged) swapImage(d, s, before!.image)
    syncSandboxDraft(d, wid, enabled && !cur?.enabled)
  })
  return ok(savedId)
}

/** The image of a service was changed: the new one has yet to be downloaded, and the old one may no longer be used. */
function swapImage(db: D, s: Draft<ContainerService>, oldImage: string) {
  const had = !!s.resolvedDigest
  s.resolvedDigest = null
  if (had) releaseImage(db, s.workspaceId, oldImage)
}

export function setServiceEnabled(id: ID, enabled: boolean): Result {
  const db = getDb()
  const service = db.services.find((s) => s.id === id)
  const w = service && db.workspaces.find((x) => x.id === service.workspaceId)
  if (!service || !w) return fail("This service no longer exists.")
  if (enabled) {
    if (!servicesOn(db)) return fail(FEATURE_OFF)
    const v = validateService(db, w, service, id)
    if (!v.ok) return v
    const why = serviceAdmission(db, w)
    if (why) return fail(why)
  }
  mutate((d) => {
    const s = d.services.find((x) => x.id === id)!
    s.enabled = enabled
    s.updated = nowIso()
    if (enabled) {
      s.lastError = null
      s.process = "starting"
      if (serviceSandboxOf(d as Db, w.id)?.status === "running") finishStarting(w.id, id)
    } else {
      timers.delete(id)
      log(s, [{ text: "Stopped (service turned off)" }])
    }
    syncSandboxDraft(d, w.id, enabled)
  })
  return done()
}

/** Deletes a service. Its volumes stay, detached. */
export function deleteService(id: ID) {
  mutate((d) => {
    const s = d.services.find((x) => x.id === id)
    if (!s) return
    timers.delete(id)
    for (const m of s.mounts) {
      const volume = d.serviceVolumes.find((v) => v.id === m.volumeId)
      if (volume) volume.lastServiceName = s.name
    }
    d.services = d.services.filter((x) => x.id !== id)
    if (s.resolvedDigest) releaseImage(d, s.workspaceId, s.image)
    syncSandboxDraft(d, s.workspaceId, false)
  })
}

/** Restarts one turned-on service with the image it already has (any member). */
export function restartService(id: ID): Result {
  const db = getDb()
  const service = db.services.find((s) => s.id === id)
  if (!service) return fail("This service no longer exists.")
  if (!servicesOn(db)) return fail(FEATURE_OFF)
  if (!service.enabled) return fail("This service is turned off. A Workspace Admin can turn it on.")
  const box = serviceSandboxOf(db, service.workspaceId)
  if (!box || box.status === "stopped") return fail("The service sandbox is stopped. A Workspace Admin can start it.")
  if (service.process === "updating") return fail("A new image is being downloaded. Wait until it has finished.")
  mutate((d) => {
    const s = d.services.find((x) => x.id === id)!
    log(s, [{ text: "Restarting…" }])
    s.process = "starting"
    if (box.status === "running") finishStarting(service.workspaceId, id)
  })
  return done()
}

/** Downloads the newest version of a service's image and swaps it in (Workspace Admins). */
export function updateServiceImage(id: ID, failing = false): Result {
  const db = getDb()
  const service = db.services.find((s) => s.id === id)
  const w = service && db.workspaces.find((x) => x.id === service.workspaceId)
  if (!service || !w) return fail("This service no longer exists.")
  if (!servicesOn(db)) return fail(FEATURE_OFF)
  const state = serviceState(db, service)
  if (state === "updating") return fail("A new image is already being downloaded.")
  if (!canUpdateService(state)) return fail("Turn the service on and start the service sandbox first.")
  const registry = service.registryCredentialId ? db.credentials.find((c) => c.id === service.registryCredentialId) : null
  if (registry && registryCredentialProblem(registry))
    return fail(`“${registry.name}” can't be used to download images. ${registryCredentialProblem(registry)}`)
  mutate((d) => {
    const s = d.services.find((x) => x.id === id)!
    log(s, [{ text: `Downloading ${fullImage(s.image)}…${hadCrashed(s) ? "" : " The current version keeps running."}` }])
    s.process = "updating"
  })
  download(w.id, id, failing)
  return done()
}

// ───────────────────────── volumes & disk ─────────────────────────

/** Deletes a volume no service uses, with everything in it (Workspace Admins). */
export function deleteVolume(id: ID): Result {
  const db = getDb()
  const volume = db.serviceVolumes.find((v) => v.id === id)
  if (!volume) return fail("This volume no longer exists.")
  const users = volumeUsers(db, id)
  if (users.length) return fail(`${volume.name} is used by ${users.map((u) => u.service.name).join(", ")}. Remove it there first.`)
  mutate((d) => {
    d.serviceVolumes = d.serviceVolumes.filter((v) => v.id !== id)
    syncDiskUsage(d, volume.workspaceId)
  })
  return done()
}

/** Removes images no service uses. Returns how many MB that freed. */
export function removeUnusedImages(wid: ID): Result<number> {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  const why = pruneProblem(db, w)
  if (why) return fail(why)
  const freed = serviceSandboxOf(db, wid)?.unusedImagesMb ?? 0
  mutate((d) => {
    boxOf(d, wid).unusedImagesMb = 0
    syncDiskUsage(d, wid)
  })
  return ok(freed)
}

/** Erases the services disk. When forced, also turns every service off and deletes every volume. */
export function resetServicesDisk(wid: ID): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  const { forced, blocked } = diskReset(db, w)
  if (blocked) return fail(blocked)
  mutate((d) => {
    for (const s of d.services) {
      if (s.workspaceId !== wid) continue
      s.resolvedDigest = null
      if (!forced) continue
      s.enabled = false
      s.lastError = "disk_reset"
      s.mounts = []
    }
    if (forced) d.serviceVolumes = d.serviceVolumes.filter((v) => v.workspaceId !== wid)
    Object.assign(boxOf(d, wid), { error: null, unusedImagesMb: 0, since: nowIso() })
    syncDiskUsage(d, wid)
  })
  return done()
}

// ───────────────────────── service sandbox ─────────────────────────

export function startServiceSandbox(wid: ID): Result {
  const db = getDb()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w) return fail("Workspace not found.")
  if (!enabledServices(db, wid).length) return fail("Turn on at least one service first.")
  const why = serviceAdmission(db, w)
  if (why) return fail(why)
  mutate((d) => bootDraft(d, wid))
  return done()
}

/** Stops a service sandbox by hand. When a System Admin from outside the workspace does it, its Workspace Admins are told. */
export function stopServiceSandbox(wid: ID, byUserId: ID) {
  mutate((d) => {
    const w = d.workspaces.find((x) => x.id === wid)
    const byWorkspaceAdmin = !!w && workspaceAdmins(d, w).includes(byUserId)
    stopServiceSandboxDraft(d, wid, byWorkspaceAdmin ? "stopped_manually" : "stopped_by_system_admin", !byWorkspaceAdmin)
    for (const s of d.services) if (s.workspaceId === wid && s.enabled) log(s, [{ text: "Stopped (service sandbox stopped)" }])
  })
}

export function restartServiceSandbox(wid: ID): Result {
  const db = getDb()
  if (!servicesOn(db)) return fail(FEATURE_OFF)
  if (!enabledServices(db, wid).length) return fail("Turn on at least one service first.")
  const box = serviceSandboxOf(db, wid)
  if (!box || box.status === "stopped") return startServiceSandbox(wid)
  mutate((d) => {
    for (const s of d.services) if (s.workspaceId === wid && s.enabled) log(s, [{ text: "Restarting (service sandbox restarted)…" }])
    bootDraft(d, wid)
  })
  return done()
}

// ───────────────────────── server-wide ─────────────────────────

/** Turns container services on or off for the whole server (System Admins). */
export function setServicesFeature(on: boolean) {
  mutate((d) => {
    const wasOn = d.config.services.enabled
    d.config.services.enabled = on
    if (!on) {
      for (const box of d.serviceSandboxes) if (box.status !== "stopped") stopServiceSandboxDraft(d, box.workspaceId, "services_off")
      for (const a of d.approvals) {
        if (a.status !== "pending" || a.kind !== "service_register") continue
        const s = d.sessions.find((x) => x.id === a.sessionId)
        a.status = "voided"
        a.decidedAt = nowIso()
        for (const n of d.notifications) if (n.sessionId === a.sessionId && n.eventType === "service_approval_needed") n.read = true
        if (!s) continue
        closeUnanswered(d, s, "voided")
        pushEvent(d, s, "system_notice", {
          text: "Container services were turned off on this server, so the request to add one was cancelled.",
          tag: "revoked",
        })
        s.status = "waiting"
      }
    } else if (!wasOn) {
      // Like a server start: bring back workspaces that have services turned on.
      for (const w of d.workspaces) {
        const box = d.serviceSandboxes.find((b) => b.workspaceId === w.id)
        if (
          d.services.some((s) => s.workspaceId === w.id && s.enabled) &&
          (!box || (box.status === "stopped" && (!box.error || box.error === "services_off"))) &&
          !webOwnerProblem(d as Db, w as Workspace) &&
          liveServiceSandboxes(d as Db).length < d.config.vm.max_service
        )
          bootDraft(d, w.id)
      }
    }
  })
}

/** Empties the server-wide cache of public images. Returns how many MB that freed. */
export function purgeImageCache(): number {
  const freed = getDb().imageCacheMb
  mutate((d) => void (d.imageCacheMb = 0))
  return freed
}

// ───────────────────────── agent & demo ─────────────────────────

/** Turns an approved request_service into a service. Used by the approval flow. */
export function createServiceFromApproval(db: D, wid: ID, spec: ServiceSpec, userId: ID): ID {
  const s = writeServiceDraft(db, wid, null, spec, true, userId)
  if (serviceSandboxOf(db as Db, wid)?.status === "running") finishStarting(wid, s.id)
  syncSandboxDraft(db, wid, true)
  return s.id
}

/** Used by the simulated agent's service_restart: the service comes back up. */
export function markServiceRestartedDraft(db: D, id: ID) {
  const s = db.services.find((x) => x.id === id)
  if (!s || !s.enabled) return
  log(s, [{ text: "Restarting…" }])
  comeUpDraft(db, s)
}

/** Demo only: a service exits over and over, so hortus stops restarting it. */
export function simulateServiceCrash(id: ID) {
  mutate((d) => {
    const s = d.services.find((x) => x.id === id)
    if (!s || !s.enabled) return
    timers.delete(id)
    crashDraft(d, s, "FATAL: could not write to /data: No space left on device")
  })
}

/** Demo only: the sandbox crashes repeatedly, or its disk turns out to be damaged. */
export function simulateServiceSandboxFailure(wid: ID, error: "vm_crash_loop" | "service_disk_fsck_failed") {
  mutate((d) => {
    stopServiceSandboxDraft(d, wid, error, true)
    const text =
      error === "vm_crash_loop" ? "Service sandbox crashed 5 times in 10 minutes and was stopped." : "The services disk is damaged and couldn't be repaired."
    for (const s of d.services) if (s.workspaceId === wid && s.enabled) log(s, [{ stream: "err", text }])
  })
}

/** After a page load: finish whatever was still starting or downloading. */
export function resumeServiceSandboxes() {
  const db = getDb()
  for (const box of db.serviceSandboxes) {
    if (box.status === "starting") finishStarting(box.workspaceId)
    else if (box.status === "running")
      for (const s of enabledServices(db, box.workspaceId)) {
        if (s.process === "starting") finishStarting(box.workspaceId, s.id)
        else if (s.process === "updating") download(box.workspaceId, s.id)
      }
  }
}
