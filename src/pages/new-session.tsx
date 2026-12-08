import { BugIcon, CalendarClockIcon, CpuIcon, FileSearchIcon, FolderXIcon, MessagesSquareIcon, RocketIcon, SparklesIcon } from "lucide-react"
import * as React from "react"
import { Link, useNavigate, useParams } from "react-router"
import { toast } from "sonner"

import { Composer, ComposerNote, type ComposerHandle } from "@/components/chat/composer"
import { EntrySelect, ResourcePicker, type Entry } from "@/components/chat/pickers"
import { TopBar } from "@/components/layout/app-shell"
import { Callout, EmptyState } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { workspaceModelPreset } from "@/lib/actions"
import { LLM_ROLE_LABELS, LLM_ROLES, modelDisplayName } from "@/lib/llm"
import { isMember, isWorkspaceAdmin } from "@/lib/perms"
import { blockedReason, createSession } from "@/lib/sim"
import { discoverWorkspaceContext } from "@/lib/skills"
import { useDb, useMe } from "@/lib/store"
import type { ID, SkillInvocationInput } from "@/lib/types"

const SUGGESTIONS: { icon: typeof BugIcon; label: string; prompt: string; entry?: Entry }[] = [
  { icon: FileSearchIcon, label: "Explain how this code works", prompt: "Explain how the sync worker retries failed events" },
  { icon: BugIcon, label: "Fix a bug", prompt: "Fix the retry backoff so it is capped at 30 seconds and add a test" },
  { icon: MessagesSquareIcon, label: "Use team context", prompt: "Summarize what was decided in Slack about the sync incident last week" },
  { icon: CalendarClockIcon, label: "Schedule a recurring task", prompt: "Every weekday morning, check for outdated dependencies and summarize them" },
  { icon: RocketIcon, label: "Run a quick command", prompt: "Run the test suite and tell me what fails", entry: "direct_execution" },
]

function greeting(name: string) {
  const h = new Date().getHours()
  return `${h < 5 ? "Working late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"}, ${name}`
}

export function WorkspaceMissing() {
  return (
    <>
      <TopBar />
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md">
          <EmptyState
            icon={<FolderXIcon />}
            title="Workspace not available"
            description="It may have been deleted, or you are not a member of it."
            action={
              <Button asChild>
                <Link to="/">Go to my workspaces</Link>
              </Button>
            }
          />
        </div>
      </div>
    </>
  )
}

export function NewSessionPage() {
  const { wid } = useParams()
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const w = db.workspaces.find((x) => x.id === wid)
  const composer = React.useRef<ComposerHandle>(null)
  const [entry, setEntry] = React.useState<Entry>("plan")
  const [creds, setCreds] = React.useState<ID[]>([])
  const [mcp, setMcp] = React.useState<ID[]>([])

  React.useEffect(() => {
    setEntry("plan")
    setCreds([])
    setMcp([])
  }, [wid, me.id])

  const firstSkill = React.useMemo(() => {
    if (!w) return null
    const ctx = discoverWorkspaceContext(db, w, me)
    return ctx.skills.find((s) => s.userInvocable && s.scopeKind !== "nested") ?? null
  }, [db, w, me])

  const suggestions = React.useMemo(
    () =>
      firstSkill
        ? [
            ...SUGGESTIONS,
            {
              icon: SparklesIcon,
              label: `Run /${firstSkill.handle}`,
              prompt: `/${firstSkill.handle} `,
            },
          ]
        : SUGGESTIONS,
    [firstSkill],
  )

  if (!w || !isMember(db, me, w)) return <WorkspaceMissing />
  const blocked = blockedReason(db, w)
  const admin = isWorkspaceAdmin(db, me, w)
  const preset = workspaceModelPreset(db, w)

  const submit = (text: string, attachmentIds: ID[], skillInvocations: SkillInvocationInput[]) => {
    const r = createSession({
      workspaceId: w.id,
      entry,
      text,
      attachmentIds,
      skillInvocations,
      credentialIds: entry === "direct_execution" ? creds : [],
      mcpServerIds: entry === "direct_execution" ? mcp : [],
    })
    if (!r.ok) {
      toast.error(r.error)
      return false
    }
    navigate(`/w/${w.id}/s/${r.value}`)
    return true
  }

  return (
    <>
      <TopBar>
        <span className="truncate text-sm text-muted-foreground">{w.name}</span>
      </TopBar>
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pb-10">
        <div className="flex w-full max-w-3xl flex-1 flex-col justify-center py-8">
          <h1 className="mb-7 text-center text-[1.75rem] leading-tight font-medium tracking-tight sm:text-[2rem]">{greeting(me.username)}</h1>
          {blocked && (
            <div className="mb-3">
              <Callout
                tone="amber"
                title="Sessions can't start right now"
                action={
                  w.configInvalid && admin ? (
                    <Button asChild size="sm" variant="outline">
                      <Link to={`/settings/workspace/${w.id}/resources`}>Resolve</Link>
                    </Button>
                  ) : undefined
                }
              >
                {blocked}
                {w.configInvalid && w.configInvalidReason && <span className="mt-1 block">{w.configInvalidReason}</span>}
              </Callout>
            </div>
          )}
          <Composer
            ref={composer}
            workspace={w}
            autoFocus
            disabled={!!blocked}
            placeholder={entry === "plan" ? "What should we work on? Type / for skills…" : "What should the agent do right now? Type / for skills…"}
            planModeHint={entry === "plan"}
            onSwitchToExecute={() => {
              setEntry("direct_execution")
              toast.message("Switched start mode to Execution")
            }}
            switchToExecuteLabel="Switch to Execution"
            onSubmit={submit}
            toolbar={
              <>
                <EntrySelect value={entry} onChange={setEntry} disabled={!!blocked} />
                {entry === "direct_execution" && (
                  <ResourcePicker workspace={w} credentialIds={creds} mcpServerIds={mcp} onChange={(c, m) => (setCreds(c), setMcp(m))} disabled={!!blocked} />
                )}
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 max-w-48 gap-1.5 rounded-full px-2.5 font-normal text-muted-foreground hover:text-foreground"
                      aria-label={`${modelDisplayName(preset.models.agent.model)}, AI models: ${preset.name} preset`}
                    >
                      <CpuIcon />
                      <span className="truncate text-xs">{modelDisplayName(preset.models.agent.model)}</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-72 p-0">
                    <div className="border-b px-3 py-2.5">
                      <p className="text-sm font-medium">{preset.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {w.modelPresetId ? "Model preset chosen for this workspace" : "This workspace uses the default model preset"}
                      </p>
                    </div>
                    <dl className="space-y-1.5 px-3 py-2.5 text-xs">
                      {LLM_ROLES.map((role) => (
                        <div key={role} className="flex justify-between gap-3">
                          <dt className="text-muted-foreground">{LLM_ROLE_LABELS[role]}</dt>
                          <dd className="truncate font-medium" title={preset.models[role].model}>
                            {modelDisplayName(preset.models[role].model)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <div className="border-t px-3 py-2">
                      <Link
                        to={`/settings/workspace/${w.id}/models`}
                        target="_blank"
                        rel="noopener"
                        className="text-xs font-medium underline-offset-2 hover:underline"
                      >
                        {admin ? "Change in workspace settings" : "View workspace AI model settings"} <span aria-hidden>↗</span>
                        <span className="sr-only"> (opens in a new tab)</span>
                      </Link>
                    </div>
                  </PopoverContent>
                </Popover>
              </>
            }
          />
          <ComposerNote>
            {entry === "plan"
              ? "Plan mode is read-only: the agent researches and proposes a plan, and nothing changes until you approve it."
              : "The agent starts working right away and can change files and use the internet. Team data sources are not available in this mode."}
          </ComposerNote>
          <ul className="mt-6 flex flex-wrap justify-center gap-2" aria-label="Suggestions">
            {suggestions.map((s) => (
              <li key={s.label}>
                <Button
                  variant="outline"
                  className="h-9 rounded-full px-3.5 font-normal text-muted-foreground hover:text-foreground"
                  disabled={!!blocked}
                  onClick={() => {
                    if (s.entry) setEntry(s.entry)
                    composer.current?.setText(s.prompt)
                  }}
                >
                  <s.icon /> {s.label}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  )
}
