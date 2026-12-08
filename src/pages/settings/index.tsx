import { FolderKanbanIcon, TriangleAlertIcon } from "lucide-react"
import * as React from "react"
import { Link, Navigate, useNavigate, useParams } from "react-router"

import { TopBar } from "@/components/layout/app-shell"
import { EmptyState } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { isMember, isSysAdmin, myWorkspaces } from "@/lib/perms"
import { useDb, useMe } from "@/lib/store"
import { lastWorkspaceId } from "@/lib/ui"
import { cn } from "@/lib/utils"
import { AccountSection } from "./account"
import { AdminSection } from "./admin"
import { ACCOUNT, ADMIN, MINE, WORKSPACE, type NavItem } from "./nav"
import { WorkspaceSection } from "./workspace"

export function SettingsPage({ group }: { group: "account" | "workspace" | "admin" }) {
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const { section = "", wid } = useParams()
  const sys = isSysAdmin(me)
  const mine = myWorkspaces(db, me)
  const urlWs = db.workspaces.find((w) => w.id === wid)
  const navWs =
    (group === "workspace" && urlWs && (isMember(db, me, urlWs) || sys) ? urlWs : undefined) ?? mine.find((w) => w.id === lastWorkspaceId()) ?? mine[0]
  const wsOptions = navWs && !mine.some((w) => w.id === navWs.id) ? [...mine, navWs] : mine
  const wsItems = WORKSPACE.filter((i) => i.id !== "shared" || navWs?.ownerKind === "group")

  const groups: { key: string; label: string; base: string; items: NavItem[] }[] = [
    { key: "account", label: "Account", base: "/settings", items: ACCOUNT },
    { key: "mine", label: "My resources", base: "/settings", items: MINE },
    ...(navWs ? [{ key: "workspace", label: "Workspace", base: `/settings/workspace/${navWs.id}`, items: wsItems }] : []),
    ...(sys ? [{ key: "admin", label: "Admin", base: "/settings/admin", items: ADMIN }] : []),
  ]
  const activeGroup = group === "account" ? (MINE.some((i) => i.id === section) ? "mine" : "account") : group
  const current = groups.find((g) => g.key === activeGroup)?.items.find((i) => i.id === section)
  const mainRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 })
  }, [group, section, wid])

  if (group === "admin" && !sys) return <Navigate to="/settings/profile" replace />

  let body: React.ReactNode
  if (group === "workspace") {
    if (!urlWs || !(isMember(db, me, urlWs) || sys))
      body = <EmptyState icon={<FolderKanbanIcon />} title="Workspace not available" description="It may have been deleted, or you are not a member of it." />
    else if (!current) return <Navigate to={`/settings/workspace/${urlWs.id}/general`} replace />
    else body = <WorkspaceSection workspace={urlWs} section={section} />
  } else if (!current) {
    return <Navigate to={group === "admin" ? "/settings/admin/overview" : "/settings/profile"} replace />
  } else body = group === "admin" ? <AdminSection section={section} /> : <AccountSection section={section} />

  const wsSelect = navWs && (
    <Select
      value={navWs.id}
      onValueChange={(v) => navigate(`/settings/workspace/${v}/${group === "workspace" && wsItems.some((i) => i.id === section) ? section : "general"}`)}
    >
      <SelectTrigger size="sm" className="mb-1 w-full" aria-label="Workspace to configure">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {wsOptions.map((w) => (
          <SelectItem key={w.id} value={w.id}>
            {w.name}
            {w.configInvalid ? " ⚠" : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  return (
    <>
      <TopBar border>
        <h1 className="text-sm font-medium">Settings</h1>
        {current && <span className="truncate text-sm text-muted-foreground md:hidden">/ {current.label}</span>}
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Settings" className="hidden w-60 shrink-0 overflow-y-auto border-r px-3 py-4 md:block">
          {groups.map((g) => (
            <div key={g.key} className="mb-5">
              <h2 className="mb-1.5 px-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{g.label}</h2>
              {g.key === "workspace" && <div className="px-0.5">{wsSelect}</div>}
              <ul className="space-y-0.5">
                {g.items.map((i) => {
                  const active = g.key === activeGroup && i.id === section
                  return (
                    <li key={i.id}>
                      <Link
                        to={`${g.base}/${i.id}`}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex h-8 items-center gap-2 rounded-md px-2 text-[0.8125rem] outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                          active ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                          i.id === "danger" && "text-destructive/80 hover:text-destructive",
                        )}
                      >
                        <i.icon className="size-4 shrink-0" />
                        <span className="truncate">{i.label}</span>
                        {g.key === "workspace" && i.id === "resources" && navWs?.configInvalid && (
                          <TriangleAlertIcon className="ml-auto size-3.5 text-amber-600" aria-label="Needs setup" />
                        )}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div ref={mainRef} className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-8">
            <div className="mb-5 space-y-2 md:hidden">
              <Select
                value={`${activeGroup}:${section}`}
                onValueChange={(v) => {
                  const [gk, id] = v.split(":")
                  const g = groups.find((x) => x.key === gk)
                  if (g) navigate(`${g.base}/${id}`)
                }}
              >
                <SelectTrigger className="w-full" aria-label="Settings section">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {groups.map((g) => (
                    <SelectGroup key={g.key}>
                      <SelectLabel>{g.key === "workspace" && navWs ? `Workspace · ${navWs.name}` : g.label}</SelectLabel>
                      {g.items.map((i) => (
                        <SelectItem key={i.id} value={`${g.key}:${i.id}`}>
                          {i.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
              {group === "workspace" && wsSelect}
            </div>
            {body}
            {group === "workspace" && urlWs && isMember(db, me, urlWs) && (
              <div className="mt-2 border-t pt-4">
                <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
                  <Link to={`/w/${urlWs.id}`}>← Back to {urlWs.name}</Link>
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
