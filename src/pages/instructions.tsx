import { useParams } from "react-router"

import { TopBar } from "@/components/layout/app-shell"
import { WorkspaceInspector } from "@/components/skills"
import { isMember } from "@/lib/perms"
import { useDb, useMe } from "@/lib/store"
import { WorkspaceMissing } from "@/pages/new-session"

export function InstructionsPage() {
  const { wid } = useParams()
  const db = useDb()
  const me = useMe()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w || !isMember(db, me, w)) return <WorkspaceMissing />
  return (
    <>
      <TopBar>
        <span className="truncate text-sm text-muted-foreground">{w.name}</span>
      </TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-4xl px-4 pt-2 pb-12 sm:px-6">
          <WorkspaceInspector w={w} />
        </div>
      </div>
    </>
  )
}
