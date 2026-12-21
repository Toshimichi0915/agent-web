// Personal Library, the session working folder (cwd), workspace instructions (AGENTS.md)
// and Agent Skills (.agents/skills and .claude/skills SKILL.md files): discovery,
// parsing, plain-text `/` invocation, and loading AGENTS.md files on demand.
import type { AvailableSkillSummary, Db, EventPayload, FsNode, ID, LoadedInstruction, Session, SessionEvent, User, UserSkill, Workspace } from "./types"

export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/
export const MAX_CUSTOM_INSTRUCTIONS_BYTES = 16 * 1024
export const MAX_SKILL_DESCRIPTION_BYTES = 1024
export const MAX_SKILL_BODY_BYTES = 32 * 1024
export const MAX_ARGUMENT_HINT_BYTES = 256
export const MAX_SKILL_ARGS_BYTES = 4 * 1024
export const MAX_SKILLS_PER_TURN = 5
/** Handle prefixes that always mean "your personal skill" and "the skill in the working folder". */
export const RESERVED_PREFIXES = ["personal", "workspace"] as const

const encoder = new TextEncoder()
export const utf8Bytes = (s: string) => encoder.encode(s).length

/** Builds a safely segment-encoded `/w/:wid/files/...` route URL for a workspace-relative path. */
export function workspaceFileUrl(workspaceId: ID, relPath: string): string {
  const encoded = relPath.replace(/^\/+/, "").split("/").filter(Boolean).map(encodeURIComponent).join("/")
  return encoded ? `/w/${workspaceId}/files/${encoded}` : `/w/${workspaceId}/files`
}

function sliceUtf8Prefix(s: string, maxBytes: number): string {
  if (maxBytes <= 0 || !s) return ""
  if (utf8Bytes(s) <= maxBytes) return s
  let bytes = 0
  let out = ""
  for (const ch of s) {
    const b = encoder.encode(ch).length
    if (bytes + b > maxBytes) break
    bytes += b
    out += ch
  }
  return out
}

function sliceUtf8Suffix(s: string, maxBytes: number): string {
  if (maxBytes <= 0 || !s) return ""
  if (utf8Bytes(s) <= maxBytes) return s
  const chars = Array.from(s)
  let bytes = 0
  let start = chars.length
  for (let i = chars.length - 1; i >= 0; i--) {
    const b = encoder.encode(chars[i]).length
    if (bytes + b > maxBytes) break
    bytes += b
    start = i
  }
  return chars.slice(start).join("")
}

// ───────────────────────── synchronous SHA-256 ─────────────────────────

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74,
  0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d,
  0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e,
  0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
  0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

/** Exact FIPS 180-4 SHA-256 over raw bytes, synchronous for in-memory store use. */
export function sha256Bytes(bytes: Uint8Array): Uint8Array {
  const bitLen = bytes.length * 8
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const buf = new Uint8Array(paddedLen)
  buf.set(bytes)
  buf[bytes.length] = 0x80
  const view = new DataView(buf.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19

  const w = new Uint32Array(64)
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false)
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3)
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }
    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }
  const out = new Uint8Array(32)
  const ov = new DataView(out.buffer)
  const hs = [h0, h1, h2, h3, h4, h5, h6, h7]
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, hs[i], false)
  return out
}

/** Exact FIPS 180-4 SHA-256 over UTF-8 bytes, synchronous for in-memory store use. */
export function sha256Hex(input: string): string {
  return Array.from(sha256Bytes(encoder.encode(input)), (b) => b.toString(16).padStart(2, "0")).join("")
}

export const shortHash = (sha: string) => sha.slice(0, 10)

// ───────────────────────── SKILL.md frontmatter ─────────────────────────

export type ParsedSkillMd = {
  name: string
  description: string
  bodyMd: string
  disableModelInvocation: boolean
  userInvocable: boolean
  argumentHint: string
  notes: string[]
}

export type ParseSkillResult = { ok: true; value: ParsedSkillMd } | { ok: false; error: string }

function parseYamlScalar(raw: string): string {
  const s = raw.trim()
  if ((s.startsWith('"') && s.endsWith('"') && s.length >= 2) || (s.startsWith("'") && s.endsWith("'") && s.length >= 2)) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, "\n")
  }
  return s
}

function firstParagraphLine(body: string): string {
  for (const raw of body.split("\n")) {
    const line = raw.trim().replace(/^#+\s*/, "")
    if (line) return sliceUtf8Prefix(line, MAX_SKILL_DESCRIPTION_BYTES)
  }
  return ""
}

/**
 * Parses a SKILL.md file with optional `---` YAML frontmatter (the server uses a standard safe YAML
 * library; this mock reads the same simple key: value subset). Unknown keys are ignored, and unquoted
 * values such as `argument-hint: [file] [format]` are read as plain text.
 */
export function parseSkillMarkdown(raw: string, fallbackName = ""): ParseSkillResult {
  if (raw.includes("\0")) return { ok: false, error: "The file contains a binary (NUL) character." }
  let body = raw
  const fields: Record<string, string> = {}
  const notes: string[] = []

  const normalized = raw.replace(/\r\n/g, "\n")
  if (normalized.startsWith("---\n") || normalized === "---") {
    const endIdx = normalized.indexOf("\n---", 3)
    if (endIdx === -1) return { ok: false, error: "The settings header starts with --- but has no closing --- line." }
    const fmBlock = normalized.slice(4, endIdx)
    if (utf8Bytes(normalized.slice(0, endIdx + 4)) > 4096) return { ok: false, error: "The settings header (---) must be 4 KB or smaller." }
    const afterClose = normalized.slice(endIdx + 4)
    const restLine = afterClose.split("\n")[0]
    if (restLine.trim() !== "") return { ok: false, error: "The closing --- line of the settings header has extra text after it." }
    body = afterClose.replace(/^\s*\n/, "")

    const lines = fmBlock.split("\n")
    let currentKey: string | null = null
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.trim() || line.trim().startsWith("#")) continue
      if (/^\s+/.test(line)) {
        if (!currentKey) return { ok: false, error: `Unexpected indentation on header line ${i + 2}.` }
        const val = line.trim()
        if (/^[&*]/.test(val) || /^![a-zA-Z0-9_-]/.test(val))
          return { ok: false, error: "YAML anchors, aliases and custom tags aren't supported in the settings header." }
        fields[currentKey] = fields[currentKey] ? `${fields[currentKey]} ${val.replace(/^-\s*/, "")}` : val.replace(/^-\s*/, "")
        continue
      }
      const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/)
      if (!m) return { ok: false, error: `Could not read header line ${i + 2}: “${line.trim()}”.` }
      const key = m[1].toLowerCase()
      const val = m[2].trim()
      if (/^[&*]/.test(val) || /^![a-zA-Z0-9_-]/.test(val))
        return { ok: false, error: "YAML anchors, aliases and custom tags aren't supported in the settings header." }
      if (val === "|" || val === ">" || val === "|-" || val === ">-") {
        fields[key] = ""
        currentKey = key
      } else {
        if ((val.startsWith('"') && !val.endsWith('"')) || (val.startsWith("'") && !val.endsWith("'"))) {
          return { ok: false, error: `Unclosed quote in header field “${key}”.` }
        }
        fields[key] = parseYamlScalar(val)
        currentKey = key
      }
    }
  }

  const rawName = (fields.name ?? fallbackName).trim().toLowerCase()
  if (!SKILL_NAME_RE.test(rawName)) {
    return {
      ok: false,
      error: rawName
        ? `“${rawName}” isn't a valid skill name. Use 1–64 lowercase letters, digits, dots, - or _.`
        : "The skill has no name. Add a name field to the settings header.",
    }
  }

  const parseBool = (k: string, def: boolean): { ok: true; value: boolean } | { ok: false; error: string } => {
    if (fields[k] === undefined || fields[k] === "") return { ok: true, value: def }
    const v = fields[k].toLowerCase()
    if (v === "true") return { ok: true, value: true }
    if (v === "false") return { ok: true, value: false }
    return { ok: false, error: `Header field “${k}” must be true or false.` }
  }

  const dmi = parseBool("disable-model-invocation", false)
  if (!dmi.ok) return dmi
  const ui = parseBool("user-invocable", true)
  if (!ui.ok) return ui

  if (fields["allowed-tools"] !== undefined) {
    notes.push("allowed-tools is ignored: the agent's usual approvals and safety checks always apply.")
  }
  if (/!`[^`\n]+`/.test(body)) {
    notes.push("Inline shell commands (!`…`) aren't run ahead of time; the agent sees them as plain text.")
  }

  const description = sliceUtf8Prefix((fields.description ?? firstParagraphLine(body)).trim(), MAX_SKILL_DESCRIPTION_BYTES)
  const argumentHint = sliceUtf8Prefix((fields["argument-hint"] ?? "").trim(), MAX_ARGUMENT_HINT_BYTES)

  return {
    ok: true,
    value: {
      name: rawName,
      description,
      bodyMd: body.trim(),
      disableModelInvocation: dmi.value,
      userInvocable: ui.value,
      argumentHint,
      notes,
    },
  }
}

/** Lenient importer for the Personal Library form (a missing name is left blank for the user to fill in). */
export function importSkillMarkdown(raw: string): ParseSkillResult {
  const res = parseSkillMarkdown(raw, "untitled-skill")
  if (!res.ok) return res
  const normalized = raw.replace(/\r\n/g, "\n")
  const hasExplicitName = normalized.startsWith("---\n") && /^name\s*:/im.test(normalized.slice(4, Math.max(4, normalized.indexOf("\n---", 3))))
  return { ok: true, value: { ...res.value, name: hasExplicitName ? res.value.name : "" } }
}

// ───────────────────────── file tree helpers ─────────────────────────

function getChild(dir: FsNode, name: string, type?: "dir" | "file"): FsNode | undefined {
  return dir.children?.find((c) => c.name === name && (!type || c.type === type))
}

export function findNode(root: FsNode, relPath: string): FsNode | null {
  let cur: FsNode = root
  for (const p of relPath.split("/").filter(Boolean)) {
    const next = cur.children?.find((c) => c.name === p)
    if (!next) return null
    cur = next
  }
  return cur
}

const SKIP_DIRS = new Set([".git", "node_modules"])
const sortedDirs = (node: FsNode) =>
  [...(node.children ?? [])].filter((c) => c.type === "dir" && !SKIP_DIRS.has(c.name)).sort((a, b) => a.name.localeCompare(b.name))
const depth1Dirs = (w: Workspace, max: number) =>
  sortedDirs(w.files)
    .filter((c) => !c.name.startsWith("."))
    .slice(0, max)
const joinRel = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)

function truncateBody(text: string, maxBytes: number, readPath: string): { content: string; truncated: boolean } {
  if (utf8Bytes(text) <= maxBytes) return { content: text, truncated: false }
  const marker = `\n\n... [shortened — use Read on ${readPath} to see the whole file] ...\n\n`
  const half = Math.max(0, Math.floor((maxBytes - utf8Bytes(marker)) / 2))
  return { content: `${sliceUtf8Prefix(text, half)}${marker}${sliceUtf8Suffix(text, half)}`, truncated: true }
}

// ───────────────────────── working folder (sessions.cwd) ─────────────────────────

export type CwdResult = { ok: true; value: string } | { ok: false; error: string }

/** Normalizes a working folder to a path relative to /workspace ('' = /workspace) and rejects unsafe paths. */
export function normalizeCwd(input: string): CwdResult {
  let s = input.trim()
  if (s === "/workspace" || s.startsWith("/workspace/")) s = s.slice("/workspace".length)
  s = s.replace(/^\/+/, "").replace(/\/+$/, "")
  if (!s) return { ok: true, value: "" }
  if (s.includes("\0") || s.includes("\\")) return { ok: false, error: "A folder path can't contain backslashes." }
  if (s.includes("//")) return { ok: false, error: "A folder path can't contain empty parts (//)." }
  const parts = s.split("/")
  if (parts.some((p) => p === "." || p === "..")) return { ok: false, error: "Choose a folder inside /workspace, without . or .. in the path." }
  if (parts.includes(".git")) return { ok: false, error: "A folder inside .git can't be the working folder." }
  return { ok: true, value: s }
}

/** Validates a working folder for a new session: it must be a safe path to an existing folder. */
export function validateCwd(w: Workspace, input: string): CwdResult {
  const n = normalizeCwd(input)
  if (!n.ok || !n.value) return n
  const node = findNode(w.files, n.value)
  if (!node || node.type !== "dir") return { ok: false, error: `/workspace/${n.value} doesn't exist. Choose an existing folder.` }
  return n
}

/** The folder a session actually works in: its cwd, or /workspace if that folder was deleted. */
export function effectiveCwd(w: Workspace, cwd: string): { cwd: string; missing: boolean } {
  if (!cwd) return { cwd: "", missing: false }
  const node = findNode(w.files, cwd)
  return node?.type === "dir" ? { cwd, missing: false } : { cwd: "", missing: true }
}

export const cwdLabel = (cwd: string) => (cwd ? `/workspace/${cwd}` : "/workspace")

export type FolderOption = { path: string; git: boolean }

/** Suggested working folders: top-level folders plus git repositories and worktrees up to 3 levels deep. */
export function workspaceFolders(w: Workspace): FolderOption[] {
  const out = new Map<string, FolderOption>()
  for (const c of sortedDirs(w.files)) if (!c.name.startsWith(".")) out.set(c.name, { path: c.name, git: !!c.hasGit })
  const walk = (node: FsNode, rel: string, depth: number) => {
    if (depth > 3) return
    for (const c of sortedDirs(node)) {
      const path = joinRel(rel, c.name)
      if (c.hasGit) out.set(path, { path, git: true })
      if (!c.hasGit || depth < 3) walk(c, path, depth + 1)
    }
  }
  walk(w.files, "", 1)
  return [...out.values()].sort((a, b) => a.path.localeCompare(b.path))
}

// ───────────────────────── workspace discovery ─────────────────────────

export type DiscoveredInstruction = {
  path: string // /workspace/...
  canonicalPath: string // relative to /workspace, e.g. api/AGENTS.md
  dir: string // "" for /workspace
  bytes: number
  sha256: string
  truncated: boolean
  content: string // as loaded (shortened past instructions.max_file_kb)
  fullContent: string
  /** start: loaded when the session starts. lazy: loaded when the agent first opens a file in its folder. */
  loadPhase: "start" | "lazy"
  /** Identical copy (same content) of an AGENTS.md that is already loaded, e.g. in another git worktree. */
  sameAs?: string
}

export type DiscoveredSkill = {
  key: string
  source: "personal" | "workspace"
  id?: ID // personal skill id
  name: string
  handle: string // what to type after /: the name, or a prefixed handle when names clash
  prefixedHandle: string // always-unique form: personal:<name>, workspace:<name> or <dir>:<name>
  hasCollision: boolean
  description: string
  bodyMd: string
  fullBodyMd: string
  rawContent: string
  argumentHint: string
  disableModelInvocation: boolean
  userInvocable: boolean
  path?: string // workspace-relative SKILL.md path
  dir?: string // /workspace/... skill folder
  folder?: string // top-level folder the skill comes from (only when it isn't the working folder or /workspace)
  sha256: string
  bytes: number
  truncated: boolean
  notes: string[] // header fields this mock reads but doesn't apply (e.g. allowed-tools)
}

export type ContextDiagnostic = {
  id: string
  kind: "skipped" | "too_large" | "shadowed"
  path: string
  title: string
  detail: string
  skillName?: string // set for a SKILL.md that couldn't be read, so typing its /name explains why
}

export type DiscoveredContext = {
  cwd: string // effective working folder ('' = /workspace)
  cwdMissing: boolean // the requested folder no longer exists, so /workspace is used instead
  instructions: DiscoveredInstruction[]
  multiRepoIndex: string[]
  seenInstructions: string[]
  skills: DiscoveredSkill[]
  diagnostics: ContextDiagnostic[]
}

function readTextFile(
  node: FsNode,
  relPath: string,
  cfg: Db["config"]["instructions"],
  diagnostics: ContextDiagnostic[],
  what: string,
  skillName?: string,
): { raw: string; size: number } | null {
  const raw = node.content ?? ""
  const size = node.size ?? utf8Bytes(raw)
  if (node.binary || raw.includes("\0")) {
    diagnostics.push({
      id: `bin:${relPath}`,
      kind: "skipped",
      path: relPath,
      title: `Skipped ${what}`,
      detail: "It isn't a text file, so it was skipped.",
      skillName,
    })
    return null
  }
  if (size > cfg.max_read_kb * 1024) {
    diagnostics.push({
      id: `big:${relPath}`,
      kind: "too_large",
      path: relPath,
      title: `Skipped ${what}`,
      detail: `It's larger than the ${cfg.max_read_kb} KB limit, so it was skipped.`,
      skillName,
    })
    return null
  }
  return { raw, size }
}

function scanInstructions(w: Workspace, cfg: Db["config"]["instructions"], diagnostics: ContextDiagnostic[]) {
  const found: Omit<DiscoveredInstruction, "loadPhase">[] = []
  const walk = (node: FsNode, rel: string, depth: number) => {
    const file = getChild(node, "AGENTS.md", "file")
    if (file) {
      const relPath = joinRel(rel, "AGENTS.md")
      const read = readTextFile(file, relPath, cfg, diagnostics, "AGENTS.md")
      if (read) {
        const path = `/workspace/${relPath}`
        const { content, truncated } = truncateBody(read.raw, cfg.max_file_kb * 1024, path)
        found.push({ path, canonicalPath: relPath, dir: rel, bytes: read.size, sha256: sha256Hex(read.raw), truncated, content, fullContent: read.raw })
      }
    }
    if (depth >= 16) return
    for (const c of sortedDirs(node)) walk(c, joinRel(rel, c.name), depth + 1)
  }
  walk(w.files, "", 0)
  return found
}

type RawSkill = Omit<DiscoveredSkill, "handle" | "prefixedHandle" | "hasCollision">

function scanSkillsIn(w: Workspace, rel: string, cfg: Db["config"]["instructions"], diagnostics: ContextDiagnostic[]): RawSkill[] {
  const node = rel ? findNode(w.files, rel) : w.files
  if (!node || node.type !== "dir") return []
  const out: RawSkill[] = []
  for (const origin of [".agents", ".claude"] as const) {
    const root = getChild(node, origin, "dir")
    const skillsDir = root ? getChild(root, "skills", "dir") : undefined
    if (!skillsDir) continue
    for (const sub of sortedDirs(skillsDir).slice(0, cfg.max_entries_per_skill_dir)) {
      const file = getChild(sub, "SKILL.md", "file")
      if (!file) continue
      const relPath = joinRel(rel, `${origin}/skills/${sub.name}/SKILL.md`)
      const read = readTextFile(file, relPath, cfg, diagnostics, "skill", sub.name.toLowerCase())
      if (!read) continue
      const parsed = parseSkillMarkdown(read.raw, sub.name.toLowerCase())
      if (!parsed.ok) {
        diagnostics.push({
          id: `yaml:${relPath}`,
          kind: "skipped",
          path: relPath,
          title: "Skipped skill with an invalid header",
          detail: parsed.error,
          skillName: sub.name.toLowerCase(),
        })
        continue
      }
      const v = parsed.value
      const winner = out.find((s) => s.name === v.name)
      if (winner) {
        diagnostics.push({
          id: `shadow:${relPath}`,
          kind: "shadowed",
          path: relPath,
          title: `Not used: /${v.name} is also in ${winner.path}`,
          detail: `Skills in .agents/skills/ take priority over .claude/skills/ in the same folder, so this copy is ignored.`,
        })
        continue
      }
      const path = `/workspace/${relPath}`
      const { content, truncated } = truncateBody(v.bodyMd, cfg.skill_body_kb * 1024, path)
      out.push({
        key: `ws:${relPath}`,
        source: "workspace",
        name: v.name,
        description: v.description,
        bodyMd: content,
        fullBodyMd: v.bodyMd,
        rawContent: read.raw,
        argumentHint: v.argumentHint,
        disableModelInvocation: v.disableModelInvocation,
        userInvocable: v.userInvocable,
        path: relPath,
        dir: path.slice(0, path.lastIndexOf("/")),
        sha256: sha256Hex(read.raw),
        bytes: read.size,
        truncated,
        notes: v.notes,
      })
    }
  }
  return out
}

function personalSkills(db: Db, user: User | null | undefined): RawSkill[] {
  if (!user) return []
  return db.userSkills
    .filter((s) => s.userId === user.id)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => ({
      key: `personal:${s.id}`,
      source: "personal" as const,
      id: s.id,
      name: s.name,
      description: s.description,
      bodyMd: s.bodyMd,
      fullBodyMd: s.bodyMd,
      rawContent: s.bodyMd,
      argumentHint: s.argumentHint,
      disableModelInvocation: s.disableModelInvocation,
      userInvocable: s.userInvocable,
      sha256: sha256Hex(s.bodyMd),
      bytes: utf8Bytes(s.bodyMd),
      truncated: false,
      notes: [],
    }))
}

/**
 * What a session in folder `cwd` loads: AGENTS.md files (at the start or when a folder is opened),
 * personal and workspace skills with their `/` handles, and files that were skipped.
 */
export function discoverWorkspaceContext(db: Db, w: Workspace, user: User | null | undefined, opts: { cwd?: string } = {}): DiscoveredContext {
  const cfg = db.config.instructions
  const diagnostics: ContextDiagnostic[] = []
  const { cwd, missing } = effectiveCwd(w, opts.cwd ?? "")

  // AGENTS.md
  const all = scanInstructions(w, cfg, diagnostics)
  const start = new Map<string, string | undefined>() // canonicalPath -> sameAs
  const multiRepoIndex: string[] = []
  if (cwd) {
    const parts = cwd.split("/")
    const chain = new Set([""].concat(parts.map((_, i) => parts.slice(0, i + 1).join("/"))))
    for (const ins of all) if (chain.has(ins.dir)) start.set(ins.canonicalPath, undefined)
  } else {
    // /workspace/AGENTS.md if there is one; else one copy when every top-level AGENTS.md is the same; else a list.
    const root = all.find((i) => i.dir === "")
    const top = new Set(depth1Dirs(w, cfg.max_depth1_dirs).map((d) => d.name))
    const repos = all.filter((i) => top.has(i.dir))
    if (root) {
      start.set(root.canonicalPath, undefined)
    } else if (repos.length > 0 && new Set(repos.map((r) => r.sha256)).size === 1) {
      start.set(repos[0].canonicalPath, undefined)
      for (const r of repos.slice(1)) start.set(r.canonicalPath, repos[0].canonicalPath)
    } else {
      multiRepoIndex.push(...repos.map((r) => r.path))
    }
  }
  const instructions: DiscoveredInstruction[] = all
    .map((ins) =>
      start.has(ins.canonicalPath) ? { ...ins, loadPhase: "start" as const, sameAs: start.get(ins.canonicalPath) } : { ...ins, loadPhase: "lazy" as const },
    )
    .sort((a, b) => (a.loadPhase === b.loadPhase ? 0 : a.loadPhase === "start" ? -1 : 1))
  const seenInstructions = instructions.filter((i) => i.loadPhase === "start").map((i) => `${i.canonicalPath}:${i.sha256}`)

  // Skills: the working folder (or /workspace) wins over /workspace; with no working folder, top-level folders are added.
  const rootSkills = scanSkillsIn(w, "", cfg, diagnostics)
  let wsSkills: RawSkill[]
  if (cwd) {
    const cwdSkills = scanSkillsIn(w, cwd, cfg, diagnostics)
    wsSkills = [...cwdSkills]
    for (const s of rootSkills) {
      const winner = cwdSkills.find((c) => c.name === s.name)
      if (!winner) wsSkills.push(s)
      else
        diagnostics.push({
          id: `cwd:${s.path}`,
          kind: "shadowed",
          path: s.path!,
          title: `Not used: /${s.name} is also in ${winner.path}`,
          detail: `The working folder's own skill takes priority over the one in /workspace.`,
        })
    }
  } else {
    wsSkills = [...rootSkills]
    for (const d1 of depth1Dirs(w, cfg.max_depth1_dirs)) {
      for (const s of scanSkillsIn(w, d1.name, cfg, diagnostics)) {
        // Identical copies (for example in git worktrees of the same repository) are listed once.
        if (wsSkills.some((x) => x.name === s.name && x.sha256 === s.sha256)) continue
        wsSkills.push({ ...s, folder: d1.name })
      }
    }
  }

  const unprefixed = [...personalSkills(db, user), ...wsSkills]
  const byName = new Map<string, number>()
  for (const s of unprefixed) if (s.userInvocable) byName.set(s.name, (byName.get(s.name) ?? 0) + 1)
  const skills: DiscoveredSkill[] = unprefixed.map((s) => {
    const prefixedHandle = `${s.source === "personal" ? "personal" : (s.folder ?? "workspace")}:${s.name}`
    const hasCollision = s.userInvocable && (byName.get(s.name) ?? 0) > 1
    return { ...s, handle: hasCollision ? prefixedHandle : s.name, prefixedHandle, hasCollision }
  })

  return { cwd, cwdMissing: missing, instructions, multiRepoIndex, seenInstructions, skills, diagnostics }
}

/** Where a skill comes from, in words: "Personal", "/workspace/api" and so on. */
export function skillLocation(s: Pick<DiscoveredSkill, "source" | "path">): string {
  if (s.source === "personal" || !s.path) return "Personal"
  const dir = s.path.replace(/\/?\.(agents|claude)\/skills\/[^/]+\/SKILL\.md$/, "")
  return cwdLabel(dir)
}

/** A personal skill as a DiscoveredSkill, for previews outside a workspace. */
export function personalSkillEntry(s: UserSkill): DiscoveredSkill {
  return {
    key: `personal:${s.id}`,
    source: "personal",
    id: s.id,
    name: s.name,
    handle: s.name,
    prefixedHandle: `personal:${s.name}`,
    hasCollision: false,
    description: s.description,
    bodyMd: s.bodyMd,
    fullBodyMd: s.bodyMd,
    rawContent: s.bodyMd,
    argumentHint: s.argumentHint,
    disableModelInvocation: s.disableModelInvocation,
    userInvocable: s.userInvocable,
    sha256: sha256Hex(s.bodyMd),
    bytes: utf8Bytes(s.bodyMd),
    truncated: false,
    notes: [],
  }
}

// ───────────────────────── slash grammar & argument substitution ─────────────────────────

/** POSIX shell-style argument tokenization (single/double quotes, backslash escapes; nothing is executed). */
export function tokenizePosixArgs(input: string): string[] {
  const out: string[] = []
  let cur = ""
  let quote: "'" | '"' | null = null
  let hasToken = false
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (quote === "'") {
      if (ch === "'") quote = null
      else cur += ch
      continue
    }
    if (quote === '"') {
      if (ch === '"') quote = null
      else if (ch === "\\" && i + 1 < input.length && /["\\$`]/.test(input[i + 1])) cur += input[++i]
      else cur += ch
      continue
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        out.push(cur)
        cur = ""
        hasToken = false
      }
      continue
    }
    hasToken = true
    if (ch === "'" || ch === '"') quote = ch
    else if (ch === "\\" && i + 1 < input.length) cur += input[++i]
    else cur += ch
  }
  if (hasToken) out.push(cur)
  return out
}

/** Single-pass, non-recursive substitution of ${CLAUDE_SKILL_DIR}, $ARGUMENTS and $1..$9. */
export function renderSkillBody(bodyMd: string, args: string, skillDir?: string): string {
  const pos = tokenizePosixArgs(args)
  let usedArgsPlaceholder = false
  const replaced = bodyMd.replace(/\$\{CLAUDE_SKILL_DIR\}|\$ARGUMENTS|\$([1-9])(?![0-9])/g, (match, digit) => {
    if (match === "${CLAUDE_SKILL_DIR}") return skillDir ?? ""
    usedArgsPlaceholder = true
    if (match === "$ARGUMENTS") return args
    return pos[Number(digit) - 1] ?? ""
  })
  if (args.trim() && !usedArgsPlaceholder) return `${replaced}\n\n<skill-arguments>\n${args.trim()}\n</skill-arguments>`
  return replaced
}

export const SLASH_TOKEN = /^\/([a-z0-9][a-z0-9._:-]{0,127})(?=\s|$)/i

/** Leading `/handle` tokens, each followed by whitespace or the end. Paths like /workspace/src never match. */
export function parseLeadingSlashes(text: string): { tokens: string[]; restsAfter: string[]; ranges: [number, number][] } {
  const tokens: string[] = []
  const restsAfter: string[] = []
  const ranges: [number, number][] = [] // where each `/token` sits in `text`
  let offset = text.length - text.trimStart().length
  let remaining = text.slice(offset)
  while (remaining.startsWith("/")) {
    const m = remaining.match(SLASH_TOKEN)
    if (!m) break
    tokens.push(m[1].toLowerCase())
    ranges.push([offset, offset + m[0].length])
    const after = remaining.slice(m[0].length)
    remaining = after.trimStart()
    offset += m[0].length + after.length - remaining.length
    restsAfter.push(remaining)
  }
  return { tokens, restsAfter, ranges }
}

export type SlashMatch =
  | { kind: "skill"; skill: DiscoveredSkill }
  | { kind: "ambiguous"; options: DiscoveredSkill[] }
  | { kind: "not_invocable"; skill: DiscoveredSkill }
  | { kind: "unknown_prefixed"; prefix: string; name: string; cwd: string }
  | { kind: "unreadable"; name: string; diagnostic: ContextDiagnostic }
  | { kind: "text" }

/** How a leading `/token` resolves: a skill, a name clash, a skill hidden from /, or plain text. */
export function matchSlashToken(ctx: DiscoveredContext, token: string): SlashMatch {
  const tok = token.toLowerCase()
  const invocable = ctx.skills.filter((s) => s.userInvocable)
  // personal: and workspace: always mean your personal skills and the working folder's skills.
  const exact = invocable.filter(
    (s) => s.prefixedHandle === tok && (s.source === "personal" || !s.folder || !(RESERVED_PREFIXES as readonly string[]).includes(s.folder)),
  )
  if (exact.length === 1) return { kind: "skill", skill: exact[0] }
  const byName = invocable.filter((s) => s.name === tok)
  if (byName.length === 1) return { kind: "skill", skill: byName[0] }
  if (byName.length > 1) return { kind: "ambiguous", options: byName }
  const hidden = ctx.skills.find((s) => !s.userInvocable && (s.name === tok || s.prefixedHandle === tok))
  if (hidden) return { kind: "not_invocable", skill: hidden }
  // A SKILL.md that couldn't be read: say why, whether typed as /name, /workspace:name or /folder:name.
  const at = tok.indexOf(":")
  const [where, bare] = at > 0 ? [tok.slice(0, at), tok.slice(at + 1)] : [null, tok]
  // workspace: means /workspace itself or the working folder, not other top-level folders.
  const inWorkspaceRoot = (path: string) =>
    /^\.(agents|claude)\//.test(path) || (!!ctx.cwd && (path.startsWith(`${ctx.cwd}/.agents/`) || path.startsWith(`${ctx.cwd}/.claude/`)))
  const unreadable = ctx.diagnostics.find(
    (d) => d.skillName === bare && (where === null || (where === "workspace" ? inWorkspaceRoot(d.path) : d.path.startsWith(`${where}/`))),
  )
  if (unreadable) return { kind: "unreadable", name: bare, diagnostic: unreadable }
  const colon = tok.indexOf(":")
  if (colon > 0) {
    const prefix = tok.slice(0, colon)
    const known = (RESERVED_PREFIXES as readonly string[]).includes(prefix) || ctx.skills.some((s) => s.folder === prefix)
    if (known) return { kind: "unknown_prefixed", prefix, name: tok.slice(colon + 1), cwd: ctx.cwd }
  }
  return { kind: "text" }
}

export type ResolvedSkillInvocation = {
  source: "personal" | "workspace"
  name: string
  handle: string
  path?: string
  dir?: string
  args: string
  argsTruncated: boolean
  bodyMd: string
  injectedInstructions: LoadedInstruction[]
}

export type ResolveTurnResult = { ok: true; invocations: ResolvedSkillInvocation[] } | { ok: false; error: string }

/** Plain-language reason a leading `/token` can't run, or null when it runs or is plain text. */
export function slashError(m: SlashMatch, token: string): string | null {
  switch (m.kind) {
    case "ambiguous":
      return `/${token} matches more than one skill. Use ${m.options.map((o) => `/${o.prefixedHandle}`).join(" or ")} instead.`
    case "not_invocable":
      return m.skill.disableModelInvocation
        ? `/${m.skill.name} is turned off: neither you nor the agent can run it.`
        : `/${m.skill.name} can't be run with /. Only the agent can load it, when it's relevant.`
    case "unreadable":
      return `/${m.name} can't be run because its file, ${m.diagnostic.path}, couldn't be read. ${m.diagnostic.detail}`
    case "unknown_prefixed":
      return m.prefix === "personal"
        ? `You have no personal skill named “${m.name}”.`
        : m.prefix === "workspace"
          ? `There's no skill named “${m.name}” in ${cwdLabel(m.cwd)}.`
          : `There's no skill named “${m.name}” in ${m.prefix}/.`
    default:
      return null
  }
}

export function duplicateSkillError(s: DiscoveredSkill): string {
  return `/${s.handle} is in your message twice. Remove the extra one.`
}

/**
 * Checks the leading `/skill` tokens of a message before it is sent. A single skill gets the rest of the
 * message as its arguments (shortened to 4 KB if longer); with several skills, the rest stays in the message.
 */
export function resolveSlashTurn(db: Db, w: Workspace, user: User | null, session: Session | null, rawText: string, cwd: string): ResolveTurnResult {
  const { tokens, restsAfter } = parseLeadingSlashes(rawText)
  if (!tokens.length) return { ok: true, invocations: [] }
  const ctx = discoverWorkspaceContext(db, w, user, { cwd })
  const matched: DiscoveredSkill[] = []
  for (const tok of tokens) {
    const m = matchSlashToken(ctx, tok)
    const err = slashError(m, tok)
    if (err) return { ok: false, error: err }
    if (m.kind !== "skill") break // the first unknown /word starts the plain text
    if (matched.some((s) => s.key === m.skill.key)) return { ok: false, error: duplicateSkillError(m.skill) }
    matched.push(m.skill)
  }
  if (matched.length > MAX_SKILLS_PER_TURN) return { ok: false, error: `You can run up to ${MAX_SKILLS_PER_TURN} skills in one message.` }
  const fullArgs = matched.length === 1 ? restsAfter[0].trim() : ""
  const argsTruncated = utf8Bytes(fullArgs) > MAX_SKILL_ARGS_BYTES
  const args = argsTruncated ? sliceUtf8Prefix(fullArgs, MAX_SKILL_ARGS_BYTES) : fullArgs
  // Before the first snapshot, count what it is about to load as already seen.
  const seen = session && latestPostPhaseResetSnapshot(session) ? seenInstructionsInSession(session) : new Set(ctx.seenInstructions)
  const cap = db.config.instructions.skill_body_kb * 1024 + MAX_SKILL_ARGS_BYTES
  const invocations = matched.map((skill) => {
    const rendered = renderSkillBody(skill.bodyMd, args, skill.dir)
    const note = argsTruncated ? "\n\n(The arguments were longer than 4 KB and were shortened. The full text is in the message above.)" : ""
    const bodyMd = truncateBody(rendered + note, cap, skill.path ? `/workspace/${skill.path}` : `/${skill.handle}`).content
    const injected = skill.path ? lazyInstructionsFor(db, w, session, skill.path, seen) : []
    for (const i of injected) seen.add(`${i.canonicalPath}:${i.sha256}`)
    return {
      source: skill.source,
      name: skill.name,
      handle: skill.handle,
      path: skill.path,
      dir: skill.dir,
      args,
      argsTruncated,
      bodyMd,
      injectedInstructions: injected,
    }
  })
  return { ok: true, invocations }
}

// ───────────────────────── snapshots & AGENTS.md loaded on demand ─────────────────────────

export function findLastPhaseResetIndex(events: SessionEvent[]): number {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].kind === "mode_transition" && events[i].payload.phaseReset) return i
  }
  return -1
}

export function latestPostPhaseResetSnapshot(session: Session): SessionEvent | null {
  const resetIdx = findLastPhaseResetIndex(session.events)
  for (let i = session.events.length - 1; i > resetIdx; i--) {
    if (session.events[i].kind === "workspace_context_snapshot") return session.events[i]
  }
  return null
}

/** Index after which injected AGENTS.md files still count as "already loaded" (later than any reset, snapshot or summary). */
function injectedFloor(session: Session): number {
  const resetIdx = findLastPhaseResetIndex(session.events)
  for (let i = session.events.length - 1; i > resetIdx; i--) {
    const k = session.events[i].kind
    if (k === "workspace_context_snapshot" || k === "context_compaction") return i
  }
  return resetIdx
}

/** `${canonicalPath}:${sha256}` of every AGENTS.md the agent currently has, so none is loaded twice. */
export function seenInstructionsInSession(session: Session | null | undefined): Set<string> {
  const seen = new Set<string>()
  if (!session) return seen
  const snap = latestPostPhaseResetSnapshot(session)
  for (const k of snap?.payload.seenInstructions ?? []) seen.add(k)
  for (const ins of snap?.payload.loadedInstructions ?? []) seen.add(`${ins.canonicalPath}:${ins.sha256}`)
  for (const e of session.events.slice(injectedFloor(session) + 1)) {
    for (const ins of e.payload.injectedInstructions ?? []) seen.add(`${ins.canonicalPath}:${ins.sha256}`)
  }
  return seen
}

function usedInstructionBytes(session: Session | null): number {
  if (!session) return 0
  const snap = latestPostPhaseResetSnapshot(session)
  let used = (snap?.payload.loadedInstructions ?? []).reduce((n, i) => n + i.bytes, 0)
  for (const e of session.events.slice(injectedFloor(session) + 1)) {
    for (const ins of e.payload.injectedInstructions ?? []) if (!ins.truncatedByBudget) used += ins.bytes
  }
  return used
}

/** AGENTS.md files in the folders above `relPath` (outer first) that the agent hasn't seen yet. */
export function lazyInstructionsFor(
  db: Db,
  w: Workspace,
  session: Session | null,
  relPath: string,
  seen = seenInstructionsInSession(session),
): LoadedInstruction[] {
  const clean = relPath.replace(/^\/workspace\/?/, "").replace(/^\/+/, "")
  const node = clean ? findNode(w.files, clean) : w.files
  const parts = clean.split("/").filter(Boolean)
  const upTo = node?.type === "dir" ? parts.length : parts.length - 1
  const chain = [""].concat(parts.slice(0, Math.max(0, upTo)).map((_, i) => parts.slice(0, i + 1).join("/")))
  const cfg = db.config.instructions
  let budget = cfg.max_total_kb * 1024 - usedInstructionBytes(session)
  const out: LoadedInstruction[] = []
  for (const dir of chain.slice(0, 17)) {
    const dirNode = dir ? findNode(w.files, dir) : w.files
    const file = dirNode && getChild(dirNode, "AGENTS.md", "file")
    if (!file || file.binary) continue
    const raw = file.content ?? ""
    const canonicalPath = joinRel(dir, "AGENTS.md")
    const sha256 = sha256Hex(raw)
    if (seen.has(`${canonicalPath}:${sha256}`)) continue
    const bytes = file.size ?? utf8Bytes(raw)
    if (bytes > cfg.max_read_kb * 1024) continue
    const overBudget = bytes > budget
    if (!overBudget) budget -= bytes
    out.push({
      path: `/workspace/${canonicalPath}`,
      canonicalPath,
      sha256,
      bytes,
      truncated: bytes > cfg.max_file_kb * 1024,
      ...(overBudget ? { truncatedByBudget: true } : {}),
    })
  }
  return out
}

/** Builds the workspace_context_snapshot recorded when a phase starts or another member takes over. */
export function buildContextSnapshotPayload(
  db: Db,
  w: Workspace,
  actor: User | null,
  cwd: string,
  trigger: "start" | "phase_reset" | "actor_handoff",
): { payload: EventPayload; loadedWorkspaceFiles: boolean } {
  const ctx = discoverWorkspaceContext(db, w, actor, { cwd })
  const loaded: LoadedInstruction[] = ctx.instructions
    .filter((i) => i.loadPhase === "start" && !i.sameAs)
    .map((i) => ({ path: i.path, canonicalPath: i.canonicalPath, sha256: i.sha256, bytes: i.bytes, truncated: i.truncated }))
  const availableSkills: AvailableSkillSummary[] = ctx.skills
    .filter((s) => !s.disableModelInvocation)
    .slice(0, db.config.instructions.skill_max_count)
    .map((s) => ({ source: s.source, name: s.name, handle: s.handle, path: s.path, canonicalPath: s.path, description: s.description }))
  return {
    loadedWorkspaceFiles: loaded.length > 0 || ctx.multiRepoIndex.length > 0 || availableSkills.some((s) => s.source === "workspace"),
    payload: {
      actorUserId: actor?.id ?? null,
      snapshotTrigger: trigger,
      cwd: ctx.cwd,
      userCustomInstructions: actor?.customInstructions ?? "",
      workspaceCustomInstructions: w.customInstructions,
      loadedInstructions: loaded,
      seenInstructions: ctx.seenInstructions,
      multiRepoIndex: ctx.multiRepoIndex,
      availableSkills,
    },
  }
}

/** What the session has loaded so far, for Session details and approval cards. */
export function sessionProvenance(session: Session) {
  const snap = latestPostPhaseResetSnapshot(session)
  const recent = session.events.slice(findLastPhaseResetIndex(session.events) + 1)
  const snapInstructions = snap?.payload.loadedInstructions ?? []
  const seen = new Set(snapInstructions.map((x) => `${x.canonicalPath}:${x.sha256}`))
  const lazyInstructions: LoadedInstruction[] = []
  for (const e of recent) {
    for (const ins of e.payload.injectedInstructions ?? []) {
      const k = `${ins.canonicalPath}:${ins.sha256}`
      if (seen.has(k)) continue
      seen.add(k)
      lazyInstructions.push(ins)
    }
  }
  const skills = snap?.payload.availableSkills ?? []
  const multiRepoIndex = snap?.payload.multiRepoIndex ?? []
  const workspaceSkillCount = skills.filter((s) => s.source === "workspace").length
  const invokedSkills = session.events
    .filter((e) => e.kind === "skill_invocation")
    .map((e) => ({
      id: e.id,
      handle: e.payload.skillHandle ?? e.payload.skillName ?? "",
      source: e.payload.skillSource ?? "workspace",
      path: e.payload.skillPath,
    }))
  const toolFilesRead = recent.some((e) => e.kind === "tool_call" && /^(Read|Grep|Glob|LS|Bash|Edit|Write)$/.test(e.payload.name ?? ""))
  return {
    snapshot: snap,
    cwd: snap?.payload.cwd ?? session.cwd,
    userCustomInstructions: snap?.payload.userCustomInstructions ?? "",
    workspaceCustomInstructions: snap?.payload.workspaceCustomInstructions ?? "",
    snapInstructions,
    lazyInstructions,
    multiRepoIndex,
    availableSkills: skills,
    personalSkillCount: skills.filter((s) => s.source === "personal").length,
    workspaceSkillCount,
    invokedSkills,
    toolFilesRead,
    autoLoaded: snapInstructions.length > 0 || lazyInstructions.length > 0 || multiRepoIndex.length > 0 || workspaceSkillCount > 0,
  }
}
