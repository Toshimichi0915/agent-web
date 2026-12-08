import { ArrowRightIcon, BellIcon, BellOffIcon, CheckCheckIcon, ChevronDownIcon, InboxIcon, MailIcon, MailOpenIcon, SettingsIcon } from "lucide-react"
import * as React from "react"
import { Link, useNavigate, useSearchParams } from "react-router"

import { APPROVAL_TITLE, ApprovalCard } from "@/components/chat/approval-card"
import { EVENT_LABEL } from "@/components/editors"
import { TopBar } from "@/components/layout/app-shell"
import { EmptyState, IconBtn, ModeBadge, Pill } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { markAllNotificationsRead, markNotificationRead } from "@/lib/actions"
import { relTime } from "@/lib/format"
import { canDecide, myWorkspaces, userName } from "@/lib/perms"
import { useDb, useMe } from "@/lib/store"
import type { EventType } from "@/lib/types"
import { cn } from "@/lib/utils"

const ACTION_EVENTS: EventType[] = [
  "plan_approval_needed",
  "credential_approval_needed",
  "mcp_approval_needed",
  "rollback_approval_needed",
  "schedule_approval_needed",
  "web_site_approval_needed",
  "classifier_halted",
]
const PROBLEM_EVENTS: EventType[] = [
  "session_failed",
  "budget_or_timeout_reached",
  "quota_exceeded",
  "workspace_config_invalid",
  "resource_revoked",
  "credential_revoked",
  "schedule_skill_changed",
  "web_site_crashed",
  "web_vm_stopped",
]

export function InboxPage() {
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [filter, setFilter] = React.useState<"all" | "unread">("all")
  const [open, setOpen] = React.useState<string | null>(null)
  const mine = myWorkspaces(db, me)

  const pending = db.approvals
    .filter((a) => a.status === "pending")
    .map((a) => {
      const s = db.sessions.find((x) => x.id === a.sessionId)
      const w = s && mine.find((x) => x.id === s.workspaceId)
      return s && w ? { a, s, w, perm: canDecide(db, me, s, a) } : null
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((x, y) => Number(y.perm.approve || y.perm.reject) - Number(x.perm.approve || x.perm.reject) || y.a.created.localeCompare(x.a.created))
  const actionable = pending.filter((p) => p.perm.approve || p.perm.reject).length

  const notifications = db.notifications.filter((n) => n.userId === me.id).sort((a, b) => b.created.localeCompare(a.created))
  const unread = notifications.filter((n) => !n.read).length
  const shown = filter === "unread" ? notifications.filter((n) => !n.read) : notifications
  const tab = params.get("tab") === "notifications" ? "notifications" : "approvals"

  return (
    <>
      <TopBar />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pt-2 pb-12 sm:px-6">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold tracking-tight">Inbox</h1>
              <p className="mt-1 text-sm text-muted-foreground">Requests waiting for a decision and updates from your sessions, across all your workspaces.</p>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link to="/settings/notifications">
                <SettingsIcon /> Notification settings
              </Link>
            </Button>
          </div>
          <Tabs value={tab} onValueChange={(v) => setParams(v === "approvals" ? {} : { tab: v }, { replace: true })}>
            <TabsList className="mb-4">
              <TabsTrigger value="approvals">
                Approvals
                {pending.length > 0 && (
                  <span className="ml-1 rounded-full bg-amber-500/20 px-1.5 text-[0.6875rem] font-medium text-amber-900 tabular-nums dark:text-amber-200">
                    {pending.length}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="notifications">
                Notifications
                {unread > 0 && <span className="ml-1 rounded-full bg-brand px-1.5 text-[0.6875rem] font-medium text-white tabular-nums">{unread}</span>}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="approvals">
              {pending.length === 0 ? (
                <EmptyState
                  icon={<InboxIcon />}
                  title="Nothing needs your decision"
                  description="Plans to review, access requests and safety pauses from your workspaces will appear here."
                />
              ) : (
                <>
                  <p className="mb-3 text-[0.8125rem] text-muted-foreground" role="status">
                    {actionable} of {pending.length} pending {pending.length === 1 ? "request" : "requests"} can be decided by you.
                  </p>
                  <ul className="space-y-3">
                    {pending.map(({ a, s, w, perm }) => {
                      const isOpen = open === a.id
                      const can = perm.approve || perm.reject
                      return (
                        <li key={a.id} className="rounded-2xl border bg-card">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-medium">{APPROVAL_TITLE[a.kind]}</span>
                                <ModeBadge mode={s.mode} />
                                {!can && <Pill title={perm.why}>View only</Pill>}
                                {a.payload.taintedTriggerOnly && <Pill tone="rose">From an untrusted message</Pill>}
                              </div>
                              <p className="mt-0.5 truncate text-[0.8125rem] text-muted-foreground">
                                <Link to={`/w/${w.id}/s/${s.id}`} className="font-medium text-foreground underline-offset-2 hover:underline">
                                  {s.title}
                                </Link>{" "}
                                · {w.name} · {a.requestedBy ? `for ${userName(db, a.requestedBy)}` : "scheduled or triggered"} · {relTime(a.created)}
                              </p>
                            </div>
                            <Button variant={isOpen ? "outline" : "default"} size="sm" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : a.id)}>
                              {isOpen ? "Hide" : can ? "Review" : "View"} <ChevronDownIcon className={cn("transition-transform", isOpen && "rotate-180")} />
                            </Button>
                            <IconBtn label={`Open session “${s.title}”`} variant="ghost" onClick={() => navigate(`/w/${w.id}/s/${s.id}`)}>
                              <ArrowRightIcon />
                            </IconBtn>
                          </div>
                          {isOpen && (
                            <div className="border-t p-3">
                              <ApprovalCard approval={a} session={s} />
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </>
              )}
            </TabsContent>

            <TabsContent value="notifications">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  value={filter}
                  onValueChange={(v) => v && setFilter(v as "all" | "unread")}
                  aria-label="Filter notifications"
                >
                  <ToggleGroupItem value="all" className="px-3">
                    All
                  </ToggleGroupItem>
                  <ToggleGroupItem value="unread" className="px-3">
                    Unread{unread ? ` (${unread})` : ""}
                  </ToggleGroupItem>
                </ToggleGroup>
                <Button variant="ghost" size="sm" disabled={!unread} onClick={() => markAllNotificationsRead(me.id)}>
                  <CheckCheckIcon /> Mark all as read
                </Button>
              </div>
              {shown.length === 0 ? (
                <EmptyState
                  icon={filter === "unread" ? <BellOffIcon /> : <BellIcon />}
                  title={filter === "unread" ? "You're all caught up" : "No notifications yet"}
                  description="You'll be notified when a turn finishes, a request needs you, or something goes wrong."
                />
              ) : (
                <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
                  {shown.map((n) => {
                    const w = db.workspaces.find((x) => x.id === n.workspaceId)
                    const to =
                      n.sessionId && w
                        ? `/w/${w.id}/s/${n.sessionId}`
                        : w
                          ? n.eventType === "schedule_skill_changed"
                            ? `/w/${w.id}/schedules`
                            : `/settings/workspace/${w.id}/${n.eventType === "quota_exceeded" ? "storage" : "resources"}`
                          : "/inbox"
                    const tone = ACTION_EVENTS.includes(n.eventType) ? "amber" : PROBLEM_EVENTS.includes(n.eventType) ? "rose" : "neutral"
                    return (
                      <li key={n.id} className={cn("flex items-center gap-3 px-4 py-3", !n.read && "bg-brand/[0.04]")}>
                        <span className={cn("size-2 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-brand")} aria-hidden />
                        <Link
                          to={to}
                          onClick={() => markNotificationRead(n.id)}
                          className="min-w-0 flex-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Pill tone={tone}>{EVENT_LABEL[n.eventType]}</Pill>
                            {!n.read && <span className="sr-only">Unread</span>}
                            <span className="text-xs text-muted-foreground">
                              {w?.name ?? "hortus"} · {relTime(n.created)}
                            </span>
                          </div>
                          <p className={cn("mt-0.5 truncate text-sm", !n.read && "font-medium")}>{n.title}</p>
                        </Link>
                        <IconBtn label={n.read ? "Mark as unread" : "Mark as read"} size="icon-sm" onClick={() => markNotificationRead(n.id, !n.read)}>
                          {n.read ? <MailIcon /> : <MailOpenIcon />}
                        </IconBtn>
                      </li>
                    )
                  })}
                </ul>
              )}
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </>
  )
}
