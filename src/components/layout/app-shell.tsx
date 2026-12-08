import {
  BanIcon,
  CalendarClockIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  CircleCheckIcon,
  CirclePauseIcon,
  FolderIcon,
  GlobeIcon,
  InboxIcon,
  KeyboardIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  ReplyIcon,
  RotateCcwIcon,
  SearchIcon,
  SettingsIcon,
  ShieldIcon,
  SparklesIcon,
  SquarePenIcon,
  SquareTerminalIcon,
  SunIcon,
  TriangleAlertIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react"
import * as React from "react"
import { Link, Outlet, useLocation, useMatch, useNavigate } from "react-router"
import { toast } from "sonner"

import { DemoTag, STATUS_LABEL, StatusIcon, toastResult } from "@/components/shared"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandShortcut } from "@/components/ui/command"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Kbd, KbdGroup } from "@/components/ui/kbd"
import { Label } from "@/components/ui/label"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar"
import { createWorkspace, logout, switchUser } from "@/lib/actions"
import { dayBucket, initials } from "@/lib/format"
import { isSysAdmin, isTerminal, isWorkspaceAdmin, myWorkspaces, ownerLabel } from "@/lib/perms"
import { abortSession, closeSession, followUpInPlan, renameSession } from "@/lib/sim"
import { confirm, resetDb, useDb, useMe } from "@/lib/store"
import { useTheme } from "@/lib/theme"
import type { Session, Workspace } from "@/lib/types"
import { lastWorkspaceId, MOD, openNewWorkspace, openPalette, openShortcuts, rememberWorkspace, useUi } from "@/lib/ui"
import { cn } from "@/lib/utils"
import { webHostingOn } from "@/lib/web"
import { ACCOUNT, ADMIN, MINE, WORKSPACE } from "@/pages/settings/nav"

export function useCurrentWorkspace(): Workspace | undefined {
  const db = useDb()
  const me = useMe()
  const a = useMatch("/w/:wid/*")
  const b = useMatch("/settings/workspace/:wid/*")
  const wid = a?.params.wid ?? b?.params.wid
  const mine = myWorkspaces(db, me)
  const fromUrl = db.workspaces.find((w) => w.id === wid)
  React.useEffect(() => {
    if (fromUrl && mine.some((w) => w.id === fromUrl.id)) rememberWorkspace(fromUrl.id)
  }, [fromUrl, mine])
  // System Admins may open the settings of any workspace, but never its sessions or files.
  if (fromUrl && (mine.some((w) => w.id === fromUrl.id) || (!!b && isSysAdmin(me)))) return fromUrl
  return mine.find((w) => w.id === lastWorkspaceId()) ?? mine[0]
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg bg-brand text-white", className)} aria-hidden>
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 21V11m0 0c0-4 2.500-6.500 7-7 .300 4.600-2.300 7-7 7Zm0 3c0-3-2-5-6-5.500-.200 3.800 1.800 5.500 6 5.500Z" />
      </svg>
    </span>
  )
}

/** Shared top bar: sidebar toggle on the left, page title, page actions on the right. */
export function TopBar({ children, actions, border }: { children?: React.ReactNode; actions?: React.ReactNode; border?: boolean }) {
  return (
    <header className={cn("flex h-12 shrink-0 items-center gap-2 px-3", border && "border-b")}>
      <SidebarTrigger aria-label="Toggle sidebar" />
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </header>
  )
}

function WorkspaceSwitcher({ current }: { current: Workspace | undefined }) {
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const { isMobile } = useSidebar()
  const mine = myWorkspaces(db, me)
  const personal = mine.filter((w) => w.ownerKind === "user")
  const group = mine.filter((w) => w.ownerKind === "group")
  const item = (w: Workspace) => (
    <DropdownMenuItem key={w.id} onSelect={() => navigate(`/w/${w.id}`)} className="gap-2">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-background text-muted-foreground">
        {w.ownerKind === "group" ? <UsersIcon className="size-3.5" /> : <UserIcon className="size-3.5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{w.name}</span>
      </span>
      {w.configInvalid && <TriangleAlertIcon className="size-3.5 text-amber-600" aria-label="Needs setup" />}
      {w.id === current?.id && <CheckIcon className="size-4" aria-label="Current workspace" />}
    </DropdownMenuItem>
  )
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" tooltip={current ? `Workspace: ${current.name}` : "Choose workspace"} className="data-[state=open]:bg-sidebar-accent">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background text-muted-foreground">
                {current?.ownerKind === "group" ? <UsersIcon className="size-4" /> : <UserIcon className="size-4" />}
              </span>
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-sm font-medium">{current?.name ?? "No workspace"}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {current ? (current.ownerKind === "group" ? `Group · ${ownerLabel(db, current)}` : "Personal workspace") : "Create one to begin"}
                </span>
              </span>
              <ChevronsUpDownIcon className="ml-auto text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side={isMobile ? "bottom" : "right"} sideOffset={4} className="w-72">
            {group.length > 0 && (
              <DropdownMenuGroup>
                <DropdownMenuLabel className="text-xs text-muted-foreground">Group workspaces</DropdownMenuLabel>
                {group.map(item)}
              </DropdownMenuGroup>
            )}
            {personal.length > 0 && (
              <DropdownMenuGroup>
                <DropdownMenuLabel className="text-xs text-muted-foreground">Personal workspaces</DropdownMenuLabel>
                {personal.map(item)}
              </DropdownMenuGroup>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => openNewWorkspace()}>
              <PlusIcon /> New personal workspace
            </DropdownMenuItem>
            {current && (
              <DropdownMenuItem onSelect={() => navigate(`/settings/workspace/${current.id}/general`)}>
                <SettingsIcon /> Workspace settings
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

function SessionRow({ s, active, onRename }: { s: Session; active: boolean; onRename: (s: Session) => void }) {
  const navigate = useNavigate()
  const { setOpenMobile } = useSidebar()
  const terminal = isTerminal(s)
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={active} className="pr-8">
        <Link to={`/w/${s.workspaceId}/s/${s.id}`} onClick={() => setOpenMobile(false)} aria-current={active ? "page" : undefined}>
          <StatusIcon status={s.status} />
          <span className="truncate">{s.title}</span>
          <span className="sr-only">— {STATUS_LABEL[s.status]}</span>
        </Link>
      </SidebarMenuButton>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <SidebarMenuAction showOnHover aria-label={`Options for ${s.title}`}>
            <MoreHorizontalIcon />
          </SidebarMenuAction>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="right" align="start" className="w-48">
          <DropdownMenuItem onSelect={() => onRename(s)}>
            <PencilIcon /> Rename
          </DropdownMenuItem>
          {s.isScheduled && terminal && (
            <DropdownMenuItem
              onSelect={() => {
                const r = followUpInPlan(s.id)
                if (toastResult(r)) navigate(`/w/${s.workspaceId}/s/${r.value}`)
              }}
            >
              <ReplyIcon /> Follow up in Plan
            </DropdownMenuItem>
          )}
          {!s.isScheduled && s.status === "waiting" && (
            <DropdownMenuItem onSelect={() => toastResult(closeSession(s.id), "Session closed")}>
              <CircleCheckIcon /> Close session
            </DropdownMenuItem>
          )}
          {!terminal && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={async () => {
                  if (
                    await confirm({
                      title: "Abort this session?",
                      description: "The agent stops immediately and the session cannot be resumed. Files already written to the workspace are kept.",
                      confirmText: "Abort session",
                      destructive: true,
                    })
                  ) {
                    abortSession(s.id)
                    toast.success("Session aborted")
                  }
                }}
              >
                <BanIcon /> Abort session
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  )
}

function UserMenu() {
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const { theme, setTheme } = useTheme()
  const { isMobile } = useSidebar()
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" tooltip={`Account: ${me.username}`} className="data-[state=open]:bg-sidebar-accent">
              <Avatar className="size-8 rounded-lg">
                <AvatarFallback className="rounded-lg bg-brand/15 text-xs font-medium text-foreground">{initials(me.username)}</AvatarFallback>
              </Avatar>
              <span className="grid min-w-0 flex-1 text-left leading-tight">
                <span className="truncate text-sm font-medium">{me.username}</span>
                <span className="truncate text-xs text-muted-foreground">{isSysAdmin(me) ? "System Admin" : "Member"}</span>
              </span>
              <ChevronsUpDownIcon className="ml-auto text-muted-foreground" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side={isMobile ? "top" : "right"} sideOffset={4} className="w-64">
            <DropdownMenuItem onSelect={() => navigate("/settings/instructions")}>
              <SparklesIcon /> Personal instructions &amp; skills
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate("/settings/profile")}>
              <SettingsIcon /> Settings
            </DropdownMenuItem>
            {isSysAdmin(me) && (
              <DropdownMenuItem onSelect={() => navigate("/settings/admin/overview")}>
                <ShieldIcon /> Admin panel
              </DropdownMenuItem>
            )}
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>{theme === "dark" ? <MoonIcon /> : theme === "light" ? <SunIcon /> : <MonitorIcon />} Theme</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
                  <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem onSelect={() => openShortcuts()}>
              <KeyboardIcon /> Keyboard shortcuts
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="flex items-center gap-2 text-xs text-muted-foreground">
              Demo tools <DemoTag />
            </DropdownMenuLabel>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <UsersIcon /> View as another user
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-60">
                <DropdownMenuRadioGroup
                  value={me.id}
                  onValueChange={(id) => {
                    switchUser(id)
                    navigate("/")
                    toast.message(`Now viewing as ${db.users.find((u) => u.id === id)?.username}`)
                  }}
                >
                  {db.users
                    .filter((u) => !u.disabled)
                    .map((u) => (
                      <DropdownMenuRadioItem key={u.id} value={u.id}>
                        <span>
                          {u.username}
                          <span className="block text-xs text-muted-foreground">
                            {isSysAdmin(u)
                              ? "System Admin"
                              : db.workspaces.some((w) => w.ownerKind === "group" && isWorkspaceAdmin(db, u, w))
                                ? "Workspace Admin of a group"
                                : "Workspace Member"}
                          </span>
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem
              onSelect={async () => {
                if (
                  await confirm({
                    title: "Reset demo data?",
                    description: "All changes you made in this mock are discarded and the sample data is restored.",
                    confirmText: "Reset",
                  })
                ) {
                  resetDb()
                  navigate("/")
                  toast.success("Demo data restored")
                }
              }}
            >
              <RotateCcwIcon /> Reset demo data
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                logout()
                navigate("/login")
              }}
            >
              <LogOutIcon /> Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

function AppSidebar({ current }: { current: Workspace | undefined }) {
  const db = useDb()
  const me = useMe()
  const location = useLocation()
  const { setOpenMobile } = useSidebar()
  const [renaming, setRenaming] = React.useState<Session | null>(null)
  const [title, setTitle] = React.useState("")
  const [limit, setLimit] = React.useState(30)
  const sid = useMatch("/w/:wid/s/:sid")?.params.sid

  const sessions = React.useMemo(
    () => (current ? db.sessions.filter((s) => s.workspaceId === current.id).sort((a, b) => b.updated.localeCompare(a.updated)) : []),
    [db.sessions, current],
  )
  const groups = React.useMemo(() => {
    const out: { label: string; items: Session[] }[] = []
    for (const s of sessions.slice(0, limit)) {
      const label = dayBucket(s.updated)
      const g = out.find((x) => x.label === label)
      if (g) g.items.push(s)
      else out.push({ label, items: [s] })
    }
    return out
  }, [sessions, limit])

  const unread = db.notifications.filter((n) => n.userId === me.id && !n.read).length
  const base = current ? `/w/${current.id}` : ""
  const close = () => setOpenMobile(false)
  const at = (p: string) => location.pathname === p || location.pathname.startsWith(`${p}/`)

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex h-8 items-center gap-2 px-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <Link
            to="/"
            className="flex items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            aria-label="hortus home"
            onClick={close}
          >
            <Logo />
            <span className="text-[0.9375rem] font-semibold tracking-tight group-data-[collapsible=icon]:hidden">hortus</span>
          </Link>
          <span className="group-data-[collapsible=icon]:hidden">
            <DemoTag />
          </span>
        </div>
        <WorkspaceSwitcher current={current} />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild tooltip={`New session (${MOD}+Shift+O)`} isActive={!!current && location.pathname === base}>
                  <Link to={base || "/"} onClick={close}>
                    <SquarePenIcon />
                    <span>New session</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton tooltip={`Search (${MOD}+K)`} onClick={() => openPalette()}>
                  <SearchIcon />
                  <span>Search</span>
                  <KbdGroup className="ml-auto group-data-[collapsible=icon]:hidden">
                    <Kbd>{MOD}</Kbd>
                    <Kbd>K</Kbd>
                  </KbdGroup>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {current && (
                <>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild tooltip="Files" isActive={at(`${base}/files`)}>
                      <Link to={`${base}/files`} onClick={close}>
                        <FolderIcon />
                        <span>Files</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild tooltip="Instructions & skills" isActive={at(`${base}/instructions`)}>
                      <Link to={`${base}/instructions`} onClick={close}>
                        <SparklesIcon />
                        <span>Instructions &amp; skills</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild tooltip="SSH & SFTP" isActive={at(`${base}/ssh`)}>
                      <Link to={`${base}/ssh`} onClick={close}>
                        <SquareTerminalIcon />
                        <span>SSH & SFTP</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  {(webHostingOn(db) || db.webSites.some((x) => x.workspaceId === current.id)) && (
                    <SidebarMenuItem>
                      <SidebarMenuButton asChild tooltip="Web apps" isActive={at(`${base}/apps`)}>
                        <Link to={`${base}/apps`} onClick={close}>
                          <GlobeIcon />
                          <span>Web apps</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )}
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild tooltip="Schedules" isActive={at(`${base}/schedules`)}>
                      <Link to={`${base}/schedules`} onClick={close}>
                        <CalendarClockIcon />
                        <span>Schedules</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </>
              )}
              <SidebarMenuItem>
                <SidebarMenuButton asChild tooltip={unread ? `Inbox (${unread} unread)` : "Inbox"} isActive={at("/inbox")}>
                  <Link to="/inbox" onClick={close}>
                    <InboxIcon />
                    <span>Inbox</span>
                  </Link>
                </SidebarMenuButton>
                {unread > 0 && (
                  <SidebarMenuBadge className="rounded-full bg-brand px-1.5 text-[0.6875rem] text-white peer-hover/menu-button:text-white peer-data-active/menu-button:text-white">
                    {unread}
                    <span className="sr-only"> unread notifications</span>
                  </SidebarMenuBadge>
                )}
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <nav aria-label="Sessions" className="group-data-[collapsible=icon]:hidden">
          {sessions.length === 0 && current && <p className="px-4 py-2 text-xs text-muted-foreground">No sessions in this workspace yet.</p>}
          {groups.map((g) => (
            <SidebarGroup key={g.label} className="py-1">
              <SidebarGroupLabel>{g.label}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {g.items.map((s) => (
                    <SessionRow
                      key={s.id}
                      s={s}
                      active={s.id === sid}
                      onRename={(x) => {
                        setTitle(x.title)
                        setRenaming(x)
                      }}
                    />
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
          {sessions.length > limit && (
            <div className="px-2 pb-2">
              <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground" onClick={() => setLimit((l) => l + 30)}>
                Show more
              </Button>
            </div>
          )}
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <UserMenu />
      </SidebarFooter>
      <SidebarRail />

      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent className="sm:max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (renaming) renameSession(renaming.id, title)
              setRenaming(null)
            }}
          >
            <DialogHeader>
              <DialogTitle>Rename session</DialogTitle>
              <DialogDescription className="sr-only">Enter a new title for this session.</DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <Label htmlFor="rename-session" className="sr-only">
                Title
              </Label>
              <Input id="rename-session" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={120} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!title.trim()}>
                Rename
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Sidebar>
  )
}

function CommandPalette({ current }: { current: Workspace | undefined }) {
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const open = useUi((s) => s.paletteOpen)
  const go = (to: string) => {
    openPalette(false)
    navigate(to)
  }
  const mine = myWorkspaces(db, me)
  const sessions = db.sessions.filter((s) => mine.some((w) => w.id === s.workspaceId)).sort((a, b) => b.updated.localeCompare(a.updated))
  return (
    <CommandDialog open={open} onOpenChange={openPalette} title="Search" description="Search sessions, workspaces and settings">
      <Command>
        <CommandInput placeholder="Search sessions, workspaces, settings…" />
        <CommandList>
          <CommandEmpty>No results.</CommandEmpty>
          <CommandGroup heading="Actions">
            {current && (
              <CommandItem onSelect={() => go(`/w/${current.id}`)}>
                <SquarePenIcon /> New session in {current.name}
                <CommandShortcut>{MOD}⇧O</CommandShortcut>
              </CommandItem>
            )}
            <CommandItem onSelect={() => go("/inbox")}>
              <InboxIcon /> Open inbox
            </CommandItem>
            {current && (
              <>
                <CommandItem onSelect={() => go(`/w/${current.id}/files`)}>
                  <FolderIcon /> Browse files
                </CommandItem>
                <CommandItem onSelect={() => go(`/w/${current.id}/instructions`)}>
                  <SparklesIcon /> Workspace instructions &amp; skills
                </CommandItem>
                <CommandItem onSelect={() => go(`/w/${current.id}/ssh`)}>
                  <SquareTerminalIcon /> Connect with SSH or SFTP
                </CommandItem>
                {(webHostingOn(db) || db.webSites.some((x) => x.workspaceId === current.id)) && (
                  <CommandItem onSelect={() => go(`/w/${current.id}/apps`)}>
                    <GlobeIcon /> Web apps
                  </CommandItem>
                )}
                <CommandItem onSelect={() => go(`/w/${current.id}/schedules`)}>
                  <CalendarClockIcon /> Schedules
                </CommandItem>
                <CommandItem onSelect={() => go(`/settings/workspace/${current.id}/general`)}>
                  <SettingsIcon /> Workspace settings
                </CommandItem>
              </>
            )}
            <CommandItem onSelect={() => go("/settings/instructions")}>
              <SparklesIcon /> Personal instructions &amp; skills
            </CommandItem>
            <CommandItem onSelect={() => go("/settings/profile")}>
              <UserIcon /> Account settings
            </CommandItem>
            {isSysAdmin(me) && (
              <CommandItem onSelect={() => go("/settings/admin/overview")}>
                <ShieldIcon /> Admin panel
              </CommandItem>
            )}
          </CommandGroup>
          <CommandGroup heading="Settings">
            {[...ACCOUNT, ...MINE].map((i) => (
              <CommandItem key={`a-${i.id}`} value={`settings ${i.label}`} onSelect={() => go(`/settings/${i.id}`)}>
                <i.icon /> {i.label}
              </CommandItem>
            ))}
            {current &&
              WORKSPACE.filter((i) => i.id !== "shared" || current.ownerKind === "group").map((i) => (
                <CommandItem
                  key={`w-${i.id}`}
                  value={`settings workspace ${current.name} ${i.label}`}
                  onSelect={() => go(`/settings/workspace/${current.id}/${i.id}`)}
                >
                  <i.icon /> {i.label} <span className="text-muted-foreground">· {current.name}</span>
                </CommandItem>
              ))}
            {isSysAdmin(me) &&
              ADMIN.map((i) => (
                <CommandItem key={`s-${i.id}`} value={`settings admin ${i.label}`} onSelect={() => go(`/settings/admin/${i.id}`)}>
                  <i.icon /> {i.label} <span className="text-muted-foreground">· Admin</span>
                </CommandItem>
              ))}
          </CommandGroup>
          <CommandGroup heading="Workspaces">
            {mine.map((w) => (
              <CommandItem key={w.id} value={`workspace ${w.name}`} onSelect={() => go(`/w/${w.id}`)}>
                {w.ownerKind === "group" ? <UsersIcon /> : <UserIcon />} {w.name}
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Sessions">
            {sessions.slice(0, 50).map((s) => (
              <CommandItem key={s.id} value={`${s.title} ${s.id}`} onSelect={() => go(`/w/${s.workspaceId}/s/${s.id}`)}>
                <StatusIcon status={s.status} />
                <span className="truncate">{s.title}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{db.workspaces.find((w) => w.id === s.workspaceId)?.name}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}

function ShortcutsDialog() {
  const open = useUi((s) => s.shortcutsOpen)
  const rows: [string, string[]][] = [
    ["Search sessions and commands", [MOD, "K"]],
    ["New session", [MOD, "Shift", "O"]],
    ["Toggle sidebar", [MOD, "B"]],
    ["Send message", ["Enter"]],
    ["New line", ["Shift", "Enter"]],
    ["Open skills picker in chat", ["/"]],
    ["Interrupt the running turn", ["Esc"]],
    ["Show keyboard shortcuts", [MOD, "/"]],
  ]
  return (
    <Dialog open={open} onOpenChange={openShortcuts}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription className="sr-only">List of keyboard shortcuts available in the Console.</DialogDescription>
        </DialogHeader>
        <dl className="divide-y text-sm">
          {rows.map(([label, keys]) => (
            <div key={label} className="flex items-center justify-between py-2">
              <dt>{label}</dt>
              <dd>
                <KbdGroup>
                  {keys.map((k) => (
                    <Kbd key={k}>{k}</Kbd>
                  ))}
                </KbdGroup>
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  )
}

export function NewWorkspaceDialog() {
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const open = useUi((s) => s.newWorkspaceOpen)
  const [name, setName] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const count = db.workspaces.filter((w) => w.ownerKind === "user" && w.ownerId === me.id).length
  const max = db.config.limits.max_personal_workspaces_per_user
  React.useEffect(() => {
    if (open) {
      setName("")
      setError(null)
    }
  }, [open])
  return (
    <Dialog open={open} onOpenChange={openNewWorkspace}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const r = createWorkspace({ name, ownerKind: "user", ownerId: me.id })
            if (!r.ok) return setError(r.error)
            openNewWorkspace(false)
            toast.success(`Workspace “${name.trim()}” created`)
            navigate(`/w/${r.value}`)
          }}
        >
          <DialogHeader>
            <DialogTitle>New personal workspace</DialogTitle>
            <DialogDescription>
              A workspace is an isolated folder with its own files, cache, uploads and session history. Use separate workspaces for work that should not share
              secrets. You have {count} of {max}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-4">
            <Label htmlFor="new-ws-name">Name</Label>
            <Input
              id="new-ws-name"
              value={name}
              onChange={(e) => (setName(e.target.value), setError(null))}
              placeholder="side-project"
              autoFocus
              aria-invalid={!!error}
              aria-describedby={error ? "new-ws-error" : undefined}
            />
            {error && (
              <p id="new-ws-error" role="alert" className="text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => openNewWorkspace(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim()}>
              Create workspace
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function AppShell() {
  const db = useDb()
  const me = useMe()
  const navigate = useNavigate()
  const current = useCurrentWorkspace()

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault()
        openPalette(!useUi.getState().paletteOpen)
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault()
        navigate(current ? `/w/${current.id}` : "/")
      } else if (mod && e.key === "/") {
        e.preventDefault()
        openShortcuts(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [navigate, current])

  return (
    <SidebarProvider className="h-svh min-h-0">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <AppSidebar current={current} />
      <SidebarInset id="main" tabIndex={-1} className="h-svh min-w-0 overflow-hidden outline-none">
        {db.paused && (
          <div
            role="status"
            className="flex shrink-0 items-center justify-center gap-2 border-b border-amber-600/30 bg-amber-500/12 px-4 py-1.5 text-center text-[0.8125rem] text-amber-900 dark:text-amber-200"
          >
            <CirclePauseIcon className="size-4 shrink-0" />
            <span>
              hortus is paused. No new model calls, sessions or scheduled runs will start.
              {isSysAdmin(me) && (
                <>
                  {" "}
                  <Link to="/settings/admin/overview" className="font-medium underline underline-offset-2">
                    Resume in Admin panel
                  </Link>
                </>
              )}
            </span>
          </div>
        )}
        <Outlet />
      </SidebarInset>
      <CommandPalette current={current} />
      <ShortcutsDialog />
      <NewWorkspaceDialog />
    </SidebarProvider>
  )
}
