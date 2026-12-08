// Personal Library, Workspace Instructions (AGENTS.md / CLAUDE.md / rules) and
// Agent Skills (SKILL.md / .claude/commands) discovery, hashing, parsing,
// trust-pinning, slash-invocation resolution, and session drift detection.
import { isTerminal } from "./perms"
import type {
  AvailableSkillSummary,
  Db,
  EventPayload,
  FsNode,
  ID,
  LoadedInstruction,
  Session,
  SessionEvent,
  SkillInvocationInput,
  SkillTrust,
  User,
  UserSkill,
  Workspace,
} from "./types"

export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/
export const MAX_CUSTOM_INSTRUCTIONS_BYTES = 16 * 1024
export const MAX_SKILL_DESCRIPTION_BYTES = 1024
export const MAX_SKILL_BODY_BYTES = 32 * 1024
export const MAX_ARGUMENT_HINT_BYTES = 256
export const MAX_SKILL_ARGS_BYTES = 4 * 1024
export const MAX_SKILLS_PER_TURN = 5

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

// ───────────────────────── refined deterministic PI check ─────────────────────────

const BIDI_RE = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/
const TAG_CHAR_RE = /[\u{E0000}-\u{E007F}]/u
const ZERO_WIDTH_RE = /[\u200B\u200C\u2060]/
const BENIGN_COMMENT_RE = /^\s*(markdownlint-[\w-]+|prettier-ignore[\w-]*|cspell:[\w-]+|doctoc\b|eslint-[\w-]+|toc\b)/i
const EXTENDED_PICT_RE = /\p{Extended_Pictographic}/u

function hasStandaloneZwj(text: string): boolean {
  const cps = Array.from(text)
  for (let i = 0; i < cps.length; i++) {
    if (cps[i] !== "\u200D") continue
    const prev = cps[i - 1]
    const next = cps[i + 1]
    const prevOk = !!prev && (EXTENDED_PICT_RE.test(prev) || prev === "\uFE0F" || prev === "\u20E3")
    const nextOk = !!next && (EXTENDED_PICT_RE.test(next) || next === "\uFE0F")
    if (!prevOk || !nextOk) return true
  }
  return false
}

/** Strips Markdown fenced code blocks only. */
function stripFencedCode(text: string): string {
  const lines = text.split("\n")
  const out: string[] = []
  let fence: { char: string; len: number } | null = null
  for (const line of lines) {
    const m = line.match(/^\s*(`{3,}|~{3,})/)
    if (m) {
      const ch = m[1][0]
      const len = m[1].length
      if (!fence) {
        fence = { char: ch, len }
        continue
      }
      if (fence.char === ch && len >= fence.len && line.trim().replace(new RegExp(`^${ch}+`), "") === "") {
        fence = null
        continue
      }
    }
    if (!fence) out.push(line)
  }
  return out.join("\n")
}

/** Strips Markdown fenced code blocks and inline code spans so code examples don't trigger HTML comment alerts. */
function stripMarkdownCode(text: string): string {
  return stripFencedCode(text).replace(/(`+)([\s\S]*?)\1/g, " ")
}

export function detectDeterministicPi(text: string): { flagged: boolean; reasons: string[] } {
  const reasons: string[] = []
  if (BIDI_RE.test(text)) reasons.push("Contains hidden directional Unicode characters")
  if (TAG_CHAR_RE.test(text)) reasons.push("Contains invisible Unicode tag characters")
  if (ZERO_WIDTH_RE.test(text) || text.slice(1).includes("\uFEFF") || hasStandaloneZwj(text)) reasons.push("Contains hidden zero-width characters")
  const outsideCode = stripMarkdownCode(text)
  const comments = outsideCode.matchAll(/<!--([\s\S]*?)-->/g)
  for (const m of comments) {
    const inner = m[1].trim()
    if (inner && !BENIGN_COMMENT_RE.test(inner)) {
      reasons.push("Contains hidden HTML comments outside code blocks")
      break
    }
  }
  return { flagged: reasons.length > 0, reasons }
}

// ───────────────────────── YAML frontmatter parser ─────────────────────────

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
 * Parses a SKILL.md or .claude/commands/*.md file (with or without YAML frontmatter).
 * Used both for workspace discovery and the Personal Library "Import SKILL.md" helper.
 */
export function parseSkillMarkdown(raw: string, fallbackName = "", allowColonName = false): ParseSkillResult {
  if (raw.includes("\0")) return { ok: false, error: "File contains an invalid character." }
  let body = raw
  const fields: Record<string, string> = {}
  const notes: string[] = []

  const normalized = raw.replace(/\r\n/g, "\n")
  if (normalized.startsWith("---\n") || normalized === "---") {
    const endIdx = normalized.indexOf("\n---", 3)
    if (endIdx === -1) return { ok: false, error: "Header starts with --- but has no closing ---." }
    const fmBlock = normalized.slice(4, endIdx)
    if (utf8Bytes(normalized.slice(0, endIdx + 4)) > 4096) return { ok: false, error: "The skill settings header (---) must be 4 KB or smaller." }
    const afterClose = normalized.slice(endIdx + 4)
    if (afterClose.length > 0 && !afterClose.startsWith("\n") && !afterClose.trimStart().startsWith("\n")) {
      const restLine = afterClose.split("\n")[0]
      if (restLine.trim() !== "") return { ok: false, error: "The closing --- line in the skill header has extra text after it." }
    }
    body = afterClose.replace(/^\s*\n/, "")

    const lines = fmBlock.split("\n")
    let currentKey: string | null = null
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.trim() || line.trim().startsWith("#")) continue
      // Indented continuation (block scalar or list item for allowed-tools)
      if (/^\s+/.test(line)) {
        if (!currentKey) return { ok: false, error: `Unexpected indentation on header line ${i + 2}.` }
        const val = line.trim()
        if (/^[&*]/.test(val) || /^![a-zA-Z0-9_-]/.test(val))
          return { ok: false, error: "Advanced YAML shortcuts (anchors, aliases, or custom tags) are not supported in the skill header." }
        fields[currentKey] = fields[currentKey] ? `${fields[currentKey]} ${val.replace(/^-\s*/, "")}` : val.replace(/^-\s*/, "")
        continue
      }
      const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/)
      if (!m) return { ok: false, error: `Could not read header line ${i + 2}: “${line.trim()}”.` }
      const key = m[1].toLowerCase()
      const val = m[2].trim()
      if (/^[&*]/.test(val) || /^![a-zA-Z0-9_-]/.test(val))
        return { ok: false, error: "Advanced YAML shortcuts (anchors, aliases, or custom tags) are not supported in the skill header." }
      if (val === "|" || val === ">" || val === "|-" || val === ">-") {
        fields[key] = ""
        currentKey = key
      } else {
        // Check unclosed quotes
        if ((val.startsWith('"') && !val.endsWith('"')) || (val.startsWith("'") && !val.endsWith("'"))) {
          return { ok: false, error: `Unclosed quote in header field “${key}”.` }
        }
        fields[key] = parseYamlScalar(val)
        currentKey = key
      }
    }
  }

  const rawName = (fields.name ?? fallbackName).trim().toLowerCase()
  const nameValid = allowColonName ? rawName.length > 0 && rawName.split(":").every((seg) => SKILL_NAME_RE.test(seg)) : SKILL_NAME_RE.test(rawName)
  if (!nameValid) {
    return {
      ok: false,
      error: rawName
        ? `Invalid skill name “${rawName}”. Use 1–64 lowercase letters, digits, dots, - or _.`
        : "Skill name is missing. Add a name field in the header.",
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
    notes.push("Lists allowed-tools in its header, which hortus ignores — normal workspace approvals and safety checks always apply.")
  }
  if (/!`[^`\n]+`/.test(stripFencedCode(body))) {
    notes.push("Contains inline shell commands (!`…`), which hortus passes as plain text so the agent runs commands under normal safety checks.")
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

/** Lenient frontmatter importer for the Personal Library UI (allows missing name so user can fill it in). */
export function importSkillMarkdown(raw: string): ParseSkillResult {
  const res = parseSkillMarkdown(raw, "untitled-skill", false)
  if (!res.ok) return res
  const normalized = raw.replace(/\r\n/g, "\n")
  const hasExplicitName = normalized.startsWith("---\n") && /^name\s*:/im.test(normalized.slice(4, Math.max(4, normalized.indexOf("\n---", 3))))
  return { ok: true, value: { ...res.value, name: hasExplicitName ? res.value.name : "" } }
}

// ───────────────────────── workspace discovery ─────────────────────────

export type DiscoveredInstruction = {
  path: string // /workspace/...
  canonicalPath: string // relative to /workspace, e.g. api/AGENTS.md
  dir: string // "" for root, else relative dir e.g. "api" or "api/src/billing"
  filename: string
  kind: "primary" | "companion" | "rules"
  loadPhase: "start" | "lazy"
  bytes: number
  sha256: string
  piFlagged: boolean
  piReasons: string[]
  truncated: boolean
  content: string
  fullContent: string
}

export type SkillTrustStatus = "personal" | "pinned" | "unpinned" | "pin_stale"

export type DiscoveredSkill = {
  key: string
  source: "personal" | "workspace"
  id?: ID // personal skill id
  name: string
  handle: string // short name if unique, else disambiguated handle
  disambiguatedHandle: string
  hasCollision: boolean
  description: string
  bodyMd: string
  fullBodyMd: string
  rawContent: string
  argumentHint: string
  disableModelInvocation: boolean
  userInvocable: boolean
  path?: string // workspace-relative discovered path
  canonicalPath?: string
  dir?: string // /workspace/... skill directory
  subdir?: string // relative directory containing the skill root ("" for workspace root)
  scopeKind: "personal" | "root" | "depth1" | "nested"
  originKind?: "agents" | "claude" | "commands"
  sha256: string
  bytes: number
  piFlagged: boolean
  piReasons: string[]
  metadataPiFlagged: boolean
  trustStatus: SkillTrustStatus
  pinnedSha256?: string
  pinnedBy?: ID | null
  pinnedAt?: string
  truncated: boolean
  notes: string[]
  sessionTouched?: boolean
}

export type ContextDiagnostic = {
  id: string
  severity: "info" | "warn"
  kind: "shadowed" | "invalid" | "inactive" | "unsupported" | "suspicious" | "oversized"
  path: string
  title: string
  detail: string
}

export type DiscoveredContext = {
  instructions: DiscoveredInstruction[]
  multiRepoIndex: string[]
  skills: DiscoveredSkill[]
  diagnostics: ContextDiagnostic[]
  workspaceFileHashes: Record<string, string>
  personalSkillCatalogHash: string
}

function getChild(dir: FsNode, name: string, type?: "dir" | "file"): FsNode | undefined {
  return dir.children?.find((c) => c.name === name && (!type || c.type === type))
}

function findNodeAt(root: FsNode, relPath: string): FsNode | null {
  const parts = relPath.split("/").filter(Boolean)
  let cur: FsNode = root
  for (const p of parts) {
    const next = cur.children?.find((c) => c.name === p)
    if (!next) return null
    cur = next
  }
  return cur
}

export function isValidWorkspaceSkillPath(relPath: string): boolean {
  const clean = relPath.replace(/^\/+/, "")
  if (!clean || clean.includes("\0") || clean.includes("\\")) return false
  const parts = clean.split("/")
  if (parts.some((p) => !p || p === "." || p === ".." || p === ".git")) return false
  if (parts.length > 20) return false
  return /(^|\/)\.(agents|claude)\/skills\/[^/]+\/SKILL\.md$/.test(clean) || /(^|\/)\.claude\/commands\/.+\.md$/.test(clean)
}

function collectMarkdownFiles(dir: FsNode, prefix: string, limit: number): { rel: string; node: FsNode }[] {
  const out: { rel: string; node: FsNode }[] = []
  const walk = (d: FsNode, pfx: string) => {
    const kids = [...(d.children ?? [])].sort((a, b) => a.name.localeCompare(b.name))
    for (const c of kids) {
      if (out.length >= limit) return
      if (c.name === ".git" || c.name === "node_modules") continue
      const rel = pfx ? `${pfx}/${c.name}` : c.name
      if (c.type === "dir") walk(c, rel)
      else if (c.type === "file" && c.name.endsWith(".md")) out.push({ rel, node: c })
    }
  }
  walk(dir, prefix)
  return out
}

function truncateBody(text: string, maxBytes: number, readPath: string): { content: string; truncated: boolean } {
  if (utf8Bytes(text) <= maxBytes) return { content: text, truncated: false }
  const marker = `\n\n... [truncated — use Read on ${readPath} to view the full file] ...\n\n`
  const half = Math.max(0, Math.floor((maxBytes - utf8Bytes(marker)) / 2))
  const head = sliceUtf8Prefix(text, half)
  const tail = sliceUtf8Suffix(text, half)
  return {
    content: `${head}${marker}${tail}`,
    truncated: true,
  }
}

function scanDirectoryInstructions(
  dirNode: FsNode,
  relDir: string,
  cfg: Db["config"]["instructions"],
  diagnostics: ContextDiagnostic[],
): { files: Omit<DiscoveredInstruction, "loadPhase">[]; fingerprint: string } {
  const maxReadBytes = cfg.max_read_kb * 1024
  const maxFileBytes = cfg.max_file_kb * 1024
  const files: Omit<DiscoveredInstruction, "loadPhase">[] = []

  const addFile = (node: FsNode, relPath: string, filename: string, kind: "primary" | "companion" | "rules") => {
    const raw = node.content ?? ""
    const size = node.size ?? utf8Bytes(raw)
    if (node.binary || raw.includes("\0")) {
      diagnostics.push({
        id: `bin:${relPath}`,
        severity: "warn",
        kind: "invalid",
        path: relPath,
        title: "Skipped binary instruction file",
        detail: `${relPath} appears to be a binary file and was skipped.`,
      })
      return
    }
    if (size > maxReadBytes) {
      diagnostics.push({
        id: `big:${relPath}`,
        severity: "warn",
        kind: "oversized",
        path: relPath,
        title: "Instruction file exceeds size limit",
        detail: `${relPath} is larger than the ${cfg.max_read_kb} KB read limit and was skipped.`,
      })
      return
    }
    const sha256 = sha256Hex(raw)
    const pi = detectDeterministicPi(raw)
    const fullPath = `/workspace/${relPath}`
    const { content, truncated } = truncateBody(raw, maxFileBytes, fullPath)
    if (pi.flagged) {
      diagnostics.push({
        id: `pi:${relPath}`,
        severity: "warn",
        kind: "suspicious",
        path: relPath,
        title: "Suspicious formatting in instruction file",
        detail: `${relPath}: ${pi.reasons.join("; ")}.`,
      })
    }
    files.push({
      path: fullPath,
      canonicalPath: relPath,
      dir: relDir,
      filename,
      kind,
      bytes: size,
      sha256,
      piFlagged: pi.flagged,
      piReasons: pi.reasons,
      truncated,
      content,
      fullContent: raw,
    })
  }

  const pfx = relDir ? `${relDir}/` : ""
  const overrideNode = getChild(dirNode, "AGENTS.override.md", "file")
  const agentsNode = getChild(dirNode, "AGENTS.md", "file")
  const claudeNode = getChild(dirNode, "CLAUDE.md", "file")

  if (overrideNode) {
    addFile(overrideNode, `${pfx}AGENTS.override.md`, "AGENTS.override.md", "primary")
    if (agentsNode) {
      diagnostics.push({
        id: `shadow:${pfx}AGENTS.md`,
        severity: "info",
        kind: "shadowed",
        path: `${pfx}AGENTS.md`,
        title: "Overridden by AGENTS.override.md",
        detail: `${pfx}AGENTS.override.md takes priority in this folder, so ${pfx}AGENTS.md is not loaded.`,
      })
    }
    if (claudeNode) {
      diagnostics.push({
        id: `shadow:${pfx}CLAUDE.md`,
        severity: "info",
        kind: "shadowed",
        path: `${pfx}CLAUDE.md`,
        title: "Overridden by AGENTS.override.md",
        detail: `${pfx}AGENTS.override.md takes priority in this folder, so ${pfx}CLAUDE.md is not loaded.`,
      })
    }
  } else if (agentsNode) {
    addFile(agentsNode, `${pfx}AGENTS.md`, "AGENTS.md", "primary")
    if (claudeNode) {
      diagnostics.push({
        id: `shadow:${pfx}CLAUDE.md`,
        severity: "info",
        kind: "shadowed",
        path: `${pfx}CLAUDE.md`,
        title: "Overridden by AGENTS.md",
        detail: `${pfx}AGENTS.md takes priority in this folder, so ${pfx}CLAUDE.md is not loaded.`,
      })
    }
  } else if (claudeNode) {
    addFile(claudeNode, `${pfx}CLAUDE.md`, "CLAUDE.md", "primary")
  }

  // Companion files load alongside ANY winning primary file OR standalone.
  const localNode = getChild(dirNode, "CLAUDE.local.md", "file")
  if (localNode) addFile(localNode, `${pfx}CLAUDE.local.md`, "CLAUDE.local.md", "companion")

  const claudeDir = getChild(dirNode, ".claude", "dir")
  const rulesDir = claudeDir ? getChild(claudeDir, "rules", "dir") : undefined
  if (rulesDir) {
    const rules = [...(rulesDir.children ?? [])]
      .filter((c) => c.type === "file" && c.name.endsWith(".md"))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, cfg.max_entries_per_skill_dir)
    for (const r of rules) addFile(r, `${pfx}.claude/rules/${r.name}`, `.claude/rules/${r.name}`, "rules")
  }

  const fingerprint = files.map((x) => `${x.filename}:${x.sha256}`).join("|")
  return { files, fingerprint }
}

type RawWsSkill = Omit<DiscoveredSkill, "handle" | "disambiguatedHandle" | "hasCollision" | "trustStatus" | "pinnedSha256" | "pinnedBy" | "pinnedAt">

function scanDirectorySkills(
  dirNode: FsNode,
  relDir: string,
  scopeKind: "root" | "depth1" | "nested",
  cfg: Db["config"]["instructions"],
  diagnostics: ContextDiagnostic[],
  out: RawWsSkill[],
) {
  const maxReadBytes = cfg.max_read_kb * 1024
  const maxBodyBytes = cfg.skill_body_kb * 1024
  const pfx = relDir ? `${relDir}/` : ""

  const pushSkillFile = (fileNode: FsNode, relPath: string, fallbackName: string, originKind: "agents" | "claude" | "commands", allowColon: boolean) => {
    const raw = fileNode.content ?? ""
    const size = fileNode.size ?? utf8Bytes(raw)
    if (fileNode.binary || raw.includes("\0")) {
      diagnostics.push({
        id: `bin:${relPath}`,
        severity: "warn",
        kind: "invalid",
        path: relPath,
        title: "Skipped binary skill file",
        detail: `${relPath} is a binary file and cannot be loaded as a skill.`,
      })
      return
    }
    if (size > maxReadBytes) {
      diagnostics.push({
        id: `big:${relPath}`,
        severity: "warn",
        kind: "oversized",
        path: relPath,
        title: "Skill file exceeds size limit",
        detail: `${relPath} is larger than the ${cfg.max_read_kb} KB read limit and was skipped.`,
      })
      return
    }
    const parsed = parseSkillMarkdown(raw, fallbackName, allowColon)
    if (!parsed.ok) {
      diagnostics.push({
        id: `yaml:${relPath}`,
        severity: "warn",
        kind: "invalid",
        path: relPath,
        title: "Skipped invalid skill file",
        detail: `${relPath}: ${parsed.error}`,
      })
      return
    }
    const v = parsed.value
    const sha256 = sha256Hex(raw)
    const fullPath = `/workspace/${relPath}`
    const skillDir = fullPath.slice(0, fullPath.lastIndexOf("/"))
    const { content: bodyMd, truncated } = truncateBody(v.bodyMd, maxBodyBytes, fullPath)
    const piBody = detectDeterministicPi(raw)
    const piMeta = detectDeterministicPi(`${v.name}\n${v.description}\n${v.argumentHint}`)
    const piReasons = [...new Set([...piBody.reasons, ...piMeta.reasons])]
    const piFlagged = piReasons.length > 0

    if (piFlagged) {
      diagnostics.push({
        id: `pi:${relPath}`,
        severity: "warn",
        kind: "suspicious",
        path: relPath,
        title: "Suspicious formatting in skill",
        detail: `${relPath}: ${piReasons.join("; ")}.`,
      })
    }
    if (v.disableModelInvocation && !v.userInvocable) {
      diagnostics.push({
        id: `inactive:${relPath}`,
        severity: "info",
        kind: "inactive",
        path: relPath,
        title: `Inactive skill (${v.name})`,
        detail: `${relPath} disables both automatic agent use and manual / invocation, so it cannot run.`,
      })
    }
    for (const note of v.notes) {
      diagnostics.push({
        id: `note:${relPath}:${note.slice(0, 16)}`,
        severity: "info",
        kind: "unsupported",
        path: relPath,
        title: `Unsupported option in ${v.name}`,
        detail: `${relPath}: ${note}`,
      })
    }

    out.push({
      key: `ws:${relPath}`,
      source: "workspace",
      name: v.name,
      description: v.description,
      bodyMd,
      fullBodyMd: v.bodyMd,
      rawContent: raw,
      argumentHint: v.argumentHint,
      disableModelInvocation: v.disableModelInvocation,
      userInvocable: v.userInvocable,
      path: relPath,
      canonicalPath: relPath,
      dir: skillDir,
      subdir: relDir,
      scopeKind,
      originKind,
      sha256,
      bytes: size,
      piFlagged,
      piReasons,
      metadataPiFlagged: piMeta.flagged,
      truncated,
      notes: v.notes,
    })
  }

  // 1. .agents/skills/<dir>/SKILL.md
  const agentsSkills = getChild(dirNode, ".agents", "dir")
  const agentsSkillsDir = agentsSkills ? getChild(agentsSkills, "skills", "dir") : undefined
  if (agentsSkillsDir) {
    const entries = [...(agentsSkillsDir.children ?? [])]
      .filter((c) => c.type === "dir")
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, cfg.max_entries_per_skill_dir)
    for (const sub of entries) {
      const skillFile = getChild(sub, "SKILL.md", "file")
      if (skillFile) pushSkillFile(skillFile, `${pfx}.agents/skills/${sub.name}/SKILL.md`, sub.name.toLowerCase(), "agents", false)
    }
  }

  // 2. .claude/skills/<dir>/SKILL.md
  const claudeDir = getChild(dirNode, ".claude", "dir")
  const claudeSkillsDir = claudeDir ? getChild(claudeDir, "skills", "dir") : undefined
  if (claudeSkillsDir) {
    const entries = [...(claudeSkillsDir.children ?? [])]
      .filter((c) => c.type === "dir")
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, cfg.max_entries_per_skill_dir)
    for (const sub of entries) {
      const skillFile = getChild(sub, "SKILL.md", "file")
      if (skillFile) pushSkillFile(skillFile, `${pfx}.claude/skills/${sub.name}/SKILL.md`, sub.name.toLowerCase(), "claude", false)
    }
  }

  // 3. .claude/commands/**/*.md
  const commandsDir = claudeDir ? getChild(claudeDir, "commands", "dir") : undefined
  if (commandsDir) {
    const mdFiles = collectMarkdownFiles(commandsDir, "", cfg.max_entries_per_skill_dir)
    for (const { rel, node } of mdFiles) {
      const noExt = rel.replace(/\.md$/, "")
      const fallback = noExt
        .split("/")
        .map((s) => s.toLowerCase())
        .join(":")
      pushSkillFile(node, `${pfx}.claude/commands/${rel}`, fallback, "commands", noExt.includes("/"))
    }
  }
}

export function sessionTouchedDirs(session: Session | null | undefined): Set<string> {
  const dirs = new Set<string>()
  if (!session) return dirs
  const resetIdx = findLastPhaseResetIndex(session.events)
  for (const e of session.events.slice(resetIdx + 1)) {
    const addPath = (p?: string) => {
      if (!p) return
      const clean = p.replace(/^\/workspace\/?/, "").replace(/^\/+/, "")
      if (!clean) return
      const parts = clean.split("/")
      for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join("/"))
    }
    if (e.kind === "tool_result") {
      addPath(e.payload.resolvedTargetPath)
      for (const ins of e.payload.injectedInstructions ?? []) addPath(ins.canonicalPath)
      for (const sk of e.payload.availableSkillsDelta ?? []) addPath(sk.canonicalPath)
    }
    if (e.kind === "tool_call") {
      const a = e.payload.args ?? {}
      if (typeof a.path === "string") addPath(a.path)
      if (typeof a.command === "string") {
        const matches = a.command.matchAll(/\/workspace\/([a-zA-Z0-9._/-]+)/g)
        for (const m of matches) addPath(m[1])
      }
    }
    if (e.kind === "skill_invocation" && e.payload.canonicalPath) {
      addPath(e.payload.canonicalPath)
    }
  }
  return dirs
}

export function computePersonalSkillCatalogHash(userSkills: UserSkill[], userId: ID | null): string {
  if (!userId) return sha256Hex("")
  const rows = userSkills
    .filter((s) => s.userId === userId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => `${s.id}:${s.name}:${s.description}:${s.argumentHint}:${s.disableModelInvocation}:${s.userInvocable}:${sha256Hex(s.bodyMd)}`)
    .join("\n")
  return sha256Hex(rows)
}

function disambiguatedWorkspaceHandle(
  s: RawWsSkill,
  allSameName: { source: "personal" | "workspace"; subdir?: string; originKind?: string; path?: string }[],
): string {
  const sameSubdir = allSameName.filter((x) => x.source === "workspace" && (x.subdir ?? "") === (s.subdir ?? ""))
  const originTag =
    s.originKind === "commands"
      ? `commands:${(s.path ?? "").replace(/^.*\.claude\/commands\//, "").replace(/\.md$/, "")}`
      : `${s.originKind ?? "agents"}:${s.name}`
  if (sameSubdir.length > 1) {
    return s.subdir ? `${s.subdir}:${originTag}` : originTag
  }
  return s.subdir ? `${s.subdir}:${s.name}` : `workspace:${s.name}`
}

/**
 * Discovers personal + workspace instructions, skills, trust-pin statuses, and diagnostics.
 * When `w.loadWorkspaceInstructions` is false (unless `includeDisabledWorkspace` is true for previewing
 * what would be found), workspace files are suppressed while personal library remains active.
 */
export function discoverWorkspaceContext(
  db: Db,
  w: Workspace,
  user: User | null | undefined,
  opts: { session?: Session | null; includeDisabledWorkspace?: boolean } = {},
): DiscoveredContext {
  const cfg = db.config.instructions
  const diagnostics: ContextDiagnostic[] = []
  const instructions: DiscoveredInstruction[] = []
  const multiRepoIndex: string[] = []
  const rawWsSkills: RawWsSkill[] = []
  const workspaceFileHashes: Record<string, string> = {}
  const touched = sessionTouchedDirs(opts.session)

  const scanWs = w.loadWorkspaceInstructions || !!opts.includeDisabledWorkspace

  if (scanWs) {
    // 1. Scan workspace root instructions & skills
    const rootScan = scanDirectoryInstructions(w.files, "", cfg, diagnostics)
    const hasRootInstructions = rootScan.files.length > 0
    for (const f of rootScan.files) {
      instructions.push({ ...f, loadPhase: "start" })
      workspaceFileHashes[f.canonicalPath] = f.sha256
    }
    scanDirectorySkills(w.files, "", "root", cfg, diagnostics, rawWsSkills)

    // 2. Scan depth-1 directories (non-hidden, skipping .git / node_modules)
    const depth1Dirs = [...(w.files.children ?? [])]
      .filter((c) => c.type === "dir" && !c.name.startsWith(".") && c.name !== "node_modules")
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, cfg.max_depth1_dirs)

    const depth1WithInstr: { name: string; files: Omit<DiscoveredInstruction, "loadPhase">[]; fingerprint: string }[] = []
    for (const d1 of depth1Dirs) {
      const scan = scanDirectoryInstructions(d1, d1.name, cfg, diagnostics)
      if (scan.files.length > 0) depth1WithInstr.push({ name: d1.name, files: scan.files, fingerprint: scan.fingerprint })
      scanDirectorySkills(d1, d1.name, "depth1", cfg, diagnostics, rawWsSkills)
    }

    if (!hasRootInstructions && depth1WithInstr.length > 0) {
      const fingerprints = new Set(depth1WithInstr.map((x) => x.fingerprint))
      if (fingerprints.size === 1) {
        // Single repo OR identical worktrees -> auto-load primary copy once
        const primary = depth1WithInstr[0]
        for (const f of primary.files) {
          instructions.push({ ...f, loadPhase: "start" })
          workspaceFileHashes[f.canonicalPath] = f.sha256
        }
      } else {
        // True multi-repo workspace -> path index at start, each repo loads lazily
        for (const entry of depth1WithInstr) {
          for (const f of entry.files) {
            multiRepoIndex.push(f.path)
            instructions.push({ ...f, loadPhase: "lazy" })
            workspaceFileHashes[f.canonicalPath] = f.sha256
          }
        }
      }
    } else {
      for (const entry of depth1WithInstr) {
        for (const f of entry.files) {
          instructions.push({ ...f, loadPhase: "lazy" })
          workspaceFileHashes[f.canonicalPath] = f.sha256
        }
      }
    }

    // 3. Walk deeper subdirectories (depth 2..16) for lazy ancestor instructions & nested package skills
    const walkDeep = (parent: FsNode, relDir: string, depth: number) => {
      if (depth > 16) return
      const kids = [...(parent.children ?? [])]
        .filter((c) => c.type === "dir" && !c.name.startsWith(".") && c.name !== "node_modules")
        .sort((a, b) => a.name.localeCompare(b.name))
      for (const kid of kids) {
        const sub = `${relDir}/${kid.name}`
        const scan = scanDirectoryInstructions(kid, sub, cfg, diagnostics)
        for (const f of scan.files) {
          instructions.push({ ...f, loadPhase: "lazy" })
          workspaceFileHashes[f.canonicalPath] = f.sha256
        }
        scanDirectorySkills(kid, sub, "nested", cfg, diagnostics, rawWsSkills)
        walkDeep(kid, sub, depth + 1)
      }
    }
    for (const d1 of depth1Dirs) walkDeep(d1, d1.name, 2)
  }

  // Worktree deduplication for workspace skills: identical (name, sha256) kept once
  const dedupedWs: RawWsSkill[] = []
  const seenSkillKey = new Set<string>()
  const originRank = { agents: 0, claude: 1, commands: 2 }
  const scopeRank = { root: 0, depth1: 1, nested: 2, personal: -1 }
  rawWsSkills.sort(
    (a, b) =>
      scopeRank[a.scopeKind] - scopeRank[b.scopeKind] ||
      (a.subdir ?? "").localeCompare(b.subdir ?? "") ||
      originRank[a.originKind ?? "agents"] - originRank[b.originKind ?? "agents"] ||
      a.name.localeCompare(b.name),
  )
  for (const s of rawWsSkills) {
    if (s.canonicalPath) workspaceFileHashes[s.canonicalPath] = s.sha256
    const dedup = `${s.name}:${s.sha256}`
    if (seenSkillKey.has(dedup)) continue
    seenSkillKey.add(dedup)
    dedupedWs.push(s)
  }

  // Personal skills (always available regardless of loadWorkspaceInstructions!)
  const personalRows = user ? db.userSkills.filter((s) => s.userId === user.id).sort((a, b) => a.name.localeCompare(b.name)) : []

  const personalDiscovered: Omit<DiscoveredSkill, "handle" | "disambiguatedHandle" | "hasCollision">[] = personalRows.map((s) => {
    const sha256 = sha256Hex(s.bodyMd)
    return {
      key: `personal:${s.id}`,
      source: "personal",
      id: s.id,
      name: s.name,
      description: s.description,
      bodyMd: s.bodyMd,
      fullBodyMd: s.bodyMd,
      rawContent: s.bodyMd,
      argumentHint: s.argumentHint,
      disableModelInvocation: s.disableModelInvocation,
      userInvocable: s.userInvocable,
      scopeKind: "personal",
      sha256,
      bytes: utf8Bytes(s.bodyMd),
      piFlagged: false,
      piReasons: [],
      metadataPiFlagged: false,
      trustStatus: "personal",
      truncated: false,
      notes: [],
    }
  })

  // Attach trust-pin status & session-touched flag to workspace skills
  const wsDiscovered: Omit<DiscoveredSkill, "handle" | "disambiguatedHandle" | "hasCollision">[] = dedupedWs.map((s) => {
    const pin = db.skillTrustPins.find((p) => p.workspaceId === w.id && p.canonicalPath === s.canonicalPath)
    const trustStatus: SkillTrustStatus = !pin ? "unpinned" : pin.contentSha256 === s.sha256 ? "pinned" : "pin_stale"
    const sessionTouched = s.scopeKind === "nested" && !!s.subdir && touched.has(s.subdir)
    return {
      ...s,
      trustStatus,
      pinnedSha256: pin?.contentSha256,
      pinnedBy: pin?.pinnedBy,
      pinnedAt: pin?.created,
      sessionTouched,
    }
  })

  // Compute collision & disambiguation handles strictly across user-invocable skills
  // active in the current scope (personal + root + depth-1 + session-touched nested).
  const activeInvocable = [...personalDiscovered, ...wsDiscovered].filter((s) => s.userInvocable && (s.scopeKind !== "nested" || s.sessionTouched))
  const byName = new Map<string, typeof activeInvocable>()
  for (const s of activeInvocable) {
    byName.set(s.name, [...(byName.get(s.name) ?? []), s])
  }

  const finalize = (s: Omit<DiscoveredSkill, "handle" | "disambiguatedHandle" | "hasCollision">): DiscoveredSkill => {
    const group = s.userInvocable ? (byName.get(s.name) ?? []) : []
    const hasCollision = group.length > 1
    const disambiguatedHandle = s.source === "personal" ? `personal:${s.name}` : disambiguatedWorkspaceHandle(s as RawWsSkill, group.length ? group : [s])
    const handle = hasCollision ? disambiguatedHandle : s.scopeKind === "nested" && !s.sessionTouched ? `${s.subdir}:${s.name}` : s.name
    return { ...s, handle, disambiguatedHandle, hasCollision }
  }

  const skills = [...personalDiscovered.map(finalize), ...wsDiscovered.map(finalize)]

  return {
    instructions,
    multiRepoIndex,
    skills,
    diagnostics,
    workspaceFileHashes,
    personalSkillCatalogHash: computePersonalSkillCatalogHash(db.userSkills, user?.id ?? null),
  }
}

/** Reads raw content, validates skill syntax, and computes exact SHA-256 directly from the live workspace file tree. */
export function readWorkspaceSkillFile(w: Workspace, relPath: string): { ok: true; raw: string; sha256: string; bytes: number } | { ok: false; error: string } {
  if (!isValidWorkspaceSkillPath(relPath)) return { ok: false, error: "Path is not inside a workspace skills or commands folder." }
  const clean = relPath.replace(/^\/+/, "")
  const node = findNodeAt(w.files, clean)
  if (!node || node.type !== "file") return { ok: false, error: `Skill file “${clean}” was not found.` }
  if (node.binary || (node.content ?? "").includes("\0")) return { ok: false, error: `“${clean}” is not a valid text file.` }
  const raw = node.content ?? ""
  const skillDirMatch = clean.match(/(?:^|\/)\.(?:agents|claude)\/skills\/([^/]+)\/SKILL\.md$/i)
  const cmdMatch = clean.match(/(?:^|\/)\.claude\/commands\/(.+)\.md$/i)
  const fallbackName = skillDirMatch
    ? skillDirMatch[1].toLowerCase()
    : cmdMatch
      ? cmdMatch[1]
          .split("/")
          .map((seg) => seg.toLowerCase())
          .join(":")
      : ""
  const allowColon = !!cmdMatch && cmdMatch[1].includes("/")
  const parsed = parseSkillMarkdown(raw, fallbackName, allowColon)
  if (!parsed.ok) return { ok: false, error: `Skill file “${clean}” is invalid: ${parsed.error}` }
  return { ok: true, raw, sha256: sha256Hex(raw), bytes: utf8Bytes(raw) }
}

// ───────────────────────── slash grammar & argument substitution ─────────────────────────

/** POSIX shell-style argument tokenization (single/double quotes, backslash escapes; zero shell execution). */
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

/** Single-pass non-recursive substitution of ${CLAUDE_SKILL_DIR}, $ARGUMENTS, and $1..$9. */
export function renderSkillBody(bodyMd: string, args: string, skillDir?: string): string {
  const pos = tokenizePosixArgs(args)
  let usedArgsPlaceholder = false
  const replaced = bodyMd.replace(/\$\{CLAUDE_SKILL_DIR\}|\$ARGUMENTS|\$([1-9])(?![0-9])/g, (match, digit) => {
    if (match === "${CLAUDE_SKILL_DIR}") return skillDir ?? ""
    if (match === "$ARGUMENTS") {
      usedArgsPlaceholder = true
      return args
    }
    usedArgsPlaceholder = true
    return pos[Number(digit) - 1] ?? ""
  })
  if (args.trim() && !usedArgsPlaceholder) {
    return `${replaced}\n\n<skill-arguments>\n${args.trim()}\n</skill-arguments>`
  }
  return replaced
}

/** Extracts leading `/handle` tokens strictly when followed by whitespace or end of input. */
export function parseLeadingSlashes(text: string): { tokens: string[]; rest: string; restsAfter: string[] } {
  const tokens: string[] = []
  const restsAfter: string[] = []
  let remaining = text.trimStart()
  while (remaining.startsWith("/")) {
    const m = remaining.match(/^\/([a-z0-9][a-z0-9._:/-]{0,127})(?=\s|$)/i)
    if (!m) break
    // Reject obvious filesystem or API paths like /workspace/src/main.rs or /api/v1/users
    const tok = m[1]
    if (tok.includes("/") && !tok.includes(":")) break
    tokens.push(tok.toLowerCase())
    remaining = remaining.slice(m[0].length).trimStart()
    restsAfter.push(remaining)
  }
  return { tokens, rest: remaining, restsAfter }
}

export type ResolvedSkillInvocation = {
  source: "personal" | "workspace"
  trust: SkillTrust
  name: string
  handle: string
  path?: string
  canonicalPath?: string
  dir?: string
  sha256: string
  args: string
  bodyMd: string
  piFlagged: boolean
  injectedInstructions: LoadedInstruction[]
}

export type ResolveTurnResult = { ok: true; text: string; invocations: ResolvedSkillInvocation[] } | { ok: false; error: string }

function matchSkillByToken(skills: DiscoveredSkill[], token: string): { match?: DiscoveredSkill; ambiguous?: DiscoveredSkill[]; nonInvocable?: boolean } {
  const tok = token.toLowerCase()
  const exactHandle = skills.filter((s) => s.userInvocable && (s.handle.toLowerCase() === tok || s.disambiguatedHandle.toLowerCase() === tok))
  if (exactHandle.length === 1) return { match: exactHandle[0] }
  if (exactHandle.length > 1) return { ambiguous: exactHandle }

  const byShort = skills.filter((s) => s.userInvocable && s.name.toLowerCase() === tok)
  if (byShort.length === 1) return { match: byShort[0] }
  if (byShort.length > 1) return { ambiguous: byShort }

  if (skills.some((s) => !s.userInvocable && (s.name.toLowerCase() === tok || s.disambiguatedHandle.toLowerCase() === tok))) {
    return { nonInvocable: true }
  }
  return {}
}

/** Finds unseen outer-to-inner ancestor instructions for a workspace path relative to /workspace. */
export function ancestorInstructionsFor(db: Db, w: Workspace, relPath: string, alreadySeen: Set<string>): LoadedInstruction[] {
  if (!w.loadWorkspaceInstructions) return []
  const ctx = discoverWorkspaceContext(db, w, null)
  const clean = relPath.replace(/^\/workspace\/?/, "").replace(/^\/+/, "")
  const parts = clean.split("/")
  const ancestorDirs = new Set<string>([""])
  for (let i = 1; i < parts.length; i++) ancestorDirs.add(parts.slice(0, i).join("/"))

  const matched = ctx.instructions
    .filter((ins) => ancestorDirs.has(ins.dir) && !alreadySeen.has(`${ins.canonicalPath}:${ins.sha256}`))
    .sort((a, b) => a.dir.split("/").filter(Boolean).length - b.dir.split("/").filter(Boolean).length || a.canonicalPath.localeCompare(b.canonicalPath))

  return matched.map((ins) => ({
    path: ins.path,
    canonicalPath: ins.canonicalPath,
    sha256: ins.sha256,
    bytes: ins.bytes,
    piFlagged: ins.piFlagged,
    truncated: ins.truncated,
    kind: ins.kind,
  }))
}

/**
 * Validates and resolves explicit `skillInvocations[]` and/or leading `/handle` tokens
 * before persisting `user_msg` (matching the spec's synchronous pre-persist validation).
 */
export function resolveSlashTurn(
  db: Db,
  w: Workspace,
  user: User,
  session: Session | null,
  rawText: string,
  explicit: SkillInvocationInput[] = [],
): ResolveTurnResult {
  const ctx = discoverWorkspaceContext(db, w, user, { session })
  const activeSkills = ctx.skills.filter((s) => s.scopeKind !== "nested" || !!s.sessionTouched)
  const leading = parseLeadingSlashes(rawText)
  const seenInstructions = seenInstructionsInSession(session)

  const resolved: ResolvedSkillInvocation[] = []
  let finalText = rawText.trim()

  if (explicit.length > 0) {
    if (explicit.length > MAX_SKILLS_PER_TURN) return { ok: false, error: `You can use at most ${MAX_SKILLS_PER_TURN} skills in one message.` }
    // Reject conflicting leading /token in raw text
    if (leading.tokens.length > 0) {
      const m = matchSkillByToken(activeSkills, leading.tokens[0])
      if (m.match || m.ambiguous) {
        return { ok: false, error: `Remove “/${leading.tokens[0]}” from the message text or unselect the skills above to avoid a conflict.` }
      }
    }
    for (const item of explicit) {
      const args = (item.args ?? "").trim()
      if (utf8Bytes(args) > MAX_SKILL_ARGS_BYTES) return { ok: false, error: "Skill arguments must be 4 KB or shorter." }
      let skill: DiscoveredSkill | undefined
      if (item.source === "personal") {
        skill = ctx.skills.find((s) => s.source === "personal" && s.id === item.id)
        if (!skill) return { ok: false, error: "That personal skill no longer exists." }
      } else {
        if (!w.loadWorkspaceInstructions) return { ok: false, error: "Workspace skills are turned off for this workspace." }
        if (!item.path || !isValidWorkspaceSkillPath(item.path)) return { ok: false, error: "Invalid workspace skill path." }
        skill = ctx.skills.find((s) => s.source === "workspace" && (s.path === item.path || s.canonicalPath === item.path))
        if (!skill) return { ok: false, error: `Skill “${item.path}” could not be loaded.` }
      }
      if (!skill.userInvocable) return { ok: false, error: `“${skill.name}” cannot be invoked manually with /.` }
      const trust: SkillTrust = skill.source === "personal" ? "personal" : skill.trustStatus === "pinned" ? "pinned_workspace" : "unpinned_workspace"
      const postSubCap = db.config.instructions.skill_body_kb * 1024 + MAX_SKILL_ARGS_BYTES
      const bodyMd = truncateBody(
        renderSkillBody(skill.bodyMd, args, skill.dir),
        postSubCap,
        skill.path ? `/workspace/${skill.path}` : `/${skill.handle}`,
      ).content
      const ancestorIns = skill.canonicalPath ? ancestorInstructionsFor(db, w, skill.canonicalPath, seenInstructions) : []
      for (const a of ancestorIns) seenInstructions.add(`${a.canonicalPath}:${a.sha256}`)
      resolved.push({
        source: skill.source,
        trust,
        name: skill.name,
        handle: skill.handle,
        path: skill.path,
        canonicalPath: skill.canonicalPath,
        dir: skill.dir,
        sha256: skill.sha256,
        args,
        bodyMd,
        piFlagged: skill.piFlagged,
        injectedInstructions: ancestorIns,
      })
    }
    if (!finalText) {
      finalText = resolved.map((r) => `/${r.handle}${r.args ? ` ${r.args}` : ""}`).join(" ")
    }
    return { ok: true, text: finalText, invocations: resolved }
  }

  // Raw leading /handle parsing
  if (leading.tokens.length > 0) {
    const matched: DiscoveredSkill[] = []
    for (const tok of leading.tokens) {
      const m = matchSkillByToken(activeSkills, tok)
      if (m.ambiguous) {
        const list = m.ambiguous.map((x) => `/${x.disambiguatedHandle}`).join(", ")
        return { ok: false, error: `“/${tok}” matches multiple skills. Use a specific name instead: ${list}` }
      }
      if (m.nonInvocable) {
        return { ok: false, error: `“/${tok}” is set to agent-only and cannot be invoked manually.` }
      }
      if (!m.match) {
        // Unknown leading /foo falls through safely as plain text (stop parsing further tokens)
        break
      }
      matched.push(m.match)
    }
    if (matched.length > MAX_SKILLS_PER_TURN) {
      return { ok: false, error: `You can invoke at most ${MAX_SKILLS_PER_TURN} skills in one message.` }
    }
    const singleArgs = matched.length === 1 ? (leading.restsAfter[0] ?? leading.rest) : ""
    if (utf8Bytes(singleArgs) > MAX_SKILL_ARGS_BYTES) return { ok: false, error: "Skill arguments must be 4 KB or shorter." }
    for (const skill of matched) {
      const trust: SkillTrust = skill.source === "personal" ? "personal" : skill.trustStatus === "pinned" ? "pinned_workspace" : "unpinned_workspace"
      const postSubCap = db.config.instructions.skill_body_kb * 1024 + MAX_SKILL_ARGS_BYTES
      const bodyMd = truncateBody(
        renderSkillBody(skill.bodyMd, singleArgs, skill.dir),
        postSubCap,
        skill.path ? `/workspace/${skill.path}` : `/${skill.handle}`,
      ).content
      const ancestorIns = skill.canonicalPath ? ancestorInstructionsFor(db, w, skill.canonicalPath, seenInstructions) : []
      for (const a of ancestorIns) seenInstructions.add(`${a.canonicalPath}:${a.sha256}`)
      resolved.push({
        source: skill.source,
        trust,
        name: skill.name,
        handle: skill.handle,
        path: skill.path,
        canonicalPath: skill.canonicalPath,
        dir: skill.dir,
        sha256: skill.sha256,
        args: singleArgs,
        bodyMd,
        piFlagged: skill.piFlagged,
        injectedInstructions: ancestorIns,
      })
    }
  }

  return { ok: true, text: finalText, invocations: resolved }
}

// ───────────────────────── snapshots, provenance & drift detection ─────────────────────────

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

export function seenInstructionsInSession(session: Session | null | undefined): Set<string> {
  const seen = new Set<string>()
  if (!session) return seen
  const snap = latestPostPhaseResetSnapshot(session)
  for (const ins of snap?.payload.loadedInstructions ?? []) seen.add(`${ins.canonicalPath}:${ins.sha256}`)
  const resetIdx = findLastPhaseResetIndex(session.events)
  let floor = resetIdx
  for (let i = session.events.length - 1; i > resetIdx; i--) {
    if (session.events[i].kind === "workspace_context_snapshot" || session.events[i].kind === "context_compaction") {
      floor = Math.max(floor, i)
      break
    }
  }
  for (const e of session.events.slice(floor + 1)) {
    for (const ins of e.payload.injectedInstructions ?? []) seen.add(`${ins.canonicalPath}:${ins.sha256}`)
  }
  return seen
}

export function seenSkillsInSession(session: Session | null | undefined): Set<string> {
  const seen = new Set<string>()
  if (!session) return seen
  const snap = latestPostPhaseResetSnapshot(session)
  for (const sk of snap?.payload.availableSkills ?? []) seen.add(sk.canonicalPath ?? `${sk.source}:${sk.name}`)
  const resetIdx = findLastPhaseResetIndex(session.events)
  let floor = resetIdx
  for (let i = session.events.length - 1; i > resetIdx; i--) {
    if (session.events[i].kind === "workspace_context_snapshot" || session.events[i].kind === "context_compaction") {
      floor = Math.max(floor, i)
      break
    }
  }
  for (const e of session.events.slice(floor + 1)) {
    for (const sk of e.payload.availableSkillsDelta ?? []) seen.add(sk.canonicalPath ?? `${sk.source}:${sk.name}`)
  }
  return seen
}

/** Builds a workspace_context_snapshot payload for a session turn or Reload. */
export function buildContextSnapshotPayload(
  db: Db,
  w: Workspace,
  actor: User | null,
  trigger: "start" | "phase_reset" | "actor_handoff" | "reload",
): { payload: EventPayload; loadedWorkspaceFiles: boolean } {
  const ctx = discoverWorkspaceContext(db, w, actor)
  const startInstructions: LoadedInstruction[] = w.loadWorkspaceInstructions
    ? ctx.instructions
        .filter((ins) => ins.loadPhase === "start")
        .map((ins) => ({
          path: ins.path,
          canonicalPath: ins.canonicalPath,
          sha256: ins.sha256,
          bytes: ins.bytes,
          piFlagged: ins.piFlagged,
          truncated: ins.truncated,
          kind: ins.kind,
        }))
    : []

  const catalogSkills: AvailableSkillSummary[] = ctx.skills
    .filter((s) => !s.disableModelInvocation && s.scopeKind !== "nested")
    .slice(0, db.config.instructions.skill_max_count)
    .map((s) => ({
      source: s.source,
      name: s.name,
      handle: s.handle,
      path: s.path,
      canonicalPath: s.canonicalPath,
      description: s.description,
      piFlagged: s.metadataPiFlagged,
    }))

  const loadedWorkspaceFiles =
    w.loadWorkspaceInstructions && (startInstructions.length > 0 || ctx.multiRepoIndex.length > 0 || catalogSkills.some((s) => s.source === "workspace"))

  return {
    loadedWorkspaceFiles,
    payload: {
      actorUserId: actor?.id ?? null,
      snapshotTrigger: trigger,
      userCustomInstructions: actor?.customInstructions ?? "",
      workspaceCustomInstructions: w.customInstructions,
      loadedInstructions: startInstructions,
      multiRepoIndex: w.loadWorkspaceInstructions ? ctx.multiRepoIndex : [],
      availableSkills: catalogSkills,
      personalSkillCatalogHash: ctx.personalSkillCatalogHash,
      workspaceFileHashes: w.loadWorkspaceInstructions ? ctx.workspaceFileHashes : {},
      workspaceInstructionsEnabled: w.loadWorkspaceInstructions,
    },
  }
}

/** Full-map drift detection between the session's latest snapshot and live user + workspace state. */
export function detectSessionDrift(db: Db, w: Workspace, user: User | null, session: Session): { drifted: boolean; reasons: string[] } {
  if (session.isScheduled) return { drifted: false, reasons: [] }
  const snap = latestPostPhaseResetSnapshot(session)
  if (!snap) return { drifted: false, reasons: [] }
  const p = snap.payload
  const reasons: string[] = []

  // Only inspect personal library drift for the viewer if the snapshot belongs to them.
  // In group sessions, another member's personal changes are never revealed; an actor handoff
  // refreshes the snapshot automatically on their next message.
  const sameViewerAsActor = !!user && p.actorUserId === user.id
  const liveCtx = discoverWorkspaceContext(db, w, sameViewerAsActor ? user : null, { session })

  if (sameViewerAsActor && (p.userCustomInstructions ?? "") !== (user.customInstructions ?? "")) reasons.push("Your personal instructions changed")
  if ((p.workspaceCustomInstructions ?? "") !== w.customInstructions) reasons.push("Workspace instructions changed")
  if (sameViewerAsActor && (p.personalSkillCatalogHash ?? "") !== liveCtx.personalSkillCatalogHash) reasons.push("Your personal skills changed")
  if (!!p.workspaceInstructionsEnabled !== w.loadWorkspaceInstructions) {
    reasons.push(w.loadWorkspaceInstructions ? "Workspace files were turned on" : "Workspace files were turned off")
  } else if (w.loadWorkspaceInstructions) {
    const oldMap = p.workspaceFileHashes ?? {}
    const newMap = liveCtx.workspaceFileHashes
    const allKeys = new Set([...Object.keys(oldMap), ...Object.keys(newMap)])
    const changed: string[] = []
    for (const k of allKeys) {
      if (oldMap[k] !== newMap[k]) changed.push(k)
    }
    if (changed.length === 1) reasons.push(`${changed[0]} changed`)
    else if (changed.length > 1) reasons.push(`${changed.length} instruction or skill files changed`)
  }
  return { drifted: reasons.length > 0, reasons }
}

/** Live mid-session trust promotion check for a persisted skill_invocation event. */
export function isSkillInvocationTrusted(db: Db, workspaceId: ID, p: EventPayload): boolean {
  if (p.skillTrust === "personal" || p.skillTrust === "pinned_workspace" || p.skillTrust === "pinned_schedule") return true
  if (p.skillTrust === "unpinned_workspace" && p.canonicalPath && p.sha256) {
    return db.skillTrustPins.some((pin) => pin.workspaceId === workspaceId && pin.canonicalPath === p.canonicalPath && pin.contentSha256 === p.sha256)
  }
  return false
}

export function skillInvocationTrustStatus(db: Db, workspaceId: ID, p: EventPayload, allowLivePromotion = true): SkillTrustStatus {
  if (p.skillSource === "personal" || p.skillTrust === "personal") return "personal"
  const trustedAtRun = p.skillTrust === "pinned_workspace" || p.skillTrust === "pinned_schedule"
  if (!allowLivePromotion) return trustedAtRun ? "pinned" : "unpinned"
  if (isSkillInvocationTrusted(db, workspaceId, p)) return "pinned"
  if (p.canonicalPath) {
    const pin = db.skillTrustPins.find((x) => x.workspaceId === workspaceId && x.canonicalPath === p.canonicalPath)
    if (pin && p.sha256 && pin.contentSha256 !== p.sha256) return "pin_stale"
  }
  return "unpinned"
}

/** Provenance breakdown for approval cards & Session Details (separates auto-loaded context vs tool reads vs suspicious hits). */
export function sessionProvenance(db: Db, w: Workspace, session: Session) {
  const snap = latestPostPhaseResetSnapshot(session)
  const resetIdx = findLastPhaseResetIndex(session.events)
  const recent = session.events.slice(resetIdx + 1)

  // Live suppression when loadWorkspaceInstructions is turned off
  const wsAllowed = w.loadWorkspaceInstructions

  const snapInstructions = wsAllowed ? (snap?.payload.loadedInstructions ?? []) : []
  const lazyInstructions: LoadedInstruction[] = []
  const lazySeen = new Set<string>(snapInstructions.map((x) => `${x.canonicalPath}:${x.sha256}`))
  const allSkills = snap?.payload.availableSkills ?? []
  const lazySkills: AvailableSkillSummary[] = []
  const skillSeen = new Set<string>(allSkills.map((x) => x.canonicalPath ?? `${x.source}:${x.name}`))
  for (const e of recent) {
    if (!wsAllowed) break
    for (const ins of e.payload.injectedInstructions ?? []) {
      const k = `${ins.canonicalPath}:${ins.sha256}`
      if (!lazySeen.has(k)) {
        lazySeen.add(k)
        lazyInstructions.push(ins)
      }
    }
    for (const sk of e.payload.availableSkillsDelta ?? []) {
      const k = sk.canonicalPath ?? `${sk.source}:${sk.name}`
      if (!skillSeen.has(k)) {
        skillSeen.add(k)
        lazySkills.push(sk)
      }
    }
  }

  const personalSkillCount = allSkills.filter((s) => s.source === "personal").length
  const workspaceSkillCount = wsAllowed ? allSkills.filter((s) => s.source === "workspace").length + lazySkills.length : 0
  const multiRepoIndex = wsAllowed ? (snap?.payload.multiRepoIndex ?? []) : []

  const allowLivePromotion = !isTerminal(session) && !session.isScheduled
  const invokedSkills = recent
    .filter((e) => e.kind === "skill_invocation")
    .map((e) => {
      const trustedAtRun = e.payload.skillTrust === "personal" || e.payload.skillTrust === "pinned_workspace" || e.payload.skillTrust === "pinned_schedule"
      return {
        id: e.id,
        name: e.payload.skillName ?? "",
        handle: e.payload.skillHandle ?? e.payload.skillName ?? "",
        source: e.payload.skillSource ?? "workspace",
        path: e.payload.skillPath,
        canonicalPath: e.payload.canonicalPath,
        sha256: e.payload.sha256,
        trust: e.payload.skillTrust ?? "unpinned_workspace",
        trustedNow: allowLivePromotion ? isSkillInvocationTrusted(db, w.id, e.payload) : trustedAtRun,
        trustStatus: skillInvocationTrustStatus(db, w.id, e.payload, allowLivePromotion),
        piFlagged: !!e.payload.piFlagged,
      }
    })

  const TOOL_READ_RE = /^(Read|Grep|Glob|LS|Bash|Edit|Write)$/
  const toolFilesRead = recent.some((e) => e.kind === "tool_call" && TOOL_READ_RE.test(e.payload.name ?? ""))

  const suspiciousItems: { label: string; detail: string }[] = []
  for (const ins of [...snapInstructions, ...lazyInstructions]) {
    if (ins.piFlagged) suspiciousItems.push({ label: ins.canonicalPath, detail: "Hidden formatting or comment in instruction file" })
  }
  for (const sk of wsAllowed ? [...allSkills.filter((s) => s.source === "workspace"), ...lazySkills] : []) {
    if (sk.piFlagged) suspiciousItems.push({ label: sk.canonicalPath ?? sk.name, detail: "Hidden formatting or comment in skill name or description" })
  }
  for (const inv of invokedSkills) {
    if (inv.piFlagged) suspiciousItems.push({ label: inv.path ?? `/${inv.handle}`, detail: "Hidden formatting or comment in invoked skill" })
  }

  return {
    snapshot: snap,
    userCustomInstructions: snap?.payload.userCustomInstructions ?? "",
    workspaceCustomInstructions: snap?.payload.workspaceCustomInstructions ?? "",
    snapInstructions,
    lazyInstructions,
    lazySkills,
    multiRepoIndex,
    personalSkillCount,
    workspaceSkillCount,
    invokedSkills,
    toolFilesRead,
    suspiciousItems,
    hasAutoLoadedWorkspace: snapInstructions.length > 0 || lazyInstructions.length > 0 || multiRepoIndex.length > 0 || workspaceSkillCount > 0,
  }
}
