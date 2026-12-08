// Shared UI for Personal Library (personal instructions & skills),
// Skill Preview & Trust Pinning, Workspace Instructions settings,
// and the Workspace Instructions & Skills Inspector.
import {
  AlertCircleIcon,
  BookOpenIcon,
  CheckIcon,
  EyeIcon,
  FileCode2Icon,
  FileTextIcon,
  FolderIcon,
  InfoIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  SparklesIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UploadIcon,
  UserIcon,
} from "lucide-react"
import * as React from "react"
import { Link } from "react-router"
import { toast } from "sonner"

import { Markdown } from "@/components/chat/markdown"
import { FieldBlock } from "@/components/editors"
import { Callout, CopyButton, EmptyState, IconBtn, Mono, PageHeader, PiBadge, Pill, Row, Rows, Section, toastResult } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { deleteUserSkill, pinWorkspaceSkill, saveUserCustomInstructions, saveUserSkill, unpinWorkspaceSkill, updateWorkspace } from "@/lib/actions"
import { bytes, plural, relTime } from "@/lib/format"
import { isWorkspaceAdmin, userName } from "@/lib/perms"
import {
  discoverWorkspaceContext,
  importSkillMarkdown,
  MAX_CUSTOM_INSTRUCTIONS_BYTES,
  MAX_SKILL_BODY_BYTES,
  sha256Hex,
  shortHash,
  SKILL_NAME_RE,
  utf8Bytes,
  workspaceFileUrl,
  type DiscoveredInstruction,
  type DiscoveredSkill,
  type SkillTrustStatus,
} from "@/lib/skills"
import { confirm, useDb, useMe } from "@/lib/store"
import type { UserSkill, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"

// ───────────────────────── badges ─────────────────────────

export function SkillTrustBadge({ status, compact, noTooltip }: { status: SkillTrustStatus; compact?: boolean; noTooltip?: boolean }) {
  switch (status) {
    case "personal":
      return (
        <Pill tone="sky" icon={<UserIcon />} noTooltip={noTooltip} title="Your personal skill — always treated as your intent by safety checks.">
          Personal
        </Pill>
      )
    case "pinned":
      return (
        <Pill
          tone="emerald"
          icon={<ShieldCheckIcon />}
          noTooltip={noTooltip}
          title="This exact version was reviewed and trusted by a Workspace Admin for safety checks."
        >
          Trusted
        </Pill>
      )
    case "pin_stale":
      return (
        <Pill
          tone="neutral"
          icon={<InfoIcon />}
          noTooltip={noTooltip}
          title="Modified since trusted — runs normally with standard safety checks; a Workspace Admin can re-trust this version."
        >
          {compact ? "Modified" : "Modified since trusted"}
        </Pill>
      )
    case "unpinned":
      return (
        <Pill
          tone="neutral"
          icon={<ShieldOffIcon />}
          noTooltip={noTooltip}
          title="Not yet trusted — runs with standard safety checks. A Workspace Admin can trust a reviewed version."
        >
          Not trusted
        </Pill>
      )
  }
}

export function SkillAvailabilityPills({ disableModelInvocation, userInvocable }: { disableModelInvocation: boolean; userInvocable: boolean }) {
  if (disableModelInvocation && !userInvocable) {
    return (
      <Pill tone="amber" title="Both automatic agent use and manual / invocation are off, so this skill cannot run.">
        Inactive
      </Pill>
    )
  }
  return (
    <>
      {disableModelInvocation && <Pill title="Only runs when you invoke it manually with / — the agent will not pick it up on its own.">Manual only</Pill>}
      {!userInvocable && <Pill title="Hidden from the / menu — the agent can load it automatically when relevant.">Agent only</Pill>}
    </>
  )
}

// ───────────────────────── skill preview sheet ─────────────────────────

export function SkillPreviewSheet({
  open,
  onOpenChange,
  skill,
  workspace,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  skill: DiscoveredSkill | null
  workspace: Workspace | null
}) {
  const db = useDb()
  const me = useMe()
  const admin = !!workspace && isWorkspaceAdmin(db, me, workspace)
  const [tab, setTab] = React.useState<"preview" | "raw">("preview")

  React.useEffect(() => {
    if (open) setTab("preview")
  }, [open, skill?.key])

  const displayName = skill ? (skill.userInvocable ? `/${skill.handle}` : skill.name) : ""

  const trust = () => {
    if (!skill || !workspace || !skill.path) return
    const r = pinWorkspaceSkill(workspace.id, skill.path, skill.sha256, me.id)
    toastResult(r, `Trusted ${displayName} for safety checks`)
  }

  const removeTrust = () => {
    if (!skill || !workspace || !skill.canonicalPath) return
    toastResult(unpinWorkspaceSkill(workspace.id, skill.canonicalPath, me.id), `Removed trust for ${displayName}`)
  }

  const fullMarkdown = skill ? skill.fullBodyMd || skill.bodyMd : ""

  return (
    <Sheet open={open && !!skill} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex flex-col gap-0 p-0 data-[side=right]:w-[min(34rem,100vw)] data-[side=right]:sm:max-w-[34rem]">
        {skill && (
          <>
            <SheetHeader className="border-b px-5 py-4">
              <div className="flex flex-wrap items-center gap-1.5 pr-7">
                <SheetTitle className="font-mono text-base">{displayName}</SheetTitle>
                {skill.argumentHint && <span className="font-mono text-xs text-muted-foreground">{skill.argumentHint}</span>}
              </div>
              <SheetDescription className="text-left">{skill.description || "No description provided."}</SheetDescription>
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <SkillTrustBadge status={skill.trustStatus} />
                <SkillAvailabilityPills disableModelInvocation={skill.disableModelInvocation} userInvocable={skill.userInvocable} />
                {skill.piFlagged && <PiBadge />}
              </div>
            </SheetHeader>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <dl className="space-y-1.5 rounded-xl border bg-muted/30 px-3.5 py-3 text-xs">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Source</dt>
                  <dd className="min-w-0 truncate text-right font-mono">
                    {skill.source === "personal" ? (
                      <Link to="/settings/instructions" className="font-sans underline underline-offset-2" onClick={() => onOpenChange(false)}>
                        Personal library
                      </Link>
                    ) : workspace && skill.path ? (
                      <Link
                        to={workspaceFileUrl(workspace.id, skill.path)}
                        className="underline underline-offset-2"
                        onClick={() => onOpenChange(false)}
                        title={skill.path}
                      >
                        {skill.path}
                      </Link>
                    ) : (
                      skill.path
                    )}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Size</dt>
                  <dd className="tabular-nums">{bytes(skill.bytes)}</dd>
                </div>
                {skill.source === "workspace" && skill.sha256 && (
                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-muted-foreground">Version fingerprint</dt>
                    <dd className="flex items-center gap-1 font-mono text-[0.6875rem]">
                      <span title={skill.sha256}>{shortHash(skill.sha256)}</span>
                      <CopyButton text={skill.sha256} label="Copy version fingerprint" />
                    </dd>
                  </div>
                )}
              </dl>

              {skill.piFlagged && (
                <Callout tone="amber" title="Hidden formatting or comment detected">
                  <ul className="list-disc space-y-0.5 pl-4">
                    {skill.piReasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </Callout>
              )}

              {skill.notes.length > 0 && (
                <Callout tone="neutral" title="Compatibility notes">
                  <ul className="list-disc space-y-0.5 pl-4">
                    {skill.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </Callout>
              )}

              {skill.source === "workspace" && workspace && (
                <div className="rounded-xl border bg-card p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">Trust this version for safety checks</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                        {skill.trustStatus === "pinned"
                          ? `Trusted by ${userName(db, skill.pinnedBy)} ${relTime(skill.pinnedAt)}. Running ${displayName} is treated as your intent by safety checks. Trust resets automatically if the file changes.`
                          : skill.trustStatus === "pin_stale"
                            ? "This file changed since it was last trusted. It still runs normally with standard safety checks; review the latest instructions below and re-trust if it looks good."
                            : `Review the instructions below. Trusting this exact version lets safety checks treat ${displayName} as your intent with fewer interruptions.`}
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {admin ? (
                      <>
                        {skill.trustStatus !== "pinned" && (
                          <Button type="button" size="sm" onClick={trust}>
                            <ShieldCheckIcon /> {skill.trustStatus === "pin_stale" ? "Trust updated version" : "Trust this version"}
                          </Button>
                        )}
                        {(skill.trustStatus === "pinned" || skill.trustStatus === "pin_stale") && (
                          <Button type="button" size="sm" variant="outline" onClick={removeTrust}>
                            Remove trust
                          </Button>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground">Only a Workspace Admin can trust workspace skill versions.</p>
                    )}
                  </div>
                </div>
              )}

              <div>
                <Tabs value={tab} onValueChange={(v) => setTab(v as "preview" | "raw")}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Instructions</h3>
                    <div className="flex items-center gap-1">
                      <CopyButton text={fullMarkdown} label="Copy skill instructions" />
                      <TabsList className="h-7">
                        <TabsTrigger value="preview" className="h-6 px-2 text-xs">
                          Preview
                        </TabsTrigger>
                        <TabsTrigger value="raw" className="h-6 px-2 text-xs">
                          Raw
                        </TabsTrigger>
                      </TabsList>
                    </div>
                  </div>
                  <TabsContent value="preview">
                    <div className="rounded-xl border bg-background px-4 py-3">
                      {fullMarkdown.trim() ? (
                        <Markdown headingBase={4}>{fullMarkdown}</Markdown>
                      ) : (
                        <p className="text-sm text-muted-foreground">No instructions.</p>
                      )}
                    </div>
                  </TabsContent>
                  <TabsContent value="raw">
                    <pre
                      tabIndex={0}
                      aria-label={`Raw contents of ${displayName}`}
                      className="max-h-96 overflow-auto rounded-xl border bg-muted/50 px-3.5 py-3 font-mono text-xs leading-relaxed whitespace-pre-wrap"
                    >
                      {skill.rawContent}
                    </pre>
                  </TabsContent>
                </Tabs>
                {skill.truncated && (
                  <p className="mt-1.5 text-xs text-muted-foreground">
                    Long skills are shortened automatically when loaded into a session; the agent can read the full file on disk if needed.
                  </p>
                )}
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

// ───────────────────────── instruction preview sheet ─────────────────────────

function InstructionPreviewSheet({
  open,
  onOpenChange,
  instruction,
  workspace,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  instruction: DiscoveredInstruction | null
  workspace: Workspace
}) {
  const [tab, setTab] = React.useState<"preview" | "raw">("preview")
  React.useEffect(() => {
    if (open) setTab("preview")
  }, [open, instruction?.canonicalPath])

  const fullText = instruction ? instruction.fullContent || instruction.content : ""

  return (
    <Sheet open={open && !!instruction} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex flex-col gap-0 p-0 data-[side=right]:w-[min(34rem,100vw)] data-[side=right]:sm:max-w-[34rem]">
        {instruction && (
          <>
            <SheetHeader className="border-b px-5 py-4">
              <SheetTitle className="pr-7 font-mono text-base">{instruction.canonicalPath}</SheetTitle>
              <SheetDescription className="flex flex-wrap items-center gap-1.5 text-left">
                <Pill>{instruction.loadPhase === "start" ? "Loaded at session start" : "Loaded when folder is opened"}</Pill>
                <Pill>{instruction.kind === "primary" ? "Primary" : instruction.kind === "companion" ? "Local notes" : "Rule"}</Pill>
                <span>{bytes(instruction.bytes)}</span>
                {instruction.piFlagged && <PiBadge />}
              </SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {instruction.piFlagged && (
                <Callout tone="amber" title="Hidden formatting or comment detected">
                  {instruction.piReasons.join("; ")}.
                </Callout>
              )}
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground">Version fingerprint: {shortHash(instruction.sha256)}</span>
                <Button asChild size="sm" variant="outline" onClick={() => onOpenChange(false)}>
                  <Link to={workspaceFileUrl(workspace.id, instruction.canonicalPath)}>Open in Files</Link>
                </Button>
              </div>
              <Tabs value={tab} onValueChange={(v) => setTab(v as "preview" | "raw")}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Contents</h3>
                  <div className="flex items-center gap-1">
                    <CopyButton text={fullText} label="Copy file contents" />
                    <TabsList className="h-7">
                      <TabsTrigger value="preview" className="h-6 px-2 text-xs">
                        Preview
                      </TabsTrigger>
                      <TabsTrigger value="raw" className="h-6 px-2 text-xs">
                        Raw
                      </TabsTrigger>
                    </TabsList>
                  </div>
                </div>
                <TabsContent value="preview">
                  <div className="rounded-xl border bg-background px-4 py-3">
                    <Markdown headingBase={4}>{fullText}</Markdown>
                  </div>
                </TabsContent>
                <TabsContent value="raw">
                  <pre
                    tabIndex={0}
                    aria-label={`Raw contents of ${instruction.canonicalPath}`}
                    className="max-h-96 overflow-auto rounded-xl border bg-muted/50 px-3.5 py-3 font-mono text-xs leading-relaxed whitespace-pre-wrap"
                  >
                    {fullText}
                  </pre>
                </TabsContent>
              </Tabs>
              {instruction.truncated && (
                <p className="text-xs text-muted-foreground">
                  Long instruction files are shortened automatically when loaded into a session; the agent can read the full file on disk if needed.
                </p>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

// ───────────────────────── personal library (Account settings) ─────────────────────────

function UserSkillDialog({
  open,
  onOpenChange,
  skill,
  startImport,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  skill: UserSkill | null
  startImport?: boolean
}) {
  const me = useMe()
  const [name, setName] = React.useState("")
  const [description, setDescription] = React.useState("")
  const [argumentHint, setArgumentHint] = React.useState("")
  const [bodyMd, setBodyMd] = React.useState("")
  const [allowAuto, setAllowAuto] = React.useState(true)
  const [showInSlash, setShowInSlash] = React.useState(true)
  const [showImport, setShowImport] = React.useState(false)
  const [importText, setImportText] = React.useState("")
  const [importNotes, setImportNotes] = React.useState<string[]>([])
  const [importError, setImportError] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const fileRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (!open) return
    if (skill) {
      setName(skill.name)
      setDescription(skill.description)
      setArgumentHint(skill.argumentHint)
      setBodyMd(skill.bodyMd)
      setAllowAuto(!skill.disableModelInvocation)
      setShowInSlash(skill.userInvocable)
      setShowImport(false)
    } else {
      setName("")
      setDescription("")
      setArgumentHint("")
      setBodyMd("")
      setAllowAuto(true)
      setShowInSlash(true)
      setShowImport(!!startImport)
    }
    setImportText("")
    setImportNotes([])
    setImportError(null)
    setError(null)
  }, [open, skill, startImport])

  const applyImport = (raw: string) => {
    const parsed = importSkillMarkdown(raw)
    if (!parsed.ok) return setImportError(parsed.error)
    const v = parsed.value
    if (v.name) setName(v.name)
    setDescription(v.description)
    setArgumentHint(v.argumentHint)
    setBodyMd(v.bodyMd)
    setAllowAuto(!v.disableModelInvocation)
    setShowInSlash(v.userInvocable)
    setImportNotes(v.notes)
    setImportError(null)
    setShowImport(false)
    setImportText("")
    setError(null)
    toast.success("Imported SKILL.md into the form")
  }

  const bodySize = utf8Bytes(bodyMd)
  const bodyTooBig = bodySize > MAX_SKILL_BODY_BYTES
  const nameErr =
    name.trim() && !SKILL_NAME_RE.test(name.trim().toLowerCase()) ? "Use 1–64 lowercase letters, digits, dots, - or _, starting with a letter or digit." : null

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const r = saveUserSkill(me.id, {
      id: skill?.id ?? null,
      name,
      description,
      argumentHint,
      bodyMd,
      disableModelInvocation: !allowAuto,
      userInvocable: showInSlash,
    })
    if (!r.ok) return setError(r.error)
    const clean = name.trim().toLowerCase()
    const label = showInSlash ? `/${clean}` : clean
    toast.success(skill ? `Updated ${label}` : `Created ${label}`)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-7">
            <div>
              <DialogTitle>{skill ? `Edit ${skill.userInvocable ? `/${skill.name}` : skill.name}` : "New personal skill"}</DialogTitle>
              <DialogDescription>Reusable instructions you can run with / or let the agent load in any workspace you belong to.</DialogDescription>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => (setShowImport((v) => !v), setImportError(null))}>
              <UploadIcon /> {showImport ? "Hide importer" : "Paste / Import SKILL.md"}
            </Button>
          </div>
        </DialogHeader>

        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {showImport && (
              <div className="space-y-2.5 rounded-xl border bg-muted/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">Import a SKILL.md file</p>
                    <p className="text-xs text-muted-foreground">
                      Paste raw Markdown (with an optional --- settings header) or choose a file to fill in the fields below.
                    </p>
                  </div>
                  <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                    Choose file
                  </Button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".md,.markdown,.txt"
                    hidden
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (!f) return
                      const reader = new FileReader()
                      reader.onload = () => applyImport(String(reader.result ?? ""))
                      reader.readAsText(f)
                      e.target.value = ""
                    }}
                  />
                </div>
                <Textarea
                  value={importText}
                  onChange={(e) => (setImportText(e.target.value), setImportError(null))}
                  rows={5}
                  className="bg-background font-mono text-xs"
                  placeholder={
                    '---\nname: review-pr\ndescription: Check a PR for edge cases\nargument-hint: "[branch]"\n---\n\nInspect the diff on $ARGUMENTS...'
                  }
                />
                {importError && (
                  <Callout tone="rose" title="Could not import">
                    {importError}
                  </Callout>
                )}
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" onClick={() => (setShowImport(false), setImportError(null))}>
                    Cancel
                  </Button>
                  <Button type="button" size="sm" disabled={!importText.trim()} onClick={() => applyImport(importText)}>
                    Parse &amp; fill form
                  </Button>
                </div>
              </div>
            )}

            {importNotes.length > 0 && (
              <Callout tone="neutral" title="Import notes">
                <ul className="list-disc space-y-0.5 pl-4">
                  {importNotes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              </Callout>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <FieldBlock
                label="Name"
                htmlFor="usk-name"
                hint={showInSlash ? "Used after / in chat, e.g. /tdd or /security-audit." : "Identifier shown to the agent when loading this skill."}
                error={nameErr}
              >
                {showInSlash ? (
                  <InputGroup>
                    <InputGroupAddon>
                      <InputGroupText className="font-mono">/</InputGroupText>
                    </InputGroupAddon>
                    <InputGroupInput
                      id="usk-name"
                      value={name}
                      onChange={(e) => (setName(e.target.value.toLowerCase()), setError(null))}
                      placeholder="security-audit"
                      className="font-mono text-[0.8125rem]"
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </InputGroup>
                ) : (
                  <Input
                    id="usk-name"
                    value={name}
                    onChange={(e) => (setName(e.target.value.toLowerCase()), setError(null))}
                    placeholder="commit-style"
                    className="font-mono text-[0.8125rem]"
                    autoComplete="off"
                    spellCheck={false}
                  />
                )}
              </FieldBlock>
              <FieldBlock label="Argument hint (optional)" htmlFor="usk-hint" hint="Shown beside the name in the / menu.">
                <Input
                  id="usk-hint"
                  value={argumentHint}
                  onChange={(e) => (setArgumentHint(e.target.value), setError(null))}
                  placeholder="[file or branch]"
                  className="font-mono text-[0.8125rem]"
                />
              </FieldBlock>
            </div>

            <FieldBlock label="Short description" htmlFor="usk-desc" hint="Helps both you and the agent decide when to use this skill.">
              <Input
                id="usk-desc"
                value={description}
                onChange={(e) => (setDescription(e.target.value), setError(null))}
                placeholder="Audit changes for injection, auth bypass, and secret leaks"
              />
            </FieldBlock>

            <FieldBlock
              label="Instructions"
              htmlFor="usk-body"
              hint={
                <>
                  {(bodySize / 1024).toFixed(1)} KB of 32 KB. Supports <Mono>$ARGUMENTS</Mono> and <Mono>$1</Mono>–<Mono>$9</Mono> placeholders.
                </>
              }
              error={bodyTooBig ? "Skill instructions must be 32 KB or smaller." : null}
            >
              <Textarea
                id="usk-body"
                value={bodyMd}
                onChange={(e) => (setBodyMd(e.target.value), setError(null))}
                rows={8}
                className="font-mono text-[0.8125rem]"
                placeholder="Write step-by-step Markdown instructions for the agent…"
              />
            </FieldBlock>

            <Rows>
              <Row label="Let the agent use this automatically" htmlFor="usk-auto" description="When off, this skill only runs when you explicitly type /name.">
                <Switch id="usk-auto" checked={allowAuto} onCheckedChange={setAllowAuto} />
              </Row>
              <Row label="Show in / menu" htmlFor="usk-slash" description="When off, only the agent can load it — it won't appear when you type /.">
                <Switch id="usk-slash" checked={showInSlash} onCheckedChange={setShowInSlash} />
              </Row>
            </Rows>

            {!allowAuto && !showInSlash && <Callout tone="amber">With both turned off, neither you nor the agent can use this skill.</Callout>}
            {error && <Callout tone="rose">{error}</Callout>}
          </div>
          <DialogFooter className="mx-0 mb-0 border-t px-5 py-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || !bodyMd.trim() || !!nameErr || bodyTooBig}>
              {skill ? "Save changes" : "Create skill"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function PersonalLibrarySection() {
  const db = useDb()
  const me = useMe()
  const [instructions, setInstructions] = React.useState(me.customInstructions)
  const [query, setQuery] = React.useState("")
  const [dlg, setDlg] = React.useState<{ open: boolean; skill: UserSkill | null; startImport?: boolean }>({ open: false, skill: null })
  const [previewSkill, setPreviewSkill] = React.useState<DiscoveredSkill | null>(null)

  React.useEffect(() => {
    setInstructions(me.customInstructions)
  }, [me.id, me.customInstructions])

  const dirty = instructions !== me.customInstructions
  const instrBytes = utf8Bytes(instructions)
  const instrTooBig = instrBytes > MAX_CUSTOM_INSTRUCTIONS_BYTES

  const mySkills = db.userSkills.filter((s) => s.userId === me.id).sort((a, b) => a.name.localeCompare(b.name))
  const filtered = query.trim()
    ? mySkills.filter((s) => `${s.name} ${s.description} ${s.argumentHint}`.toLowerCase().includes(query.trim().toLowerCase()))
    : mySkills
  const maxSkills = db.config.instructions.max_personal_skills_per_user

  const toDiscovered = (s: UserSkill): DiscoveredSkill => ({
    key: `personal:${s.id}`,
    source: "personal",
    id: s.id,
    name: s.name,
    handle: s.name,
    disambiguatedHandle: `personal:${s.name}`,
    hasCollision: false,
    description: s.description,
    bodyMd: s.bodyMd,
    fullBodyMd: s.bodyMd,
    rawContent: s.bodyMd,
    argumentHint: s.argumentHint,
    disableModelInvocation: s.disableModelInvocation,
    userInvocable: s.userInvocable,
    scopeKind: "personal",
    sha256: sha256Hex(s.bodyMd),
    bytes: utf8Bytes(s.bodyMd),
    piFlagged: false,
    piReasons: [],
    metadataPiFlagged: false,
    trustStatus: "personal",
    truncated: false,
    notes: [],
  })

  return (
    <>
      <PageHeader
        title="Personal instructions & skills"
        description="Your personal preferences and reusable / skills. They follow you into every personal and shared group workspace — even when a workspace ignores repository instruction files."
      />

      <Section title="Personal instructions" description="Added automatically to every interactive session you drive. Treated as trusted by safety checks.">
        <div className="rounded-xl border bg-card p-4">
          <Label htmlFor="personal-custom-instructions" className="sr-only">
            Personal instructions
          </Label>
          <Textarea
            id="personal-custom-instructions"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            rows={5}
            placeholder="e.g. Prefer concise bullet points. Write unit tests before refactoring. Avoid adding new dependencies without asking."
            aria-invalid={instrTooBig}
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className={cn("text-xs text-muted-foreground", instrTooBig && "text-destructive")}>
              {(instrBytes / 1024).toFixed(1)} KB of 16 KB
              {dirty ? " · unsaved changes" : ""}
            </p>
            <div className="flex items-center gap-2">
              {dirty && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setInstructions(me.customInstructions)}>
                  Discard
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={!dirty || instrTooBig}
                onClick={() => toastResult(saveUserCustomInstructions(me.id, instructions), "Personal instructions saved")}
              >
                <CheckIcon /> Save instructions
              </Button>
            </div>
          </div>
        </div>
      </Section>

      <Section
        title={`Personal skills (${mySkills.length} of ${maxSkills})`}
        description="Invoke them with / in any chat, or let the agent load them automatically when relevant."
        actions={
          <>
            <Button variant="outline" size="sm" disabled={mySkills.length >= maxSkills} onClick={() => setDlg({ open: true, skill: null, startImport: true })}>
              <UploadIcon /> Import SKILL.md
            </Button>
            <Button size="sm" disabled={mySkills.length >= maxSkills} onClick={() => setDlg({ open: true, skill: null, startImport: false })}>
              <PlusIcon /> New skill
            </Button>
          </>
        }
      >
        {mySkills.length > 0 && (
          <div className="relative mb-3">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Filter personal skills" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter skills…" className="pl-9" />
          </div>
        )}

        {mySkills.length === 0 ? (
          <EmptyState
            icon={<SparklesIcon />}
            title="No personal skills yet"
            description="Create reusable workflows like /tdd or /security-audit, or paste an existing SKILL.md file."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="outline" onClick={() => setDlg({ open: true, skill: null, startImport: true })}>
                  <UploadIcon /> Import SKILL.md
                </Button>
                <Button onClick={() => setDlg({ open: true, skill: null })}>
                  <PlusIcon /> New skill
                </Button>
              </div>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState icon={<SearchIcon />} title="No matching skills" description={`Nothing matched “${query}”.`} />
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {filtered.map((s) => {
              const display = s.userInvocable ? `/${s.name}` : s.name
              return (
                <li key={s.id} className="flex items-start gap-3 px-4 py-3">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <SparklesIcon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm font-medium">{display}</span>
                      {s.argumentHint && <span className="font-mono text-xs text-muted-foreground">{s.argumentHint}</span>}
                      <SkillAvailabilityPills disableModelInvocation={s.disableModelInvocation} userInvocable={s.userInvocable} />
                    </div>
                    <p className="mt-0.5 text-sm text-muted-foreground">{s.description || "No description"}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {bytes(utf8Bytes(s.bodyMd))} · updated {relTime(s.updated)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconBtn label={`Preview ${display}`} size="icon-sm" onClick={() => setPreviewSkill(toDiscovered(s))}>
                      <EyeIcon />
                    </IconBtn>
                    <IconBtn label={`Edit ${display}`} size="icon-sm" onClick={() => setDlg({ open: true, skill: s })}>
                      <PencilIcon />
                    </IconBtn>
                    <IconBtn
                      label={`Delete ${display}`}
                      size="icon-sm"
                      onClick={async () => {
                        if (
                          await confirm({
                            title: `Delete personal skill “${display}”?`,
                            description: "Past transcripts keep what already ran, but this skill will no longer be available in new turns.",
                            confirmText: "Delete skill",
                            destructive: true,
                          })
                        ) {
                          toastResult(deleteUserSkill(s.id, me.id), `Deleted ${display}`)
                        }
                      }}
                    >
                      <Trash2Icon />
                    </IconBtn>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Section>

      <Callout>
        Personal instructions and skills belong only to you and are never directly readable by other users. If you invoke a personal skill inside a shared group
        workspace, fellow workspace members can see that turn in the session transcript.
      </Callout>

      <UserSkillDialog open={dlg.open} onOpenChange={(o) => setDlg((x) => ({ ...x, open: o }))} skill={dlg.skill} startImport={dlg.startImport} />
      <SkillPreviewSheet open={!!previewSkill} onOpenChange={(o) => !o && setPreviewSkill(null)} skill={previewSkill} workspace={null} />
    </>
  )
}

// ───────────────────────── workspace settings: Instructions & skills ─────────────────────────

export function WorkspaceInstructionsSettings({ w, admin }: { w: Workspace; admin: boolean }) {
  const db = useDb()
  const me = useMe()
  const [instructions, setInstructions] = React.useState(w.customInstructions)
  const [previewSkillKey, setPreviewSkillKey] = React.useState<string | null>(null)

  React.useEffect(() => {
    setInstructions(w.customInstructions)
  }, [w.id, w.customInstructions])

  React.useEffect(() => {
    setPreviewSkillKey(null)
  }, [w.id])

  const dirty = instructions !== w.customInstructions
  const instrBytes = utf8Bytes(instructions)
  const instrTooBig = instrBytes > MAX_CUSTOM_INSTRUCTIONS_BYTES

  const enabledSkillSchedules = db.schedules.filter((s) => s.workspaceId === w.id && s.enabled && !!s.skillPath)
  const pins = db.skillTrustPins.filter((p) => p.workspaceId === w.id)
  const ctx = React.useMemo(() => discoverWorkspaceContext(db, w, null, { includeDisabledWorkspace: true }), [db, w])
  const previewSkill = previewSkillKey ? (ctx.skills.find((s) => s.key === previewSkillKey) ?? null) : null

  const toggleWorkspaceFiles = async (next: boolean) => {
    if (!next && enabledSkillSchedules.length > 0) {
      const ok = await confirm({
        title: "Turn off workspace instruction and skill files?",
        description: (
          <>
            <p>Sessions here will immediately stop reading AGENTS.md, CLAUDE.md, rules, and skills from workspace files.</p>
            <p className="rounded-lg border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">
              <strong>
                {plural(enabledSkillSchedules.length, "enabled schedule")} use{enabledSkillSchedules.length === 1 ? "s" : ""} a workspace skill:
              </strong>{" "}
              {enabledSkillSchedules.map((s) => `“${s.name}”`).join(", ")}. They will pause automatically on their next run until this is turned back on or
              their skill is removed.
            </p>
            <p>Your personal library and the workspace custom instructions above stay active.</p>
          </>
        ),
        confirmText: "Turn off workspace files",
      })
      if (!ok) return
    }
    toastResult(
      updateWorkspace(w.id, { loadWorkspaceInstructions: next }),
      next ? "Workspace instruction and skill files turned on" : "Workspace instruction and skill files turned off",
    )
  }

  return (
    <>
      <PageHeader
        title="Workspace instructions & skills"
        description={`Control shared instructions, repository AGENTS.md / SKILL.md loading, and trusted skill versions for “${w.name}”.`}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to={`/w/${w.id}/instructions`}>Open inspector</Link>
          </Button>
        }
      />
      {!admin && (
        <div className="mb-5">
          <Callout>You can view these settings. Only a Workspace Admin can change them.</Callout>
        </div>
      )}

      <Section
        title="Workspace custom instructions"
        description="Added to every interactive session and scheduled run in this workspace. Always trusted by safety checks, even when loading from workspace files is off."
      >
        <div className="rounded-xl border bg-card p-4">
          <Label htmlFor="ws-custom-instructions" className="sr-only">
            Workspace custom instructions
          </Label>
          <Textarea
            id="ws-custom-instructions"
            value={instructions}
            disabled={!admin}
            onChange={(e) => setInstructions(e.target.value)}
            rows={5}
            placeholder="e.g. Never push directly to main. Run npm test before opening a PR."
            aria-invalid={instrTooBig}
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className={cn("text-xs text-muted-foreground", instrTooBig && "text-destructive")}>
              {(instrBytes / 1024).toFixed(1)} KB of 16 KB
              {dirty ? " · unsaved changes" : ""}
            </p>
            {admin && (
              <div className="flex items-center gap-2">
                {dirty && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setInstructions(w.customInstructions)}>
                    Discard
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={!dirty || instrTooBig}
                  onClick={() => toastResult(updateWorkspace(w.id, { customInstructions: instructions }), "Workspace instructions saved")}
                >
                  <CheckIcon /> Save instructions
                </Button>
              </div>
            )}
          </div>
        </div>
      </Section>

      <Section
        title="Files inside this workspace"
        description="Automatically discover AGENTS.md, CLAUDE.md, CLAUDE.local.md, .claude/rules/, and SKILL.md / .claude/commands/ files from /workspace."
      >
        <Rows>
          <Row
            label="Load instructions and skills from workspace files"
            htmlFor="ws-load-files"
            description="Turn off when working with untrusted external repositories. Each member's personal library and the workspace instructions above still stay active."
          >
            <Switch id="ws-load-files" checked={w.loadWorkspaceInstructions} disabled={!admin} onCheckedChange={(v) => void toggleWorkspaceFiles(v)} />
          </Row>
        </Rows>
        {!w.loadWorkspaceInstructions && enabledSkillSchedules.length > 0 && (
          <div className="mt-3">
            <Callout
              tone="amber"
              title={`${plural(enabledSkillSchedules.length, "enabled schedule")} ${enabledSkillSchedules.length === 1 ? "relies" : "rely"} on a workspace skill`}
              action={
                <Button asChild size="sm" variant="outline">
                  <Link to={`/w/${w.id}/schedules`}>Open Schedules</Link>
                </Button>
              }
            >
              While workspace files are off, {enabledSkillSchedules.map((s) => `“${s.name}”`).join(", ")} will automatically pause instead of running.
            </Callout>
          </div>
        )}
      </Section>

      <Section
        title="Trusted workspace skill versions"
        description="When a Workspace Admin trusts a specific version of a workspace skill, running it with / is treated as trusted intent by safety checks. Any edit to the file resets trust automatically."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link to={`/w/${w.id}/instructions`}>Browse workspace skills</Link>
          </Button>
        }
      >
        {pins.length === 0 ? (
          <EmptyState
            icon={<ShieldCheckIcon />}
            title="No trusted workspace skills yet"
            description="Preview any workspace skill in the inspector or chat / menu and click “Trust this version” to approve it."
          />
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {pins.map((pin) => {
              const live = ctx.skills.find((s) => s.source === "workspace" && s.canonicalPath === pin.canonicalPath)
              const diag = !live ? ctx.diagnostics.find((d) => d.path === pin.canonicalPath) : undefined
              const stale = !!live && live.sha256 !== pin.contentSha256
              const label = live ? (live.userInvocable ? `/${live.handle}` : live.name) : pin.canonicalPath
              return (
                <li key={pin.canonicalPath} className="flex items-start gap-3 px-4 py-3">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <ShieldCheckIcon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm font-medium">{label}</span>
                      {!live ? (
                        <Pill tone="amber" title={diag?.detail}>
                          {diag ? "File unavailable" : "File missing"}
                        </Pill>
                      ) : stale ? (
                        <SkillTrustBadge status="pin_stale" />
                      ) : (
                        <SkillTrustBadge status="pinned" />
                      )}
                    </div>
                    <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{pin.canonicalPath}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Trusted by {userName(db, pin.pinnedBy)} {relTime(pin.created)} · {shortHash(pin.contentSha256)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {live && (
                      <Button variant="outline" size="sm" onClick={() => setPreviewSkillKey(live.key)}>
                        {stale && admin ? "Review & re-trust" : "Preview"}
                      </Button>
                    )}
                    {admin && (
                      <IconBtn
                        label={`Remove trust for ${pin.canonicalPath}`}
                        size="icon-sm"
                        onClick={() => toastResult(unpinWorkspaceSkill(w.id, pin.canonicalPath, me.id), "Trust removed")}
                      >
                        <Trash2Icon />
                      </IconBtn>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Section>

      <SkillPreviewSheet open={!!previewSkill} onOpenChange={(o) => !o && setPreviewSkillKey(null)} skill={previewSkill} workspace={w} />
    </>
  )
}

// ───────────────────────── workspace inspector (/w/:wid/instructions) ─────────────────────────

export function WorkspaceInspector({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const admin = isWorkspaceAdmin(db, me, w)
  const [query, setQuery] = React.useState("")
  const [folder, setFolder] = React.useState<string>("all")
  const [previewSkillKey, setPreviewSkillKey] = React.useState<string | null>(null)
  const [previewInstrPath, setPreviewInstrPath] = React.useState<string | null>(null)

  React.useEffect(() => {
    setQuery("")
    setFolder("all")
    setPreviewSkillKey(null)
    setPreviewInstrPath(null)
  }, [w.id])

  // Always scan workspace files so admins/members can inspect and audit files even when
  // workspace file loading is currently turned off (clearly marked as ignored in the UI).
  const ctx = React.useMemo(() => discoverWorkspaceContext(db, w, me, { includeDisabledWorkspace: true }), [db, w, me])
  const wsSkills = ctx.skills.filter((s) => s.source === "workspace")
  const personalSkills = ctx.skills.filter((s) => s.source === "personal")

  const folders = React.useMemo(() => {
    const set = new Set<string>()
    for (const s of wsSkills) set.add(s.subdir || "__root__")
    return [...set].sort((a, b) => (a === "__root__" ? -1 : b === "__root__" ? 1 : a.localeCompare(b)))
  }, [wsSkills])

  const filteredSkills = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return ctx.skills.filter((s) => {
      if (folder === "__personal__" && s.source !== "personal") return false
      if (folder === "__root__" && (s.source !== "workspace" || !!s.subdir)) return false
      if (folder !== "all" && folder !== "__personal__" && folder !== "__root__" && (s.source !== "workspace" || s.subdir !== folder)) return false
      if (!q) return true
      return `${s.name} ${s.handle} ${s.description} ${s.path ?? ""}`.toLowerCase().includes(q)
    })
  }, [ctx.skills, folder, query])

  const startInstructions = ctx.instructions.filter((i) => i.loadPhase === "start")
  const lazyInstructions = ctx.instructions.filter((i) => i.loadPhase === "lazy")
  const previewSkill = previewSkillKey ? (ctx.skills.find((s) => s.key === previewSkillKey) ?? null) : null
  const previewInstr = previewInstrPath ? (ctx.instructions.find((i) => i.canonicalPath === previewInstrPath) ?? null) : null
  const warnCount = ctx.diagnostics.filter((d) => d.severity === "warn").length

  return (
    <>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Instructions &amp; skills</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Inspect instruction files, skills, trust status, and issues in <span className="font-medium text-foreground">{w.name}</span> alongside your personal
            library.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/settings/instructions">
              <UserIcon /> Personal library
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to={`/settings/workspace/${w.id}/instructions`}>
              <SettingsIcon /> {admin ? "Workspace settings" : "Settings"}
            </Link>
          </Button>
        </div>
      </div>

      {!w.loadWorkspaceInstructions && (
        <div className="mb-5">
          <Callout
            tone="amber"
            title="Loading instructions and skills from workspace files is turned off"
            action={
              admin ? (
                <Button asChild size="sm" variant="outline">
                  <Link to={`/settings/workspace/${w.id}/instructions`}>Change setting</Link>
                </Button>
              ) : undefined
            }
          >
            Files found on disk are shown below so you can review them, but they are ignored by sessions until this setting is turned on. Your personal
            instructions, personal skills, and workspace custom instructions still apply normally.
          </Callout>
        </div>
      )}

      <Tabs defaultValue="skills">
        <TabsList className="mb-4">
          <TabsTrigger value="skills">
            Skills <span className="ml-1 rounded-full bg-muted-foreground/15 px-1.5 text-[0.6875rem] tabular-nums">{ctx.skills.length}</span>
          </TabsTrigger>
          <TabsTrigger value="instructions">
            Instructions{" "}
            <span className="ml-1 rounded-full bg-muted-foreground/15 px-1.5 text-[0.6875rem] tabular-nums">
              {ctx.instructions.length + (w.customInstructions.trim() ? 1 : 0) + (me.customInstructions.trim() ? 1 : 0)}
            </span>
          </TabsTrigger>
          <TabsTrigger value="diagnostics">
            Diagnostics
            {ctx.diagnostics.length > 0 && (
              <span
                className={cn(
                  "ml-1 rounded-full px-1.5 text-[0.6875rem] tabular-nums",
                  warnCount > 0 ? "bg-amber-500/20 text-amber-900 dark:text-amber-200" : "bg-muted-foreground/15",
                )}
              >
                {ctx.diagnostics.length}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="skills">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative min-w-52 flex-1">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search skills"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, description, or path…"
                className="pl-9"
              />
            </div>
          </div>

          <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Filter skills by location">
            {[
              { id: "all", label: `All (${ctx.skills.length})` },
              { id: "__personal__", label: `Personal (${personalSkills.length})` },
              ...folders.map((f) => ({ id: f, label: f === "__root__" ? "Workspace root" : f })),
            ].map((chip) => (
              <button
                key={chip.id}
                type="button"
                aria-pressed={folder === chip.id}
                onClick={() => setFolder(chip.id)}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  folder === chip.id
                    ? "border-foreground/40 bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {chip.id !== "all" && chip.id !== "__personal__" && <FolderIcon className="size-3" />}
                {chip.label}
              </button>
            ))}
          </div>

          {filteredSkills.length === 0 ? (
            <EmptyState
              icon={<SparklesIcon />}
              title="No skills found"
              description={
                query
                  ? `Nothing matched “${query}”.`
                  : "Add SKILL.md files under .agents/skills/ or .claude/skills/, or create personal skills in your library."
              }
            />
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {filteredSkills.map((s) => {
                const ignored = s.source === "workspace" && !w.loadWorkspaceInstructions
                const display = s.userInvocable ? `/${s.handle}` : s.name
                return (
                  <li key={s.key} className={cn("flex items-start gap-3 px-4 py-3", ignored && "opacity-75")}>
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                      {s.source === "personal" ? <UserIcon className="size-4" /> : <SparklesIcon className="size-4" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-sm font-medium">{display}</span>
                        {s.argumentHint && <span className="font-mono text-xs text-muted-foreground">{s.argumentHint}</span>}
                        {ignored && (
                          <Pill tone="amber" title="Ignored by sessions because loading from workspace files is turned off.">
                            Ignored (off)
                          </Pill>
                        )}
                        <SkillTrustBadge status={s.trustStatus} />
                        <SkillAvailabilityPills disableModelInvocation={s.disableModelInvocation} userInvocable={s.userInvocable} />
                        {s.scopeKind === "nested" && (
                          <Pill title="Inside a nested subfolder — shown automatically in / once a session touches this folder.">Subfolder skill</Pill>
                        )}
                        {s.piFlagged && <PiBadge />}
                      </div>
                      <p className="mt-0.5 text-sm text-muted-foreground">{s.description || "No description"}</p>
                      <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{s.source === "personal" ? "Personal library" : s.path}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button variant="outline" size="sm" onClick={() => setPreviewSkillKey(s.key)}>
                        <EyeIcon /> {s.trustStatus === "pin_stale" && admin ? "Review" : "Preview"}
                      </Button>
                      {s.source === "workspace" && s.path && (
                        <IconBtn label={`Open ${s.path} in Files`} size="icon-sm" asChild>
                          <Link to={workspaceFileUrl(w.id, s.path)}>
                            <FileCode2Icon />
                          </Link>
                        </IconBtn>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="instructions" className="space-y-6">
          <Section title="Custom instructions" description="Always loaded and treated as trusted by safety checks, independent of repository files.">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border bg-card p-4">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    <UserIcon className="size-4 text-muted-foreground" /> Your personal instructions
                  </span>
                  <Button asChild variant="ghost" size="xs">
                    <Link to="/settings/instructions">Edit</Link>
                  </Button>
                </div>
                {me.customInstructions.trim() ? (
                  <p className="line-clamp-4 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">{me.customInstructions}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">None set. Add preferences that follow you across every workspace.</p>
                )}
              </div>
              <div className="rounded-xl border bg-card p-4">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    <BookOpenIcon className="size-4 text-muted-foreground" /> Workspace instructions
                  </span>
                  <Button asChild variant="ghost" size="xs">
                    <Link to={`/settings/workspace/${w.id}/instructions`}>{admin ? "Edit" : "View"}</Link>
                  </Button>
                </div>
                {w.customInstructions.trim() ? (
                  <p className="line-clamp-4 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">{w.customInstructions}</p>
                ) : (
                  <p className="text-xs text-muted-foreground">None set for this workspace.</p>
                )}
              </div>
            </div>
          </Section>

          <Section
            title={w.loadWorkspaceInstructions ? "Loaded at session start" : "Start-of-session files (currently ignored)"}
            description={
              ctx.multiRepoIndex.length > 0
                ? "This workspace has multiple repositories with their own instruction files, so each repository's instructions load on demand when the agent opens it."
                : "Root or single-repository instruction files included automatically at the start of each session."
            }
          >
            {startInstructions.length === 0 ? (
              <p className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">
                {ctx.multiRepoIndex.length > 0
                  ? `${plural(ctx.multiRepoIndex.length, "repository instruction file")} found — loaded automatically when each folder is opened.`
                  : "No root instruction files found."}
              </p>
            ) : (
              <InstructionList
                items={startInstructions}
                workspace={w}
                ignored={!w.loadWorkspaceInstructions}
                onPreview={(i) => setPreviewInstrPath(i.canonicalPath)}
              />
            )}
          </Section>

          <Section
            title={w.loadWorkspaceInstructions ? "Loaded on demand by folder" : "Folder-scoped files (currently ignored)"}
            description="Subdirectory and multi-repo instruction files loaded automatically when the agent reads or edits files inside that folder."
          >
            {lazyInstructions.length === 0 ? (
              <p className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">No folder-scoped instruction files found.</p>
            ) : (
              <InstructionList
                items={lazyInstructions}
                workspace={w}
                ignored={!w.loadWorkspaceInstructions}
                onPreview={(i) => setPreviewInstrPath(i.canonicalPath)}
              />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="diagnostics">
          {ctx.diagnostics.length === 0 ? (
            <EmptyState
              icon={<CheckIcon />}
              title="No issues found"
              description="Every instruction file and skill in this workspace parsed cleanly with no overridden files or warnings."
            />
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {ctx.diagnostics.map((d) => (
                <li key={d.id} className="flex items-start gap-3 px-4 py-3">
                  <div
                    className={cn(
                      "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg",
                      d.severity === "warn" ? "bg-amber-500/15 text-amber-800 dark:text-amber-300" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {d.severity === "warn" ? <TriangleAlertIcon className="size-4" /> : <AlertCircleIcon className="size-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium">{d.title}</span>
                      <Pill tone={d.severity === "warn" ? "amber" : "neutral"}>
                        {d.kind === "shadowed"
                          ? "Overridden"
                          : d.kind === "invalid"
                            ? "Skipped"
                            : d.kind === "inactive"
                              ? "Inactive"
                              : d.kind === "suspicious"
                                ? "Suspicious content"
                                : d.kind === "oversized"
                                  ? "Too large"
                                  : "Note"}
                      </Pill>
                    </div>
                    <p className="mt-0.5 text-sm text-muted-foreground">{d.detail}</p>
                  </div>
                  <Button asChild variant="outline" size="sm" className="shrink-0">
                    <Link to={workspaceFileUrl(w.id, d.path)}>Open file</Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>

      <SkillPreviewSheet open={!!previewSkill} onOpenChange={(o) => !o && setPreviewSkillKey(null)} skill={previewSkill} workspace={w} />
      <InstructionPreviewSheet open={!!previewInstr} onOpenChange={(o) => !o && setPreviewInstrPath(null)} instruction={previewInstr} workspace={w} />
    </>
  )
}

function InstructionList({
  items,
  workspace,
  ignored,
  onPreview,
}: {
  items: DiscoveredInstruction[]
  workspace: Workspace
  ignored?: boolean
  onPreview: (i: DiscoveredInstruction) => void
}) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {items.map((ins) => (
        <li key={ins.canonicalPath} className={cn("flex items-start gap-3 px-4 py-3", ignored && "opacity-75")}>
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <FileTextIcon className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-sm font-medium">{ins.canonicalPath}</span>
              {ignored && <Pill tone="amber">Ignored (off)</Pill>}
              <Pill>{ins.kind === "primary" ? "Primary" : ins.kind === "companion" ? "Local notes" : "Rule"}</Pill>
              {ins.truncated && <Pill tone="amber">Shortened in prompt</Pill>}
              {ins.piFlagged && <PiBadge />}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {bytes(ins.bytes)} · {shortHash(ins.sha256)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="outline" size="sm" onClick={() => onPreview(ins)}>
              <EyeIcon /> Preview
            </Button>
            <IconBtn label={`Open ${ins.canonicalPath} in Files`} size="icon-sm" asChild>
              <Link to={workspaceFileUrl(workspace.id, ins.canonicalPath)}>
                <FileCode2Icon />
              </Link>
            </IconBtn>
          </div>
        </li>
      ))}
    </ul>
  )
}
