import { GlobeIcon } from "lucide-react"
import { Link, useParams } from "react-router"

import { TopBar } from "@/components/layout/app-shell"
import { Callout, Mono, Section } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { WebSandboxPanel, WebSitesList } from "@/components/web"
import { isMember, isSysAdmin, isWorkspaceAdmin } from "@/lib/perms"
import { useDb, useMe } from "@/lib/store"
import { webHostingOn } from "@/lib/web"
import { WorkspaceMissing } from "@/pages/new-session"

export function WebAppsPage() {
  const { wid } = useParams()
  const db = useDb()
  const me = useMe()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w || !isMember(db, me, w)) return <WorkspaceMissing />
  const hosting = webHostingOn(db)
  const admin = isWorkspaceAdmin(db, me, w)
  const hasSites = db.webSites.some((x) => x.workspaceId === w.id)

  return (
    <>
      <TopBar>
        <span className="truncate text-sm text-muted-foreground">{w.name}</span>
      </TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-12 sm:px-6">
          <h1 className="mb-1 text-xl font-semibold tracking-tight">Web apps</h1>
          <p className="mb-6 text-sm text-muted-foreground">Run web apps, APIs and dashboards from this workspace's files, each at its own address.</p>

          {!hosting && (
            <div className="mb-6">
              <Callout
                tone="amber"
                icon={<GlobeIcon />}
                title="Web hosting is turned off on this hortus server"
                action={
                  isSysAdmin(me) ? (
                    <Button asChild size="sm" variant="outline">
                      <Link to="/settings/admin/system#web-hosting">Turn on</Link>
                    </Button>
                  ) : undefined
                }
              >
                {hasSites
                  ? "Apps listed below aren't reachable. Workspace Admins can still turn them off or delete them."
                  : isSysAdmin(me)
                    ? "Set a domain for apps under Admin → System → Web hosting."
                    : "Ask a System Admin if you need it."}
              </Callout>
            </div>
          )}

          {(hosting || hasSites) && (
            <>
              <Section title="Apps">
                <WebSitesList w={w} />
              </Section>
              {hosting && (
                <Section>
                  <WebSandboxPanel w={w} />
                </Section>
              )}
            </>
          )}

          {hosting && (
            <Section title="Good to know">
              <ul className="list-disc space-y-1.5 rounded-xl border bg-card py-3 pr-4 pl-8 text-[0.8125rem]">
                <li>
                  Apps set to <strong>Workspace members</strong> ask visitors to sign in to hortus, then only let in members of this workspace. Apps set to{" "}
                  <strong>Anyone with the link</strong> need no sign-in.
                </li>
                <li>
                  Apps run the files in <Mono>/workspace</Mono> directly. After you or the agent change an app's code, restart the app to load the change.
                </li>
                <li>Apps keep running after sessions end, and start again by themselves if the hortus server restarts.</li>
                <li>
                  Apps can reach the public internet
                  {w.webAllowInternalEgress ? " and the internal networks this workspace is allowed to reach" : ", but not internal company networks"}. They
                  can't reach other hortus apps.
                </li>
                <li>
                  If an app writes to a database file such as SQLite, don't change that file from a session or SSH at the same time. Stop the app first, or go
                  through the app.
                </li>
                <li>
                  Anything in this workspace, including other apps and agent sessions, can read files and secrets used by an app here. Keep sensitive apps in
                  their own workspace.
                </li>
              </ul>
              {admin && (
                <p className="mt-2 text-xs text-muted-foreground">
                  More options in{" "}
                  <Link className="underline underline-offset-2" to={`/settings/workspace/${w.id}/web`}>
                    web app settings
                  </Link>
                  .
                </p>
              )}
            </Section>
          )}
        </div>
      </div>
    </>
  )
}
