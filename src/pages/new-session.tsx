import { Link, useNavigate, useParams } from "react-router"

import { Composer, ComposerNote } from "@/components/chat/composer"
import { EntrySelect, FolderPicker, ModelsChip, ResourcePicker, type Entry } from "@/components/chat/pickers"
import { TopBar } from "@/components/layout/app-shell"
import { BlockedNotice, envClashes } from "@/components/sessions"
import { NeedsSetup } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { isMember, isSysAdmin, isWorkspaceAdmin, usableConnectors, usableCredentials } from "@/lib/perms"
import { startBlocked, type Block } from "@/lib/sessions"
import { createSession } from "@/lib/sim"
import { effectiveCwd, workspaceFolders } from "@/lib/skills"
import { diskUsedMb } from "@/lib/ssh"
import { setDraft, useDb, useDraft, useMe } from "@/lib/store"
import { toast } from "@/lib/toast"
import type { Db, ID, Workspace } from "@/lib/types"
import { WorkspaceUnavailable } from "@/pages/workspace"

const BLANK: { entry: Entry; credentialIds: ID[]; mcpServerIds: ID[]; cwd?: string } = { entry: "plan", credentialIds: [], mcpServerIds: [], cwd: "" }

function blockOf(db: Db, w: Workspace): Block | null {
  const block = startBlocked(db, w)
  if (block || diskUsedMb(w) < w.quotaMb) return block
  return {
    kind: "workspace_limit",
    text: "This workspace is over its disk quota. Free up space before starting a session.",
    fix: { to: `/w/${w.id}/files`, label: "Open Files" },
  }
}

export function NewSessionPage() {
  return <NewSession key={useParams().wid} />
}

function NewSession() {
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const { wid } = useParams()
  const w = db.workspaces.find((x) => x.id === wid)
  const [setup, setSetup] = useDraft(`${wid}:setup`, BLANK)
  if (!w || !isMember(db, me, w)) return <WorkspaceUnavailable workspace={w} />

  const entry = setup.entry
  const credentialIds = setup.credentialIds.filter((id) => usableCredentials(db, w).some((c) => c.id === id))
  const mcpServerIds = setup.mcpServerIds.filter((id) => usableConnectors(db, w).some((m) => m.id === id))
  const cwd = effectiveCwd(w, setup.cwd ?? "").cwd
  const hasFolders = workspaceFolders(w).length > 0

  const blocked = blockOf(db, w)
  const direct = entry === "direct_execution"
  const clash = direct && envClashes(db.credentials.filter((c) => credentialIds.includes(c.id))).length > 0
  return (
    <>
      <TopBar>
        <span className="truncate text-sm text-muted-foreground">{w.name}</span>
      </TopBar>
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pb-10">
        <div className="my-auto w-full max-w-2xl py-6">
          <h1 className="mb-6 text-center text-2xl font-semibold tracking-tight sm:text-3xl">What should hortus work on?</h1>
          {w.configInvalid ? (
            <NeedsSetup
              workspace={w}
              action={
                isWorkspaceAdmin(db, me, w) ? (
                  <Button asChild size="sm" variant="outline">
                    <Link to={`/settings/workspace/${w.id}/resources`}>Review</Link>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <BlockedNotice block={blocked} title="New sessions can't start right now" className="mb-4" />
          )}
          <Composer
            workspace={w}
            draftKey={w.id}
            autoFocus
            disabled={!!blocked}
            describedBy="entry-note"
            cwd={cwd}
            planModeHint={!direct}
            placeholder={
              direct ? "Describe the task. The agent starts working right away…" : "Describe the task. The agent will research it and propose a plan…"
            }
            toolbar={
              <>
                <EntrySelect value={entry} onChange={(entry) => setSetup({ ...setup, entry })} disabled={!!blocked} />
                {(hasFolders || cwd) && (
                  <FolderPicker workspace={w} value={cwd} onChange={(cwd) => setSetup({ ...setup, cwd })} disabled={!!blocked} showDetailsLink />
                )}
                {direct && (
                  <ResourcePicker
                    workspace={w}
                    credentialIds={credentialIds}
                    mcpServerIds={mcpServerIds}
                    onChange={(credentialIds, mcpServerIds) => setSetup({ ...setup, credentialIds, mcpServerIds })}
                    disabled={!!blocked}
                  />
                )}
                <ModelsChip workspace={w} canChange={isWorkspaceAdmin(db, me, w) || isSysAdmin(me)} />
              </>
            }
            onSubmit={(text, attachmentIds) => {
              if (clash) {
                toast.error("Two of the selected credentials set the same variable. Untick one of them.")
                return false
              }
              const r = createSession({
                workspaceId: w.id,
                entry,
                text,
                attachmentIds,
                cwd,
                credentialIds: direct ? credentialIds : [],
                mcpServerIds: direct ? mcpServerIds : [],
              })
              if (!r.ok) toast.error(r.error)
              else {
                setDraft(`${wid}:setup`)
                navigate(`/w/${w.id}/s/${r.value}`)
              }
              return r.ok
            }}
          />
          <ComposerNote id="entry-note">
            {direct
              ? "Start working: the agent can change files and use the internet right away, with only the access you pick here. It can't read your team's data sources in this mode."
              : "Plan first: the agent only reads and researches, then asks you to approve a plan before it changes anything."}
          </ComposerNote>
        </div>
      </div>
    </>
  )
}
