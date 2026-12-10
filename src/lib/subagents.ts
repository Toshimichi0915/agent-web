// Subagents: built-in roles, workspace custom agent discovery (.agents/agents, .claude/agents, .codex/agents)
// and small helpers shared by the engine mock and the Console UI.
import type { Draft } from "immer"

import { nowIso } from "./format"
import { effectiveCwd, findNode, sha256Hex, type ContextDiagnostic } from "./skills"
import type { Db, FsNode, Mode, Session, SubagentRun, SubagentStatus, Workspace } from "./types"

export type AgentOrigin = "agents" | "claude" | "codex"

export type AgentDef = {
  key: string
  source: "builtin" | "workspace"
  name: string
  handle: string // what the agent passes as `agent`; disambiguated when two files share a name
  label: string
  description: string
  origin?: AgentOrigin
  path?: string // workspace-relative file path
  repo?: string // folder the file was found in: "" for the workspace root, else the session's cwd or a top-level folder
  body: string
  sha256: string
  bytes: number
  tools: string[] | null // null = every tool the session's mode allows
  disallowedTools: string[]
  readOnly: boolean
  modelTier: "inherit" | "fast"
  maxTurns: number | null
  notes: string[]
}

const EXPLORE_TOOLS = ["Read", "Grep", "Glob", "LS", "web_search", "web_fetch"]

export const BUILTIN_AGENTS: AgentDef[] = [
  {
    key: "builtin:explore",
    source: "builtin",
    name: "explore",
    handle: "explore",
    label: "Explore",
    description: "Searches and reads files, web pages and logs. It can't change anything, so it's safe to run several at once.",
    body: "",
    sha256: "",
    bytes: 0,
    tools: EXPLORE_TOOLS,
    disallowedTools: [],
    readOnly: true,
    modelTier: "fast",
    maxTurns: null,
    notes: [],
  },
  {
    key: "builtin:general",
    source: "builtin",
    name: "general",
    handle: "general",
    label: "General",
    description:
      "Can do anything the session's current mode allows: in Plan mode it reads and researches, in Execution mode it can also edit files and run commands.",
    body: "",
    sha256: "",
    bytes: 0,
    tools: null,
    disallowedTools: [],
    readOnly: false,
    modelTier: "inherit",
    maxTurns: null,
    notes: [],
  },
]

const TOOL_ALIASES: Record<string, string> = {
  read: "Read",
  grep: "Grep",
  glob: "Glob",
  ls: "LS",
  bash: "Bash",
  write: "Write",
  edit: "Edit",
  multiedit: "Edit",
  webfetch: "web_fetch",
  web_fetch: "web_fetch",
  websearch: "web_search",
  web_search: "web_search",
}

function canonicalTool(raw: string): string | null {
  const t = raw.trim()
  if (!t || /[(\s]/.test(t)) return null
  const lower = t.toLowerCase()
  if (TOOL_ALIASES[lower]) return TOOL_ALIASES[lower]
  if (/^browser_[a-z_]+$/.test(lower)) return lower
  if (/^mcp__[a-z0-9_-]+(__[a-z0-9_-]+)?$/i.test(t)) return t
  return null
}

function toolList(value: string | string[] | undefined, notes: string[], field: string): string[] | undefined {
  if (value === undefined) return undefined
  const raw = Array.isArray(value) ? value : value.split(",")
  const out: string[] = []
  for (const item of raw) {
    const t = canonicalTool(item)
    if (t) out.push(t)
    else if (item.trim()) notes.push(`Ignored “${item.trim()}” in ${field}: not a tool hortus knows, or limited to certain arguments.`)
  }
  return [...new Set(out)]
}

function modelTierOf(value: string | undefined, notes: string[]): "inherit" | "fast" {
  if (!value) return "inherit"
  const v = value.toLowerCase()
  if (/fast|haiku|flash|mini|nano/.test(v)) return "fast"
  if (/inherit|opus|sonnet|pro/.test(v)) return "inherit"
  notes.push(`Didn't recognize the model “${value}”, so it uses the agent's model.`)
  return "inherit"
}

type Fields = Record<string, string | string[]>

/** Tiny YAML-frontmatter reader for agent files: `key: value`, `key: [a, b]` and `- item` lists. */
function parseFrontmatter(raw: string): { fields: Fields; body: string; error?: string } {
  if (!raw.startsWith("---\n")) return { fields: {}, body: raw }
  const end = raw.indexOf("\n---", 4)
  if (end < 0) return { fields: {}, body: raw, error: "The frontmatter block at the top is never closed with ---." }
  const fields: Fields = {}
  let listKey: string | null = null
  for (const line of raw.slice(4, end).split("\n")) {
    const item = /^\s+-\s+(.*)$/.exec(line)
    if (item && listKey) {
      ;(fields[listKey] as string[]).push(item[1].trim())
      continue
    }
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)
    if (!m) continue
    const [, key, value] = m
    if (/^[&*!]/.test(value)) return { fields: {}, body: raw, error: "The frontmatter uses YAML anchors or tags, which hortus doesn't read." }
    if (!value) {
      fields[key] = []
      listKey = key
      continue
    }
    listKey = null
    const arr = /^\[(.*)\]$/.exec(value)
    fields[key] = arr
      ? arr[1]
          .split(",")
          .map((x) => x.trim().replace(/^["']|["']$/g, ""))
          .filter(Boolean)
      : value.replace(/^["']|["']$/g, "")
  }
  return { fields, body: raw.slice(end + 4).replace(/^\n+/, "") }
}

/** Tiny TOML reader for Codex agent files: strings, triple-quoted strings and string arrays. */
function parseToml(raw: string): { fields: Fields; error?: string } {
  const fields: Fields = {}
  const lines = raw.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const m = /^([A-Za-z_][\w-]*)\s*=\s*(.*)$/.exec(lines[i].trim())
    if (!m) continue
    const [, key, value] = m
    if (value.startsWith('"""')) {
      const rest = [value.slice(3)]
      while (!rest.at(-1)!.includes('"""') && i + 1 < lines.length) rest.push(lines[++i])
      if (!rest.at(-1)!.includes('"""')) return { fields: {}, error: 'A text block opened with """ is never closed.' }
      rest[rest.length - 1] = rest.at(-1)!.replace(/"""\s*$/, "")
      fields[key] = rest.join("\n").replace(/^\n/, "").trim()
    } else if (value.startsWith("[")) {
      fields[key] = value
        .replace(/^\[|\]$/g, "")
        .split(",")
        .map((x) => x.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean)
    } else fields[key] = value.replace(/^["']|["']$/g, "")
  }
  return { fields }
}

const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/
const UNSUPPORTED = ["skills", "mcpServers", "isolation", "background", "memory", "effort", "hooks", "permissionMode", "color"]
const ORIGIN_DIRS: { origin: AgentOrigin; dir: [string, string]; ext: ".md" | ".toml" }[] = [
  { origin: "agents", dir: [".agents", "agents"], ext: ".md" },
  { origin: "claude", dir: [".claude", "agents"], ext: ".md" },
  { origin: "codex", dir: [".codex", "agents"], ext: ".toml" },
]

const child = (dir: FsNode | undefined, name: string) => dir?.children?.find((c) => c.name === name && c.type === "dir")

export type AgentCatalog = { builtins: AgentDef[]; custom: AgentDef[]; diagnostics: ContextDiagnostic[] }

/**
 * Finds workspace custom agents the way hortus finds skills: in /workspace and the session's working folder
 * (`cwd`, which wins on the same name), or, when working in /workspace, in /workspace and each top-level folder
 * (identical copies, e.g. in git worktrees, are listed once). Within one folder .agents/agents/ beats
 * .claude/agents/, which beats .codex/agents/.
 */
export function discoverAgents(db: Db, w: Workspace, opts: { cwd?: string } = {}): AgentCatalog {
  const diagnostics: ContextDiagnostic[] = []
  if (!db.config.subagents.enabled) return { builtins: [], custom: [], diagnostics }
  const { cwd } = effectiveCwd(w, opts.cwd ?? "")
  const found: AgentDef[] = []
  const cwdNode = cwd ? findNode(w.files, cwd) : null
  const roots: { node: FsNode; repo: string }[] = [
    { node: w.files, repo: "" },
    ...(cwd
      ? cwdNode
        ? [{ node: cwdNode, repo: cwd }]
        : []
      : [...(w.files.children ?? [])]
          .filter((c) => c.type === "dir" && !c.name.startsWith(".") && c.name !== "node_modules")
          .sort((a, b) => a.name.localeCompare(b.name))
          .slice(0, db.config.instructions.max_depth1_dirs)
          .map((node) => ({ node, repo: node.name }))),
  ]
  for (const { node, repo } of roots) {
    const namesInFolder = new Map<string, string>() // name -> path of the file that won in this folder
    for (const { origin, dir, ext } of ORIGIN_DIRS) {
      const folder = child(child(node, dir[0]), dir[1])
      const files = [...(folder?.children ?? [])].filter((f) => f.name.endsWith(ext)).sort((a, b) => a.name.localeCompare(b.name))
      for (const file of files) {
        const path = [repo, ...dir, file.name].filter(Boolean).join("/")
        const diag = (kind: ContextDiagnostic["kind"], title: string, detail: string) =>
          diagnostics.push({ id: `agent:${path}:${diagnostics.length}`, kind, path, title, detail })
        if (file.type !== "file") {
          diag("skipped", "Agent file skipped", "It is a link or special file. Only regular files inside the workspace are read.")
          continue
        }
        const raw = file.content ?? ""
        if (file.binary || raw.includes("\0")) {
          diag("skipped", "Agent file skipped", "It isn't a text file.")
          continue
        }
        if ((file.size ?? raw.length) > db.config.instructions.max_read_kb * 1024) {
          diag("too_large", "Agent file skipped", `It is larger than ${db.config.instructions.max_read_kb} KB.`)
          continue
        }
        const notes: string[] = []
        const stem = file.name.replace(/\.(md|toml)$/, "").toLowerCase()
        let fields: Fields
        let body: string
        if (ext === ".toml") {
          const parsed = parseToml(raw)
          if (parsed.error) {
            diag("skipped", "Agent file skipped", parsed.error)
            continue
          }
          fields = parsed.fields
          body = typeof fields.developer_instructions === "string" ? fields.developer_instructions : ""
          if (!body.trim()) {
            diag("skipped", "Agent file skipped", "It has no developer_instructions, which Codex agent files use for the agent's instructions.")
            continue
          }
        } else {
          const parsed = parseFrontmatter(raw)
          if (parsed.error) {
            diag("skipped", "Agent file skipped", parsed.error)
            continue
          }
          fields = parsed.fields
          body = parsed.body
          if (!body.trim()) {
            diag("skipped", "Agent file skipped", "It has no instructions below the frontmatter.")
            continue
          }
        }
        const name = (typeof fields.name === "string" ? fields.name : stem).toLowerCase()
        if (!NAME_RE.test(name)) {
          diag("skipped", "Agent file skipped", `“${name}” isn't a valid agent name. Use lowercase letters, digits, dots, dashes or underscores.`)
          continue
        }
        if (name === "explore" || name === "general") {
          diag(
            "skipped",
            `Agent “${name}” skipped: same name as a built-in`,
            `hortus always uses its own ${name === "explore" ? "read-only Explore" : "General"} subagent for this name. Rename the agent in this file to use it.`,
          )
          continue
        }
        const winner = namesInFolder.get(name)
        if (winner) {
          diag(
            "shadowed",
            `Second agent named “${name}” skipped`,
            `${winner} in the same folder already uses this name. .agents/agents/ comes before .claude/agents/ and .codex/agents/; within one of them, the first file by name wins.`,
          )
          continue
        }
        namesInFolder.set(name, path)
        const firstLine = body.split("\n").find((l) => l.trim() && !l.startsWith("#"))
        const description = typeof fields.description === "string" ? fields.description : (firstLine?.trim() ?? "")
        let tools = toolList(fields.tools, notes, "tools")
        const disallowedTools = toolList(fields.disallowedTools ?? fields.disallowed_tools, notes, "disallowed tools") ?? []
        const readOnlySandbox = fields.sandbox_mode === "read-only"
        if (readOnlySandbox) tools = (tools ?? EXPLORE_TOOLS).filter((t) => EXPLORE_TOOLS.includes(t))
        for (const key of UNSUPPORTED) if (fields[key] !== undefined) notes.push(`The “${key}” setting isn't supported in hortus and is ignored.`)
        const turnsRaw = fields.maxTurns ?? fields.max_turns
        const maxTurns =
          typeof turnsRaw === "string" && /^\d+$/.test(turnsRaw) ? Math.min(Math.max(1, Number(turnsRaw)), db.config.subagents.max_turns_per_run) : null
        const effective = tools ?? null
        found.push({
          key: `workspace:${path}`,
          source: "workspace",
          name,
          handle: name,
          label: name,
          description: description.slice(0, 1024),
          origin,
          path,
          repo,
          body,
          sha256: sha256Hex(raw),
          bytes: raw.length,
          tools: effective ? effective.filter((t) => !disallowedTools.includes(t)) : null,
          disallowedTools,
          readOnly: readOnlySandbox || (!!effective && !effective.some((t) => ["Bash", "Write", "Edit"].includes(t) || t.startsWith("browser_"))),
          modelTier: modelTierOf(typeof fields.model === "string" ? fields.model : undefined, notes),
          maxTurns,
          notes,
        })
      }
    }
  }
  const kept: AgentDef[] = []
  for (const a of found) {
    const same = kept.findIndex((k) => k.name === a.name)
    if (same < 0) kept.push(a)
    else if (cwd && a.repo === cwd) {
      // The working folder's agent replaces the /workspace one with the same name.
      diagnostics.push({
        id: `agent:${a.path}:override`,
        kind: "shadowed",
        path: kept[same].path!,
        title: `Agent “${a.name}” in /workspace is replaced`,
        detail: `${a.path} in the session's working folder uses the same name and is used instead.`,
      })
      kept[same] = a
    } else if (kept.some((k) => k.name === a.name && k.sha256 === a.sha256)) {
      // An identical copy, e.g. in a git worktree: list it once.
    } else kept.push(a)
  }
  // Names still used more than once (different files in different folders) get a handle that says where they come from.
  const byName = new Map<string, AgentDef[]>()
  for (const a of kept) byName.set(a.name, [...(byName.get(a.name) ?? []), a])
  for (const group of byName.values()) {
    if (group.length < 2) continue
    for (const a of group) a.handle = a.repo ? `${a.repo}:${a.name}` : `workspace:${a.name}`
  }
  const custom = kept.slice(0, db.config.subagents.max_custom_agents)
  if (kept.length > custom.length)
    diagnostics.push({
      id: "agent:limit",
      kind: "too_large",
      path: kept[custom.length].path!,
      title: `Only the first ${custom.length} workspace agents are offered`,
      detail: `This workspace has ${kept.length} agent files. The rest aren't offered to the agent.`,
    })
  return { builtins: BUILTIN_AGENTS, custom, diagnostics }
}

const TOOL_LABEL: Record<string, string> = {
  Read: "Read files",
  Grep: "Search in files",
  Glob: "Find files",
  LS: "List folders",
  web_search: "Web search",
  web_fetch: "Open web pages",
  Bash: "Run commands",
  Write: "Create files",
  Edit: "Edit files",
}
const EXECUTION_ONLY = new Set(["Bash", "Write", "Edit"])

/** "Read files", "Browser", "GitHub connector"… for one tool name in an agent file. */
export function toolLabel(tool: string): string {
  if (TOOL_LABEL[tool]) return TOOL_LABEL[tool] + (EXECUTION_ONLY.has(tool) ? " (Execution mode only)" : "")
  if (tool.startsWith("browser_")) return "Browser"
  const mcp = /^mcp__([^_]+(?:_[^_]+)*?)(?:__|$)/i.exec(tool)
  if (mcp) return `${mcp[1]} connector`
  return tool
}

export const toolLabels = (tools: string[]) => [...new Set(tools.map(toolLabel))].join(", ")

export const agentToolsText = (a: Pick<AgentDef, "tools" | "readOnly">) =>
  a.tools === null ? "Everything the session's current mode allows" : a.tools.length ? toolLabels(a.tools) : "No usable tools"

// ───────────────────────── runs ─────────────────────────

export const SUBAGENT_STATUS_LABEL: Record<SubagentStatus, string> = {
  running: "Working",
  completed: "Done",
  max_turns_reached: "Reached its step limit",
  cancelled: "Stopped",
  interrupted: "Interrupted",
  halted: "Stopped by the safety check",
  failed: "Failed",
  aborted: "Aborted",
}

/** How a run ended, as a full phrase that replaces the bare status label. */
const STOP_REASON: Record<string, string> = {
  cancelled_by_user: "Stopped",
  cancelled_by_parent: "Cancelled by the agent",
  phase_changed: "Stopped when the session changed mode",
  mode_changed: "Stopped when the session switched to Execution mode",
  session_closed: "Stopped when the session was closed",
  aborted: "Stopped when the session was aborted",
  actor_handoff: "Stopped when another member took over",
  max_runtime_exceeded: "Stopped after running past its time limit",
  parent_classifier_halted: "Stopped when a safety check paused the session",
  classifier_halted: "Stopped by the safety check",
  daemon_restarted: "Interrupted because hortus restarted",
  paused: "Interrupted because hortus was paused",
  budget_usd: "Stopped because the session's budget ran out",
  interrupted: "Stopped with the agent's turn",
  user_disabled: "Stopped because the member's account was turned off",
  access_revoked: "Stopped because the member lost access",
}

export const subagentErrorText = (error: string | null) => (error ? (STOP_REASON[error] ?? error.replaceAll("_", " ")) : "")

/** "Done", "Stopped by you", "Stopped by the safety check"… */
export function runOutcome(r: Pick<SubagentRun, "status" | "error" | "stoppedBy">, nameOf?: (id: string) => string): string {
  if (r.status === "completed") return SUBAGENT_STATUS_LABEL.completed
  if (r.error === "cancelled_by_user") return r.stoppedBy && nameOf ? `Stopped by ${nameOf(r.stoppedBy)}` : "Stopped"
  if (r.error === "actor_handoff" && r.stoppedBy && nameOf) return `Stopped when ${nameOf(r.stoppedBy)} took over`
  if (r.error && STOP_REASON[r.error]) return STOP_REASON[r.error]
  if (r.error) return `${SUBAGENT_STATUS_LABEL[r.status]}: ${r.error.replaceAll("_", " ")}`
  return SUBAGENT_STATUS_LABEL[r.status]
}

const WAKING: SubagentStatus[] = ["completed", "max_turns_reached", "halted", "failed"]
const SUBSTANTIVE: SubagentStatus[] = ["completed", "max_turns_reached", "halted", "failed", "interrupted"]

/** Results worth a reply from the agent (a person stopping a subagent isn't). */
export const wakesAgent = (r: Pick<SubagentRun, "status">) => WAKING.includes(r.status)
/** Results worth showing prominently. */
export const isSubstantive = (r: Pick<SubagentRun, "status">) => SUBSTANTIVE.includes(r.status)

export const isActive = (r: SubagentRun) => r.status === "running"
export const activeBackground = (s: Pick<Session, "subagentRuns">) => s.subagentRuns.filter((r) => r.status === "running" && r.executionMode === "background")
export const activeForeground = (s: Pick<Session, "subagentRuns">) => s.subagentRuns.filter((r) => r.status === "running" && r.executionMode === "foreground")

/** Finished background subagents whose results the agent hasn't been given yet (the canonical inbox). */
export const undelivered = (s: Pick<Session, "subagentRuns" | "currentActorUserId">) =>
  s.subagentRuns.filter((r) => r.executionMode === "background" && r.status !== "running" && !r.deliveredAt && r.actorUserId === s.currentActorUserId)

/** Undelivered results worth showing prominently (a person stopping a subagent isn't news to them). */
export const substantiveUndelivered = (s: Pick<Session, "subagentRuns" | "currentActorUserId">) => undelivered(s).filter((r) => SUBSTANTIVE.includes(r.status))

/** A batch is ready to report back once all its runs finished and at least one has a real result. */
export function readyBatches(s: Pick<Session, "subagentRuns" | "currentActorUserId">): string[] {
  const pending = undelivered(s)
  const batches = new Set(pending.filter((r) => WAKING.includes(r.status)).map((r) => r.batchId))
  return [...batches].filter((b) => !s.subagentRuns.some((r) => r.batchId === b && r.status === "running"))
}

export const runDurationMs = (r: SubagentRun, now = Date.now()) => Math.max(0, (r.finished ? Date.parse(r.finished) : now) - Date.parse(r.created))

/** Stops every running subagent of a session (terminal sweeps and confirmed mode changes). */
export function sweepSubagentsDraft(s: Draft<Session>, status: SubagentStatus, error: string, opts: { deliverAll?: boolean } = {}) {
  const now = nowIso()
  for (const r of s.subagentRuns) {
    if (r.status === "running") {
      r.status = status
      r.error = error
      r.finished = now
      r.activeTool = null
      r.deliveredAt = now
    } else if (opts.deliverAll && !r.deliveredAt) r.deliveredAt = now
  }
  s.reportAt = null
}

export const modeLabel = (m: Mode) => (m === "plan" ? "Plan mode" : "Execution mode")
