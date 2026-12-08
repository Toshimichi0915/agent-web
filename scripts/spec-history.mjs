#!/usr/bin/env node
import { execFileSync } from "node:child_process"

const RECORD_SEP = "\x1e"
const FIELD_SEP = "\x1f"
const MAX_DIFF_EXCERPTS_PER_COMMIT = 6
const EXCERPT_RADIUS = 120

function printHelp() {
  console.log(`Usage: pnpm spec:history [options] [query...]

Search and browse the chronological design history recorded in commits touching SPEC.md.
Matches query terms against BOTH commit rationale messages (subject, body, trailers)
and SPEC.md diffs (including removed text), sorted newest first by default.

Options:
  -t, --topic <name>      Filter commits whose Topics: trailer matches <name> (repeatable)
  --rejected              Require a Rejected: trailer; query terms match Rejected: lines
  --rejected=<term>       Filter commits whose Rejected: trailer matches <term>
  --since <date>          Include commits authored on or after <date> (YYYY-MM-DD or ISO)
  --until <date>          Include commits authored on or before <date> (YYYY-MM-DD or ISO)
  --path <path>           Restrict to a specific path (repeatable; default: SPEC.md)
  --list, --oneline       Compact view (hash, date, subject, Topics:, Rejected:)
  -p, --diff              Always include matching diff excerpts (or changed-file stats)
  --no-diff               Search commit messages only (skip searching diffs)
  --any                   Match ANY query term (OR) instead of ALL query terms (AND)
  -E, --regex             Treat query terms as regular expressions
  --case-sensitive        Use case-sensitive matching (default: case-insensitive)
  --oldest, --reverse     Sort oldest first (chronological ascending)
  -n, --limit <n>         Show at most <n> matching commits
  -h, --help              Show this help message

Examples:
  pnpm spec:history --list
  pnpm spec:history "gate a" bypass
  pnpm spec:history --topic schedules
  pnpm spec:history --rejected
  pnpm spec:history --rejected OIDC
  pnpm spec:history --since 2026-12-04 --until 2026-12-04 --list`)
}

function parseArgs(argv) {
  const opts = {
    queries: [],
    topics: [],
    rejectedOnly: false,
    rejectedFilter: null,
    since: null,
    until: null,
    paths: [],
    list: false,
    showDiff: false,
    noDiff: false,
    any: false,
    regex: false,
    caseSensitive: false,
    oldest: false,
    limit: null,
    help: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === "--") {
      opts.queries.push(...argv.slice(i + 1))
      break
    }
    if (arg === "-h" || arg === "--help") {
      opts.help = true
    } else if (arg === "-t" || arg === "--topic") {
      const val = argv[++i]
      if (!val) throw new Error(`Missing value for ${arg}`)
      opts.topics.push(val)
    } else if (arg.startsWith("--topic=")) {
      opts.topics.push(arg.slice("--topic=".length))
    } else if (arg === "--rejected") {
      opts.rejectedOnly = true
    } else if (arg.startsWith("--rejected=")) {
      opts.rejectedOnly = true
      opts.rejectedFilter = arg.slice("--rejected=".length)
    } else if (arg === "--since") {
      const val = argv[++i]
      if (!val) throw new Error("Missing value for --since")
      opts.since = val
    } else if (arg.startsWith("--since=")) {
      opts.since = arg.slice("--since=".length)
    } else if (arg === "--until") {
      const val = argv[++i]
      if (!val) throw new Error("Missing value for --until")
      opts.until = val
    } else if (arg.startsWith("--until=")) {
      opts.until = arg.slice("--until=".length)
    } else if (arg === "--path") {
      const val = argv[++i]
      if (!val) throw new Error("Missing value for --path")
      opts.paths.push(val)
    } else if (arg.startsWith("--path=")) {
      opts.paths.push(arg.slice("--path=".length))
    } else if (arg === "--list" || arg === "--oneline") {
      opts.list = true
    } else if (arg === "-p" || arg === "--diff") {
      opts.showDiff = true
    } else if (arg === "--no-diff") {
      opts.noDiff = true
    } else if (arg === "--any") {
      opts.any = true
    } else if (arg === "-E" || arg === "--regex") {
      opts.regex = true
    } else if (arg === "--case-sensitive") {
      opts.caseSensitive = true
    } else if (arg === "--oldest" || arg === "--reverse") {
      opts.oldest = true
    } else if (arg === "-n" || arg === "--limit") {
      const val = argv[++i]
      const n = Number.parseInt(val, 10)
      if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid limit: ${val}`)
      opts.limit = n
    } else if (arg.startsWith("--limit=")) {
      const val = arg.slice("--limit=".length)
      const n = Number.parseInt(val, 10)
      if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid limit: ${val}`)
      opts.limit = n
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`)
    } else {
      opts.queries.push(arg)
    }
  }

  if (opts.paths.length === 0) {
    opts.paths.push("SPEC.md")
  }
  return opts
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function compileMatcher(term, { regex, caseSensitive }) {
  const flags = caseSensitive ? "" : "i"
  try {
    return new RegExp(regex ? term : escapeRegExp(term), flags)
  } catch (err) {
    throw new Error(`Invalid regular expression "${term}": ${err.message}`)
  }
}

function parseDateBound(input) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    return { kind: "date", value: input }
  }
  const ms = Date.parse(input)
  if (Number.isNaN(ms)) throw new Error(`Invalid date: ${input}`)
  return { kind: "timestamp", value: ms }
}

function matchesDateBounds(commit, sinceBound, untilBound) {
  const datePart = commit.authorDate.slice(0, 10)
  if (sinceBound) {
    if (sinceBound.kind === "date") {
      if (datePart < sinceBound.value) return false
    } else if (commit.authorMs < sinceBound.value) {
      return false
    }
  }
  if (untilBound) {
    if (untilBound.kind === "date") {
      if (datePart > untilBound.value) return false
    } else if (commit.authorMs > untilBound.value) {
      return false
    }
  }
  return true
}

function runGit(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
}

function parseTrailers(body) {
  const topics = []
  const rejected = []
  for (const line of body.split("\n")) {
    const topicMatch = line.match(/^Topics:\s*(.+)$/i)
    if (topicMatch) {
      for (const item of topicMatch[1].split(",")) {
        const trimmed = item.trim()
        if (trimmed) topics.push(trimmed)
      }
    }
    const rejectedMatch = line.match(/^Rejected:\s*(.+)$/i)
    if (rejectedMatch) {
      const trimmed = rejectedMatch[1].trim()
      if (trimmed) rejected.push(trimmed)
    }
  }
  return { topics, rejected }
}

function loadCommits(paths) {
  const format = `${RECORD_SEP}%H${FIELD_SEP}%h${FIELD_SEP}%aI${FIELD_SEP}%s${FIELD_SEP}%b`
  const raw = runGit(["log", `--format=${format}`, "--", ...paths])
  const commits = []
  for (const rec of raw.split(RECORD_SEP)) {
    if (!rec.trim()) continue
    const parts = rec.split(FIELD_SEP)
    if (parts.length < 5) continue
    const [hash, shortHash, authorDate, subject, ...bodyParts] = parts
    const body = bodyParts.join(FIELD_SEP).trimEnd()
    const { topics, rejected } = parseTrailers(body)
    commits.push({
      hash: hash.trim(),
      shortHash: shortHash.trim(),
      authorDate: authorDate.trim(),
      authorMs: Date.parse(authorDate.trim()),
      subject: subject.trim(),
      body,
      topics,
      rejected,
    })
  }
  return commits
}

function getCommitDiff(hash, paths) {
  return runGit(["show", "--format=", "--unified=0", "--no-color", hash, "--", ...paths])
}

function extractExcerpt(line, matchIndex, matchLength) {
  const prefix = line[0]
  const content = line.slice(1)
  const relIndex = Math.max(0, matchIndex - 1)
  if (content.length <= EXCERPT_RADIUS * 2 + matchLength) {
    return `${prefix}${content}`
  }
  const start = Math.max(0, relIndex - EXCERPT_RADIUS)
  const end = Math.min(content.length, relIndex + matchLength + EXCERPT_RADIUS)
  const left = start > 0 ? "…" : ""
  const right = end < content.length ? "…" : ""
  return `${prefix}${left}${content.slice(start, end)}${right}`
}

function searchDiff(diffText, matchers, anyMode) {
  const changedLines = []
  let currentFile = ""
  for (const line of diffText.split("\n")) {
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice("+++ b/".length)
      continue
    }
    if ((line.startsWith("+") && !line.startsWith("+++")) || (line.startsWith("-") && !line.startsWith("---"))) {
      changedLines.push({ file: currentFile, line })
    }
  }

  const fullChangedText = changedLines.map((item) => item.line).join("\n")
  const matched = anyMode ? matchers.some((re) => re.test(fullChangedText)) : matchers.every((re) => re.test(fullChangedText))
  if (!matched) {
    return { matched: false, excerpts: [], totalMatchingLines: 0 }
  }

  const excerpts = []
  let totalMatchingLines = 0
  for (const { file, line } of changedLines) {
    let firstMatch = null
    for (const re of matchers) {
      const m = re.exec(line)
      if (m && (firstMatch === null || m.index < firstMatch.index)) {
        firstMatch = m
      }
    }
    if (firstMatch) {
      totalMatchingLines += 1
      if (excerpts.length < MAX_DIFF_EXCERPTS_PER_COMMIT) {
        excerpts.push({
          file,
          excerpt: extractExcerpt(line, firstMatch.index, firstMatch[0].length),
        })
      }
    }
  }
  return { matched: true, excerpts, totalMatchingLines }
}

function formatDate(iso) {
  return iso
    .replace("T", " ")
    .replace(/([+-]\d{2}:\d{2}|Z)$/, " $1")
    .trim()
}

function main() {
  let opts
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`Error: ${err.message}`)
    console.error("Run `pnpm spec:history --help` for usage.")
    process.exit(2)
  }

  if (opts.help) {
    printHelp()
    return
  }

  const sinceBound = opts.since ? parseDateBound(opts.since) : null
  const untilBound = opts.until ? parseDateBound(opts.until) : null
  const matchers = opts.queries.map((q) => compileMatcher(q, opts))
  const rejectedMatcher = opts.rejectedFilter ? compileMatcher(opts.rejectedFilter, opts) : null

  let commits = loadCommits(opts.paths)
  if (opts.oldest) {
    commits = commits.reverse()
  }

  const results = []
  for (const commit of commits) {
    if (!matchesDateBounds(commit, sinceBound, untilBound)) continue

    if (opts.topics.length > 0) {
      const topicText = commit.topics.join(", ").toLowerCase()
      const topicsOk = opts.topics.every((t) => topicText.includes(t.toLowerCase()))
      if (!topicsOk) continue
    }

    if (opts.rejectedOnly) {
      if (commit.rejected.length === 0) continue
      const rejectedText = commit.rejected.join("\n")
      if (rejectedMatcher && !rejectedMatcher.test(rejectedText)) continue
      if (matchers.length > 0) {
        const ok = opts.any ? matchers.some((re) => re.test(rejectedText)) : matchers.every((re) => re.test(rejectedText))
        if (!ok) continue
      }
      results.push({ commit, matchedIn: ["rejected"], diffExcerpts: [], totalDiffMatches: 0 })
      continue
    }

    if (matchers.length === 0) {
      results.push({ commit, matchedIn: [], diffExcerpts: [], totalDiffMatches: 0 })
      continue
    }

    const messageText = `${commit.subject}\n${commit.body}`
    const msgMatched = opts.any ? matchers.some((re) => re.test(messageText)) : matchers.every((re) => re.test(messageText))

    let diffResult = { matched: false, excerpts: [], totalMatchingLines: 0 }
    if (!opts.noDiff && (!msgMatched || opts.showDiff)) {
      const diffText = getCommitDiff(commit.hash, opts.paths)
      diffResult = searchDiff(diffText, matchers, opts.any)
    }

    if (msgMatched || diffResult.matched) {
      const matchedIn = []
      if (msgMatched) matchedIn.push("message")
      if (diffResult.matched) matchedIn.push("diff")
      results.push({
        commit,
        matchedIn,
        diffExcerpts: diffResult.excerpts,
        totalDiffMatches: diffResult.totalMatchingLines,
      })
    }
  }

  const display = opts.limit !== null ? results.slice(0, opts.limit) : results
  if (display.length === 0) {
    console.log("No matching specification commits found.")
    return
  }

  const totalNote = display.length < results.length ? `${display.length} of ${results.length}` : `${results.length}`
  console.log(`Found ${totalNote} matching commit(s) for ${opts.paths.join(", ")} (${opts.oldest ? "oldest first" : "newest first"}):\n`)

  for (let i = 0; i < display.length; i += 1) {
    const { commit, matchedIn, diffExcerpts, totalDiffMatches } = display[i]
    const matchTag = matchedIn.length > 0 ? `  [matched: ${matchedIn.join(", ")}]` : ""
    console.log(`${commit.shortHash}  ${formatDate(commit.authorDate)}  ${commit.subject}${matchTag}`)

    if (opts.list) {
      if (commit.topics.length > 0) {
        console.log(`  Topics: ${commit.topics.join(", ")}`)
      }
      for (const rej of commit.rejected) {
        console.log(`  Rejected: ${rej}`)
      }
    } else {
      if (commit.body) {
        console.log("")
        for (const line of commit.body.split("\n")) {
          console.log(`  ${line}`)
        }
      }
      if (diffExcerpts.length > 0 && (opts.showDiff || !matchedIn.includes("message"))) {
        console.log("\n  Diff excerpts:")
        for (const { file, excerpt } of diffExcerpts) {
          console.log(`    [${file}] ${excerpt}`)
        }
        if (totalDiffMatches > diffExcerpts.length) {
          console.log(`    ... and ${totalDiffMatches - diffExcerpts.length} more matching diff line(s)`)
        }
      } else if (opts.showDiff && matchers.length === 0) {
        const stat = runGit(["show", "--format=", "--stat", commit.hash, "--", ...opts.paths]).trim()
        if (stat) {
          console.log("\n  Diff stat:")
          for (const line of stat.split("\n")) {
            console.log(`    ${line}`)
          }
        }
      }
    }

    if (i < display.length - 1) {
      console.log(opts.list ? "" : "\n" + "-".repeat(80) + "\n")
    }
  }
}

main()
