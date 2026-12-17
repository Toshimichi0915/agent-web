import { plural } from "./format"
import { envCollisions } from "./perms"
import { diskUsedMb } from "./ssh"
import type { ContainerService, Credential, Db, EnvVar, ID, ServiceMount, ServiceSandbox, ServiceSpec, ServiceVolume, Workspace } from "./types"
import { siteCredentials, SUBDOMAIN_RE, webOwnerProblem } from "./web"

export const MAX_PORTS = 8
export const MIN_SERVICE_MEMORY_MB = 64
export const MIN_STOP_GRACE_S = 5
export const MAX_STOP_GRACE_S = 60
export const DEFAULT_STOP_GRACE_S = 10
const SERVICE_DOMAIN = "service.hortus"
const VOLUME_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const RESERVED_PATHS = ["/proc", "/sys", "/dev", "/run/hortus-secrets", "/run/hortus-podman", "/mnt/services", "/mnt/scratch"]
const TRANSPORT_PREFIXES = ["dir:", "oci:", "oci-archive:", "docker-archive:", "containers-storage:", "docker:", "docker-daemon:"]

const bytes = (text: string) => new TextEncoder().encode(text).length

// ───────────────────────── state ─────────────────────────

export type ServiceState = "off" | "feature_off" | "stopped" | "starting" | "updating" | "running" | "crash_loop"

export const SERVICE_STATE_LABEL: Record<ServiceState, string> = {
  off: "Off",
  feature_off: "Services off",
  stopped: "Stopped",
  starting: "Starting",
  updating: "Updating",
  running: "Running",
  crash_loop: "Keeps crashing",
}

export const servicesOn = (db: Db) => db.config.services.enabled
export const servicesOf = (db: Db, workspaceId: ID) => db.services.filter((s) => s.workspaceId === workspaceId)
export const volumesOf = (db: Db, workspaceId: ID) => db.serviceVolumes.filter((v) => v.workspaceId === workspaceId)
export const serviceSandboxOf = (db: Db, workspaceId: ID): ServiceSandbox | undefined => db.serviceSandboxes.find((b) => b.workspaceId === workspaceId)
export const liveServiceSandboxes = (db: Db) => db.serviceSandboxes.filter((v) => v.status !== "stopped")
export const enabledServices = (db: Db, workspaceId: ID) => servicesOf(db, workspaceId).filter((s) => s.enabled)
export const showServices = (db: Db, w: Workspace) => servicesOn(db) || servicesOf(db, w.id).length > 0 || volumesOf(db, w.id).length > 0

export function serviceState(db: Db, service: ContainerService): ServiceState {
  if (!service.enabled) return "off"
  if (!servicesOn(db)) return "feature_off"
  const box = serviceSandboxOf(db, service.workspaceId)
  if (!box || box.status === "stopped") return "stopped"
  if (box.status === "starting") return "starting"
  return service.process
}

/** Whether a service was crashing before its image update began. Its exit code stays until it runs again. */
export const hadCrashed = (s: Pick<ContainerService, "exitCode">) => s.exitCode !== null

export const canRestartService = (state: ServiceState) => state === "starting" || state === "running" || state === "crash_loop"
export const canUpdateService = (state: ServiceState) => state === "running" || state === "crash_loop"

export const serviceHost = (name: string) => `${name}.${SERVICE_DOMAIN}`
export const serviceAddresses = (s: Pick<ServiceSpec, "name" | "ports">) => s.ports.map((port) => `${serviceHost(s.name)}:${port}`)
export const shortDigest = (digest: string) => digest.replace(/^sha256:/, "").slice(0, 12)

/** Services that mount a volume, with how they mount it. */
export const volumeUsers = (db: Db, volumeId: ID): { service: ContainerService; mount: ServiceMount }[] =>
  db.services.flatMap((service) => service.mounts.filter((m) => m.volumeId === volumeId).map((mount) => ({ service, mount })))

export const volumeName = (db: Db, mount: ServiceMount) =>
  mount.volumeId ? (db.serviceVolumes.find((v) => v.id === mount.volumeId)?.name ?? "a deleted volume") : mount.newName.trim()

// ───────────────────────── why things can't happen ─────────────────────────

const HOST_DISK_LOW = "The hortus server is low on disk space. Ask a System Admin to free some up."

/** Why a workspace's service sandbox can't start right now, or null. */
export function serviceAdmission(db: Db, w: Workspace): string | null {
  if (!servicesOn(db)) return "Container services are turned off on this hortus server."
  const owner = webOwnerProblem(db, w)
  if (owner === "user_disabled") return "The owner of this workspace is disabled, so its services can't run."
  if (owner === "no_active_admin") return "This group has no active Workspace Admin, so its services can't run."
  const box = serviceSandboxOf(db, w.id)
  if (box && box.status !== "stopped") return null
  if (box?.error === "service_disk_fsck_failed")
    return "The services disk is damaged and couldn't be repaired, so services can't start. Reset the services disk to start over."
  if (db.hostFreeDiskMb < db.config.workspaces.min_free_disk_mb) return HOST_DISK_LOW
  if (diskUsedMb(w) >= w.quotaMb) return "This workspace is over its disk quota. Free up space first."
  const max = db.config.vm.max_service
  if (liveServiceSandboxes(db).length >= max)
    return `This server runs at most ${plural(max, "service sandbox", "service sandboxes")} at once, and other workspaces are using ${max === 1 ? "it" : "them all"}. Ask a System Admin to raise the limit, or try again later.`
  return null
}

/** Why the services disk can't be erased right now, or null. `forced` also erases volumes and turns services off. */
export function diskReset(db: Db, w: Workspace): { forced: boolean; blocked: string | null } {
  const box = serviceSandboxOf(db, w.id)
  if (box && box.status !== "stopped") return { forced: false, blocked: "Stop the service sandbox first." }
  const volumes = volumesOf(db, w.id).length
  const on = enabledServices(db, w.id).length
  if (!volumes && !on) return { forced: false, blocked: null }
  if (box?.error === "service_disk_fsck_failed" || !servicesOn(db)) return { forced: true, blocked: null }
  return { forced: false, blocked: "Turn off every service and delete every volume first." }
}

/** Why unused images can't be removed right now, or null. Works while the sandbox is stopped, so a full workspace can free up space. */
export function pruneProblem(db: Db, w: Workspace): string | null {
  const box = serviceSandboxOf(db, w.id)
  if (!box || box.status === "stopped") {
    if (!volumesOf(db, w.id).length && !enabledServices(db, w.id).length) return null
    if (!servicesOn(db)) return "Container services are turned off on this server. Delete every volume and turn off every service first, or reset the disk."
    if (box?.error === "service_disk_fsck_failed") return "The services disk is damaged. Reset it instead."
    if (db.hostFreeDiskMb < db.config.workspaces.min_free_disk_mb) return HOST_DISK_LOW
    if (liveServiceSandboxes(db).length >= db.config.vm.max_service) return "All service sandboxes on this server are in use. Try again later."
    return null
  }
  if (box.status === "starting") return "Wait until the service sandbox has started."
  if (enabledServices(db, w.id).some((s) => s.process === "updating" || s.process === "starting")) return "Wait until the current image download has finished."
  return null
}

// ───────────────────────── arguments ─────────────────────────

/** Splits a command line into arguments like a shell would (quotes and \ only). Null when a quote isn't closed. */
export function parseArgs(text: string): string[] | null {
  const args: string[] = []
  let current: string | null = null
  let quote: string | null = null
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === quote) quote = null
      else if (c === "\\" && quote === '"' && /["\\$`]/.test(text[i + 1] ?? "")) current += text[++i]
      else current += c
    } else if (c === "'" || c === '"') {
      quote = c
      current ??= ""
    } else if (/\s/.test(c)) {
      if (current !== null) args.push(current)
      current = null
    } else {
      current ??= ""
      if (c === "\\") {
        if (i + 1 >= text.length) return null
        current += text[++i]
      } else current += c
    }
  }
  if (quote) return null
  if (current !== null) args.push(current)
  return args
}

function argsProblem(text: string, maxCount: number, maxBytes: number): string | null {
  if (!text.trim()) return null
  if (text.includes("\0")) return "It can't contain a NUL byte."
  const args = parseArgs(text)
  if (!args) return "A quote isn't closed, or it ends with a \\."
  if (args.length > maxCount) return `Use at most ${maxCount} arguments.`
  return bytes(JSON.stringify(args)) > maxBytes ? `Use at most ${maxBytes / 1024} KB.` : null
}

// ───────────────────────── images ─────────────────────────

/** Splits "ghcr.io/acme/db:1" into its registry and the rest. Images without a registry come from Docker Hub. */
export function imageParts(image: string): { registry: string; path: string } {
  const [first, ...rest] = image.split("/")
  if (rest.length && (/[.:]/.test(first) || first === "localhost")) return { registry: first.toLowerCase(), path: rest.join("/") }
  return { registry: "docker.io", path: rest.length ? image : `library/${image}` }
}

export const fullImage = (image: string) => {
  const { registry, path } = imageParts(image.trim())
  return `${registry}/${path}`
}

/** Whether a registry host is really a service or web app of this hortus server. */
export function isHostedHere(db: Db, registry: string): boolean {
  const host = registry.replace(/:\d+$/, "")
  const base = db.config.web.base_domain
  return /^198\.1[89]\./.test(host) || host.endsWith(`.${SERVICE_DOMAIN}`) || (!!base && host.endsWith(`.${base}`))
}

export function imageProblem(db: Db, raw: string): string | null {
  const image = raw.trim()
  if (!image) return "Enter an image, such as postgres:17."
  if (/\s/.test(image) || image.includes("\0")) return "The image can't contain spaces or line breaks."
  if (bytes(image) > 512) return "Use at most 512 characters."
  if (image.startsWith("-")) return "The image can't start with -."
  if (image.includes("://") || TRANSPORT_PREFIXES.some((p) => image.toLowerCase().startsWith(p)))
    return "Enter just the image, such as ghcr.io/acme/db:1, without https:// or docker:."
  const { registry, path } = imageParts(image)
  if (!/^[a-z0-9]+(?:[._-]+[a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-]+[a-z0-9]+)*)*(?::[\w][\w.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/.test(path))
    return "That isn't a valid image. Use lowercase, with an optional :tag, such as postgres:17."
  if (isHostedHere(db, registry)) return "Images can't come from services or web apps that run on this hortus server."
  const allowed = db.config.services.allowed_registries
  if (allowed && !allowed.includes(registry)) return `Images from ${registry} aren't allowed on this server. Allowed: ${allowed.join(", ")}.`
  return null
}

// ───────────────────────── registry sign-in ─────────────────────────

/** Why a credential can't be used to download images, or null. */
export function registryCredentialProblem(c: Credential): string | null {
  const value = (key: string) => c.env.find((e) => e.key === key)?.value ?? ""
  const config = value("DOCKER_AUTH_CONFIG")
  if (config) {
    try {
      const auths = (JSON.parse(config) as { auths?: unknown }).auths
      if (auths && typeof auths === "object") return null
    } catch {
      // handled below
    }
    return "DOCKER_AUTH_CONFIG isn't valid."
  }
  return value("REGISTRY_USERNAME") && value("REGISTRY_PASSWORD") ? null : "It needs REGISTRY_USERNAME and REGISTRY_PASSWORD, or DOCKER_AUTH_CONFIG."
}

export const registryCredentials = (db: Db, w: Workspace) => siteCredentials(db, w).filter((c) => !registryCredentialProblem(c))

// ───────────────────────── mounts ─────────────────────────

export function mountPathProblem(path: string): string | null {
  if (!path) return "Enter where the service keeps its data, such as /data."
  if (!path.startsWith("/")) return "Start with /, such as /data."
  if (path.length < 2) return "Use a folder, not the whole container."
  if (bytes(path) > 1024) return "Use at most 1,024 characters."
  // eslint-disable-next-line no-control-regex
  if (/[\\:,\u0000-\u001f\u007f]/.test(path)) return "Don't use \\, :, commas or control characters."
  if (path.endsWith("/") || path.includes("//")) return "Remove the extra /."
  if (path.split("/").some((part) => part === "." || part === "..")) return "Don't use . or .. in the path."
  const taken = RESERVED_PATHS.find((p) => path === p || path.startsWith(`${p}/`))
  return taken ? `${taken} is used by the system. Choose another folder.` : null
}

/** Problems of one volume row of a service form: what's wrong with the volume and with the folder. */
export function mountProblems(db: Db, w: Workspace, mounts: ServiceMount[], i: number, serviceId?: ID): { volume?: string; path?: string } {
  const m = mounts[i]
  const others = mounts.filter((_, j) => j !== i)
  const path = m.mountPath.trim()
  const out: { volume?: string; path?: string } = {}
  if (m.volumeId) {
    const volume = db.serviceVolumes.find((v) => v.id === m.volumeId && v.workspaceId === w.id)
    if (!volume) out.volume = "This volume no longer exists."
    else if (others.some((o) => o.volumeId === m.volumeId)) out.volume = "Add each volume only once."
    else if (!m.readOnly) {
      const writer = volumeUsers(db, m.volumeId).find((u) => u.service.id !== serviceId && !u.mount.readOnly)
      if (writer) out.volume = `${writer.service.name} already writes to ${volume.name}. Make it read-only here, or pick another volume.`
    }
  } else {
    const name = m.newName.trim()
    if (!name) out.volume = "Enter a name for the new volume."
    else if (!VOLUME_NAME_RE.test(name)) out.volume = "Use lowercase letters, digits, dots, - and _, starting with a letter or digit."
    else if (volumesOf(db, w.id).some((v) => v.name === name)) out.volume = `A volume named ${name} already exists. Pick it from the list, or use another name.`
    else if (others.some((o) => !o.volumeId && o.newName.trim() === name)) out.volume = "Another new volume here has the same name."
  }
  const bad = mountPathProblem(path) ?? (others.some((o) => o.mountPath.trim() === path) ? "Each volume needs its own folder." : null)
  if (bad) out.path = bad
  return out
}

// ───────────────────────── the whole form ─────────────────────────

export type ServiceProblems = Partial<
  Record<"name" | "image" | "ports" | "entrypoint" | "command" | "env" | "credentials" | "registry" | "healthcheck" | "memory" | "grace" | "mounts", string>
>

export const maxServiceMemory = (db: Db) => db.config.vm.service_mem_mb - 256

/** Variables without the rows nobody filled in. */
export const filledEnv = (env: EnvVar[]) => env.filter((e) => e.key || e.value)

function envProblem(env: EnvVar[], credentials: Credential[]): string | undefined {
  const seen = new Set<string>()
  for (const { key, value } of env) {
    if (!ENV_KEY_RE.test(key)) return key ? `${key} isn't a valid name. Use letters, digits and _, not starting with a digit.` : "Every variable needs a name."
    if (value.includes("\0")) return `The value of ${key} can't contain a NUL byte.`
    if (seen.has(key)) return `${key} is listed twice.`
    seen.add(key)
    const owner = credentials.find((c) => c.env.some((e) => e.key === key))
    if (owner) return `The credential ${owner.name} already sets ${key}. Remove it from one of them.`
  }
  return bytes(JSON.stringify(Object.fromEntries(env.map((e) => [e.key, e.value])))) > 8192 ? "All variables together can be at most 8 KB." : undefined
}

export function serviceProblems(db: Db, w: Workspace, spec: ServiceSpec, serviceId?: ID): ServiceProblems {
  const name = spec.name.trim()
  const usable = siteCredentials(db, w)
  const chosen = usable.filter((c) => spec.credentialIds.includes(c.id))
  const registry = spec.registryCredentialId ? usable.find((c) => c.id === spec.registryCredentialId) : null
  const newVolumes = spec.mounts.filter((m) => !m.volumeId).length
  const maxVolumes = db.config.services.max_volumes_per_workspace
  const maxMemory = maxServiceMemory(db)
  const problems: ServiceProblems = {
    name: !name
      ? "Enter a name."
      : !SUBDOMAIN_RE.test(name)
        ? "Use lowercase letters, digits and -, at most 63, and don't start or end with -."
        : servicesOf(db, w.id).some((s) => s.id !== serviceId && s.name === name)
          ? `This workspace already has a service named ${name}.`
          : undefined,
    image: imageProblem(db, spec.image) ?? undefined,
    ports: spec.ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)
      ? "Enter ports from 1 to 65535, separated by commas."
      : new Set(spec.ports).size !== spec.ports.length
        ? "A port is listed twice."
        : spec.ports.length > MAX_PORTS
          ? `Use at most ${MAX_PORTS} ports.`
          : undefined,
    entrypoint: argsProblem(spec.entrypoint, 32, 1024) ?? undefined,
    command: argsProblem(spec.command, 64, 4096) ?? undefined,
    env: envProblem(filledEnv(spec.env), chosen),
    credentials: spec.credentialIds.some((id) => !usable.some((c) => c.id === id))
      ? "A credential is no longer available in this workspace. Untick it."
      : envCollisions(chosen).length
        ? "Two credentials set the same variable. Untick one of them."
        : undefined,
    registry:
      registry === undefined
        ? "This credential is no longer available in this workspace. Pick another one."
        : registry
          ? (registryCredentialProblem(registry) ?? undefined)
          : undefined,
    healthcheck: bytes(spec.healthcheck) > 1024 ? "Use at most 1 KB." : undefined,
    memory:
      spec.memoryMb !== null && !(Number.isInteger(spec.memoryMb) && spec.memoryMb >= MIN_SERVICE_MEMORY_MB && spec.memoryMb <= maxMemory)
        ? `Enter ${MIN_SERVICE_MEMORY_MB} to ${maxMemory} MB, or leave it empty.`
        : undefined,
    grace:
      Number.isInteger(spec.stopGraceS) && spec.stopGraceS >= MIN_STOP_GRACE_S && spec.stopGraceS <= MAX_STOP_GRACE_S
        ? undefined
        : `Enter ${MIN_STOP_GRACE_S} to ${MAX_STOP_GRACE_S} seconds.`,
    mounts: spec.mounts.some((_, i) => Object.keys(mountProblems(db, w, spec.mounts, i, serviceId)).length > 0)
      ? "Check the volumes."
      : newVolumes && volumesOf(db, w.id).length + newVolumes > maxVolumes
        ? `A workspace can have at most ${maxVolumes} volumes. Use an existing one, or delete one you don't need.`
        : undefined,
  }
  return Object.fromEntries(Object.entries(problems).filter(([, v]) => v)) as ServiceProblems
}

export const emptyService = (): ServiceSpec => ({
  name: "",
  image: "",
  entrypoint: "",
  command: "",
  ports: [],
  env: [],
  credentialIds: [],
  registryCredentialId: null,
  healthcheck: "",
  memoryMb: null,
  stopGraceS: DEFAULT_STOP_GRACE_S,
  mounts: [],
})

export const serviceSpecOf = (s: ServiceSpec): ServiceSpec => ({
  name: s.name,
  image: s.image,
  entrypoint: s.entrypoint,
  command: s.command,
  ports: [...s.ports],
  env: s.env.map((e) => ({ ...e })),
  credentialIds: [...s.credentialIds],
  registryCredentialId: s.registryCredentialId,
  healthcheck: s.healthcheck,
  memoryMb: s.memoryMb,
  stopGraceS: s.stopGraceS,
  mounts: s.mounts.map((m) => ({ ...m })),
})

// ───────────────────────── templates ─────────────────────────

export type ServicePreset = {
  id: string
  label: string
  match: RegExp // recognizes the image, with or without a registry
  mountPath: string
  spec: Pick<ServiceSpec, "name" | "image" | "ports" | "command" | "healthcheck">
  needs: string[] // secret variables the image can't start without
}

export const SERVICE_PRESETS: ServicePreset[] = [
  {
    id: "postgres",
    label: "PostgreSQL",
    match: /(^|\/)(postgres|pgvector|postgis)(?=[:@]|$)/,
    mountPath: "/var/lib/postgresql/data",
    spec: { name: "postgres", image: "postgres:17", ports: [5432], command: "", healthcheck: "pg_isready -U postgres" },
    needs: ["POSTGRES_PASSWORD"],
  },
  {
    id: "redis",
    label: "Redis",
    match: /(^|\/)(redis|valkey)(?=[:@]|$)/,
    mountPath: "/data",
    spec: { name: "redis", image: "redis:8", ports: [6379], command: "redis-server --appendonly yes", healthcheck: "redis-cli ping" },
    needs: [],
  },
  {
    id: "mysql",
    label: "MySQL",
    match: /(^|\/)(mysql|mariadb)(?=[:@]|$)/,
    mountPath: "/var/lib/mysql",
    spec: { name: "mysql", image: "mysql:8.4", ports: [3306], command: "", healthcheck: "mysqladmin ping -h 127.0.0.1" },
    needs: ["MYSQL_ROOT_PASSWORD"],
  },
  {
    id: "mongodb",
    label: "MongoDB",
    match: /(^|\/)mongo(?=[:@]|$)/,
    mountPath: "/data/db",
    spec: { name: "mongodb", image: "mongo:8", ports: [27017], command: "", healthcheck: "mongosh --quiet --eval 'db.runCommand({ ping: 1 })'" },
    needs: [],
  },
  {
    id: "minio",
    label: "MinIO",
    match: /(^|\/)minio(?=[:@]|$)/,
    mountPath: "/data",
    spec: { name: "minio", image: "minio/minio:latest", ports: [9000, 9001], command: "server /data --console-address :9001", healthcheck: "" },
    needs: [],
  },
]

export const presetFor = (image: string) => SERVICE_PRESETS.find((p) => p.match.test(image.trim()))

/** A volume name that isn't taken, such as postgres-data or postgres-data-2. */
export function freeVolumeName(db: Db, w: Workspace, base: string, taken: string[] = []): string {
  const used = new Set([...volumesOf(db, w.id).map((v) => v.name), ...taken])
  const name = `${base || "service"}-data`
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? name : `${name}-${i}`
    if (!used.has(candidate)) return candidate
  }
}

export function applyPreset(db: Db, w: Workspace, preset: ServicePreset, chosenName?: string): ServiceSpec {
  const names = new Set(servicesOf(db, w.id).map((s) => s.name))
  let name = chosenName || preset.spec.name
  for (let i = 2; !chosenName && names.has(name); i++) name = `${preset.spec.name}-${i}`
  return {
    ...emptyService(),
    ...preset.spec,
    name,
    ports: [...preset.spec.ports],
    mounts: [{ volumeId: null, newName: freeVolumeName(db, w, name), mountPath: preset.mountPath, readOnly: false }],
  }
}

/** Secret variables a well-known image can't start without and that nothing sets yet. */
export function missingSecrets(db: Db, spec: ServiceSpec): string[] {
  const set = new Set([
    ...spec.env.map((e) => e.key),
    ...db.credentials.filter((c) => spec.credentialIds.includes(c.id)).flatMap((c) => c.env.map((e) => e.key)),
  ])
  return (presetFor(spec.image)?.needs ?? []).filter((key) => !set.has(key) && !set.has(`${key}_FILE`))
}

const SECRET_KEY_RE = /(PASS(WORD|WD)?|SECRET|TOKEN|API_?KEY|PRIVATE_KEY|CREDENTIALS?)$/i
export const looksSecret = (env: EnvVar[]) => env.filter((e) => e.value && SECRET_KEY_RE.test(e.key)).map((e) => e.key)

// ───────────────────────── mock sizes ─────────────────────────

function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

export const imageSizeMb = (image: string) => 60 + (hash(fullImage(image)) % 240)

export function newDigest(image: string): string {
  let out = ""
  for (let i = 0; out.length < 64; i++) out += hash(`${image}:${Date.now()}:${Math.random()}:${i}`).toString(16).padStart(8, "0")
  return `sha256:${out.slice(0, 64)}`
}

/** What the services disk uses: volumes, the images in use and the ones nothing uses any more. */
export function servicesUsageMb(db: Db, workspaceId: ID): number {
  const images = new Set(servicesOf(db, workspaceId).flatMap((s) => (s.resolvedDigest ? [fullImage(s.image)] : [])))
  return (
    volumesOf(db, workspaceId).reduce((sum: number, v: ServiceVolume) => sum + v.sizeMb, 0) +
    [...images].reduce((sum, image) => sum + imageSizeMb(image), 0) +
    (serviceSandboxOf(db, workspaceId)?.unusedImagesMb ?? 0)
  )
}
