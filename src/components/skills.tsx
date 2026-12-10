import { cn } from "cn"
import {
  BookOpenIcon,
  BotIcon,
  CheckIcon,
  ChevronRightIcon,
  EyeIcon,
  FileCode2Icon,
  FileTextIcon,
  FolderIcon,
  InfoIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  Trash2Icon,
  TriangleAlertIcon,
  UploadIcon,
  UserIcon,
} from "lucide-react"
import * as React from "react"
import { Link, useSearchParams } from "react-router"

import { Markdown } from "@/components/chat/markdown"
import { FolderPicker } from "@/components/chat/pickers"
import { DialogForm, FieldBlock, FormDialog, useEdit } from "@/components/editors"
import { Callout, CopyButton, EmptyState, IconBtn, Mono, PageHeader, Pill, Row, RowMenu, Rows, Section, toastResult } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { useBusy } from "@/hooks/use-busy"
import { deleteUserSkill, saveUserCustomInstructions, saveUserSkill, updateWorkspace } from "@/lib/actions"
import { bytes, plural, relTime } from "@/lib/format"
import { isWorkspaceAdmin } from "@/lib/perms"
import {
  cwdLabel,
  discoverWorkspaceContext,
  importSkillMarkdown,
  MAX_CUSTOM_INSTRUCTIONS_BYTES,
  MAX_SKILL_BODY_BYTES,
  personalSkillEntry,
  SKILL_NAME_RE,
  skillLocation,
  utf8Bytes,
  validateCwd,
  workspaceFileUrl,
  workspaceFolders,
  type ContextDiagnostic,
  type DiscoveredInstruction,
  type DiscoveredSkill,
} from "@/lib/skills"
import { confirm, useDb, useMe } from "@/lib/store"
import { agentToolsText, discoverAgents, toolLabels, type AgentDef } from "@/lib/subagents"
import { toast } from "@/lib/toast"
import type { UserSkill, Workspace } from "@/lib/types"

export function SkillAvailabilityPills({ disableModelInvocation, userInvocable }: { disableModelInvocation: boolean; userInvocable: boolean }) {
  if (disableModelInvocation && !userInvocable) {
    return (
      <Pill tone="amber" title="You can't run it with /, and the agent won't use it on its own.">
        Turned off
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
  const [tab, setTab] = React.useState<"preview" | "raw">("preview")

  React.useEffect(() => {
    if (open) setTab("preview")
  }, [open, skill?.key])

  const displayName = skill ? (skill.userInvocable ? `/${skill.handle}` : skill.name) : ""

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
                <Pill tone={skill.source === "personal" ? "sky" : "neutral"} icon={skill.source === "personal" ? <UserIcon /> : <SparklesIcon />} noTooltip>
                  {skill.source === "personal" ? "Personal" : "Workspace"}
                </Pill>
                <SkillAvailabilityPills disableModelInvocation={skill.disableModelInvocation} userInvocable={skill.userInvocable} />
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
                {skill.userInvocable && (
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-muted-foreground">Run it with</dt>
                    <dd className="font-mono">
                      /{skill.handle}
                      {skill.argumentHint ? ` ${skill.argumentHint}` : ""}
                    </dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Size</dt>
                  <dd className="tabular-nums">{bytes(skill.bytes)}</dd>
                </div>
              </dl>

              {skill.hasCollision && (
                <Callout title="Another skill has the same name">
                  Type <Mono>/{skill.prefixedHandle}</Mono> to run this one. Typing <Mono>/{skill.name}</Mono> on its own asks you to choose.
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
                <Pill noTooltip>{loadPhaseLabel(instruction)}</Pill>
                <span>{bytes(instruction.bytes)}</span>
              </SheetDescription>
            </SheetHeader>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {instruction.sameAs && <Callout>This file is identical to {instruction.sameAs}, so the agent reads it only once.</Callout>}
              <div className="flex items-center justify-end">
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
                  This file is longer than the size limit, so the agent gets a shortened copy and can read the full file if it needs to.
                </p>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

function UserSkillForm({ skill, startImport, onDone }: { skill: UserSkill | null; startImport: boolean; onDone: () => void }) {
  const me = useMe()
  const [name, setName] = React.useState(skill?.name ?? "")
  const [description, setDescription] = React.useState(skill?.description ?? "")
  const [argumentHint, setArgumentHint] = React.useState(skill?.argumentHint ?? "")
  const [bodyMd, setBodyMd] = React.useState(skill?.bodyMd ?? "")
  const [allowAuto, setAllowAuto] = React.useState(!skill?.disableModelInvocation)
  const [showInSlash, setShowInSlash] = React.useState(skill?.userInvocable ?? true)
  const [showImport, setShowImport] = React.useState(!skill && startImport)
  const [importText, setImportText] = React.useState("")
  const [importNotes, setImportNotes] = React.useState<string[]>([])
  const [importError, setImportError] = React.useState<string | null>(null)
  const fileRef = React.useRef<HTMLInputElement>(null)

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
    toast.success("SKILL.md imported into the form")
  }

  const bodySize = utf8Bytes(bodyMd)
  const bodyTooBig = bodySize > MAX_SKILL_BODY_BYTES
  const nameErr =
    name.trim() && !SKILL_NAME_RE.test(name.trim().toLowerCase()) ? "Use 1–64 lowercase letters, digits, dots, - or _, starting with a letter or digit." : null
  const clean = name.trim().toLowerCase()
  const label = showInSlash ? `/${clean}` : clean

  return (
    <DialogForm
      title={skill ? `Edit ${skill.userInvocable ? `/${skill.name}` : skill.name}` : "New personal skill"}
      description="Reusable instructions you can run with / or let the agent load by itself, in every workspace you belong to."
      submitLabel={skill ? "Save changes" : "Create skill"}
      canSubmit={!!name.trim() && !!bodyMd.trim() && !nameErr && !bodyTooBig}
      save={() =>
        saveUserSkill(me.id, {
          id: skill?.id ?? null,
          name,
          description,
          argumentHint,
          bodyMd,
          disableModelInvocation: !allowAuto,
          userInvocable: showInSlash,
        })
      }
      onSaved={() => {
        toast.success(skill ? `${label} updated` : `${label} created`)
        onDone()
      }}
      onCancel={onDone}
    >
      {showImport ? (
        <div className="space-y-2.5 rounded-lg border bg-muted/40 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">Import a SKILL.md file</p>
              <p className="text-xs text-muted-foreground">
                Paste its Markdown, with or without the --- settings header, or choose a file. The fields below are filled in.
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
            aria-label="SKILL.md contents"
            aria-invalid={!!importError}
            aria-describedby={importError ? "usk-import-error" : undefined}
            value={importText}
            onChange={(e) => (setImportText(e.target.value), setImportError(null))}
            rows={5}
            className="bg-background font-mono text-xs"
            placeholder={'---\nname: review-pr\ndescription: Check a PR for edge cases\nargument-hint: "[branch]"\n---\n\nInspect the diff on $ARGUMENTS...'}
          />
          {importError && (
            <p id="usk-import-error" role="alert" className="text-xs text-destructive">
              {importError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => (setShowImport(false), setImportError(null))}>
              Cancel import
            </Button>
            <Button type="button" size="sm" disabled={!importText.trim()} onClick={() => applyImport(importText)}>
              Fill in the form
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="outline" size="sm" onClick={() => setShowImport(true)}>
          <UploadIcon /> Import SKILL.md
        </Button>
      )}

      {importNotes.length > 0 && (
        <Callout title="Import notes">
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
          hint={showInSlash ? "Typed after / in chat, e.g. /tdd or /security-audit." : "Shown to the agent when it loads this skill."}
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
                onChange={(e) => setName(e.target.value.toLowerCase())}
                placeholder="security-audit"
                className="font-mono text-[0.8125rem]"
                autoComplete="off"
                spellCheck={false}
                required
              />
            </InputGroup>
          ) : (
            <Input
              id="usk-name"
              value={name}
              onChange={(e) => setName(e.target.value.toLowerCase())}
              placeholder="commit-style"
              className="font-mono text-[0.8125rem]"
              autoComplete="off"
              spellCheck={false}
              required
            />
          )}
        </FieldBlock>
        <FieldBlock label="Argument hint (optional)" htmlFor="usk-hint" hint="Shown next to the name in the / menu.">
          <Input
            id="usk-hint"
            value={argumentHint}
            onChange={(e) => setArgumentHint(e.target.value)}
            placeholder="[file or branch]"
            className="font-mono text-[0.8125rem]"
          />
        </FieldBlock>
      </div>

      <FieldBlock label="Description" htmlFor="usk-desc" hint="Helps you and the agent decide when to use this skill.">
        <Input
          id="usk-desc"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Audit changes for injection, auth bypass and leaked secrets"
        />
      </FieldBlock>

      <FieldBlock
        label="Instructions"
        htmlFor="usk-body"
        hint={
          <>
            {(bodySize / 1024).toFixed(1)} KB of 32 KB. You can use <Mono>$ARGUMENTS</Mono> and <Mono>$1</Mono>–<Mono>$9</Mono> for what's typed after the name.
          </>
        }
        error={bodyTooBig ? "Skill instructions must be 32 KB or smaller." : null}
      >
        <Textarea
          id="usk-body"
          value={bodyMd}
          onChange={(e) => setBodyMd(e.target.value)}
          rows={8}
          className="font-mono text-[0.8125rem]"
          placeholder="Step-by-step Markdown instructions for the agent…"
          required
        />
      </FieldBlock>

      <Rows>
        <Row label="Let the agent use it by itself" htmlFor="usk-auto" description="When off, it only runs when you type /name.">
          <Switch id="usk-auto" checked={allowAuto} onCheckedChange={setAllowAuto} />
        </Row>
        <Row label="Show in the / menu" htmlFor="usk-slash" description="When off, only the agent can load it.">
          <Switch id="usk-slash" checked={showInSlash} onCheckedChange={setShowInSlash} />
        </Row>
      </Rows>

      {!allowAuto && !showInSlash && <Callout tone="amber">With both turned off, neither you nor the agent can use this skill.</Callout>}
    </DialogForm>
  )
}

function PersonalSkillRow({ skill: s, onPreview, onEdit }: { skill: UserSkill; onPreview: () => void; onEdit: () => void }) {
  const me = useMe()
  const [, run] = useBusy()
  const display = s.userInvocable ? `/${s.name}` : s.name
  const remove = () =>
    run(async () => {
      if (
        await confirm({
          title: `Delete personal skill “${display}”?`,
          description: "Sessions keep what already ran, but the skill is no longer available from the next message on.",
          confirmText: "Delete skill",
          destructive: true,
        })
      )
        toastResult(deleteUserSkill(s.id, me.id), `${display} deleted`)
    })
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4">
        <SparklesIcon />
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
      <Button variant="outline" size="sm" onClick={onPreview}>
        <EyeIcon /> Preview
      </Button>
      <RowMenu label={`Actions for ${display}`}>
        <DropdownMenuItem onSelect={onEdit}>
          <PencilIcon /> Edit
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => void remove()}>
          <Trash2Icon /> Delete
        </DropdownMenuItem>
      </RowMenu>
    </li>
  )
}

export function PersonalLibrarySection() {
  const db = useDb()
  const me = useMe()
  const [instructions, setInstructions] = React.useState(me.customInstructions)
  const [query, setQuery] = React.useState("")
  const edit = useEdit<UserSkill>()
  const [startImport, setStartImport] = React.useState(false)
  const create = (importing: boolean) => (setStartImport(importing), edit.open())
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

  return (
    <>
      <PageHeader
        title="Instructions & skills"
        description="Your own preferences, and reusable skills you run by typing /name. They follow you into every workspace you use."
      />

      <Section title="Personal instructions" description="Added to every session while you're the one driving it. Safety checks treat them as your own words.">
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
        description="Run them with / in any chat, or let the agent load them by itself when they fit the task."
        actions={
          <>
            <Button variant="outline" disabled={mySkills.length >= maxSkills} onClick={() => create(true)}>
              <UploadIcon /> Import SKILL.md
            </Button>
            <Button variant="outline" disabled={mySkills.length >= maxSkills} onClick={() => create(false)}>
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
            description="Write reusable workflows such as /tdd or /security-audit, or import an existing SKILL.md file."
          />
        ) : filtered.length === 0 ? (
          <EmptyState icon={<SearchIcon />} title="No matching skills" description={`Nothing matched “${query}”.`} />
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {filtered.map((s) => (
              <PersonalSkillRow key={s.id} skill={s} onPreview={() => setPreviewSkill(personalSkillEntry(s))} onEdit={() => edit.open(s)} />
            ))}
          </ul>
        )}
      </Section>

      <Callout>
        Only you can see your personal instructions and skills. When you run a personal skill in a group workspace, the other members can see that message and
        its result in the session.
      </Callout>

      <FormDialog {...edit.dialog} className="sm:max-w-2xl">
        <UserSkillForm skill={edit.item} startImport={startImport} onDone={edit.close} />
      </FormDialog>
      <SkillPreviewSheet open={!!previewSkill} onOpenChange={(o) => !o && setPreviewSkill(null)} skill={previewSkill} workspace={null} />
    </>
  )
}

export function WorkspaceInstructionsSettings({ w, admin }: { w: Workspace; admin: boolean }) {
  const [instructions, setInstructions] = React.useState(w.customInstructions)

  React.useEffect(() => {
    setInstructions(w.customInstructions)
  }, [w.id, w.customInstructions])

  const dirty = instructions !== w.customInstructions
  const instrBytes = utf8Bytes(instructions)
  const instrTooBig = instrBytes > MAX_CUSTOM_INSTRUCTIONS_BYTES

  return (
    <>
      <PageHeader
        title="Instructions & skills"
        description="Instructions every session in this workspace follows, in addition to the AGENTS.md files and skills in its files."
        actions={
          <Button asChild variant="outline">
            <Link to={`/w/${w.id}/instructions`}>Browse instructions & skills</Link>
          </Button>
        }
      />
      {!admin && (
        <div className="mb-5">
          <Callout>You can view these settings. Only a Workspace Admin can change them.</Callout>
        </div>
      )}

      <Section
        title="Workspace instructions"
        description="Added to every session and scheduled run in this workspace. Safety checks treat them as a person's words."
      >
        <div className="rounded-xl border bg-card p-4">
          <Label htmlFor="ws-custom-instructions" className="sr-only">
            Workspace instructions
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

      <Section title="Files the agent reads" description="These come from the workspace's files, so anyone who can change the files can change them.">
        <ul className="space-y-2.5 rounded-xl border bg-card p-4 text-sm">
          <li className="flex gap-2.5">
            <FileTextIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              <Mono>AGENTS.md</Mono> files hold project instructions. The ones on the way to the session's working folder are read when it starts; others are
              read the first time the agent opens a file in their folder.
            </span>
          </li>
          <li className="flex gap-2.5">
            <SparklesIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              Skills are folders with a <Mono>SKILL.md</Mono> file in <Mono>.agents/skills/</Mono> or <Mono>.claude/skills/</Mono>, in /workspace and in the
              session&apos;s working folder (or, when working in /workspace, in each top-level folder). Run one by typing <Mono>/name</Mono> at the start of a
              message.
            </span>
          </li>
          <li className="flex gap-2.5">
            <BotIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              Subagent files in <Mono>.agents/agents/</Mono>, <Mono>.claude/agents/</Mono> or <Mono>.codex/agents/</Mono>, in the same folders as skills,
              describe helpers the agent can hand tasks to. They can only use fewer tools than the session allows, never more.
            </span>
          </li>
          <li className="flex gap-2.5">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>To stop the agent following a file, edit, rename or delete it in Files.</span>
          </li>
        </ul>
      </Section>
    </>
  )
}

function loadPhaseLabel(i: DiscoveredInstruction) {
  if (i.sameAs) return "Identical copy, read once"
  return i.loadPhase === "start" ? "Read when a session starts" : "Read when the agent opens this folder"
}

const DIAGNOSTIC_LABEL: Record<ContextDiagnostic["kind"], string> = { skipped: "Skipped", too_large: "Too large", shadowed: "Not used" }

export function WorkspaceInspector({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const admin = isWorkspaceAdmin(db, me, w)
  const [query, setQuery] = React.useState("")
  const [location, setLocation] = React.useState<string>("all")
  // The folder being previewed lives in the URL (?cwd=api), so the folder picker can link straight to it.
  const [params, setParams] = useSearchParams()
  const requested = validateCwd(w, params.get("cwd") ?? "")
  const cwd = requested.ok ? requested.value : ""
  const setCwd = (next: string) => setParams(next ? { cwd: next } : {}, { replace: true })
  const [previewSkillKey, setPreviewSkillKey] = React.useState<string | null>(null)
  const [previewInstrPath, setPreviewInstrPath] = React.useState<string | null>(null)

  React.useEffect(() => {
    setQuery("")
    setLocation("all")
    setPreviewSkillKey(null)
    setPreviewInstrPath(null)
  }, [w.id])

  const ctx = React.useMemo(() => discoverWorkspaceContext(db, w, me, { cwd }), [db, w, me, cwd])
  const agents = React.useMemo(() => discoverAgents(db, w, { cwd }), [db, w, cwd])
  const diagnostics = [...ctx.diagnostics, ...agents.diagnostics]
  const hasFolders = React.useMemo(() => workspaceFolders(w).length > 0, [w])

  const locations = React.useMemo(() => {
    const set = new Set(ctx.skills.map((s) => skillLocation(s)))
    set.delete("Personal")
    return [...set].sort()
  }, [ctx.skills])

  // A location chip from another working folder may no longer exist; then show everything.
  const shownLocation = location === "all" || ctx.skills.some((s) => skillLocation(s) === location) ? location : "all"
  const filteredSkills = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    return ctx.skills.filter((s) => {
      if (shownLocation !== "all" && skillLocation(s) !== shownLocation) return false
      if (!q) return true
      return `${s.name} ${s.handle} ${s.description} ${s.path ?? ""}`.toLowerCase().includes(q)
    })
  }, [ctx.skills, shownLocation, query])

  const startInstructions = ctx.instructions.filter((i) => i.loadPhase === "start")
  // With several different top-level AGENTS.md files, the agent starts with a list of them.
  const listedInstructions = ctx.instructions.filter((i) => ctx.multiRepoIndex.includes(i.path))
  const lazyInstructions = ctx.instructions.filter((i) => i.loadPhase === "lazy" && !ctx.multiRepoIndex.includes(i.path))
  const previewSkill = previewSkillKey ? (ctx.skills.find((s) => s.key === previewSkillKey) ?? null) : null
  const previewInstr = previewInstrPath ? (ctx.instructions.find((i) => i.canonicalPath === previewInstrPath) ?? null) : null
  const personalCount = ctx.skills.filter((s) => s.source === "personal").length

  return (
    <>
      <PageHeader
        title="Instructions & skills"
        description="What the agent follows in this workspace: your personal instructions and skills, the workspace's instructions, and the AGENTS.md files, skills and subagent files in its files."
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/settings/instructions">
                <UserIcon /> Personal
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to={`/settings/workspace/${w.id}/instructions`}>
                <SettingsIcon /> Settings
              </Link>
            </Button>
          </>
        }
      />

      {hasFolders && (
        <div className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm">
          <span className="text-muted-foreground">Show what a session gets when it works in</span>
          <FolderPicker workspace={w} value={cwd} onChange={setCwd} />
          {!requested.ok && (
            <span className="w-full text-xs text-amber-800 dark:text-amber-300" role="status">
              {requested.error} Showing /workspace instead.
            </span>
          )}
        </div>
      )}
      {!hasFolders && !requested.ok && (
        <p className="mb-5 text-xs text-amber-800 dark:text-amber-300" role="status">
          {requested.error} Showing /workspace instead.
        </p>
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
          <TabsTrigger value="agents">
            Agents{" "}
            <span className="ml-1 rounded-full bg-muted-foreground/15 px-1.5 text-[0.6875rem] tabular-nums">
              {agents.builtins.length + agents.custom.length}
            </span>
          </TabsTrigger>
          <TabsTrigger value="diagnostics">
            Problems
            {diagnostics.length > 0 && (
              // Amber only for files that couldn't be used; a skill overridden on purpose is just a note.
              <span
                className={cn(
                  "ml-1 rounded-full px-1.5 text-[0.6875rem] tabular-nums",
                  diagnostics.some((d) => d.kind !== "shadowed") ? "bg-amber-500/20 text-amber-900 dark:text-amber-200" : "bg-muted-foreground/15",
                )}
              >
                {diagnostics.length}
              </span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="skills">
          <div className="relative mb-3">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search skills"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, description or path…"
              className="pl-9"
            />
          </div>

          <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Show skills from">
            {[
              { id: "all", label: `All (${ctx.skills.length})` },
              { id: "Personal", label: `Personal (${personalCount})` },
              ...locations.map((l) => ({ id: l, label: l })),
            ].map((chip) => (
              <button
                key={chip.id}
                type="button"
                aria-pressed={shownLocation === chip.id}
                onClick={() => setLocation(chip.id)}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  shownLocation === chip.id
                    ? "border-foreground/40 bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {chip.id !== "all" && chip.id !== "Personal" && <FolderIcon className="size-3" />}
                <span className={cn(chip.id.startsWith("/") && "font-mono")}>{chip.label}</span>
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
              {filteredSkills.map((s) => (
                <li key={s.key} className="flex items-start gap-3 px-4 py-3">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    {s.source === "personal" ? <UserIcon className="size-4" /> : <SparklesIcon className="size-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm font-medium">{s.userInvocable ? `/${s.handle}` : s.name}</span>
                      {s.argumentHint && <span className="font-mono text-xs text-muted-foreground">{s.argumentHint}</span>}
                      <SkillAvailabilityPills disableModelInvocation={s.disableModelInvocation} userInvocable={s.userInvocable} />
                      {s.hasCollision && (
                        <Pill title={`Another skill is also called ${s.name}, so this one is run with /${s.prefixedHandle}.`}>Same name as another skill</Pill>
                      )}
                    </div>
                    <p className="mt-0.5 text-sm text-muted-foreground">{s.description || "No description"}</p>
                    <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{s.source === "personal" ? "Personal library" : s.path}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button variant="outline" size="sm" onClick={() => setPreviewSkillKey(s.key)}>
                      <EyeIcon /> Preview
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
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="instructions" className="space-y-6">
          <Section title="Custom instructions" description="Always added, whatever the working folder. Safety checks treat them as a person's words.">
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
            title={startInstructions.length === 0 && listedInstructions.length > 0 ? "Listed when a session starts" : "Read when a session starts"}
            description={
              ctx.cwd
                ? `AGENTS.md files from /workspace down to ${cwdLabel(ctx.cwd)}, outermost first.`
                : ctx.multiRepoIndex.length > 0
                  ? "The top-level folders have different AGENTS.md files. Instead of reading them all, the agent starts with this list and reads each one the first time it opens a file in that folder."
                  : "The AGENTS.md file in /workspace. When there's none and every top-level folder has the same AGENTS.md (for example git worktrees of one repository), that one is read instead."
            }
          >
            {startInstructions.length === 0 && listedInstructions.length > 0 ? (
              <InstructionList items={listedInstructions} workspace={w} onPreview={(i) => setPreviewInstrPath(i.canonicalPath)} />
            ) : startInstructions.length === 0 ? (
              <p className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">No AGENTS.md file here.</p>
            ) : (
              <InstructionList items={startInstructions} workspace={w} onPreview={(i) => setPreviewInstrPath(i.canonicalPath)} />
            )}
          </Section>

          <Section
            title="Read when the agent opens a folder"
            description="The first time the agent reads or edits a file inside one of these folders, that folder's AGENTS.md is added to the conversation."
          >
            {lazyInstructions.length === 0 ? (
              <p className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">No other AGENTS.md files.</p>
            ) : (
              <InstructionList items={lazyInstructions} workspace={w} onPreview={(i) => setPreviewInstrPath(i.canonicalPath)} />
            )}
          </Section>
        </TabsContent>

        <TabsContent value="agents" className="space-y-6">
          {!db.config.subagents.enabled ? (
            <EmptyState
              icon={<BotIcon />}
              title="Subagents are turned off"
              description="A System Admin has turned off subagents on this hortus server, so the agent works on its own."
            />
          ) : (
            <>
              <Section
                title="Built in"
                description="The agent can hand tasks to subagents that work at the same time as it, each with its own short conversation. These two are always available."
              >
                <AgentList items={agents.builtins} workspace={w} />
              </Section>
              <Section
                title="From workspace files"
                description="Agent files in .agents/agents/, .claude/agents/ or .codex/agents/, found in the same folders as skills. They can only use fewer tools than the session allows, never more."
              >
                {agents.custom.length === 0 ? (
                  <p className="rounded-xl border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">
                    No agent files found. Add a Markdown file such as .claude/agents/reviewer.md with a name, a description and instructions.
                  </p>
                ) : (
                  <AgentList items={agents.custom} workspace={w} />
                )}
              </Section>
            </>
          )}
        </TabsContent>

        <TabsContent value="diagnostics">
          {diagnostics.length === 0 ? (
            <EmptyState
              icon={<CheckIcon />}
              title="No problems found"
              description="Every AGENTS.md, skill and agent file here could be read, and no skill hides another."
            />
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {diagnostics.map((d) => (
                <li key={d.id} className="flex items-start gap-3 px-4 py-3">
                  <div
                    className={cn(
                      "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg",
                      d.kind === "shadowed" ? "bg-muted text-muted-foreground" : "bg-amber-500/15 text-amber-800 dark:text-amber-300",
                    )}
                  >
                    <TriangleAlertIcon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium">{d.title}</span>
                      <Pill tone={d.kind === "shadowed" ? "neutral" : "amber"} noTooltip>
                        {DIAGNOSTIC_LABEL[d.kind]}
                      </Pill>
                    </div>
                    <p className="mt-0.5 font-mono text-xs break-all text-muted-foreground">{d.path}</p>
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

function AgentList({ items, workspace }: { items: AgentDef[]; workspace: Workspace }) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {items.map((a) => (
        <li key={a.key} className="flex items-start gap-3 px-4 py-3">
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <BotIcon className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={cn("text-sm font-medium", a.source === "workspace" && "font-mono")}>{a.source === "builtin" ? a.label : a.handle}</span>
              {a.readOnly && (
                <Pill tone="emerald" title="Can't edit files or run commands">
                  Read-only
                </Pill>
              )}
              <Pill
                title={a.modelTier === "fast" ? "Uses the quicker “Fast subagents” model of the workspace's model preset" : "Uses the same model as the agent"}
              >
                {a.modelTier === "fast" ? "Fast model" : "Agent's model"}
              </Pill>
              {a.maxTurns && <Pill>Up to {plural(a.maxTurns, "step")}</Pill>}
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">{a.description || "No description"}</p>
            <p className="mt-0.5 text-xs text-muted-foreground" title={a.tools?.length ? `Tool names: ${a.tools.join(", ")}` : undefined}>
              Can use: {agentToolsText(a)}
              {a.disallowedTools.length > 0 && ` · never: ${toolLabels(a.disallowedTools)}`}
            </p>
            {a.path && <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">{a.path}</p>}
            {a.notes.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                {a.notes.map((n) => (
                  <li key={n} className="flex items-start gap-1">
                    <InfoIcon className="mt-0.5 size-3 shrink-0" aria-hidden /> {n}
                  </li>
                ))}
              </ul>
            )}
            {a.body && (
              <Collapsible className="group/ag mt-1.5">
                <CollapsibleTrigger className="flex items-center gap-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
                  <ChevronRightIcon className="size-3 transition-transform group-data-[state=open]/ag:rotate-90" aria-hidden /> Instructions
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="mt-1.5 max-h-64 overflow-y-auto rounded-lg border bg-background px-3 py-2">
                    <Markdown className="!text-xs" headingBase={4}>
                      {a.body}
                    </Markdown>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            )}
          </div>
          {a.path && (
            <IconBtn label={`Open ${a.path} in Files`} size="icon-sm" asChild>
              <Link to={workspaceFileUrl(workspace.id, a.path)}>
                <FileCode2Icon />
              </Link>
            </IconBtn>
          )}
        </li>
      ))}
    </ul>
  )
}

function InstructionList({
  items,
  workspace,
  onPreview,
}: {
  items: DiscoveredInstruction[]
  workspace: Workspace
  onPreview: (i: DiscoveredInstruction) => void
}) {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {items.map((ins) => (
        <li key={ins.canonicalPath} className="flex items-start gap-3 px-4 py-3">
          <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <FileTextIcon className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-sm font-medium break-all">{ins.canonicalPath}</span>
              {ins.sameAs && <Pill title={`Identical to ${ins.sameAs}, so the agent reads it only once.`}>Same as {ins.sameAs}</Pill>}
              {ins.truncated && (
                <Pill tone="amber" title="Longer than the size limit, so the agent gets a shortened copy.">
                  Shortened
                </Pill>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{bytes(ins.bytes)}</p>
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
