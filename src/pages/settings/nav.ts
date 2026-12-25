import {
  ActivityIcon,
  BellIcon,
  BlocksIcon,
  CalendarClockIcon,
  CircleDollarSignIcon,
  ContainerIcon,
  CpuIcon,
  DatabaseIcon,
  FolderKanbanIcon,
  GlobeIcon,
  HardDriveIcon,
  HashIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
  NetworkIcon,
  PaletteIcon,
  PlugIcon,
  RadioIcon,
  ServerCogIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SparklesIcon,
  SquareTerminalIcon,
  TicketIcon,
  ToggleRightIcon,
  TriangleAlertIcon,
  UserIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react"

import type { Workspace } from "@/lib/types"

export type NavItem = { id: string; label: string; icon: LucideIcon }

export const ACCOUNT: NavItem[] = [
  { id: "profile", label: "Profile", icon: UserIcon },
  { id: "security", label: "Security", icon: LockKeyholeIcon },
  { id: "ssh-keys", label: "SSH keys", icon: KeyRoundIcon },
  { id: "notifications", label: "Notifications", icon: BellIcon },
  { id: "appearance", label: "Appearance", icon: PaletteIcon },
]
export const MINE: NavItem[] = [
  { id: "instructions", label: "Instructions & skills", icon: SparklesIcon },
  { id: "credentials", label: "Credentials", icon: KeyRoundIcon },
  { id: "mcp", label: "Connectors", icon: PlugIcon },
  { id: "workspaces", label: "Workspaces", icon: FolderKanbanIcon },
]
const WORKSPACE: NavItem[] = [
  { id: "general", label: "General", icon: SettingsIcon },
  { id: "instructions", label: "Instructions & skills", icon: SparklesIcon },
  { id: "models", label: "AI models", icon: CpuIcon },
  { id: "resources", label: "Data & access", icon: ToggleRightIcon },
  { id: "shared", label: "Group credentials & connectors", icon: KeyRoundIcon },
  { id: "schedules", label: "Schedules", icon: CalendarClockIcon },
  { id: "safety", label: "Safety & approvals", icon: ShieldCheckIcon },
  { id: "budgets", label: "Budgets & limits", icon: CircleDollarSignIcon },
  { id: "notifications", label: "Notifications", icon: BellIcon },
  { id: "storage", label: "Storage", icon: HardDriveIcon },
  { id: "ssh", label: "SSH access", icon: SquareTerminalIcon },
  { id: "web", label: "Web apps", icon: GlobeIcon },
  { id: "services", label: "Services & volumes", icon: ContainerIcon },
  { id: "network", label: "Network", icon: NetworkIcon },
  { id: "members", label: "Members", icon: UsersIcon },
  { id: "danger", label: "Delete workspace", icon: TriangleAlertIcon },
]
export const workspaceNav = (w: Workspace) => WORKSPACE.filter((i) => i.id !== "shared" || w.ownerKind === "group")

export const ADMIN: NavItem[] = [
  { id: "overview", label: "Overview", icon: ActivityIcon },
  { id: "users", label: "Users", icon: UserIcon },
  { id: "invites", label: "Invites", icon: TicketIcon },
  { id: "groups", label: "Groups", icon: UsersIcon },
  { id: "workspaces", label: "Workspaces", icon: FolderKanbanIcon },
  { id: "providers", label: "AI & models", icon: CpuIcon },
  { id: "integrations", label: "Integrations", icon: BlocksIcon },
  { id: "datasources", label: "Data sources", icon: DatabaseIcon },
  { id: "triggers", label: "Chat triggers", icon: HashIcon },
  { id: "credentials", label: "Credentials", icon: KeyRoundIcon },
  { id: "mcp", label: "Connectors", icon: PlugIcon },
  { id: "spending", label: "Spending & pause", icon: CircleDollarSignIcon },
  { id: "network", label: "Network", icon: NetworkIcon },
  { id: "relay", label: "Relay", icon: RadioIcon },
  { id: "system", label: "System", icon: ServerCogIcon },
]
