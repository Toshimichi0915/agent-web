// Domain model for the hortus Console mock. Shapes mirror the hortus SQLite schema;
// encrypted blobs are represented by their decrypted (mock) contents.
import type { LlmApi, LlmEffort, LlmRole } from "./llm"

export type { LlmApi, LlmEffort, LlmRole }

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

/** SHA-256 trust pin for a specific version of a workspace skill (workspace_skill_trust_pins). */
export type SkillTrustPin = {
  workspaceId: ID
  canonicalPath: string // workspace-relative canonical path
  contentSha256: string // 64-char lowercase hex SHA-256 of the complete file
  pinnedBy: ID | null
  created: string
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

/** A web app hosted from a workspace (workspace_web_sites), plus mock runtime state. */
export type WebVisibility = "private" | "public"
export type WebSiteSpec = {
  name: string
  subdomain: string // empty = generate one
  command: string
  port: number
  cwd: string // relative to /workspace
  visibility: WebVisibility
  credentialIds: ID[] // env credentials only
}
export type WebSiteProcess = "starting" | "running" | "crash_loop"
export type WebLogLine = { at: string; stream: "out" | "err"; text: string }
export type WebSite = WebSiteSpec & {
  id: ID
  workspaceId: ID
  createdBy: ID | null
  enabled: boolean
  lastError: string | null // e.g. credential_revoked when hortus turned it off
  created: string
  updated: string
  // mock runtime state
  process: WebSiteProcess
  exitCode: number | null
  logs: WebLogLine[] // host-side ring buffer, secrets already hidden
}

/** The one web sandbox per workspace that runs all of its turned-on web apps. */
export type WebSandbox = {
  workspaceId: ID
  status: "starting" | "running" | "stopped"
  error: string | null // why it stopped, if hortus stopped it
  since: string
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
  updated: string
}

export type ProviderModelOption = { id: string; contextTokens?: number; usdPerMtok?: { input: number; output: number } }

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
  type: "dir" | "file"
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
  alwaysEnableGateC: boolean
  loadWorkspaceInstructions: boolean // Workspace Admin toggle: load AGENTS.md/CLAUDE.md/skills from /workspace
  customInstructions: string // <= 16 KB Workspace Admin-managed workspace instructions
  approvalPolicy: "actor_or_admin" | "any_member"
  sshEnabled: boolean // set by Workspace Admins
  sshAllowInternalEgress: boolean // set by System Admins only
  webAllowInternalEgress: boolean // set by System Admins only
  maxDailyUsd: number
  dailyUsd: number
  defaultSessionUsd: number | null
  defaultMaxTurns: number | null
  modelPresetId: ID | null // null = follow the instance's default model preset
  configInvalid: boolean
  configInvalidReason: string | null
  created: string
  // workspace_resources
  enabledDofIds: ID[]
  enabledCredentialIds: ID[]
  enabledMcpServerIds: ID[]
  // mock runtime state
  usageMb: { workspace: number; cache: number; uploads: number }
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

export type DofKind = "slack" | "discord" | "github" | "push" | "workspace_logs"

export type Dof = {
  id: ID
  name: string
  kind: DofKind
  ownerWorkspaceId: ID | null
  integrationId: ID | null
  confidentiality: Confidentiality
  integrity: Integrity
  sourceConfig: string // JSON text of non-secret selectors
  tokenHint: string | null // push DOFs: hash prefix of the ingest token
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

export type Schedule = {
  id: ID
  workspaceId: ID
  createdBy: ID | null
  name: string
  mode: Mode
  prompt: string
  skillPath: string | null // optional discovered workspace skill/command root-relative path
  skillSha256: string | null // non-null = fixed version (trusted); null with skillPath = always latest file
  credentialIds: ID[]
  mcpServerIds: ID[]
  rrule: string
  dtstart: string // local ISO without zone, e.g. 2026-11-01T02:00
  tzid: string
  maxRuntimeMin: number
  enabled: boolean
  activeSessionId: ID | null
  lastFireAt: string | null
  lastError: string | null // e.g. skill_hash_mismatch | skill_unavailable
  created: string
}

export type SessionStatus = "queued" | "running" | "awaiting_approval" | "classifier_halted" | "waiting" | "done" | "failed" | "aborted"

export type AccessKind = "dof" | "web" | "web_logs" | "trigger_channel" | "rollback" | "upload" | "browser" | "mcp"

export type Access = {
  sourceKind: AccessKind
  sourceRef: string
  confidentiality: Confidentiality
  integrity: Integrity
  piFlagged: boolean
  firstSeen: string
}

export type LoadedInstruction = {
  path: string // e.g. /workspace/api/AGENTS.md
  canonicalPath: string // e.g. api/AGENTS.md
  sha256: string
  bytes: number
  piFlagged: boolean
  truncated?: boolean
  truncatedByBudget?: boolean
  kind: "primary" | "companion" | "rules"
}

export type AvailableSkillSummary = {
  source: "personal" | "workspace"
  name: string
  handle: string
  path?: string
  canonicalPath?: string
  description: string
  piFlagged: boolean
}

export type SkillTrust = "personal" | "pinned_workspace" | "unpinned_workspace" | "pinned_schedule" | "unpinned_schedule"

export type SkillInvocationInput = { source: "personal"; id: ID; args?: string } | { source: "workspace"; path: string; args?: string }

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
  snapshotTrigger?: "start" | "phase_reset" | "actor_handoff" | "reload"
  userCustomInstructions?: string
  workspaceCustomInstructions?: string
  loadedInstructions?: LoadedInstruction[]
  multiRepoIndex?: string[]
  availableSkills?: AvailableSkillSummary[]
  personalSkillCatalogHash?: string
  workspaceFileHashes?: Record<string, string>
  workspaceInstructionsEnabled?: boolean
  // skill_invocation
  skillSource?: "personal" | "workspace"
  skillTrust?: SkillTrust
  skillName?: string
  skillHandle?: string
  skillPath?: string
  canonicalPath?: string
  skillDir?: string
  sha256?: string
  skillArgs?: string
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
  availableSkillsDelta?: AvailableSkillSummary[]
  // classifier_decision
  gate?: "A" | "B" | "C"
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
  // context_compaction
  summary?: string
  trigger?: "auto" | "manual"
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

export type CapHit = "budget" | "turns" | "daily" | "timeout" | null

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
  turns: number
  maxTurns: number
  maxRuntimeMin: number | null
  activeRuntimeS: number
  error: string | null
  created: string
  updated: string
  closed: string | null
  // mock runtime state
  events: SessionEvent[]
  accesses: Access[]
  queueReason: string | null
  capHit: CapHit
  vmWarm: boolean
  sourceSessionId?: ID | null // follow-up origin
}

export type ApprovalKind =
  "plan_to_execution" | "add_credential" | "add_mcp_server" | "rollback_to_plan" | "schedule_register" | "web_site_register" | "classifier_override"

export type GateBFinding = { severity: "info" | "warn"; text: string; span?: string }

export type ScheduleSpec = {
  name: string
  prompt: string
  mode: Mode
  skillPath: string | null
  skillSha256: string | null
  credentialIds: ID[]
  mcpServerIds: ID[]
  rrule: string
  dtstart: string
  tzid: string
  maxRuntimeMin: number
}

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
  schedule?: ScheduleSpec
  originMode?: Mode
  // web_site_register
  site?: WebSiteSpec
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
  "schedule_skill_changed",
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
  usd_per_mtok?: { input: number; output: number }
}

export type ModelPreset = {
  id: ID
  name: string
  description: string
  sysAdminOnly: boolean // when true, only System Admins can assign it to a workspace
  models: Record<LlmRole, ModelConfig>
  updated: string
}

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
    default_max_turns: number
    default_plan_timeout_min: number
    default_execution_timeout_min: number
    min_schedule_interval_min: number
    inactive_session_close_days: number
    max_personal_workspaces_per_user: number
  }
}

export type Db = {
  version: number
  authUserId: ID | null // logged-in Console user (null = signed out)
  users: User[]
  userSkills: UserSkill[]
  skillTrustPins: SkillTrustPin[]
  passkeys: Passkey[]
  sshKeys: SshKey[]
  lastAuthAt: Record<ID, string> // when each user last signed in or confirmed their password/passkey
  sshSandboxes: SshSandbox[]
  sshHostKeyFingerprint: string
  webSites: WebSite[]
  webSandboxes: WebSandbox[]
  enrollCodes: EnrollCode[]
  consoleSessions: ConsoleSession[]
  groups: Group[]
  llmProviders: LlmProvider[]
  integrations: Integration[]
  workspaces: Workspace[]
  uploads: Upload[]
  dofs: Dof[]
  triggerChannels: TriggerChannel[]
  credentials: Credential[]
  mcpServers: McpServer[]
  schedules: Schedule[]
  sessions: Session[]
  approvals: Approval[]
  notifications: Notification[]
  notificationChannels: NotificationChannel[]
  usageDaily: UsageDaily[]
  config: HortusConfig
  paused: boolean
  hostFreeDiskMb: number
}
