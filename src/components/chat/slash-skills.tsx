import { AlertTriangleIcon, SparklesIcon, UserIcon } from "lucide-react"
import * as React from "react"
import { Link } from "react-router"

import { SkillPreviewSheet } from "@/components/skills"
import { plural } from "@/lib/format"
import {
  discoverWorkspaceContext,
  duplicateSkillError,
  matchSlashToken,
  MAX_SKILL_ARGS_BYTES,
  MAX_SKILLS_PER_TURN,
  parseLeadingSlashes,
  skillLocation,
  slashError,
  utf8Bytes,
  type DiscoveredSkill,
} from "@/lib/skills"
import { useDb, useMe } from "@/lib/store"
import type { Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Complete `/handle` tokens, then the partial one the caret is in (only at the start of the message). */
const ACTIVE_TOKEN = /^(\s*(?:\/[a-z0-9][a-z0-9._:-]*\s+)*)\/([a-z0-9._:-]*)$/i

type Feedback = {
  matched: DiscoveredSkill[]
  error: string | null
  ambiguous: { index: number; options: DiscoveredSkill[] } | null
  plainText: string | null // first /word isn't a skill, so it's sent as text
  argsTooLong: boolean
}

/**
 * Plain-text `/skill` support for a textarea: a suggestion list while the caret is in a leading `/word`,
 * and a line under the box that says which skills will run (or why one can't).
 */
export function useSlashSkills({
  workspace,
  cwd,
  text,
  setText,
  area,
  disabled,
  resetKey,
  planMode,
  placement = "above",
  enterSendsExactMatch = false,
}: {
  workspace: Workspace
  cwd: string
  text: string
  setText: (t: string) => void
  area: React.RefObject<HTMLTextAreaElement | null>
  disabled?: boolean
  resetKey?: string
  planMode?: boolean
  /** Where the suggestion list opens: above the box (chat) or below it (forms). */
  placement?: "above" | "below"
  /** Enter on a fully typed `/name` with nothing after it sends the message instead of completing it. */
  enterSendsExactMatch?: boolean
}) {
  const db = useDb()
  const me = useMe()
  const [caret, setCaret] = React.useState<number | null>(null)
  const [activeIdx, setActiveIdx] = React.useState(0)
  const [dismissed, setDismissed] = React.useState<string | null>(null)
  const [previewKey, setPreviewKey] = React.useState<string | null>(null)
  const listId = React.useId()

  const ctx = React.useMemo(() => discoverWorkspaceContext(db, workspace, me, { cwd }), [db, workspace, me, cwd])
  const invocable = React.useMemo(() => ctx.skills.filter((s) => s.userInvocable), [ctx.skills])

  React.useEffect(() => {
    setDismissed(null)
    setPreviewKey(null)
  }, [resetKey, me.id])

  // The `/word` being typed: every earlier token must already be a skill, and the caret must be at its end.
  const active = React.useMemo(() => {
    if (disabled || caret === null) return null
    const before = text.slice(0, caret)
    const after = text.slice(caret)
    if (after && !/^\s/.test(after)) return null
    const m = before.match(ACTIVE_TOKEN)
    if (!m) return null
    const earlier = parseLeadingSlashes(m[1]).tokens
    if (earlier.length >= MAX_SKILLS_PER_TURN) return null
    const earlierMatches = earlier.map((t) => matchSlashToken(ctx, t))
    const used = earlierMatches.flatMap((x) => (x.kind === "skill" ? [x.skill.key] : []))
    if (used.length !== earlier.length) return null
    const start = m[1].length
    return { start, end: caret, query: m[2].toLowerCase(), key: `${start}:${earlier.join(" ")}`, used }
  }, [text, caret, disabled, ctx])

  const options = React.useMemo(() => {
    if (!active) return []
    const q = active.query
    const pool = invocable.filter((s) => !active.used.includes(s.key)) // skills already in the message aren't offered again
    const exact = q ? pool.filter((s) => s.handle === q || s.name === q || s.prefixedHandle === q) : []
    const starts = pool.filter((s) => !exact.includes(s) && (s.handle.startsWith(q) || s.name.startsWith(q) || s.prefixedHandle.startsWith(q)))
    const contains = q ? pool.filter((s) => !exact.includes(s) && !starts.includes(s) && `${s.handle} ${s.description}`.toLowerCase().includes(q)) : []
    return [...exact, ...starts, ...contains]
  }, [active, invocable])

  const open = !!active && dismissed !== active.key
  const showList = open && (options.length > 0 || active.query === "")

  React.useEffect(() => setActiveIdx(0), [active?.query, active?.key])
  React.useEffect(() => {
    if (!active) setDismissed(null)
  }, [active])
  React.useEffect(() => {
    if (showList) document.getElementById(`${listId}-opt-${activeIdx}`)?.scrollIntoView({ block: "nearest" })
  }, [showList, activeIdx, listId])

  const syncCaret = () => setCaret(area.current?.selectionStart ?? null)

  const pick = (s: DiscoveredSkill) => {
    if (!active) return
    const rest = text.slice(active.end)
    const insert = `/${s.handle}${/^\s/.test(rest) ? "" : " "}`
    const next = text.slice(0, active.start) + insert + rest
    const pos = active.start + insert.length + (/^\s/.test(rest) ? 1 : 0)
    setText(next)
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(pos, pos)
      setCaret(pos)
    })
  }

  /** The sparkles button: start a `/` after any skills already at the start of the message. */
  const insertSlash = () => {
    const lead = text.match(/^\s*(?:\/[a-z0-9][a-z0-9._:-]*(?:\s+|$))*/i)?.[0] ?? ""
    const okLead = parseLeadingSlashes(lead).tokens.every((t) => matchSlashToken(ctx, t).kind === "skill")
    const at = okLead ? lead.length : 0
    const head = text.slice(0, at)
    const tail = text.slice(at)
    const sep = head && !/\s$/.test(head) ? " " : ""
    const next = `${head}${sep}/${tail ? (/^\s/.test(tail) ? tail : ` ${tail}`) : ""}`
    const pos = head.length + sep.length + 1
    setDismissed(null)
    setText(next)
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(pos, pos)
      setCaret(pos)
    })
  }

  const feedback = React.useMemo((): Feedback | null => {
    if (!text.trimStart().startsWith("/")) return null
    const { tokens, restsAfter } = parseLeadingSlashes(text)
    if (!tokens.length) return null
    const matched: DiscoveredSkill[] = []
    for (let i = 0; i < tokens.length; i++) {
      const m = matchSlashToken(ctx, tokens[i])
      if (m.kind === "skill") {
        if (matched.some((s) => s.key === m.skill.key))
          return { matched, error: duplicateSkillError(m.skill), ambiguous: null, plainText: null, argsTooLong: false }
        matched.push(m.skill)
        continue
      }
      if (m.kind === "text") return { matched, error: null, ambiguous: null, plainText: i === 0 ? tokens[i] : null, argsTooLong: false }
      return {
        matched,
        error: slashError(m, tokens[i]),
        ambiguous: m.kind === "ambiguous" ? { index: i, options: m.options } : null,
        plainText: null,
        argsTooLong: false,
      }
    }
    if (matched.length > MAX_SKILLS_PER_TURN)
      return { matched, error: `You can run up to ${MAX_SKILLS_PER_TURN} skills in one message.`, ambiguous: null, plainText: null, argsTooLong: false }
    const argsTooLong = matched.length === 1 && utf8Bytes(restsAfter[0].trim()) > MAX_SKILL_ARGS_BYTES
    return { matched, error: null, ambiguous: null, plainText: null, argsTooLong }
  }, [text, ctx])

  const chooseAmbiguous = (index: number, s: DiscoveredSkill) => {
    const range = parseLeadingSlashes(text).ranges[index]
    if (!range) return
    const out = `${text.slice(0, range[0])}/${s.prefixedHandle}${text.slice(range[1])}`
    setText(out)
    requestAnimationFrame(() => {
      area.current?.focus()
      area.current?.setSelectionRange(out.length, out.length)
    })
  }

  /** Returns true when the key was used by the suggestion list. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!showList || e.nativeEvent.isComposing) return false
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      const n = options.length
      if (n) setActiveIdx((i) => (e.key === "ArrowDown" ? (i + 1) % n : (i - 1 + n) % n))
      return true
    }
    if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey)) {
      const s = options[activeIdx]
      if (!s) return false
      // `/name` already typed in full and nothing after it: Enter sends, like any other message.
      const typedInFull = active && (active.query === s.handle || active.query === s.prefixedHandle)
      if (e.key === "Enter" && enterSendsExactMatch && typedInFull && !text.slice(active.end).trim()) return false
      e.preventDefault()
      pick(options[activeIdx])
      return true
    }
    if (e.key === "Escape" && active) {
      e.preventDefault()
      e.stopPropagation()
      setDismissed(active.key)
      return true
    }
    return false
  }

  // Inside a dialog, Esc should close only the list. Dialogs listen for Esc on the document before the
  // textarea sees it, so catch it on the window first and mark it handled.
  const closeListOnEscape = React.useRef<() => boolean>(() => false)
  React.useEffect(() => {
    closeListOnEscape.current = () => {
      if (!showList || !active) return false
      setDismissed(active.key)
      return true
    }
  })
  React.useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.isComposing && e.target === area.current && closeListOnEscape.current()) e.preventDefault()
    }
    window.addEventListener("keydown", onWindowKeyDown, true)
    return () => window.removeEventListener("keydown", onWindowKeyDown, true)
  }, [area])

  const activeId = showList && options[activeIdx] ? `${listId}-opt-${activeIdx}` : undefined
  // The textarea stays a plain text box; the list is linked to it while open and the active option is announced.
  const textareaProps = {
    "aria-autocomplete": "list" as const,
    "aria-controls": showList && options.length ? listId : undefined,
    "aria-activedescendant": activeId,
    onSelect: syncCaret,
    onKeyUp: syncCaret,
    onClick: syncCaret,
    onFocus: syncCaret,
    onBlur: () => requestAnimationFrame(() => document.activeElement !== area.current && !previewKey && setCaret(null)),
  }

  const previewSkill = previewKey ? (ctx.skills.find((s) => s.key === previewKey) ?? null) : null

  const list = showList ? (
    <div
      className={cn(
        "absolute right-0 left-0 z-30 overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-lg",
        placement === "above" ? "bottom-full mb-2" : "top-full mt-1",
      )}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5 text-xs text-muted-foreground">
        <span>Skills</span>
        <span className="hidden sm:inline" aria-hidden>
          ↑↓ to move · Enter to choose · Esc to close
        </span>
      </div>
      {options.length === 0 ? (
        <p className="px-3.5 py-5 text-center text-xs text-muted-foreground">
          No skills here yet.{" "}
          <Link to="/settings/instructions" className="underline underline-offset-2">
            Create a personal skill
          </Link>
        </p>
      ) : (
        <div id={listId} role="listbox" aria-label="Skills" className="max-h-64 overflow-y-auto py-1">
          {options.map((s, idx) => (
            <div
              key={s.key}
              id={`${listId}-opt-${idx}`}
              role="option"
              aria-selected={idx === activeIdx}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => pick(s)}
              className={cn("flex cursor-pointer items-start gap-2.5 px-3 py-1.5", idx === activeIdx && "bg-muted")}
            >
              <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground [&_svg]:size-3.5">
                {s.source === "personal" ? <UserIcon /> : <SparklesIcon />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="font-mono text-[0.8125rem] font-medium">/{s.handle}</span>
                  {s.argumentHint && <span className="font-mono text-[0.6875rem] text-muted-foreground">{s.argumentHint}</span>}
                  <span className="text-[0.6875rem] text-muted-foreground">{skillLocation(s)}</span>
                </span>
                <span className="line-clamp-1 text-xs text-muted-foreground">{s.description || "No description"}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
        <span>
          {planMode ? "Plan mode only reads. A skill that changes files will propose a plan first." : `Up to ${MAX_SKILLS_PER_TURN} skills per message.`}
        </span>
        <span className="flex items-center gap-3">
          <Link to="/settings/instructions" className="underline-offset-2 hover:text-foreground hover:underline">
            Your skills
          </Link>
          <Link to={`/w/${workspace.id}/instructions`} className="underline-offset-2 hover:text-foreground hover:underline">
            Workspace skills
          </Link>
        </span>
      </div>
    </div>
  ) : null

  const line =
    feedback && !showList ? (
      <div className="flex flex-wrap items-center gap-1.5 px-4 pb-1.5 text-xs" data-slash-feedback>
        {feedback.matched.map((s, i) => (
          <button
            key={`${i}:${s.key}`}
            type="button"
            onClick={() => setPreviewKey(s.key)}
            className="inline-flex items-center gap-1 rounded-full border bg-muted/60 px-2 py-0.5 text-[0.6875rem] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Runs /${s.handle}. Preview it`}
          >
            {s.source === "personal" ? <UserIcon className="size-3 text-muted-foreground" /> : <SparklesIcon className="size-3 text-muted-foreground" />}
            <span>Runs</span>
            <span className="font-mono font-medium">/{s.handle}</span>
          </button>
        ))}
        {feedback.matched.length > 1 && !feedback.error && (
          <span className="text-muted-foreground">
            With more than one skill, each runs without input and the rest of your message is sent as a normal message.
          </span>
        )}
        {feedback.argsTooLong && (
          <span className="text-muted-foreground">The text after the skill is longer than 4 KB; the skill gets the first 4 KB and your full message.</span>
        )}
        {feedback.plainText && (
          <span className="text-muted-foreground">
            No skill is called <span className="font-mono">/{feedback.plainText}</span>, so it's sent as plain text.
          </span>
        )}
        {feedback.error && (
          <div className="flex w-full flex-col gap-1.5 text-amber-800 dark:text-amber-300">
            <p className="flex items-start gap-1.5">
              <AlertTriangleIcon className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>{feedback.error}</span>
            </p>
            {feedback.ambiguous && (
              <div className="flex flex-wrap gap-1.5 pl-5">
                {feedback.ambiguous.options.map((o) => (
                  <button
                    key={o.key}
                    type="button"
                    onClick={() => chooseAmbiguous(feedback.ambiguous!.index, o)}
                    aria-label={`Use /${o.prefixedHandle}`}
                    className="rounded-md border border-amber-600/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[0.6875rem] outline-none hover:bg-amber-500/20 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    /{o.prefixedHandle}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    ) : null

  // One always-present status for screen readers: how many skills match while the list is open, otherwise
  // which skills will run (or why not). It only speaks when that summary changes, not on every keystroke.
  const summary = showList
    ? options.length
      ? `${plural(options.length, "skill")} available. Use the up and down arrows to choose, Enter to insert.`
      : "No skills available."
    : !feedback
      ? ""
      : feedback.error
        ? feedback.error
        : feedback.plainText
          ? `No skill is called /${feedback.plainText}, so it's sent as plain text.`
          : feedback.matched.length
            ? `Runs ${feedback.matched.map((x) => `/${x.handle}`).join(" and ")}.`
            : ""
  const status = (
    <span className="sr-only" role="status">
      {summary}
    </span>
  )

  const sheet = <SkillPreviewSheet open={!!previewSkill} onOpenChange={(o) => !o && setPreviewKey(null)} skill={previewSkill} workspace={workspace} />

  return {
    list: (
      <>
        {list}
        {status}
      </>
    ),
    line,
    sheet,
    textareaProps,
    onKeyDown,
    insertSlash,
    syncCaret,
    open: showList,
    blockingError: feedback?.error ?? null,
  }
}
