import * as React from "react"
import { Link, useNavigate, useParams } from "react-router"
import { toast } from "sonner"
import { BugIcon, CalendarClockIcon, FileSearchIcon, FolderXIcon, MessagesSquareIcon, RocketIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Composer, ComposerNote, type ComposerHandle } from "@/components/chat/composer"
import { EntrySelect, ResourcePicker, type Entry } from "@/components/chat/pickers"
import { TopBar } from "@/components/layout/app-shell"
import { Callout, EmptyState } from "@/components/shared"
import { isMember, isWorkspaceAdmin } from "@/lib/perms"
import { blockedReason, createSession } from "@/lib/sim"
import { useDb, useMe } from "@/lib/store"
import type { ID } from "@/lib/types"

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
  }, [wid])

  if (!w || !isMember(db, me, w)) return <WorkspaceMissing />
  const blocked = blockedReason(db, w)
  const admin = isWorkspaceAdmin(db, me, w)

  const submit = (text: string, attachmentIds: ID[]) => {
    const r = createSession({ workspaceId: w.id, entry, text, attachmentIds, credentialIds: entry === "direct_execution" ? creds : [], mcpServerIds: entry === "direct_execution" ? mcp : [] })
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
            placeholder={entry === "plan" ? "What should we work on?" : "What should the agent do right now?"}
            onSubmit={submit}
            toolbar={
              <>
                <EntrySelect value={entry} onChange={setEntry} disabled={!!blocked} />
                {entry === "direct_execution" && <ResourcePicker workspace={w} credentialIds={creds} mcpServerIds={mcp} onChange={(c, m) => (setCreds(c), setMcp(m))} disabled={!!blocked} />}
              </>
            }
          />
          <ComposerNote>
            {entry === "plan"
              ? "Plan mode is read-only: the agent researches and proposes a plan, and nothing changes until you approve it."
              : "The agent starts working right away and can change files and use the internet. Team data sources are not available in this mode."}
          </ComposerNote>
          <ul className="mt-6 flex flex-wrap justify-center gap-2" aria-label="Suggestions">
            {SUGGESTIONS.map((s) => (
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
