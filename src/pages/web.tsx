import { GlobeIcon } from "lucide-react"
import { Link, useParams } from "react-router"

import { TopBar } from "@/components/layout/app-shell"
import { Callout, Mono, PageHeader, Section } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { WebSandboxPanel, WebSitesList } from "@/components/web"
import { isMember, isSysAdmin, isWorkspaceAdmin } from "@/lib/perms"
import { relayCustomDomainsCapable, relayEnabled, relayL7EdgeActive } from "@/lib/relay"
import { useDb, useMe } from "@/lib/store"
import type { Workspace } from "@/lib/types"
import { hostingOn, sitesOf } from "@/lib/web"
import { WorkspaceUnavailable } from "@/pages/workspace"

export function HostingOffNote({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const hasApps = sitesOf(db, w.id).length > 0
  return (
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
      {hasApps ? "The apps below aren't reachable. Workspace Admins can still turn them off or delete them. " : ""}
      {isSysAdmin(me) ? "To turn it on, set a domain for apps under Admin → System → Web hosting." : "Ask a System Admin if you need it."}
    </Callout>
  )
}

function GoodToKnow({ w }: { w: Workspace }) {
  const db = useDb()
  const onRelay = relayEnabled(db)
  const l7Edge = relayL7EdgeActive(db)
  const customDomainsCapable = relayCustomDomainsCapable(db)
  return (
    <ul className="list-disc space-y-1.5 rounded-xl border bg-card py-3 pr-4 pl-8 text-[0.8125rem]">
      <li>
        Apps open to <strong>Workspace members</strong> ask visitors to sign in to hortus, then only let in members of this workspace
        {onRelay ? ", over an end-to-end encrypted connection whose keys stay on your server" : ""}. Apps open to <strong>Anyone with the link</strong> need no
        sign-in.
      </li>
      {l7Edge && (
        <li>
          Public apps are delivered through the Relay edge with automatic HTTPS, compression, and configurable caching. Restarting an app or its web sandbox
          clears its edge cache automatically, or any member can clear it from the app's menu.
        </li>
      )}
      {customDomainsCapable && (
        <li>
          Workspace Admins can attach a custom domain to any public app. While a custom domain is active, the default address asks search engines not to index
          it so your custom domain stays the primary result.
        </li>
      )}
      <li>
        Apps run the files in <Mono>/workspace</Mono> directly. After you or the agent change an app's code, restart the app to load the change.
      </li>
      <li>Apps keep running after sessions end, and start again by themselves when the hortus server restarts.</li>
      <li>
        Apps can reach the public internet
        {w.webAllowInternalEgress ? " and the internal networks this workspace is allowed to reach" : ", but not internal company networks"}. They can't reach
        other hortus apps.
      </li>
      <li>
        If an app writes to a database file such as SQLite, don't change that file from a session or over SSH at the same time. Stop the app first, or go
        through the app.
      </li>
      <li>
        Anything in this workspace, including other apps and agent sessions, can read the files and secrets an app uses. Keep sensitive apps in their own
        workspace.
      </li>
    </ul>
  )
}

export function WebAppsPage() {
  const { wid } = useParams()
  const db = useDb()
  const me = useMe()
  const w = db.workspaces.find((x) => x.id === wid)
  if (!w || !isMember(db, me, w)) return <WorkspaceUnavailable workspace={w} />
  const hosting = hostingOn(db)
  return (
    <>
      <TopBar border>
        <span className="truncate text-sm font-medium">Web apps</span>
      </TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-8">
          <PageHeader title="Web apps" description={`Run web apps, APIs and dashboards from the files of ${w.name}, each at its own address.`} />
          {!hosting && (
            <div className="mb-6">
              <HostingOffNote w={w} />
            </div>
          )}
          <Section title="Apps">
            <WebSitesList w={w} />
          </Section>
          {hosting && (
            <>
              <Section>
                <WebSandboxPanel w={w} />
              </Section>
              <Section title="Good to know">
                <GoodToKnow w={w} />
                {isWorkspaceAdmin(db, me, w) && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Whether apps may reach internal networks is set in{" "}
                    <Link className="underline underline-offset-2" to={`/settings/workspace/${w.id}/web`}>
                      web app settings
                    </Link>
                    .
                  </p>
                )}
              </Section>
            </>
          )}
        </div>
      </div>
    </>
  )
}
