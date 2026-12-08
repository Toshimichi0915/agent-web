import {
  AlertTriangleIcon,
  ArrowUpIcon,
  EyeIcon,
  FileIcon,
  FolderIcon,
  InfoIcon,
  PaperclipIcon,
  PlusIcon,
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
import { toast } from "sonner"

import { IconBtn, PiBadge, Pill } from "@/components/shared"
import { SkillPreviewSheet, SkillTrustBadge } from "@/components/skills"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { addUpload } from "@/lib/actions"
import { bytes } from "@/lib/format"
import { discoverWorkspaceContext, MAX_SKILLS_PER_TURN, parseLeadingSlashes, type DiscoveredSkill } from "@/lib/skills"
import { useDb, useMe } from "@/lib/store"
import type { ID, Session, SkillInvocationInput, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"

export type ComposerHandle = { focus: () => void; setText: (t: string) => void }

export const Composer = React.forwardRef<
  ComposerHandle,
  {
    workspace: Workspace
    session?: Session | null
    placeholder: string
    onSubmit: (text: string, attachmentIds: ID[], skillInvocations: SkillInvocationInput[]) => boolean
    running?: boolean
    onStop?: () => void
    disabled?: boolean
    toolbar?: React.ReactNode
    autoFocus?: boolean
    label?: string
    planModeHint?: boolean
    onSwitchToExecute?: () => void
    switchToExecuteLabel?: string
  }
>(function Composer(
  {
    workspace,
    session,
    placeholder,
    onSubmit,
    running,
    onStop,
    disabled,
    toolbar,
    autoFocus,
    label = "Message hortus",
    planModeHint,
    onSwitchToExecute,
    switchToExecuteLabel = "Switch to Execution",
  },
  ref,
) {
  const db = useDb()
  const me = useMe()
  const [text, setText] = React.useState("")
  const [attached, setAttached] = React.useState<ID[]>([])
  const [selectedSkills, setSelectedSkills] = React.useState<DiscoveredSkill[]>([])
  const [dragging, setDragging] = React.useState(false)
  const [pickerOpen, setPickerOpen] = React.useState(false)
  const [pickerMode, setPickerMode] = React.useState<"slash" | "button">("button")
  const [pickerQuery, setPickerQuery] = React.useState("")
  const [folderFilter, setFolderFilter] = React.useState<string>("all")
  const [activeIdx, setActiveIdx] = React.useState(0)
  const [previewKey, setPreviewKey] = React.useState<string | null>(null)
  const [dismissedSlash, setDismissedSlash] = React.useState(false)
  const area = React.useRef<HTMLTextAreaElement>(null)
  const fileInput = React.useRef<HTMLInputElement>(null)
  const searchInput = React.useRef<HTMLInputElement>(null)
  const dragDepth = React.useRef(0)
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
    if (disabled || running || dismissedSlash) return null
    const m = text.match(/^\/([a-z0-9._:-]*)$/i)
    return m ? m[1] : null
  }, [text, disabled, running, dismissedSlash])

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

  // Reset composer state cleanly when switching workspaces, sessions, or users
  React.useEffect(() => {
    setText("")
    setAttached([])
    setSelectedSkills([])
    setPickerOpen(false)
    setPickerQuery("")
    setFolderFilter("all")
    setPreviewKey(null)
    setDismissedSlash(false)
  }, [workspace.id, session?.id, me.id])

  // Close picker on outside click (keep open while SkillPreviewSheet portal is open)
  React.useEffect(() => {
    if (!pickerOpen || previewKey) return
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setPickerOpen(false)
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [pickerOpen, previewKey])

  React.useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    setText: (t: string) => {
      setDismissedSlash(false)
      setText(t)
      requestAnimationFrame(() => {
        area.current?.focus()
        area.current?.setSelectionRange(t.length, t.length)
      })
    },
  }))

  React.useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = "0px"
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`
  }, [text])

  React.useEffect(() => {
    if (autoFocus) area.current?.focus()
  }, [autoFocus, workspace.id])

  const addFiles = (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      const r = addUpload(workspace.id, { name: f.name, type: f.type || "application/octet-stream", size: f.size }, me.id)
      if (!r.ok) toast.error(r.error)
      else {
        setAttached((a) => [...a, r.value.id])
        if (r.value.piFlagged)
          toast.warning(`${f.name} looks like it may contain instructions aimed at the agent. It is still attached, but treated as information only.`)
      }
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

  const submit = () => {
    const t = text.trim()
    if ((!t && liveSelected.length === 0) || disabled || running) return
    const invocations: SkillInvocationInput[] = liveSelected.map((s) =>
      s.source === "personal"
        ? { source: "personal", id: s.id!, args: liveSelected.length === 1 ? t : "" }
        : { source: "workspace", path: s.path!, args: liveSelected.length === 1 ? t : "" },
    )
    if (onSubmit(t, attached, invocations)) {
      setText("")
      setAttached([])
      setSelectedSkills([])
      setPickerOpen(false)
      setDismissedSlash(false)
    }
  }

  const uploads = db.uploads.filter((u) => u.workspaceId === workspace.id && attached.includes(u.id))
  const canSend = (!!text.trim() || liveSelected.length > 0) && !disabled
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
      onDragEnter={(e) => {
        if (disabled || !e.dataTransfer.types.includes("Files")) return
        e.preventDefault()
        dragDepth.current += 1
        setDragging(true)
      }}
      onDragOver={(e) => {
        if (!disabled && e.dataTransfer.types.includes("Files")) e.preventDefault()
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragging(false)
      }}
      onDrop={(e) => {
        if (disabled) return
        e.preventDefault()
        dragDepth.current = 0
        setDragging(false)
        if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files)
      }}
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
          <UploadIcon className="size-4" /> Drop files to attach them
        </div>
      )}

      {(liveSelected.length > 0 || uploads.length > 0) && (
        <div className="flex flex-wrap gap-1.5 px-3.5 pt-3">
          {liveSelected.map((s) => (
            <span
              key={s.key}
              className={cn(
                "inline-flex max-w-full items-center gap-1.5 rounded-xl border py-1 pr-1 pl-2.5 text-xs",
                s.source === "personal"
                  ? "border-sky-600/25 bg-sky-500/10 text-sky-900 dark:text-sky-200"
                  : s.trustStatus === "pinned"
                    ? "border-emerald-600/25 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"
                    : "bg-muted/60",
              )}
            >
              <button
                type="button"
                className="flex min-w-0 items-center gap-1.5 outline-none hover:underline"
                title="Preview skill instructions"
                onClick={() => setPreviewKey(s.key)}
              >
                {s.source === "personal" ? (
                  <UserIcon className="size-3 shrink-0" />
                ) : s.trustStatus === "pinned" ? (
                  <ShieldCheckIcon className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : s.trustStatus === "pin_stale" ? (
                  <InfoIcon className="size-3 shrink-0 text-muted-foreground" />
                ) : (
                  <SparklesIcon className="size-3 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate font-mono font-medium">/{s.handle}</span>
              </button>
              {s.piFlagged && <PiBadge />}
              <button
                type="button"
                aria-label={`Remove skill /${s.handle}`}
                onClick={() => setSelectedSkills((prev) => prev.filter((x) => x.key !== s.key))}
                className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
          {uploads.map((u) => (
            <span key={u.id} className="flex max-w-full items-center gap-2 rounded-xl border bg-muted/50 py-1 pr-1 pl-2.5 text-xs">
              <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium">{u.filename}</span>
              <span className="shrink-0 text-muted-foreground">{bytes(u.sizeBytes)}</span>
              {u.piFlagged && <PiBadge />}
              <button
                type="button"
                aria-label={`Remove attachment ${u.filename}`}
                onClick={() => setAttached((a) => a.filter((x) => x !== u.id))}
                className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <XIcon className="size-3" />
              </button>
            </span>
          ))}
        </div>
      )}

      <textarea
        ref={area}
        role={pickerOpen && pickerMode === "slash" ? "combobox" : undefined}
        aria-autocomplete={pickerOpen && pickerMode === "slash" ? "list" : undefined}
        aria-haspopup={pickerOpen && pickerMode === "slash" ? "grid" : undefined}
        aria-label={label}
        aria-expanded={pickerOpen && pickerMode === "slash" ? true : undefined}
        aria-controls={pickerOpen && pickerMode === "slash" && visibleSkills.length > 0 ? listboxId : undefined}
        aria-activedescendant={pickerOpen && pickerMode === "slash" ? activeOptionId : undefined}
        rows={1}
        value={text}
        disabled={disabled}
        placeholder={
          liveSelected.length === 1
            ? `Add arguments or instructions for /${liveSelected[0].handle} (optional)…`
            : liveSelected.length > 1
              ? "Add a message for these skills (optional)…"
              : placeholder
        }
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault()
            addFiles(e.clipboardData.files)
          }
        }}
        onKeyDown={(e) => {
          if (onListKeyDown(e)) return
          if (e.key === "Backspace" && text === "" && liveSelected.length > 0) {
            setSelectedSkills((prev) => prev.slice(0, -1))
            return
          }
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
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
                    setText((cur) => {
                      const parsed = parseLeadingSlashes(cur)
                      if (idx < parsed.tokens.length) {
                        const next = [...parsed.tokens]
                        next[idx] = opt.disambiguatedHandle
                        return `${next.map((tk) => `/${tk}`).join(" ")}${parsed.rest ? ` ${parsed.rest}` : " "}`
                      }
                      return cur
                    })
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
          ref={fileInput}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files)
            e.target.value = ""
          }}
        />
        <IconBtn
          label={`Attach files (up to ${db.config.workspaces.max_upload_mb} MB each)`}
          variant="ghost"
          className="rounded-full"
          disabled={disabled}
          onClick={() => fileInput.current?.click()}
        >
          <PlusIcon className="hidden sm:block" />
          <PaperclipIcon className="sm:hidden" />
        </IconBtn>
        <IconBtn
          label="Use a skill (/)"
          variant="ghost"
          className={cn("rounded-full", (pickerOpen || liveSelected.length > 0) && "bg-muted text-foreground")}
          disabled={disabled}
          aria-controls={pickerOpen && pickerMode === "button" ? pickerId : undefined}
          aria-expanded={pickerOpen && pickerMode === "button"}
          onClick={openButtonPicker}
        >
          <SparklesIcon className="size-4" />
        </IconBtn>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">{toolbar}</div>
        {running ? (
          <IconBtn label="Stop (Esc)" variant="default" className="rounded-full" onClick={onStop}>
            <SquareIcon className="size-3 fill-current" />
          </IconBtn>
        ) : (
          <Button type="button" size="icon" aria-label="Send message" className="rounded-full" disabled={!canSend} onClick={submit}>
            <ArrowUpIcon />
          </Button>
        )}
      </div>

      <SkillPreviewSheet open={!!previewSkill} onOpenChange={(o) => !o && setPreviewKey(null)} skill={previewSkill} workspace={workspace} />
    </div>
  )
})

export function ComposerNote({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 px-2 text-center text-xs text-muted-foreground">{children}</p>
}
