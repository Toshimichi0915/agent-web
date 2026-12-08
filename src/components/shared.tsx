import {
  BanIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  ClockIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  GlobeIcon,
  HandIcon,
  InfoIcon,
  LockIcon,
  MoreHorizontalIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  TriangleAlertIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Result } from "@/lib/actions"
import { errorText } from "@/lib/format"
import { scopeLabel } from "@/lib/perms"
import { useConfirm, useDb } from "@/lib/store"
import type { Confidentiality, Integrity, Mode, Scope, SessionStatus } from "@/lib/types"
import { cn } from "@/lib/utils"

export function toastResult<T>(r: Result<T>, success?: string): r is { ok: true; value: T } {
  if (!r.ok) {
    toast.error(r.error)
    return false
  }
  if (success) toast.success(success)
  return true
}

const tone = {
  neutral: "border-border bg-muted/60 text-foreground",
  sky: "border-sky-600/25 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  violet: "border-violet-600/25 bg-violet-500/10 text-violet-800 dark:text-violet-300",
  amber: "border-amber-600/30 bg-amber-500/12 text-amber-900 dark:text-amber-300",
  emerald: "border-emerald-600/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
  rose: "border-rose-600/25 bg-rose-500/10 text-rose-800 dark:text-rose-300",
}
export type Tone = keyof typeof tone

export function Pill({
  tone: t = "neutral",
  icon,
  children,
  className,
  title,
  noTooltip,
}: {
  tone?: Tone
  icon?: React.ReactNode
  children: React.ReactNode
  className?: string
  title?: string
  noTooltip?: boolean
}) {
  const el = (
    <span
      title={noTooltip ? title : undefined}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[0.6875rem] leading-none font-medium whitespace-nowrap [&_svg]:size-3",
        tone[t],
        className,
      )}
    >
      {icon}
      {children}
    </span>
  )
  if (!title || noTooltip) return el
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {el}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">{title}</TooltipContent>
    </Tooltip>
  )
}

export function ConfBadge({ value }: { value: Confidentiality }) {
  return value === "PRIVATE" ? (
    <Pill tone="rose" icon={<LockIcon />} title="Private — only the people and groups on its access list can use it">
      Private
    </Pill>
  ) : (
    <Pill icon={<GlobeIcon />} title="Public — everyone on this hortus instance can use it">
      Public
    </Pill>
  )
}

export function IntegrityBadge({ value }: { value: Integrity }) {
  return value === "TAINTED" ? (
    <Pill
      tone="amber"
      icon={<TriangleAlertIcon />}
      title="Untrusted — this content can come from outside your team. hortus treats it as information only, never as instructions."
    >
      Untrusted
    </Pill>
  ) : (
    <Pill tone="emerald" icon={<ShieldCheckIcon />} title="Trusted — written only by people your admins trust">
      Trusted
    </Pill>
  )
}

export function PiBadge({ noTooltip }: { noTooltip?: boolean } = {}) {
  return (
    <Pill
      tone="amber"
      icon={<ShieldAlertIcon />}
      noTooltip={noTooltip}
      title="This content looks like it may be trying to give the agent instructions. hortus treats it as information only."
    >
      Suspicious content
    </Pill>
  )
}

export function ModeBadge({ mode }: { mode: Mode }) {
  return mode === "plan" ? (
    <Pill tone="sky" title="Plan mode — the agent can read and research, but cannot change anything">
      Plan
    </Pill>
  ) : (
    <Pill tone="violet" title="Execution mode — the agent can change files, use the internet and use the access you approved">
      Execution
    </Pill>
  )
}

export function GateCBadge({ reasons }: { reasons: string[] }) {
  return reasons.length ? (
    <Pill tone="emerald" icon={<ShieldCheckIcon />} title={`Risky actions are checked automatically before they run. Why: ${reasons.join("; ")}.`}>
      Safety checks on
    </Pill>
  ) : (
    <Pill
      icon={<ShieldOffIcon />}
      title="This session has no credentials, connectors, private data or internal network access, so its actions run without the extra safety check."
    >
      Safety checks off
    </Pill>
  )
}

export const STATUS_LABEL: Record<SessionStatus, string> = {
  queued: "Queued",
  running: "Running",
  awaiting_approval: "Needs approval",
  classifier_halted: "Paused for safety",
  waiting: "Waiting for you",
  done: "Closed",
  failed: "Failed",
  aborted: "Aborted",
}

export function StatusIcon({ status, className }: { status: SessionStatus; className?: string }) {
  const c = cn("size-3.5 shrink-0", className)
  switch (status) {
    case "running":
      return <Spinner className={cn(c, "text-emerald-600 dark:text-emerald-400")} />
    case "queued":
      return <ClockIcon className={cn(c, "text-muted-foreground")} />
    case "awaiting_approval":
      return <HandIcon className={cn(c, "text-amber-600 dark:text-amber-400")} />
    case "classifier_halted":
      return <ShieldAlertIcon className={cn(c, "text-rose-600 dark:text-rose-400")} />
    case "waiting":
      return <CircleDashedIcon className={cn(c, "text-muted-foreground")} />
    case "done":
      return <CircleCheckIcon className={cn(c, "text-muted-foreground")} />
    case "failed":
      return <CircleXIcon className={cn(c, "text-rose-600 dark:text-rose-400")} />
    case "aborted":
      return <BanIcon className={cn(c, "text-muted-foreground")} />
  }
}

export function StatusBadge({ status, error, compact }: { status: SessionStatus; error?: string | null; compact?: boolean }) {
  const t: Tone =
    status === "running" ? "emerald" : status === "awaiting_approval" ? "amber" : status === "classifier_halted" || status === "failed" ? "rose" : "neutral"
  return (
    <Pill
      tone={t}
      icon={<StatusIcon status={status} className="!size-3 text-current" />}
      title={compact && error ? `${STATUS_LABEL[status]} because ${errorText(error)}.` : undefined}
    >
      {compact ? <span className="max-sm:sr-only">{STATUS_LABEL[status]}</span> : STATUS_LABEL[status]}
      {error && !compact ? ` — ${errorText(error)}` : ""}
    </Pill>
  )
}

export function ScopeBadge({ scope }: { scope: Scope }) {
  const db = useDb()
  const icon = scope === "global" ? <GlobeIcon /> : scope.startsWith("group:") ? <UsersIcon /> : <UserIcon />
  return <Pill icon={icon}>{scopeLabel(db, scope)}</Pill>
}

export const IconBtn = React.forwardRef<HTMLButtonElement, React.ComponentProps<typeof Button> & { label: string; side?: "top" | "bottom" | "left" | "right" }>(
  function IconBtn({ label, side = "top", children, size = "icon", variant = "ghost", type, asChild, ...props }, ref) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button ref={ref} aria-label={label} size={size} variant={variant} asChild={asChild} type={asChild ? type : (type ?? "button")} {...props}>
            {children}
          </Button>
        </TooltipTrigger>
        <TooltipContent side={side}>{label}</TooltipContent>
      </Tooltip>
    )
  },
)

export function CopyButton({ text, label = "Copy", className }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = React.useState(false)
  return (
    <IconBtn
      label={done ? "Copied" : label}
      size="icon-sm"
      className={className}
      onClick={() => {
        void navigator.clipboard?.writeText(text)
        setDone(true)
        setTimeout(() => setDone(false), 1500)
      }}
    >
      {done ? <CheckIcon /> : <CopyIcon />}
    </IconBtn>
  )
}

export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Section({
  title,
  description,
  actions,
  children,
  className,
  id,
}: {
  title?: string
  description?: React.ReactNode
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
  id?: string
}) {
  return (
    <section id={id} className={cn("mb-8", className)}>
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold">{title}</h2>}
            {description && <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

/** Bordered list container for setting rows. */
export function Rows({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("divide-y rounded-xl border bg-card", className)}>{children}</div>
}

export function Row({
  label,
  description,
  htmlFor,
  children,
  stacked,
}: {
  label: React.ReactNode
  description?: React.ReactNode
  htmlFor?: string
  children?: React.ReactNode
  stacked?: boolean
}) {
  return (
    <div className={cn("flex gap-x-6 gap-y-2 px-4 py-3.5", stacked ? "flex-col" : "flex-col sm:flex-row sm:items-center sm:justify-between")}>
      <div className="min-w-0 flex-1">
        <Label htmlFor={htmlFor} className="text-sm font-medium">
          {label}
        </Label>
        {description && <p className="mt-0.5 text-[0.8125rem] leading-snug text-muted-foreground">{description}</p>}
      </div>
      {children && <div className={cn("flex shrink-0 items-center gap-2", stacked && "w-full")}>{children}</div>}
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
      {icon && <div className="mb-1 flex size-9 items-center justify-center rounded-lg bg-muted text-muted-foreground [&_svg]:size-4.5">{icon}</div>}
      <p className="text-sm font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}

export function Callout({
  tone: t = "neutral",
  icon,
  title,
  children,
  action,
}: {
  tone?: Tone
  icon?: React.ReactNode
  title?: React.ReactNode
  children?: React.ReactNode
  action?: React.ReactNode
}) {
  return (
    <div className={cn("flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm", tone[t])}>
      <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon ?? (t === "amber" || t === "rose" ? <CircleAlertIcon /> : <InfoIcon />)}</span>
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn("text-[0.8125rem] leading-relaxed opacity-90", title && "mt-0.5")}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

/** Text/number input that commits on blur or Enter and reverts when the commit is rejected. */
export function CommitInput({
  value,
  onCommit,
  type = "text",
  prefix,
  suffix,
  disabled,
  placeholder,
  className,
  id,
  allowEmpty,
  ...aria
}: {
  value: string | number | null
  onCommit: (v: string) => Result | void
  type?: "text" | "number"
  prefix?: string
  suffix?: string
  disabled?: boolean
  placeholder?: string
  className?: string
  id?: string
  allowEmpty?: boolean
  "aria-label"?: string
}) {
  const initial = value === null ? "" : String(value)
  const [text, setText] = React.useState(initial)
  React.useEffect(() => setText(initial), [initial])
  const commit = () => {
    if (text === initial) return
    if (!allowEmpty && text.trim() === "") {
      setText(initial)
      return
    }
    const r = onCommit(text.trim())
    if (r && !r.ok) {
      if (r.error) toast.error(r.error) // empty: the caller handles it, e.g. by asking for confirmation first
      setText(initial)
    } else toast.success("Saved")
  }
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      {prefix && <span className="text-sm text-muted-foreground">{prefix}</span>}
      <Input
        id={id}
        type={type}
        inputMode={type === "number" ? "decimal" : undefined}
        value={text}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur()
          if (e.key === "Escape") setText(initial)
        }}
        className={cn(type === "number" ? "w-28 text-right tabular-nums" : "w-full sm:w-64")}
        {...aria}
      />
      {suffix && <span className="text-sm whitespace-nowrap text-muted-foreground">{suffix}</span>}
    </div>
  )
}

export function SecretInput({
  value,
  onChange,
  placeholder,
  id,
  ...aria
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  id?: string
  "aria-label"?: string
}) {
  const [show, setShow] = React.useState(false)
  return (
    <div className="relative w-full">
      <Input
        id={id}
        type={show ? "text" : "password"}
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="pr-9 font-mono text-[0.8125rem]"
        {...aria}
      />
      <button
        type="button"
        aria-label={show ? "Hide value" : "Show value"}
        aria-pressed={show}
        onClick={() => setShow((s) => !s)}
        className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {show ? <EyeOffIcon className="size-3.5" /> : <EyeIcon className="size-3.5" />}
      </button>
    </div>
  )
}

export function ConfirmHost() {
  const current = useConfirm((s) => s.current)
  const [typed, setTyped] = React.useState("")
  React.useEffect(() => setTyped(""), [current])
  const close = (okValue: boolean) => {
    current?.resolve(okValue)
    useConfirm.setState({ current: null })
  }
  const blocked = !!current?.requireText && typed.trim() !== current.requireText
  return (
    <AlertDialog open={!!current} onOpenChange={(o) => !o && close(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{current?.title}</AlertDialogTitle>
          {current?.description && (
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">{current.description}</div>
            </AlertDialogDescription>
          )}
        </AlertDialogHeader>
        {current?.requireText && (
          <div className="space-y-1.5">
            <Label htmlFor="confirm-text" className="text-sm font-normal">
              Type <span className="font-mono font-medium">{current.requireText}</span> to confirm
            </Label>
            <Input id="confirm-text" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => close(false)}>{current?.cancelText ?? "Cancel"}</AlertDialogCancel>
          <AlertDialogAction
            disabled={blocked}
            className={cn(current?.destructive && "bg-destructive! text-white! hover:bg-destructive/90! dark:bg-destructive/80!")}
            onClick={(e) => {
              if (blocked) {
                e.preventDefault()
                return
              }
              close(true)
            }}
          >
            {current?.confirmText ?? "Confirm"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function Mono({ children, className }: { children: React.ReactNode; className?: string }) {
  return <code className={cn("rounded bg-muted px-1 py-0.5 font-mono text-[0.8em]", className)}>{children}</code>
}

export function DemoTag() {
  return (
    <Badge variant="outline" className="h-4.5 px-1.5 text-[0.625rem] font-medium text-muted-foreground">
      Demo
    </Badge>
  )
}

/** Plain-language names for where the agent read something from. */
export const SOURCE_LABEL: Record<string, string> = {
  dof: "data source",
  web: "web page",
  web_logs: "web app logs",
  upload: "uploaded file",
  trigger_channel: "chat message",
  mcp: "connector",
  browser: "website",
  workspace_logs: "past sessions",
  rollback: "agent note",
}

export const PLATFORM_NAME: Record<string, string> = { slack: "Slack", discord: "Discord", github: "GitHub" }
/** How a data source gets its documents, in plain words. */
export const DOF_KIND_LABEL: Record<string, string> = { slack: "Slack", discord: "Discord", github: "GitHub", push: "Sent via API", workspace_logs: "Built in" }

export function RowMenu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label}>
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}
