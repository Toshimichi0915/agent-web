import {
  AlertTriangleIcon,
  ArrowUpIcon,
  ClockIcon,
  EyeIcon,
  FileIcon,
  FolderIcon,
  InfoIcon,
  PaperclipIcon,
  PencilIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquareIcon,
  UploadIcon,
  UserIcon,
  XIcon,
  ZapIcon,
} from "lucide-react"
import * as React from "react"
import { Link } from "react-router"

import { IconBtn, PiBadge, Pill } from "@/components/shared"
import { SkillPreviewSheet, SkillTrustBadge } from "@/components/skills"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useLeave } from "@/hooks/use-leave"
import { touchOnly } from "@/hooks/use-mobile"
import { addUpload, deleteUpload } from "@/lib/actions"
import { focusSibling } from "@/lib/focus"
import { bytes, plural, truncate } from "@/lib/format"
import { userName } from "@/lib/perms"
import { discoverWorkspaceContext, MAX_SKILLS_PER_TURN, parseLeadingSlashes, type DiscoveredSkill } from "@/lib/skills"
import { getDraft, useDb, useDraft, useMe } from "@/lib/store"
import { toast } from "@/lib/toast"
import type { ID, PendingMessage, Session, SkillInvocationInput, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"

export type ComposerHandle = { focus: () => void; restore: (text: string, attachmentIds: ID[]) => void; setText: (text: string) => void }

export function Composer({
  workspace,
  session,
  draftKey,
  placeholder,
  onSubmit,
  running,
  onStop,
  disabled,
  toolbar,
  autoFocus,
  describedBy,
  planModeHint,
  onSwitchToExecute,
  switchToExecuteLabel = "Switch to Execution",
  ref,
}: {
  workspace: Workspace
  session?: Session | null
  draftKey: string
  placeholder: string
  onSubmit: (text: string, attachmentIds: ID[], skillInvocations: SkillInvocationInput[]) => boolean | Promise<boolean>
  running?: boolean
  onStop?: () => void
  disabled?: boolean
  toolbar?: React.ReactNode
  autoFocus?: boolean
  describedBy?: string
  planModeHint?: boolean
  onSwitchToExecute?: () => void
  switchToExecuteLabel?: string
  ref?: React.Ref<ComposerHandle>
}) {
  const db = useDb()
  const me = useMe()
  const [text, setText] = useDraft(draftKey, "")
  const [attached, setAttached] = React.useState<ID[]>([])
  const [selectedSkills, setSelectedSkills] = React.useState<DiscoveredSkill[]>([])
  const [dragging, setDragging] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [pickerOpen, setPickerOpen] = React.useState(false)
  const [pickerMode, setPickerMode] = React.useState<"slash" | "button">("button")
  const [pickerQuery, setPickerQuery] = React.useState("")
  const [folderFilter, setFolderFilter] = React.useState<string>("all")
  const [activeIdx, setActiveIdx] = React.useState(0)
  const [previewKey, setPreviewKey] = React.useState<string | null>(null)
  const [dismissedSlash, setDismissedSlash] = React.useState(false)
  const area = React.useRef<HTMLTextAreaElement>(null)
  const action = React.useRef<HTMLButtonElement>(null)
  const picker = React.useRef<HTMLInputElement>(null)
  const searchInput = React.useRef<HTMLInputElement>(null)
  const depth = React.useRef(0)
  const unsent = React.useRef<ID[]>([])
  const seen = React.useRef<ID[]>([])
  const rootRef = React.useRef<HTMLDivElement>(null)
  const listboxId = React.useId()
  const pickerId = React.useId()

  const ctx = React.useMemo(() => discoverWorkspaceContext(db, workspace, me, { session }), [db, workspace, me, session])
  const allInvocable = React.useMemo(() => ctx.skills.filter((s) => s.userInvocable), [ctx.skills])
  const defaultInvocable = React.useMemo(() => allInvocable.filter((s) => s.scopeKind !== "nested" || !!s.sessionTouched), [allInvocable])

  // Sync selected skill objects live and drop any that were deleted or belong to a different user
  const liveSelected = React.useMemo(
    () => selectedSkills.map((sel) => ctx.skills.find((s) => s.key === sel.key)).filter((s): s is DiscoveredSkill => !!s && s.userInvocable),
    [selectedSkills, ctx.skills],
  )

  const folderChips = React.useMemo(() => {
    const ws = allInvocable.filter((s) => s.source === "workspace")
    const dirs = new Set<string>()
    for (const s of ws) dirs.add(s.subdir || "__root__")
    const sorted = [...dirs].sort((a, b) => (a === "__root__" ? -1 : b === "__root__" ? 1 : a.localeCompare(b)))
    return [{ id: "all", label: "All" }, { id: "__personal__", label: "Personal" }, ...sorted.map((d) => ({ id: d, label: d === "__root__" ? "Root" : d }))]
  }, [allInvocable])

  // Detect active `/query` at the start of textarea while typing (does not trigger on `/path/to/file`)
  const slashMatch = React.useMemo(() => {
    if (disabled || dismissedSlash) return null
    const m = text.match(/^\/([a-z0-9._:-]*)$/i)
    return m ? m[1] : null
  }, [text, disabled, dismissedSlash])

  React.useEffect(() => {
    if (!text.startsWith("/")) setDismissedSlash(false)
  }, [text])

  const effectiveQuery = pickerMode === "slash" ? (slashMatch ?? "") : pickerQuery

  const visibleSkills = React.useMemo(() => {
    const q = effectiveQuery.trim().toLowerCase()
    const base = folderFilter === "all" && !q ? defaultInvocable : allInvocable
    return base.filter((s) => {
      if (folderFilter === "__personal__" && s.source !== "personal") return false
      if (folderFilter === "__root__" && (s.source !== "workspace" || !!s.subdir)) return false
      if (folderFilter !== "all" && folderFilter !== "__personal__" && folderFilter !== "__root__" && (s.source !== "workspace" || s.subdir !== folderFilter)) {
        return false
      }
      if (!q) return true
      return `${s.handle} ${s.disambiguatedHandle} ${s.name} ${s.description} ${s.path ?? ""}`.toLowerCase().includes(q)
    })
  }, [defaultInvocable, allInvocable, folderFilter, effectiveQuery])

  // Live raw `/handle` detection when user types raw slash command(s) without picking chips
  const rawSlashFeedback = React.useMemo(() => {
    if (liveSelected.length > 0 || !text.trimStart().startsWith("/")) return null
    const { tokens } = parseLeadingSlashes(text)
    if (!tokens.length) return null
    const matched: DiscoveredSkill[] = []
    let ambiguous: { token: string; tokenIndex: number; options: DiscoveredSkill[] } | null = null
    let nonInvocable: string | null = null
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]
      const exact = defaultInvocable.filter((s) => s.handle.toLowerCase() === tok || s.disambiguatedHandle.toLowerCase() === tok)
      if (exact.length === 1) {
        matched.push(exact[0])
        continue
      }
      const byShort = defaultInvocable.filter((s) => s.name.toLowerCase() === tok)
      if (byShort.length === 1) {
        matched.push(byShort[0])
        continue
      }
      if (byShort.length > 1) {
        ambiguous = { token: tok, tokenIndex: i, options: byShort }
        break
      }
      if (
        ctx.skills.some(
          (s) =>
            !s.userInvocable &&
            (s.scopeKind !== "nested" || !!s.sessionTouched) &&
            (s.name.toLowerCase() === tok || s.disambiguatedHandle.toLowerCase() === tok),
        )
      ) {
        nonInvocable = tok
        break
      }
      break
    }
    if (!matched.length && !ambiguous && !nonInvocable) return null
    return { matched, ambiguous, nonInvocable }
  }, [liveSelected.length, text, defaultInvocable, ctx.skills])

  React.useEffect(() => {
    if (slashMatch !== null) {
      setPickerMode("slash")
      setPickerOpen(true)
      setActiveIdx(0)
    } else if (pickerMode === "slash") {
      setPickerOpen(false)
    }
  }, [slashMatch, pickerMode])

  React.useEffect(() => {
    if (!pickerOpen) setFolderFilter("all")
  }, [pickerOpen])

  React.useEffect(() => {
    setActiveIdx(0)
  }, [effectiveQuery, folderFilter])

  React.useEffect(() => {
    if (!pickerOpen || !visibleSkills.length) return
    document.getElementById(`${listboxId}-opt-${activeIdx}`)?.scrollIntoView({ block: "nearest" })
  }, [pickerOpen, activeIdx, listboxId, visibleSkills.length])

  React.useEffect(() => {
    setSelectedSkills([])
    setPickerOpen(false)
    setPickerQuery("")
    setFolderFilter("all")
    setPreviewKey(null)
    setDismissedSlash(false)
  }, [draftKey, me.id])

  // Close picker on outside click (keep open while SkillPreviewSheet portal is open)
  React.useEffect(() => {
    if (!pickerOpen || previewKey) return
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setPickerOpen(false)
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [pickerOpen, previewKey])

  const uploads = db.uploads.filter((u) => attached.includes(u.id))
  const typed = !!text.trim() || attached.length > 0 || liveSelected.length > 0
  const ready = typed && !disabled && !busy
  const mounted = useLeave(() => {
    for (const id of unsent.current) deleteUpload(id)
  })

  React.useEffect(() => {
    unsent.current = attached
  }, [attached])

  React.useEffect(() => {
    const now = db.uploads.map((u) => u.id)
    const gone = seen.current.filter((id) => !now.includes(id))
    seen.current = now
    if (gone.length) setAttached((ids) => ids.filter((id) => !gone.includes(id)))
  }, [db.uploads])

  React.useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    restore: (restored: string, ids: ID[]) => {
      const current = (getDraft(draftKey) as string | undefined) ?? ""
      const next = current.trim() ? `${restored}\n\n${current}` : restored
      setText(next)
      setAttached((current) => [...ids.filter((id) => !current.includes(id) && db.uploads.some((u) => u.id === id)), ...current])
      requestAnimationFrame(() => {
        area.current?.focus()
        area.current?.setSelectionRange(next.length, next.length)
      })
    },
    setText: (next: string) => {
      setDismissedSlash(false)
      setText(next)
      requestAnimationFrame(() => {
        area.current?.focus()
        area.current?.setSelectionRange(next.length, next.length)
      })
    },
  }))

  React.useEffect(() => {
    const el = area.current
    if (!el) return
    el.setSelectionRange(el.value.length, el.value.length)
    el.scrollTop = el.scrollHeight
  }, [])

  React.useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = "0px"
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
  }, [text])

  React.useLayoutEffect(() => {
    if (!running && document.activeElement === action.current) area.current?.focus()
  }, [running])

  const attach = (files: Iterable<File>) => {
    for (const file of files) {
      const r = addUpload(workspace.id, { name: file.name, type: file.type || "application/octet-stream", size: file.size }, me.id)
      if (!r.ok) {
        toast.error(`${file.name}: ${r.error}`)
        continue
      }
      if (mounted.current) setAttached((ids) => [...ids, r.value.id])
      else deleteUpload(r.value.id)
      if (r.value.piFlagged)
        toast.message(`${file.name} looks like it may contain instructions aimed at the agent. It is still attached, but treated as information only.`)
    }
  }

  const pickSkill = (skill: DiscoveredSkill) => {
    if (liveSelected.some((s) => s.key === skill.key)) {
      setPickerOpen(false)
      if (pickerMode === "slash") setText("")
      area.current?.focus()
      return
    }
    if (liveSelected.length >= MAX_SKILLS_PER_TURN) {
      toast.error(`You can use at most ${MAX_SKILLS_PER_TURN} skills in one message.`)
      return
    }
    setSelectedSkills((prev) => [...prev, skill])
    if (pickerMode === "slash") setText("")
    setPickerQuery("")
    setPickerOpen(false)
    requestAnimationFrame(() => area.current?.focus())
  }

  const openButtonPicker = () => {
    if (pickerOpen && pickerMode === "button") {
      setPickerOpen(false)
      return
    }
    if (pickerMode === "slash" && slashMatch !== null) {
      setText("")
      setPickerQuery(slashMatch)
    } else {
      setPickerQuery("")
    }
    setDismissedSlash(false)
    setFolderFilter("all")
    setPickerMode("button")
    setActiveIdx(0)
    setPickerOpen(true)
    requestAnimationFrame(() => searchInput.current?.focus())
  }

  const submit = async () => {
    if (!ready) return
    const t = text.trim()
    const invocations: SkillInvocationInput[] = liveSelected.map((s) =>
      s.source === "personal"
        ? { source: "personal", id: s.id!, args: liveSelected.length === 1 ? t : "" }
        : { source: "workspace", path: s.path!, args: liveSelected.length === 1 ? t : "" },
    )
    setBusy(true)
    unsent.current = []
    if (await onSubmit(t, attached, invocations)) {
      setText("")
      setAttached([])
      setSelectedSkills([])
      setPickerOpen(false)
      setDismissedSlash(false)
    } else unsent.current = attached
    setBusy(false)
  }

  const onDrag = React.useEffectEvent((e: DragEvent) => {
    if (!e.dataTransfer?.types.includes("Files")) return
    const open = !disabled && !document.querySelector("[role=dialog],[role=alertdialog]")
    if (e.type === "dragenter") depth.current += 1
    else if (e.type === "dragleave") depth.current = Math.max(0, depth.current - 1)
    else if (e.type === "drop") depth.current = 0
    if (open) e.preventDefault()
    if (open && e.type === "drop") attach(e.dataTransfer.files)
    setDragging(open && depth.current > 0)
  })
  React.useEffect(() => {
    const handle = (e: DragEvent) => onDrag(e)
    const types = ["dragenter", "dragover", "dragleave", "drop"] as const
    for (const type of types) document.addEventListener(type, handle)
    return () => {
      for (const type of types) document.removeEventListener(type, handle)
    }
  }, [])

  const previewSkill = previewKey ? (ctx.skills.find((s) => s.key === previewKey) ?? null) : null
  const activeOptionId = pickerOpen && visibleSkills[activeIdx] ? `${listboxId}-opt-${activeIdx}` : undefined
  const showFolderChips = folderChips.length > 2

  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (!pickerOpen) return false
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActiveIdx((i) => (visibleSkills.length ? (i + 1) % visibleSkills.length : 0))
      return true
    }
    if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIdx((i) => (visibleSkills.length ? (i - 1 + visibleSkills.length) % visibleSkills.length : 0))
      return true
    }
    if (((e.key === "Enter" && !e.nativeEvent.isComposing) || (e.key === "Tab" && pickerMode === "slash" && !e.shiftKey)) && visibleSkills[activeIdx]) {
      e.preventDefault()
      pickSkill(visibleSkills[activeIdx])
      return true
    }
    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      if (pickerMode === "slash") setDismissedSlash(true)
      setPickerOpen(false)
      area.current?.focus()
      return true
    }
    return false
  }

  return (
    <div
      ref={rootRef}
      className={cn(
        "relative rounded-[1.4rem] border bg-background shadow-sm transition-shadow focus-within:border-foreground/25 focus-within:shadow-md dark:bg-muted/40",
        dragging && "border-brand ring-2 ring-brand/30",
        disabled && "opacity-70",
      )}
    >
      {pickerOpen && !disabled && (
        <div
          id={pickerId}
          role="region"
          aria-label="Choose a skill"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault()
              e.stopPropagation()
              if (pickerMode === "slash") setDismissedSlash(true)
              setPickerOpen(false)
              area.current?.focus()
            }
          }}
          className="absolute right-0 bottom-full left-0 z-30 mb-2 overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-lg"
        >
          <div className="border-b px-3 py-2">
            {pickerMode === "button" ? (
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={searchInput}
                  role="combobox"
                  aria-autocomplete="list"
                  aria-haspopup="grid"
                  aria-expanded={pickerOpen}
                  aria-controls={visibleSkills.length > 0 ? listboxId : undefined}
                  aria-activedescendant={activeOptionId}
                  aria-label="Search skills"
                  value={pickerQuery}
                  onChange={(e) => setPickerQuery(e.target.value)}
                  onKeyDown={(e) => void onListKeyDown(e)}
                  placeholder="Search personal and workspace skills…"
                  className="h-8 pl-8 text-xs"
                />
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  Skills matching <span className="font-mono text-foreground">/{effectiveQuery}</span>
                </span>
                <span>↑↓ navigate · Enter select · Esc close</span>
              </div>
            )}
            {showFolderChips && (
              <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Filter by folder">
                {folderChips.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={folderFilter === chip.id}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setFolderFilter(chip.id)}
                    className={cn(
                      "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[0.6875rem] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      folderFilter === chip.id ? "border-foreground/40 bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60",
                    )}
                  >
                    {chip.id !== "all" && chip.id !== "__personal__" && <FolderIcon className="size-2.5" />}
                    {chip.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {visibleSkills.length === 0 ? (
            <p className="px-3.5 py-6 text-center text-xs text-muted-foreground">
              No matching skills. {!workspace.loadWorkspaceInstructions && <span>Workspace files are turned off — only your personal skills are shown. </span>}
              <Link to="/settings/instructions" className="underline underline-offset-2" onClick={() => setPickerOpen(false)}>
                Create a personal skill
              </Link>
            </p>
          ) : (
            <div id={listboxId} role="grid" aria-label="Available skills" className="max-h-64 divide-y overflow-y-auto">
              {visibleSkills.map((s, idx) => {
                const picked = liveSelected.some((x) => x.key === s.key)
                const active = idx === activeIdx
                return (
                  <div
                    key={s.key}
                    role="row"
                    className={cn("flex items-start gap-2 px-3 py-2 transition-colors", active ? "bg-muted" : "hover:bg-muted/60")}
                    onMouseEnter={() => setActiveIdx(idx)}
                  >
                    <div
                      id={`${listboxId}-opt-${idx}`}
                      role="gridcell"
                      aria-selected={active}
                      className="min-w-0 flex-1 cursor-pointer text-left outline-none"
                      onClick={() => pickSkill(s)}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold">/{s.handle}</span>
                        {s.argumentHint && <span className="font-mono text-[0.6875rem] text-muted-foreground">{s.argumentHint}</span>}
                        {s.trustStatus !== "unpinned" && <SkillTrustBadge status={s.trustStatus} compact noTooltip />}
                        {s.disableModelInvocation && <Pill noTooltip>Manual only</Pill>}
                        {s.piFlagged && <PiBadge noTooltip />}
                        {picked && (
                          <Pill tone="sky" noTooltip>
                            Selected
                          </Pill>
                        )}
                      </div>
                      <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{s.description || "No description"}</p>
                      <p className="mt-0.5 truncate font-mono text-[0.6875rem] text-muted-foreground/80">
                        {s.source === "personal" ? "Personal library" : s.path}
                        {s.hasCollision ? " · name shared with another skill" : ""}
                      </p>
                    </div>
                    <div role="gridcell" className="mt-0.5 shrink-0">
                      <IconBtn
                        label={`Preview /${s.handle}`}
                        size="icon-sm"
                        onClick={(e) => {
                          e.stopPropagation()
                          setPreviewKey(s.key)
                        }}
                      >
                        <EyeIcon />
                      </IconBtn>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/40 px-3 py-2 text-xs">
            {planModeHint ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">Plan mode is read-only.</span>
                {onSwitchToExecute && (
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      setPickerOpen(false)
                      onSwitchToExecute()
                    }}
                  >
                    <ZapIcon className="size-3" /> {switchToExecuteLabel}
                  </Button>
                )}
              </div>
            ) : (
              <span className="text-muted-foreground">Select up to {MAX_SKILLS_PER_TURN} skills per message.</span>
            )}
            <div className="flex items-center gap-3">
              <Link
                to="/settings/instructions"
                className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                onClick={() => setPickerOpen(false)}
              >
                Personal skills
              </Link>
              <Link
                to={`/w/${workspace.id}/instructions`}
                className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                onClick={() => setPickerOpen(false)}
              >
                Inspector
              </Link>
            </div>
          </div>
        </div>
      )}

      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 rounded-[1.4rem] bg-background/90 text-sm font-medium">
          <UploadIcon className="size-4" aria-hidden /> Drop files to attach them
        </div>
      )}
      {(liveSelected.length > 0 || uploads.length > 0) && (
        <ul className="flex flex-wrap gap-2 px-3.5 pt-3" aria-label="Skills and attachments">
          {liveSelected.map((s) => (
            <li
              key={s.key}
              className={cn(
                "flex max-w-full items-center gap-1.5 rounded-xl border py-1 pr-1 pl-2.5 text-xs",
                s.source === "personal"
                  ? "border-sky-600/25 bg-sky-500/10 text-sky-900 dark:text-sky-200"
                  : s.trustStatus === "pinned"
                    ? "border-emerald-600/25 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
                    : "bg-muted/50",
              )}
            >
              <button
                type="button"
                className="flex min-w-0 items-center gap-1.5 rounded outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Preview skill /${s.handle}`}
                onClick={() => setPreviewKey(s.key)}
              >
                {s.source === "personal" ? (
                  <UserIcon className="size-3 shrink-0" aria-hidden />
                ) : s.trustStatus === "pinned" ? (
                  <ShieldCheckIcon className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                ) : s.trustStatus === "pin_stale" ? (
                  <InfoIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                ) : (
                  <SparklesIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <span className="truncate font-mono font-medium">/{s.handle}</span>
              </button>
              {s.piFlagged && <PiBadge />}
              <button
                type="button"
                aria-label={`Remove skill /${s.handle}`}
                onClick={(e) => {
                  focusSibling(e.currentTarget, area.current)
                  setSelectedSkills((prev) => prev.filter((x) => x.key !== s.key))
                }}
                className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <XIcon className="size-3" />
              </button>
            </li>
          ))}
          {uploads.map((u) => (
            <li key={u.id} className="flex max-w-full items-center gap-2 rounded-xl border bg-muted/50 py-1 pr-1 pl-2.5 text-xs">
              <FileIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate font-medium">{u.filename}</span>
              <span className="shrink-0 text-muted-foreground">{bytes(u.sizeBytes)}</span>
              {u.piFlagged && <PiBadge />}
              <button
                type="button"
                aria-label={`Remove attachment ${u.filename}`}
                disabled={busy}
                onClick={(e) => {
                  focusSibling(e.currentTarget, area.current)
                  setAttached((ids) => ids.filter((id) => id !== u.id))
                  deleteUpload(u.id)
                }}
                className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <XIcon className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={area}
        role={pickerOpen && pickerMode === "slash" ? "combobox" : undefined}
        aria-autocomplete={pickerOpen && pickerMode === "slash" ? "list" : undefined}
        aria-haspopup={pickerOpen && pickerMode === "slash" ? "grid" : undefined}
        aria-expanded={pickerOpen && pickerMode === "slash" ? true : undefined}
        aria-controls={pickerOpen && pickerMode === "slash" && visibleSkills.length > 0 ? listboxId : undefined}
        aria-activedescendant={pickerOpen && pickerMode === "slash" ? activeOptionId : undefined}
        aria-label="Message to hortus"
        aria-describedby={describedBy}
        rows={1}
        value={text}
        autoFocus={autoFocus && !disabled}
        disabled={disabled}
        placeholder={
          liveSelected.length === 1
            ? `Add arguments or instructions for /${liveSelected[0].handle} (optional)…`
            : liveSelected.length > 1
              ? "Add a message for these skills (optional)…"
              : placeholder
        }
        enterKeyHint={touchOnly() ? "enter" : "send"}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          const { files } = e.clipboardData
          if (!files.length || (e.clipboardData.getData("text/plain") && e.clipboardData.getData("text/html"))) return
          e.preventDefault()
          attach(files)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (onListKeyDown(e)) return
          if (e.key === "Backspace" && text === "" && liveSelected.length > 0) return setSelectedSkills((prev) => prev.slice(0, -1))
          if (e.key === "Escape" && running && !typed) return onStop?.()
          if (e.key !== "Enter" || e.shiftKey || touchOnly()) return
          e.preventDefault()
          void submit()
        }}
        className="block max-h-60 min-h-[3.25rem] w-full resize-none bg-transparent px-4.5 pt-3.5 pb-1 text-[0.9375rem] leading-relaxed outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
      />
      {rawSlashFeedback && !pickerOpen && (
        <div className="flex flex-wrap items-center gap-1.5 px-4 pb-1.5 text-xs">
          {rawSlashFeedback.matched.map((s) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setPreviewKey(s.key)}
              className="inline-flex items-center gap-1 rounded-full border bg-muted/60 px-2 py-0.5 text-[0.6875rem] hover:bg-muted"
            >
              <SparklesIcon className="size-3 text-muted-foreground" />
              <span>Will run</span>
              <span className="font-mono font-medium">/{s.handle}</span>
            </button>
          ))}
          {rawSlashFeedback.ambiguous && (
            <div className="flex flex-wrap items-center gap-1.5 text-amber-800 dark:text-amber-300" role="alert">
              <AlertTriangleIcon className="size-3.5 shrink-0" />
              <span>
                <span className="font-mono">/{rawSlashFeedback.ambiguous.token}</span> matches multiple skills — choose:
              </span>
              {rawSlashFeedback.ambiguous.options.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    const idx = rawSlashFeedback.ambiguous!.tokenIndex
                    const parsed = parseLeadingSlashes(text)
                    if (idx < parsed.tokens.length) {
                      const next = [...parsed.tokens]
                      next[idx] = opt.disambiguatedHandle
                      setText(`${next.map((tk) => `/${tk}`).join(" ")}${parsed.rest ? ` ${parsed.rest}` : " "}`)
                    }
                    area.current?.focus()
                  }}
                  className="rounded-md border border-amber-600/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[0.6875rem] hover:bg-amber-500/20"
                >
                  /{opt.disambiguatedHandle}
                </button>
              ))}
            </div>
          )}
          {rawSlashFeedback.nonInvocable && (
            <span className="text-amber-800 dark:text-amber-300">
              <span className="font-mono">/{rawSlashFeedback.nonInvocable}</span> is set to agent-only and can't be run with /.
            </span>
          )}
        </div>
      )}

      <div className="flex items-center gap-1 px-2.5 pb-2.5">
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          aria-label="Files to attach"
          onChange={(e) => {
            attach([...(e.target.files ?? [])])
            e.target.value = ""
          }}
        />
        <IconBtn
          label={`Attach files (up to ${db.config.workspaces.max_upload_mb} MB each)`}
          className="rounded-full"
          disabled={disabled || busy}
          onClick={() => picker.current?.click()}
        >
          <PaperclipIcon />
        </IconBtn>
        <IconBtn
          label="Use a skill (/)"
          className={cn("rounded-full", (pickerOpen || liveSelected.length > 0) && "bg-muted text-foreground")}
          disabled={disabled}
          aria-controls={pickerOpen && pickerMode === "button" ? pickerId : undefined}
          aria-expanded={pickerOpen && pickerMode === "button"}
          onClick={openButtonPicker}
        >
          <SparklesIcon />
        </IconBtn>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">{toolbar}</div>
        {running && (
          <IconBtn
            ref={action}
            label={typed ? "Stop the agent" : "Stop the agent (Esc)"}
            variant={ready ? "outline" : "default"}
            className="rounded-full"
            onClick={() => {
              area.current?.focus()
              onStop?.()
            }}
          >
            <SquareIcon className="size-3 fill-current" />
          </IconBtn>
        )}
        {(!running || ready) && (
          <IconBtn
            label={running ? "Send: the agent reads it when its current step is done" : "Send message"}
            variant="default"
            className="rounded-full"
            disabled={!ready}
            onClick={() => {
              area.current?.focus()
              void submit()
            }}
          >
            <ArrowUpIcon />
          </IconBtn>
        )}
      </div>
      <SkillPreviewSheet open={!!previewSkill} onOpenChange={(o) => !o && setPreviewKey(null)} skill={previewSkill} workspace={workspace} />
    </div>
  )
}

export function ComposerNote({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <p id={id} className="mt-2 px-2 text-center text-xs text-muted-foreground">
      {children}
    </p>
  )
}

export function PendingMessageList({
  messages,
  note,
  onEdit,
  onRemove,
}: {
  messages: PendingMessage[]
  note: string
  onEdit?: (m: PendingMessage) => void
  onRemove: (m: PendingMessage) => void
}) {
  const db = useDb()
  const me = useMe()
  return (
    <>
      <p role="status" className="sr-only">
        {messages.length > 0 && `${plural(messages.length, "message")} waiting for the agent.`}
      </p>
      {messages.length > 0 && (
        <section aria-label="Messages waiting for the agent" className="rounded-2xl border bg-muted/30 p-1.5">
          <p className="flex items-center gap-1.5 px-2 pt-0.5 pb-1.5 text-xs text-muted-foreground">
            <ClockIcon className="size-3.5 shrink-0" aria-hidden />
            <span>
              {plural(messages.length, "message")} waiting. {note}
            </span>
          </p>
          <ul className="space-y-1">
            {messages.map((m) => {
              const mine = m.userId === me.id
              const short = truncate(m.text.replace(/\s+/g, " "), 40) || plural(m.attachmentIds.length, "attached file")
              return (
                <li key={m.id} className="flex items-start gap-1 rounded-xl border bg-background py-1 pr-1 pl-3 text-sm">
                  <div className="min-w-0 flex-1 py-1">
                    {!mine && <p className="text-xs text-muted-foreground">{userName(db, m.userId)}</p>}
                    {m.text && <p className="line-clamp-3 break-words whitespace-pre-wrap">{m.text}</p>}
                    {m.attachmentIds.length > 0 && (
                      <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                        <PaperclipIcon className="size-3" aria-hidden /> {plural(m.attachmentIds.length, "attached file")}
                      </p>
                    )}
                  </div>
                  {mine && (
                    <>
                      {onEdit && (
                        <IconBtn label={`Edit “${short}” in the message box`} size="icon-sm" className="shrink-0" onClick={() => onEdit(m)}>
                          <PencilIcon />
                        </IconBtn>
                      )}
                      <IconBtn
                        label={`Remove “${short}”`}
                        size="icon-sm"
                        className="shrink-0"
                        onClick={(e) => {
                          onRemove(m)
                          focusSibling(e.currentTarget)
                        }}
                      >
                        <XIcon />
                      </IconBtn>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </>
  )
}
