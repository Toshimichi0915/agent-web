import { cn } from "cn"
import { BellIcon, CheckCheckIcon, ChevronRightIcon, MailIcon, MailOpenIcon, SettingsIcon } from "lucide-react"
import * as React from "react"
import { Link } from "react-router"

import { TopBar } from "@/components/layout/app-shell"
import { EmptyState, IconBtn, PageHeader, Pill, Section, type Tone } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { markAllNotificationsRead, markNotificationRead } from "@/lib/actions"
import { fullTime, plural, relTime } from "@/lib/format"
import { canDecide, isMember, myWorkspaces } from "@/lib/perms"
import { approvalSummary, approvalTitle } from "@/lib/sessions"
import { useDb, useMe } from "@/lib/store"
import type { Db, EventType, Notification, User } from "@/lib/types"
import { EVENT_LABELS as EVENT_LABEL } from "@/lib/wording"

const NEEDS_YOU: EventType[] = [
  "plan_approval_needed",
  "credential_approval_needed",
  "mcp_approval_needed",
  "rollback_approval_needed",
  "schedule_approval_needed",
  "web_site_approval_needed",
  "service_approval_needed",
  "classifier_halted",
  "relay_plan_warning",
]
const PROBLEMS: EventType[] = [
  "session_failed",
  "budget_or_timeout_reached",
  "quota_exceeded",
  "workspace_config_invalid",
  "resource_revoked",
  "credential_revoked",
  "web_site_crashed",
  "web_vm_stopped",
  "service_crashed",
  "service_vm_stopped",
  "service_update_failed",
  "schedule_check_failed",
  "schedule_check_error",
  "relay_quota_exceeded",
  "relay_site_blocked",
  "relay_cert_error",
  "relay_disconnected",
  "relay_auth_failed",
]
const WEB_EVENTS: EventType[] = ["web_site_crashed", "web_vm_stopped", "relay_quota_exceeded", "relay_site_blocked", "relay_cert_error"]
const RELAY_ADMIN_EVENTS: EventType[] = [
  "relay_quota_exceeded",
  "relay_site_blocked",
  "relay_plan_warning",
  "relay_disconnected",
  "relay_auth_failed",
  "relay_cert_error",
]
const toneOf = (event: EventType): Tone => (NEEDS_YOU.includes(event) ? "amber" : PROBLEMS.includes(event) ? "rose" : "neutral")
const loggedSchedule = (url: string) => new URL(url, location.origin).searchParams.get("log")

function consoleUrl(n: Notification, db: Db, me: User): string {
  if (n.consoleUrl) return n.consoleUrl
  const w = n.workspaceId
  if (!w) return RELAY_ADMIN_EVENTS.includes(n.eventType) ? "/settings/admin/relay" : "/inbox"
  if (n.sessionId) return `/w/${w}/s/${n.sessionId}`
  if (n.eventType.startsWith("schedule_")) return `/w/${w}/schedules`
  if (n.eventType.startsWith("web_") || WEB_EVENTS.includes(n.eventType)) {
    const ws = db.workspaces.find((x) => x.id === w)
    return ws && isMember(db, me, ws) ? `/w/${w}/apps` : `/settings/workspace/${w}/web`
  }
  if (n.eventType.startsWith("service_")) return `/w/${w}/services`
  if (n.eventType === "quota_exceeded") return `/settings/workspace/${w}/storage`
  return `/settings/workspace/${w}/resources`
}

function Approvals() {
  const db = useDb()
  const me = useMe()
  const mine = myWorkspaces(db, me)
  const pending = db.approvals.flatMap((a) => {
    const session = db.sessions.find((s) => s.id === a.sessionId)
    const workspace = session && mine.find((w) => w.id === session.workspaceId)
    if (a.status !== "pending" || !session || !workspace) return []
    const can = canDecide(db, me, session, a)
    return [{ a, session, workspace, canDecide: can.approve || can.reject }]
  })
  if (!pending.length) return null
  pending.sort((x, y) => Number(y.canDecide) - Number(x.canDecide) || x.a.created.localeCompare(y.a.created))
  return (
    <Section title="Waiting for a decision" description="Requests from the agent in your workspaces. Open the session to read the request and decide.">
      <ul className="divide-y rounded-xl border bg-card">
        {pending.map(({ a, session, workspace, canDecide }) => {
          const summary = approvalSummary(a, db)
          return (
            <li key={a.id}>
              <Link
                to={`/w/${workspace.id}/s/${session.id}`}
                className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Pill tone={a.kind === "classifier_override" ? "rose" : "amber"}>{approvalTitle(a)}</Pill>
                    {!canDecide && <Pill>Someone else decides</Pill>}
                    <span className="text-xs text-muted-foreground" title={fullTime(a.created)}>
                      {workspace.name} · {relTime(a.created)}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-sm font-medium">{session.title}</span>
                  {summary && <span className="block truncate text-xs text-muted-foreground">{summary}</span>}
                </span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

function Notifications() {
  const db = useDb()
  const me = useMe()
  const mine = db.notifications.filter((n) => n.userId === me.id).sort((a, b) => b.created.localeCompare(a.created))
  const [readOnOpen] = React.useState(() => new Set(mine.filter((n) => n.read).map((n) => n.id)))
  const unreadFirst = [...mine].sort((a, b) => Number(readOnOpen.has(a.id)) - Number(readOnOpen.has(b.id)))
  const unread = mine.filter((n) => !n.read).length

  return (
    <Section
      title="Notifications"
      description={unread ? `${plural(unread, "unread notification")}. Unread ones are listed first.` : "You're all caught up."}
      actions={
        <Button
          variant="ghost"
          size="sm"
          aria-disabled={!unread || undefined}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          onClick={() => unread && markAllNotificationsRead(me.id)}
        >
          <CheckCheckIcon /> Mark all as read
        </Button>
      }
    >
      {unreadFirst.length === 0 ? (
        <EmptyState
          icon={<BellIcon />}
          title="No notifications yet"
          description="You'll be told here when a turn finishes, a request needs you, or something goes wrong."
        />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {unreadFirst.map((n) => {
            const workspace = db.workspaces.find((w) => w.id === n.workspaceId && w.name !== n.title)
            const to = consoleUrl(n, db, me)
            const news = n.eventType === "schedule_check_failed" && db.schedules.find((s) => s.id === loggedSchedule(to))?.checkKind === "datasource"
            return (
              <li key={n.id} className="flex items-center gap-3 px-4 py-3">
                <span className={cn("size-2 shrink-0 rounded-full", !n.read && "bg-brand")} aria-hidden />
                <Link
                  to={to}
                  onClick={() => !n.read && markNotificationRead(n.id)}
                  className="min-w-0 flex-1 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Pill tone={news ? "sky" : toneOf(n.eventType)}>{EVENT_LABEL[n.eventType]}</Pill>
                    {!n.read && <span className="sr-only">Unread</span>}
                    <span className="text-xs text-muted-foreground" title={fullTime(n.created)}>
                      {workspace ? `${workspace.name} · ` : ""}
                      {relTime(n.created)}
                    </span>
                  </span>
                  <span className={cn("mt-0.5 block truncate text-sm", !n.read && "font-medium")}>{n.title}</span>
                </Link>
                <IconBtn
                  label={n.read ? `Mark “${n.title}” as unread` : `Mark “${n.title}” as read`}
                  size="icon-sm"
                  onClick={() => markNotificationRead(n.id, !n.read)}
                >
                  {n.read ? <MailIcon /> : <MailOpenIcon />}
                </IconBtn>
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

export function InboxPage() {
  return (
    <>
      <TopBar border>
        <span className="text-sm font-medium">Inbox</span>
      </TopBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-8">
          <PageHeader
            title="Inbox"
            description="Updates from your sessions and workspaces. Add a channel in the notification settings to also get them outside the Console."
            actions={
              <Button asChild variant="outline" size="sm">
                <Link to="/settings/notifications">
                  <SettingsIcon /> Notification settings
                </Link>
              </Button>
            }
          />
          <Approvals />
          <Notifications />
        </div>
      </div>
    </>
  )
}
