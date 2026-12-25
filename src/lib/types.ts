// Domain model for the hortus Console mock. Shapes mirror the hortus SQLite schema;
// encrypted blobs are represented by their decrypted (mock) contents.
import type { LlmApi, LlmEffort, LlmRole, ModelPrice } from "./llm"

export type { LlmApi, LlmEffort, LlmRole, ModelPrice }

export type ID = string
export type Confidentiality = "PUBLIC" | "PRIVATE"
export type Integrity = "CLEAN" | "TAINTED"
export type Platform = "slack" | "discord" | "github"
export type Role = "system_admin" | "member"
export type Mode = "plan" | "execution"
export type Scope = "global" | `group:${string}` | `user:${string}`

export type Principal = { kind: "user" | "group"; id: ID }

export type User = {
  id: ID
  username: string
  role: Role
  customInstructions: string // <= 16 KB personal cross-workspace instructions
  disabled: boolean
  hasPassword: boolean
  externalIds: Partial<Record<Platform, string>>
  created: string
}

/** A personal skill owned by one user (user_skills). Available across all workspaces they belong to. */
export type UserSkill = {
  id: ID
  userId: ID
  name: string // [a-z0-9][a-z0-9._-]{0,63}
  description: string // <= 1024 B
  bodyMd: string // non-blank, <= 32 KB
  disableModelInvocation: boolean // when true, only runs when invoked with /
  userInvocable: boolean // when false, hidden from / menu
  argumentHint: string // <= 256 B
  created: string
  updated: string
}

export type Passkey = {
  id: ID
  userId: ID
  device: string
  created: string
  lastUse: string | null
}

export type SshKey = {
  id: ID
  userId: ID
  name: string
  type: string // e.g. ssh-ed25519
  publicKey: string
  fingerprint: string // SHA256:...
  created: string
  lastUse: string | null
}

/** A user's private SSH sandbox on one workspace (one per workspace and user). */
export type SshSandbox = {
  workspaceId: ID
  userId: ID
  keyIds: ID[] // keys that signed in to the connections this sandbox served
  remoteIp: string
  connections: number // open SSH/SFTP connections; 0 = idle, kept for a while so the next connect is fast
  connectedAt: string
  idleSince: string | null
}

/** How the Console sees an SSH sandbox (derived from SshSandbox by shellsOf in lib/ssh). */
export type SshServer = { host: string; port: number; hostKeyFingerprint: string | null }
export type ShellConnection = { id: number; keyName: string; address: string; since: string }
export type ShellSandbox = {
  workspaceId: ID
  userId: ID
  state: "starting" | "connected" | "idle"
  keyIds: ID[]
  connections: ShellConnection[]
  stopsAt: string | null
}

/** A web app hosted from a workspace (workspace_web_sites), plus mock runtime state. */
export type WebVisibility = "private" | "public"
export type CacheMode = "static_assets" | "respect_origin" | "bypass"
export type CustomDomainStatus = "pending_dns" | "provisioning_tls" | "active" | "paused_quota" | "paused_private" | "paused_disabled" | "blocked" | "error"
export type CustomDomainWwwStatus = "disabled" | "pending_dns" | "provisioning_tls" | "active" | "error"
export type CustomDomainError =
  | "dns_txt_missing"
  | "dns_target_mismatch"
  | "dns_mixed_ips"
  | "domain_in_use"
  | "domain_reclaimed"
  | "caa_forbidden"
  | "acme_failed"
  | "acme_rate_limited"
  | "txt_expiring"
  | "blocked_domain"
  | "custom_domains_disabled"
  | "quota_exceeded"
  | "invalid_domain"
  | "duplicate_domain"
  | "private_site_disallowed"

export type ObservedDns = {
  cname: string | null
  a: string[]
  aaaa: string[]
  txtMatched: boolean
  unexpectedIps: string[]
  caaWarning: string | null
}

export type SubdomainEdgeTls = {
  status: "provisioning_tls" | "active" | "error"
  error: CustomDomainError | null
  message: string | null
  certSha256: string | null
  certNotAfter: string | null
  checkedAt: string
}

export type WebSiteSpec = {
  name: string
  subdomain: string // empty = generate one
  command: string
  port: number
  cwd: string // relative to /workspace
  visibility: WebVisibility
  cacheMode?: CacheMode // public edge cache preset (effective on public sites when edge delivery is active)
  credentialIds: ID[] // env credentials only
}
export type WebSiteProcess = "starting" | "running" | "restarting" | "crash_loop"
export type WebLogLine = { at: string; stream: "out" | "err"; text: string }
export type WebSite = Omit<WebSiteSpec, "cacheMode"> & {
  id: ID
  workspaceId: ID
  createdBy: ID | null
  cacheMode: CacheMode
  customDomain: string | null
  customDomainWwwRedirect: boolean
  customDomainStatus: CustomDomainStatus | null
  customDomainWwwStatus: CustomDomainWwwStatus | null
  customDomainError: CustomDomainError | null
  customDomainCertNotAfter: string | null
  customDomainCertSha256: string | null
  enabled: boolean
  lastError: string | null // e.g. credential_revoked, relay_quota_exceeded, relay_site_blocked, relay_public_unverified
  created: string
  updated: string
  // mock runtime & in-memory Relay diagnostic state
  process: WebSiteProcess
  exitCode: number | null
  logs: WebLogLine[] // host-side ring buffer, secrets already hidden
  customDomainWwwError?: CustomDomainError | null
  customDomainWwwCertNotAfter?: string | null
  customDomainObserved?: ObservedDns | null
  customDomainObservedWww?: ObservedDns | null
  customDomainCheckedAt?: string | null
  subdomainEdgeTls?: SubdomainEdgeTls | null
  lastCachePurgeAt?: string | null
}

/** Hybrid E2EE + L7 Edge Relay (hrp/1) state & cached policy (relay_state + live runtime). */
export type RelayPlan = "free" | "paid" | "oss"
export type RelayTransport = "auto" | "quic" | "ws"
export type RelayCapability = "dns01_wildcard" | "tls_alpn01" | "l7_public_edge" | "custom_domains"
export type RelayConnectionStatus =
  "connected_quic" | "connected_ws" | "connecting" | "draining" | "reconnecting" | "disconnected" | "config_mismatch" | "restart_required"

export type EdgeDnsTargets = {
  cnameTarget: string | null
  ipv4: string[]
  ipv6: string[]
  acmeAccountUri: string | null
}

export type RelayState = {
  instanceId: string
  consoleHost: string
  webBaseDomain: string | null
  tunnelPublicKey: string // 43-char unpadded base64url Ed25519 pubkey
  plan: RelayPlan
  maxWebSites: number // 0 = unlimited (wire cap 256)
  allowPublicSites: boolean
  l7PublicEdge: boolean
  customDomainsCapable: boolean
  customDomainsAllowed: boolean
  maxCustomDomains: number // 0 = unlimited when allowed (wire cap 48)
  blockedSni: { subdomain: string; reason: string }[]
  blockedDomains: { domain: string; reason: string }[]
  edgeDnsTargets: EdgeDnsTargets | null
  upgradeUrl: string | null // null on OSS Relay — hides all billing UI
  graceUntil: string | null
  enrolledAt: string
  updated: string
  // live runtime tunnel state
  connectionStatus: RelayConnectionStatus
  rttMs: number | null
  relayId: string
  capabilities: RelayCapability[]
  localAcmeAccountUrl: string | null
  lastError: string | null
}

/** Local encrypted E2EE TLS certificate managed on hortusd (relay_tls_certs). */
export type RelayTlsCert = {
  certKey: "console" | "web_wildcard" | `site:${string}`
  kind: "console" | "web_wildcard" | "web_site"
  directoryUrl: string
  sanDns: string
  issuerMethod: "dns-01" | "tls-alpn-01" | null
  certSha256: string | null
  notBefore: string | null
  notAfter: string | null
  lastError: string | null
  nextRetryAt: string | null
  updated: string
}

/** The one web sandbox per workspace that runs all of its turned-on web apps. */
export type WebSandbox = {
  workspaceId: ID
  status: "starting" | "running" | "stopped"
  error: string | null // why it stopped, if hortus stopped it
  since: string
}

/** Where a container service keeps a volume. volumeId null = create a new volume called newName when saved. */
export type ServiceMount = { volumeId: ID | null; newName: string; mountPath: string; readOnly: boolean }
export type EnvVar = { key: string; value: string }

/** A long-running container, such as a database, that a workspace runs (workspace_services). */
export type ServiceSpec = {
  name: string // also its address: <name>.service.hortus
  image: string
  entrypoint: string // shell-style arguments; empty = the image's own
  command: string // shell-style arguments; empty = the image's own
  ports: number[] // TCP; empty for workers that don't accept connections
  env: EnvVar[] // not secret
  credentialIds: ID[] // env credentials only
  registryCredentialId: ID | null // only used to download the image
  healthcheck: string // empty = only check that the ports accept connections
  memoryMb: number | null // null = no limit of its own
  stopGraceS: number
  mounts: ServiceMount[]
}
export type ServiceProcess = "starting" | "updating" | "running" | "crash_loop"
export type ContainerService = ServiceSpec & {
  id: ID
  workspaceId: ID
  createdBy: ID | null
  enabled: boolean
  resolvedDigest: string | null // sha256:… of the image in use; null until it was downloaded
  lastError: "credential_revoked" | "image_pull_failed" | "disk_reset" | null
  created: string
  updated: string
  // mock runtime state
  process: ServiceProcess
  exitCode: number | null
  logs: WebLogLine[]
}

/** Persistent storage for container services. Outlives the services that use it. */
export type ServiceVolume = {
  id: ID
  workspaceId: ID
  name: string
  lastServiceName: string | null // the service that used it last
  createdBy: ID | null
  created: string
  updated: string
  sizeMb: number // mock: only shown while the service sandbox runs
}

/** The one service sandbox per workspace that runs all of its turned-on container services. */
export type ServiceSandbox = WebSandbox & {
  unusedImagesMb: number // old images that "Remove unused images" frees
}

export type EnrollCode = {
  id: ID // short hash prefix shown in the UI; plaintext is only shown once
  role: Role
  createdBy: ID | null
  expiresAt: string
  created: string
}

export type ConsoleSession = {
  id: ID
  userId: ID
  device: string
  address: string
  created: string
  lastSeen: string
  current?: boolean
}

export type Group = {
  id: ID
  name: string
  created: string
  members: { userId: ID; isAdmin: boolean }[]
}

export type LlmProvider = {
  name: string // 'anthropic' | 'openai' | 'openrouter' | 'search:brave' | ...
  kind: "llm" | "search"
  api: LlmApi | null // null for search providers
  baseUrl: string | null
  hasKey?: boolean
  readPages?: boolean
  options?: Record<string, string>
  updated: string
}

export type ProviderModelOption = { id: string; contextTokens?: number; usdPerMtok?: ModelPrice; priceSource?: "provider" | "catalog" }

export type Integration = {
  id: ID
  name: string
  platform: Platform
  config: Record<string, string>
  created: string
  updated: string
}

export type CidrRule = { cidr: string; ports: number[] }
export type DnsZone = { zone: string; resolver: string }

export type FsNode = {
  name: string
  type: "dir" | "file" | "symlink" | "other"
  children?: FsNode[]
  content?: string
  size?: number
  modified?: string
  hasGit?: boolean
  binary?: boolean
}

export type GitFileChange = {
  path: string
  status: "M" | "A" | "D" | "??" | "R"
  staged: boolean
  diff: string
}

export type GitRepo = {
  path: string // relpath inside /workspace
  branch: string
  ahead: number
  behind: number
  changes: GitFileChange[]
}

export type Workspace = {
  id: ID
  name: string
  ownerKind: "user" | "group"
  ownerId: ID
  quotaMb: number
  egressAllowCidrs: CidrRule[]
  alwaysEnableSafetyChecks: boolean
  customInstructions: string // <= 16 KB Workspace Admin-managed workspace instructions
  approvalPolicy: "actor_or_admin" | "any_member"
  sshEnabled: boolean // set by Workspace Admins
  sshAllowInternalEgress: boolean // set by System Admins only
  webAllowInternalEgress: boolean // set by System Admins only
  serviceAllowInternalEgress: boolean // set by System Admins only
  maxDailyUsd: number
  dailyUsd: number
  defaultSessionUsd: number | null
  defaultPlanTimeLimitMin?: number | null
  defaultExecutionTimeLimitMin?: number | null
  modelPresetId: ID | null // null = follow the instance's default model preset
  configInvalid: boolean
  configInvalidReason: string | null
  created: string
  // workspace_resources
  enabledDatasourceIds: ID[]
  enabledCredentialIds: ID[]
  enabledMcpServerIds: ID[]
  // mock runtime state
  usageMb: { workspace: number; cache: number; uploads: number; services: number }
  sshHomesMb: Record<ID, number> // per-member SSH home folder size
  files: FsNode
  repos: GitRepo[]
}

export type Upload = {
  id: ID
  workspaceId: ID
  uploadedBy: ID | null
  filename: string
  mimeType: string
  sizeBytes: number
  piFlagged: boolean
  created: string
}

export type DatasourceKind = "slack" | "discord" | "github" | "push" | "workspace_logs"

export type Datasource = {
  id: ID
  name: string
  kind: DatasourceKind
  ownerWorkspaceId: ID | null
  integrationId: ID | null
  confidentiality: Confidentiality
  integrity: Integrity
  sourceConfig: string // JSON text of non-secret selectors
  tokenHint: string | null // push datasources: hash prefix of the ingest token
  syncError?: string | null
  lastSync: string | null
  docCount: number
  acl: Principal[]
  created: string
}

export type TriggerMode = "mention" | "dm" | "all"

export type TriggerChannel = {
  id: ID
  name: string
  integrationId: ID
  platform: Platform
  externalChannelId: string
  confidentiality: Confidentiality
  integrity: Integrity
  triggerMode: TriggerMode
  workspaceId: ID | null
  acl: Principal[]
  created: string
}

export type EnvEntry = { key: string; value: string; secret: boolean }
export type HeaderEntry = { name: string; value: string; secret: boolean }
export type StorageDomain = { domain: string; cookies: number; origins: number }

export type LoginVm = {
  id: ID
  userId: ID
  targetScope: Scope
  targetCredentialId: ID | null
  workspaceId: ID | null
  startUrl: string
  signedIn: boolean
  created: string
  expiresAt: string
}
export type LoginVmPreview = { domains: StorageDomain[]; captured: StorageDomain[] }

export type Credential = {
  id: ID
  scope: Scope
  name: string
  createdBy: ID | null
  kind: "env" | "storage_state"
  description: string
  confidentiality: Confidentiality
  targetDomains: string[]
  env: EnvEntry[]
  storage: StorageDomain[]
  acl: Principal[]
  created: string
  updated: string
}

export type McpServer = {
  id: ID
  scope: Scope
  name: string
  createdBy: ID | null
  url: string
  headers: HeaderEntry[]
  confidentiality: Confidentiality
  integrity: Integrity
  description: string
  acl: Principal[]
  tools: string[] // mock: tool names discovered from the server
  created: string
  updated: string
}

export type ScheduleMode = Mode | "script"
export type CheckKind = "none" | "command" | "http" | "web_site" | "datasource"
export type CheckedKind = Exclude<CheckKind, "none">
export type RetriggerPolicy = "cooldown" | "on_transition"
export const CHECK_STATUSES = [
  "ok",
  "failed",
  "triggered",
  "suppressed_threshold",
  "suppressed_overlap",
  "suppressed_transition",
  "suppressed_cooldown",
  "suppressed_daily_cap",
  "suppressed_paused",
  "suppressed_budget",
  "suppressed_config_invalid",
  "skipped_vm_busy",
  "skipped_quota",
  "skipped_disk_low",
  "check_error",
] as const
export type CheckStatus = (typeof CHECK_STATUSES)[number]

export type CheckConfig = {
  url?: string
  method?: "GET" | "HEAD"
  path?: string
  expectStatus?: [number, number]
  expectSubstring?: string
  failSubstring?: string
  query?: string
}

export type ScheduleSpec = {
  name: string
  mode: ScheduleMode
  prompt: string
  credentialIds: ID[]
  mcpServerIds: ID[]
  rrule: string
  dtstart: string // local date-time without zone, e.g. 2026-11-01T02:00:00
  tzid: string
  maxRuntimeMin: number
  checkKind: CheckKind
  checkCommand: string
  checkCwd: string
  checkTimeoutS: number
  checkCredentialIds: ID[]
  checkConfig: CheckConfig | null
  checkWebSiteId: ID | null
  checkDatasourceId: ID | null
  triggerAfterFailures: number
  cooldownMin: number
  retriggerPolicy: RetriggerPolicy
  maxTriggersPerDay: number
}

export type ScheduleBody = ScheduleSpec & { enabled: boolean }

export type Schedule = ScheduleSpec & {
  id: ID
  workspaceId: ID
  createdByUserId: ID | null
  enabled: boolean
  revision: number
  activeSessionId: ID | null
  lastFireAt: string | null
  lastSkip: { at: string; reason: string } | null
  consecutiveFailures: number
  consecutiveCheckErrors: number
  lastCheckAt: string | null
  lastCheckStatus: CheckStatus | null
  lastTriggerAt: string | null
  triggersToday: number // mock: counted for the UTC day of lastTriggerAt (see triggersToday in lib/checks)
  triggeredSinceOk: boolean // mock: server-side state for on_transition
  lastError: string | null // e.g. credential_revoked | resource_revoked | schedule_unauthorized
  created: string
}

export type ScheduleCheckRun = {
  id: number
  scheduleId: ID
  checkKind: CheckedKind
  mode: ScheduleMode
  status: CheckStatus
  repeatCount: number
  lastSeenAt: string
  exitCode: number | null
  signal: string | null
  error: string | null
  durationMs: number
  manual: boolean
  dryRun: boolean
  confidentiality: Confidentiality
  output: string
  triggeredSessionId: ID | null
  created: string
}

export type CheckSandbox = {
  workspaceId: ID
  status: "starting" | "running" | "draining"
  since: string
  lastUsedAt: string
  runningChecks: number
  scheduleIds: ID[]
}

export type SessionStatus = "queued" | "running" | "awaiting_approval" | "classifier_halted" | "waiting" | "done" | "failed" | "aborted"

export type AccessKind =
  "datasource" | "web" | "web_logs" | "service_logs" | "trigger_channel" | "rollback" | "upload" | "browser" | "mcp" | "schedule_check" | "schedule_logs"

export type Access = {
  sourceKind: AccessKind
  sourceRef: string
  confidentiality: Confidentiality
  integrity: Integrity
  piFlagged: boolean
  firstSeen: string
}

/** An AGENTS.md file loaded into a session (at the start of a phase, or later when the agent opens its folder). */
export type LoadedInstruction = {
  path: string // e.g. /workspace/api/AGENTS.md
  canonicalPath: string // e.g. api/AGENTS.md
  sha256: string
  bytes: number
  truncated?: boolean
  truncatedByBudget?: boolean
}

export type AvailableSkillSummary = {
  source: "personal" | "workspace"
  name: string
  handle: string
  path?: string
  canonicalPath?: string
  description: string
}

export type EventKind =
  | "user_msg"
  | "trigger_msg"
  | "workspace_context_snapshot"
  | "skill_invocation"
  | "assistant_msg"
  | "tool_call"
  | "tool_result"
  | "classifier_decision"
  | "mode_transition"
  | "system_notice"
  | "context_compaction"

export type EventPayload = {
  // user_msg
  text?: string
  userId?: ID
  attachmentIds?: ID[]
  // trigger_msg
  sourceChannelId?: ID
  author?: string
  confidentiality?: Confidentiality
  integrity?: Integrity
  piFlagged?: boolean
  // workspace_context_snapshot
  actorUserId?: ID | null
  snapshotTrigger?: "start" | "phase_reset" | "actor_handoff"
  cwd?: string // the session's working folder ('' = /workspace)
  userCustomInstructions?: string
  workspaceCustomInstructions?: string
  loadedInstructions?: LoadedInstruction[]
  seenInstructions?: string[] // `${canonicalPath}:${sha256}` incl. identical worktree copies, so they aren't loaded twice
  multiRepoIndex?: string[]
  availableSkills?: AvailableSkillSummary[]
  // skill_invocation
  skillSource?: "personal" | "workspace"
  skillName?: string
  skillHandle?: string
  skillPath?: string
  canonicalPath?: string
  skillDir?: string
  skillArgs?: string
  argsTruncated?: boolean
  bodyMd?: string
  // tool_call / tool_result
  callId?: string
  name?: string
  args?: Record<string, unknown>
  output?: string
  isError?: boolean
  synthetic?: boolean
  screenshot?: { title: string; url: string }
  resolvedTargetPath?: string
  injectedInstructions?: LoadedInstruction[]
  // classifier_decision
  gate?: "A" | "B" | "C"
  allowed?: boolean
  decision?: "allow" | "deny"
  stage?: 1 | 2
  reasoning?: string
  override?: "allow_once" | "deny_continue"
  // mode_transition
  from?: Mode
  to?: Mode
  phaseReset?: boolean
  reason?: string
  // system_notice
  tag?: string
  limit?: "budget_usd"
  followUpOf?: ID
  check?: CheckNotice
  refused?: boolean
  invalid?: boolean
  // context_compaction
  summary?: string
  trigger?: "auto" | "manual"
  // subagent tool_call / tool_result / system_notice[subagent_results]
  runIds?: ID[]
  background?: boolean
  detached?: boolean
}

export type SessionEvent = {
  id: ID
  seq: number
  mode: Mode
  kind: EventKind
  payload: EventPayload
  tokensIn: number
  tokensOut: number
  usd: number
  created: string
}

export type SubagentStatus = "running" | "completed" | "max_turns_reached" | "cancelled" | "interrupted" | "halted" | "failed" | "aborted"

export type SubagentEventKind = "task_prompt" | "assistant_msg" | "tool_call" | "tool_result" | "classifier_decision" | "system_notice"

/** One entry of a subagent's own transcript (subagent_events). Shaped like a session event so the same renderers work. */
export type SubagentEvent = Omit<SessionEvent, "kind"> & { kind: SubagentEventKind }

/** A subagent run started by the parent agent's `subagent` tool (subagent_runs), plus mock runtime state. */
export type SubagentRun = {
  id: ID
  sessionId: ID
  actorUserId: ID | null
  batchId: string // last_parent_tool_call_id: the parent tool call that started (or last resumed) it
  executionMode: "foreground" | "background"
  mode: Mode
  agentName: string // 'explore' | 'general' | workspace custom agent handle
  agentSource: "builtin" | "workspace"
  agentPath: string | null // workspace-relative path of a custom agent file
  description: string
  prompt: string
  cwd: string
  modelTier: "inherit" | "fast"
  modelResolved: string
  status: SubagentStatus
  deliveredAt: string | null // null while running or waiting to be reported back to the parent agent
  turnsUsed: number
  maxTurns: number
  resumeCount: number
  usageUsd: number
  piFlagged: boolean
  browser: boolean // holds the sandbox's browser
  summary: string
  error: string | null
  stoppedBy?: ID | null // who pressed Stop, when error = cancelled_by_user
  created: string
  finished: string | null
  // mock runtime state
  activeTool: string | null
  events: SubagentEvent[]
}

export type SafetyReason = "always" | "workspace_network" | "server_network" | "credentials" | "connectors" | "private_data" | "earlier_access"

export type CheckNotice = { scheduleId: ID; scheduleName: string; checkKind: CheckedKind; result: string; durationMs: number }

export type PendingMessage = {
  id: ID
  userId: ID
  text: string
  attachmentIds: ID[]
  created: string
  returned: boolean
}

export const MAX_TIME_LIMIT_MIN = 24 * 60

export type Session = {
  id: ID
  workspaceId: ID
  initiatorUserId: ID | null
  currentActorUserId: ID | null
  triggerChannelId: ID | null
  scheduleId: ID | null
  isScheduled: boolean
  schedulePrompt: string | null
  entryMode: "plan" | "direct_execution"
  cwd: string // working folder relative to /workspace ('' = /workspace). Chosen at start; scheduled and chat-started sessions use ''
  mode: Mode
  status: SessionStatus
  title: string
  workspaceRead: boolean
  approvedPlanMd: string | null
  approvedCredentialIds: ID[]
  approvedMcpServerIds: ID[]
  classifierConsecutiveDenies: number
  classifierTotalDenies: number
  classifierDenyCap: number
  budgetUsd: number
  usageUsd: number
  ownTimeLimitMin: number | null
  activeRuntimeS: number
  runStarted: string | null
  error: string | null
  created: string
  updated: string
  closed: string | null
  // mock runtime state
  events: SessionEvent[]
  accesses: Access[]
  queueReason: string | null
  vmWarm: boolean
  pendingMessages: PendingMessage[]
  subagentRuns: SubagentRun[]
  reportAt: string | null // when finished background subagents are reported back to the agent (short settle delay)
  sourceSessionId?: ID | null // follow-up origin
  safety?: "on" | "off" | "web_restricted"
  safetyReasons?: SafetyReason[]
}

export type ApprovalKind =
  | "plan_to_execution"
  | "add_credential"
  | "add_mcp_server"
  | "rollback_to_plan"
  | "schedule_register"
  | "web_site_register"
  | "service_register"
  | "classifier_override"

export type GateBFinding = { severity: "info" | "warn"; text: string; span?: string }

export type ApprovalPayload = {
  // plan_to_execution
  planMd?: string
  credentialIds?: ID[]
  mcpServerIds?: ID[]
  gateB?: GateBFinding[]
  taintedTriggerOnly?: boolean
  // add_credential / add_mcp_server / rollback_to_plan
  credentialId?: ID
  mcpServerId?: ID
  reason?: string
  // schedule_register
  schedule?: ScheduleSpec & { scheduleId?: ID }
  originMode?: Mode
  // web_site_register
  site?: WebSiteSpec
  // service_register
  service?: ServiceSpec
  // classifier_override
  callId?: string
  tool?: string
  args?: Record<string, unknown>
  reasoning?: string
  gate?: "A" | "C"
}

export type Approval = {
  id: ID
  kind: ApprovalKind
  sessionId: ID
  requestedBy: ID | null
  payload: ApprovalPayload
  status: "pending" | "approved" | "rejected" | "voided"
  decidedBy: ID | null
  reason: string | null
  created: string
  decidedAt: string | null
}

export const EVENT_TYPES = [
  "turn_completed",
  "plan_approval_needed",
  "credential_approval_needed",
  "mcp_approval_needed",
  "rollback_approval_needed",
  "schedule_approval_needed",
  "web_site_approval_needed",
  "service_approval_needed",
  "classifier_halted",
  "workspace_config_invalid",
  "resource_revoked",
  "credential_revoked",
  "session_completed",
  "session_failed",
  "budget_or_timeout_reached",
  "quota_exceeded",
  "web_site_crashed",
  "web_vm_stopped",
  "service_crashed",
  "service_vm_stopped",
  "service_update_failed",
  "schedule_check_failed",
  "schedule_check_error",
  "relay_quota_exceeded",
  "relay_site_blocked",
  "relay_cert_error",
  "relay_plan_warning",
  "relay_disconnected",
  "relay_auth_failed",
] as const
export type EventType = (typeof EVENT_TYPES)[number]

export type Notification = {
  id: ID
  workspaceId: ID | null
  userId: ID
  sessionId: ID | null
  eventType: EventType
  title: string
  read: boolean
  created: string
  consoleUrl?: string
}

export type NotificationChannel = {
  id: ID
  ownerKind: "user" | "workspace"
  ownerId: ID
  kind: "slack_dm" | "discord_dm" | "webhook"
  integrationId: ID | null
  label: string
  url: string // webhook only (stored encrypted)
  events: string[] // ["*"] or a non-empty allowlist
  enabled: boolean
}

export type UsageDaily = { day: string; bucket: string; tokens: number; usd: number }

export type ModelConfig = {
  provider: string
  model: string
  effort?: LlmEffort
  reasoning?: boolean
  max_tokens?: number
  context_tokens?: number
  usd_per_mtok?: ModelPrice
}

export type ModelPreset = {
  id: ID
  name: string
  description: string
  sysAdminOnly: boolean // when true, only System Admins can assign it to a workspace
  models: Record<LlmRole, ModelConfig>
  updated: string
}

export type RegistryMirror = { prefix: string; location: string; insecure: boolean }

export type HortusConfig = {
  console: { listen: string; base_url: string; tls: { cert: string; key: string } | null; trust_proxy: boolean }
  ssh: { listen: string | null; public_host: string | null; proxy_protocol: boolean; keepalive_interval_s: number; keepalive_count_max: number }
  web: {
    base_domain: string | null // null = web hosting off
    max_sites_per_workspace: number
    max_conns_per_site: number
    max_request_body_mb: number
    request_timeout_s: number
    stream_idle_timeout_s: number
    public_rate_limit_rpm: number
    public_max_conns_per_ip: number
    public_max_stream_min: number
  }
  services: {
    enabled: boolean
    max_services_per_workspace: number
    max_volumes_per_workspace: number
    pull_timeout_s: number
    allowed_registries: string[] | null // null = any public registry
  }
  containers: {
    execution_podman_enabled: boolean
    registry_cache_enabled: boolean
    registry_cache_max_mb: number
    max_blob_mb: number
    registry_mirrors: RegistryMirror[]
  }
  relay: {
    enabled: boolean
    endpoint: string | null
    transport: RelayTransport
    ssh_enabled: boolean
    l7_public_edge: boolean
    ca_bundle: string | null
    spki_pin: string | null
    allow_private_endpoint: boolean
    acme: {
      directory_url: string
      ca_bundle: string | null
      contact_email: string | null
      prefer_dns01_wildcard: boolean
    }
  }
  model_presets: ModelPreset[]
  default_model_preset: ID
  search: { provider: string; endpoint: string | null; max_results: number }
  vm: {
    cpus: number
    mem_mb: number
    scratch_mb: number
    max_concurrent: number
    max_login: number
    max_inspect: number
    max_shell: number
    max_web: number
    web_cpus: number
    web_mem_mb: number
    web_scratch_mb: number
    max_service: number
    service_cpus: number
    service_mem_mb: number
    service_scratch_mb: number
    service_disk_mb: number
    inspect_idle_timeout_s: number
    idle_timeout_min: number
    shell_idle_timeout_min: number
    boot_timeout_s: number
    image_dir: string
  }
  workspaces: { root_dir: string; default_quota_mb: number; min_free_disk_mb: number; max_upload_mb: number }
  instructions: {
    max_read_kb: number
    max_file_kb: number
    max_total_kb: number
    skill_max_count: number
    skill_catalog_kb: number
    skill_body_kb: number
    max_depth1_dirs: number
    max_entries_per_skill_dir: number
    max_personal_skills_per_user: number
  }
  subagents: {
    enabled: boolean
    max_concurrent_per_session: number
    default_max_turns: number
    max_turns_per_run: number
    max_total_turns_per_run: number
    max_background_runtime_min: number
    max_custom_agents: number
    catalog_kb: number
  }
  network: {
    dns_resolvers: string[]
    internal_dns_zones: DnsZone[]
    egress_deny_cidrs: string[]
    egress_allow_cidrs: CidrRule[]
  }
  limits: {
    global_daily_usd: number
    default_workspace_daily_usd: number
    default_session_usd: number
    default_plan_timeout_min: number
    default_execution_timeout_min: number
    min_schedule_interval_min: number
    min_check_interval_min: number
    inactive_session_close_days: number
    max_personal_workspaces_per_user: number
  }
}

export type Db = {
  version: number
  authUserId: ID | null // logged-in Console user (null = signed out)
  users: User[]
  userSkills: UserSkill[]
  passkeys: Passkey[]
  sshKeys: SshKey[]
  lastAuthAt: Record<ID, string> // when each user last signed in or confirmed their password/passkey
  sshSandboxes: SshSandbox[]
  sshHostKeyFingerprint: string
  webSites: WebSite[]
  webSandboxes: WebSandbox[]
  services: ContainerService[]
  serviceVolumes: ServiceVolume[]
  serviceSandboxes: ServiceSandbox[]
  imageCacheMb: number // what the server-wide cache of public images uses
  loginVms: LoginVm[]
  relay: RelayState | null
  relayTlsCerts: RelayTlsCert[]
  enrollCodes: EnrollCode[]
  consoleSessions: ConsoleSession[]
  groups: Group[]
  llmProviders: LlmProvider[]
  integrations: Integration[]
  workspaces: Workspace[]
  uploads: Upload[]
  datasources: Datasource[]
  triggerChannels: TriggerChannel[]
  credentials: Credential[]
  mcpServers: McpServer[]
  schedules: Schedule[]
  scheduleCheckRuns: ScheduleCheckRun[]
  checkSandboxes: CheckSandbox[]
  sessions: Session[]
  approvals: Approval[]
  notifications: Notification[]
  notificationChannels: NotificationChannel[]
  usageDaily: UsageDaily[]
  config: HortusConfig
  paused: boolean
  hostFreeDiskMb: number
}
