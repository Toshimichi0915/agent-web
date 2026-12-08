import { ChevronsUpDownIcon, KeyRoundIcon, PlugIcon, PlusIcon, Trash2Icon, UserIcon, UsersIcon, XIcon } from "lucide-react"
import * as React from "react"

import { Callout, IconBtn, Pill, SecretInput } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Switch } from "@/components/ui/switch"
import { ACTIONABLE_EVENTS } from "@/lib/actions"
import { domainOverlaps, envCollisions, groupName, userName } from "@/lib/perms"
import { useDb } from "@/lib/store"
import { EVENT_TYPES, type CidrRule, type Confidentiality, type Credential, type DnsZone, type ID, type McpServer, type Principal } from "@/lib/types"
import { cn } from "@/lib/utils"

// ───────────────────────── ACL ─────────────────────────

export function AclEditor({
  value,
  onChange,
  groupIds,
  disabled,
}: {
  value: Principal[]
  onChange: (v: Principal[]) => void
  groupIds?: ID[]
  disabled?: boolean
}) {
  const db = useDb()
  const has = (p: Principal) => value.some((x) => x.kind === p.kind && x.id === p.id)
  const toggle = (p: Principal) => onChange(has(p) ? value.filter((x) => !(x.kind === p.kind && x.id === p.id)) : [...value, p])
  const groups = db.groups.filter((g) => !groupIds || groupIds.includes(g.id))
  return (
    <div className="space-y-2">
      <div className="flex min-h-8 flex-wrap items-center gap-1.5">
        {value.length === 0 && <span className="text-sm text-muted-foreground">No one yet</span>}
        {value.map((p) => (
          <span key={`${p.kind}:${p.id}`} className="inline-flex h-6 items-center gap-1 rounded-md border bg-muted/60 pr-0.5 pl-1.5 text-xs">
            {p.kind === "group" ? <UsersIcon className="size-3" /> : <UserIcon className="size-3" />}
            {p.kind === "group" ? groupName(db, p.id) : userName(db, p.id)}
            <button
              type="button"
              disabled={disabled}
              aria-label={`Remove ${p.kind === "group" ? groupName(db, p.id) : userName(db, p.id)}`}
              onClick={() => toggle(p)}
              className="flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <XIcon className="size-3" />
            </button>
          </span>
        ))}
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" size="sm" disabled={disabled}>
              <PlusIcon /> Add people or groups
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="max-h-72 w-64 overflow-y-auto p-2">
            <p className="px-1.5 py-1 text-xs font-medium text-muted-foreground">Groups</p>
            {groups.map((g) => (
              <label key={g.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-sm hover:bg-muted">
                <Checkbox checked={has({ kind: "group", id: g.id })} onCheckedChange={() => toggle({ kind: "group", id: g.id })} />
                <UsersIcon className="size-3.5 text-muted-foreground" /> {g.name}
                <span className="ml-auto text-xs text-muted-foreground">{g.members.length}</span>
              </label>
            ))}
            {!groupIds && (
              <>
                <p className="mt-1 px-1.5 py-1 text-xs font-medium text-muted-foreground">Users</p>
                {db.users.map((u) => (
                  <label key={u.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-sm hover:bg-muted">
                    <Checkbox checked={has({ kind: "user", id: u.id })} onCheckedChange={() => toggle({ kind: "user", id: u.id })} />
                    <UserIcon className="size-3.5 text-muted-foreground" /> {u.username}
                    {u.disabled && <span className="ml-auto text-xs text-muted-foreground">disabled</span>}
                  </label>
                ))}
              </>
            )}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  )
}

export function ConfidentialityField({
  value,
  onChange,
  publicDisabled,
  idPrefix,
}: {
  value: Confidentiality
  onChange: (v: Confidentiality) => void
  publicDisabled?: string | false
  idPrefix: string
}) {
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as Confidentiality)} className="grid gap-2 sm:grid-cols-2">
      {(
        [
          ["PRIVATE", "Private", "Only for the people and groups you list"],
          ["PUBLIC", "Public", "Anyone on this hortus instance"],
        ] as const
      ).map(([v, label, desc]) => {
        const disabled = v === "PUBLIC" && !!publicDisabled
        return (
          <label
            key={v}
            htmlFor={`${idPrefix}-${v}`}
            className={cn(
              "flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/50",
              disabled && "cursor-not-allowed opacity-60",
            )}
          >
            <RadioGroupItem id={`${idPrefix}-${v}`} value={v} disabled={disabled} className="mt-0.5" />
            <span>
              <span className="font-medium">{label}</span>
              <span className="block text-xs text-muted-foreground">{disabled ? publicDisabled : desc}</span>
            </span>
          </label>
        )
      })}
    </RadioGroup>
  )
}

// ───────────────────────── key/value with per-entry secret flag ─────────────────────────

export type KV = { key: string; value: string; secret: boolean }

export function KeyValueEditor({
  value,
  onChange,
  keyLabel,
  keyPlaceholder,
  valuePlaceholder,
  addLabel,
}: {
  value: KV[]
  onChange: (v: KV[]) => void
  keyLabel: string
  keyPlaceholder: string
  valuePlaceholder: string
  addLabel: string
}) {
  const set = (i: number, patch: Partial<KV>) => onChange(value.map((row, j) => (j === i ? { ...row, ...patch } : row)))
  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="hidden grid-cols-[minmax(0,5fr)_minmax(0,7fr)_4.5rem_2rem] gap-2 px-0.5 text-xs font-medium text-muted-foreground sm:grid">
          <span>{keyLabel}</span>
          <span>Value</span>
          <span>Secret</span>
          <span className="sr-only">Remove</span>
        </div>
      )}
      {value.map((row, i) => (
        <div
          key={i}
          className="grid grid-cols-1 gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,5fr)_minmax(0,7fr)_4.5rem_2rem] sm:items-center sm:rounded-none sm:border-0 sm:p-0"
        >
          <Input
            aria-label={`${keyLabel} ${i + 1}`}
            value={row.key}
            placeholder={keyPlaceholder}
            onChange={(e) => set(i, { key: e.target.value })}
            className="font-mono text-[0.8125rem]"
            autoComplete="off"
            spellCheck={false}
          />
          {row.secret ? (
            <SecretInput
              aria-label={`Value for ${row.key || `entry ${i + 1}`}`}
              value={row.value}
              placeholder={valuePlaceholder}
              onChange={(v) => set(i, { value: v })}
            />
          ) : (
            <Input
              aria-label={`Value for ${row.key || `entry ${i + 1}`}`}
              value={row.value}
              placeholder={valuePlaceholder}
              onChange={(e) => set(i, { value: e.target.value })}
              className="font-mono text-[0.8125rem]"
              autoComplete="off"
              spellCheck={false}
            />
          )}
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch
              size="sm"
              checked={row.secret}
              onCheckedChange={(c) => set(i, { secret: c })}
              aria-label={`Treat ${row.key || `entry ${i + 1}`} as secret`}
            />
            <span className="sm:hidden">Secret (hidden in output)</span>
          </label>
          <IconBtn label={`Remove ${row.key || `entry ${i + 1}`}`} size="icon-sm" onClick={() => onChange(value.filter((_, j) => j !== i))}>
            <Trash2Icon />
          </IconBtn>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...value, { key: "", value: "", secret: true }])}>
        <PlusIcon /> {addLabel}
      </Button>
    </div>
  )
}

// ───────────────────────── list editors ─────────────────────────

export function StringListEditor({
  value,
  onChange,
  placeholder,
  label,
  validate,
  disabled,
}: {
  value: string[]
  onChange: (v: string[]) => void
  placeholder: string
  label: string
  validate?: (v: string) => string | null
  disabled?: boolean
}) {
  const [draft, setDraft] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const add = () => {
    const v = draft.trim()
    if (!v) return
    const err = validate?.(v) ?? (value.includes(v) ? "Already in the list." : null)
    if (err) return setError(err)
    onChange([...value, v])
    setDraft("")
    setError(null)
  }
  return (
    <div className="w-full space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((v) => (
            <li key={v} className="inline-flex h-6 items-center gap-1 rounded-md border bg-muted/60 pr-0.5 pl-2 font-mono text-xs">
              {v}
              <button
                type="button"
                disabled={disabled}
                aria-label={`Remove ${v}`}
                onClick={() => onChange(value.filter((x) => x !== v))}
                className="flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <XIcon className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <Input
          aria-label={label}
          aria-invalid={!!error}
          value={draft}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => {
            setDraft(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              add()
            }
          }}
          className="max-w-xs font-mono text-[0.8125rem]"
        />
        <Button type="button" variant="outline" onClick={add} disabled={disabled || !draft.trim()}>
          Add
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

const CIDR_RE = /^((\d{1,3}\.){3}\d{1,3}\/\d{1,2}|[0-9a-fA-F:]+\/\d{1,3})$/
export const validateCidr = (v: string) => (CIDR_RE.test(v) ? null : "Enter an IP range such as 10.20.30.0/24.")

export function CidrEditor({ value, onChange, disabled }: { value: CidrRule[]; onChange: (v: CidrRule[]) => void; disabled?: boolean }) {
  const [cidr, setCidr] = React.useState("")
  const [ports, setPorts] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const add = () => {
    const c = cidr.trim()
    const err = validateCidr(c) ?? (value.some((r) => r.cidr === c) ? "Already in the list." : null)
    if (err) return setError(err)
    const list = ports
      .split(/[,\s]+/)
      .filter(Boolean)
      .map(Number)
    if (list.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) return setError("Ports must be numbers between 1 and 65535.")
    if (list.includes(53)) return setError("Port 53 is always blocked; DNS goes through the hortus proxy.")
    onChange([...value, { cidr: c, ports: list }])
    setCidr("")
    setPorts("")
    setError(null)
  }
  return (
    <div className="w-full space-y-2">
      {value.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {value.map((r) => (
            <li key={r.cidr} className="flex items-center gap-3 px-3 py-1.5 text-sm">
              <span className="font-mono text-[0.8125rem]">{r.cidr}</span>
              <span className="text-xs text-muted-foreground">{r.ports.length ? `ports ${r.ports.join(", ")}` : "all ports except 53"}</span>
              <IconBtn
                label={`Remove ${r.cidr}`}
                size="icon-sm"
                className="ml-auto"
                disabled={disabled}
                onClick={() => onChange(value.filter((x) => x.cidr !== r.cidr))}
              >
                <Trash2Icon />
              </IconBtn>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label="IP range"
          aria-invalid={!!error}
          value={cidr}
          disabled={disabled}
          placeholder="10.20.30.0/24"
          onChange={(e) => (setCidr(e.target.value), setError(null))}
          className="w-44 font-mono text-[0.8125rem]"
        />
        <Input
          aria-label="Ports (optional, comma separated)"
          value={ports}
          disabled={disabled}
          placeholder="Ports, e.g. 443, 22 (optional)"
          onChange={(e) => (setPorts(e.target.value), setError(null))}
          className="w-60 font-mono text-[0.8125rem]"
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())}
        />
        <Button type="button" variant="outline" onClick={add} disabled={disabled || !cidr.trim()}>
          Add
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

export function DnsZoneEditor({ value, onChange }: { value: DnsZone[]; onChange: (v: DnsZone[]) => void }) {
  const [zone, setZone] = React.useState("")
  const [resolver, setResolver] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const add = () => {
    const z = zone.trim().replace(/^\./, "")
    const r = resolver.trim()
    if (!/^[a-z0-9.-]+$/i.test(z)) return setError("Enter a DNS zone such as internal.corp.")
    if (!/^[0-9a-fA-F.:[\]]+:\d{1,5}$/.test(r)) return setError("Enter the resolver as ip:port, e.g. 10.0.0.53:53.")
    if (value.some((x) => x.zone === z)) return setError("That zone is already configured.")
    onChange([...value, { zone: z, resolver: r }])
    setZone("")
    setResolver("")
    setError(null)
  }
  return (
    <div className="w-full space-y-2">
      {value.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {value.map((r) => (
            <li key={r.zone} className="flex items-center gap-3 px-3 py-1.5 text-sm">
              <span className="font-mono text-[0.8125rem]">{r.zone}</span>
              <span className="text-xs text-muted-foreground">→ {r.resolver}</span>
              <IconBtn label={`Remove ${r.zone}`} size="icon-sm" className="ml-auto" onClick={() => onChange(value.filter((x) => x.zone !== r.zone))}>
                <Trash2Icon />
              </IconBtn>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label="DNS zone"
          value={zone}
          placeholder="internal.corp"
          onChange={(e) => (setZone(e.target.value), setError(null))}
          className="w-48 font-mono text-[0.8125rem]"
        />
        <Input
          aria-label="Resolver address"
          value={resolver}
          placeholder="10.0.0.53:53"
          onChange={(e) => (setResolver(e.target.value), setError(null))}
          className="w-44 font-mono text-[0.8125rem]"
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())}
        />
        <Button type="button" variant="outline" onClick={add} disabled={!zone.trim() || !resolver.trim()}>
          Add
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

// ───────────────────────── notification events ─────────────────────────

export const EVENT_LABEL: Record<string, string> = {
  turn_completed: "Turn completed",
  plan_approval_needed: "Plan needs approval",
  credential_approval_needed: "Credential request",
  mcp_approval_needed: "Connector request",
  rollback_approval_needed: "Request to return to Plan mode",
  schedule_approval_needed: "Schedule needs approval",
  web_site_approval_needed: "Web app needs approval",
  classifier_halted: "Paused by a safety check",
  workspace_config_invalid: "Workspace needs setup",
  resource_revoked: "Resource revoked",
  credential_revoked: "Credential revoked",
  session_completed: "Scheduled run completed",
  session_failed: "Session failed",
  budget_or_timeout_reached: "Budget or timeout reached",
  quota_exceeded: "Disk quota exceeded",
  schedule_skill_changed: "Schedule paused (skill changed)",
  web_site_crashed: "Web app keeps crashing",
  web_vm_stopped: "Web apps stopped",
}

export function EventsPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const all = value.includes("*")
  const actionable = !all && value.length === ACTIONABLE_EVENTS.length && ACTIONABLE_EVENTS.every((e) => value.includes(e))
  const preset = all ? "all" : actionable ? "actionable" : "custom"
  const selected = all ? [...EVENT_TYPES] : value
  return (
    <div className="space-y-3">
      <RadioGroup
        value={preset}
        onValueChange={(v) => onChange(v === "all" ? ["*"] : v === "actionable" ? [...ACTIONABLE_EVENTS] : selected.filter((e) => e !== "*"))}
        className="flex flex-wrap gap-x-5 gap-y-2"
        aria-label="Event preset"
      >
        {(
          [
            ["actionable", "Actionable events"],
            ["all", "All events"],
            ["custom", "Custom"],
          ] as const
        ).map(([v, label]) => (
          <label key={v} className="flex cursor-pointer items-center gap-2 text-sm">
            <RadioGroupItem value={v} /> {label}
          </label>
        ))}
      </RadioGroup>
      {preset === "actionable" && <p className="text-xs text-muted-foreground">Everything except “Turn completed”, so routine replies don't page you.</p>}
      <div className="grid gap-x-4 gap-y-1.5 rounded-lg border p-3 sm:grid-cols-2">
        {EVENT_TYPES.map((e) => (
          <label key={e} className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox
              checked={selected.includes(e)}
              onCheckedChange={(c) => {
                const next = c ? [...selected, e] : selected.filter((x) => x !== e)
                onChange(next.length === EVENT_TYPES.length ? ["*"] : next)
              }}
            />
            {EVENT_LABEL[e]}
          </label>
        ))}
      </div>
      {!all && value.length === 0 && (
        <p role="alert" className="text-xs text-destructive">
          Select at least one event. To mute a channel, disable it instead.
        </p>
      )}
    </div>
  )
}

// ───────────────────────── credential / MCP picker ─────────────────────────

export function MountWarnings({ credentialIds }: { credentialIds: ID[] }) {
  const db = useDb()
  const creds = db.credentials.filter((c) => credentialIds.includes(c.id))
  const collisions = envCollisions(creds)
  const overlaps = domainOverlaps(creds)
  if (!collisions.length && !overlaps.length) return null
  return (
    <div className="space-y-2">
      {collisions.map((c) => (
        <Callout key={c.key} tone="rose" title={`${c.key} is defined by ${c.names.join(" and ")}`}>
          Two credentials used together cannot set the same variable. Uncheck one of them.
        </Callout>
      ))}
      {overlaps.map((o) => (
        <Callout key={`${o.a}-${o.b}-${o.domain}`} tone="amber" title={`${o.a} and ${o.b} both cover ${o.domain}`}>
          Two of these browser logins cover the same site. Both are used; where they conflict, the one listed later wins.
        </Callout>
      ))}
    </div>
  )
}

export function ResourceChecklist({
  credentials,
  mcpServers,
  credentialIds,
  mcpServerIds,
  onChange,
  disabled,
  emptyHint,
}: {
  credentials: Credential[]
  mcpServers: McpServer[]
  credentialIds: ID[]
  mcpServerIds: ID[]
  onChange: (credentialIds: ID[], mcpServerIds: ID[]) => void
  disabled?: boolean
  emptyHint?: string
}) {
  const toggle = (list: ID[], id: ID) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id])
  if (!credentials.length && !mcpServers.length)
    return <p className="text-sm text-muted-foreground">{emptyHint ?? "No credentials or connectors are enabled on this workspace."}</p>
  return (
    <div className="space-y-3">
      {credentials.length > 0 && (
        <fieldset disabled={disabled}>
          <legend className="mb-1 text-xs font-medium text-muted-foreground">Credentials</legend>
          <div className="space-y-0.5">
            {credentials.map((c) => (
              <label key={c.id} className="flex cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-1.5 hover:bg-muted">
                <Checkbox
                  className="mt-0.5"
                  disabled={disabled}
                  checked={credentialIds.includes(c.id)}
                  onCheckedChange={() => onChange(toggle(credentialIds, c.id), mcpServerIds)}
                />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <KeyRoundIcon className="size-3.5 text-muted-foreground" />
                    <span className="font-mono text-[0.8125rem]">{c.name}</span>
                    <Pill>{c.kind === "env" ? "API keys" : "Browser login"}</Pill>
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {c.kind === "env" ? c.env.map((e) => e.key).join(", ") : c.targetDomains.join(", ")}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {mcpServers.length > 0 && (
        <fieldset disabled={disabled}>
          <legend className="mb-1 text-xs font-medium text-muted-foreground">Connectors</legend>
          <div className="space-y-0.5">
            {mcpServers.map((m) => (
              <label key={m.id} className="flex cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-1.5 hover:bg-muted">
                <Checkbox
                  className="mt-0.5"
                  disabled={disabled}
                  checked={mcpServerIds.includes(m.id)}
                  onCheckedChange={() => onChange(credentialIds, toggle(mcpServerIds, m.id))}
                />
                <span className="min-w-0 flex-1 text-sm">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <PlugIcon className="size-3.5 text-muted-foreground" />
                    <span className="font-mono text-[0.8125rem]">{m.name}</span>
                  </span>
                  <span className="block text-xs text-muted-foreground">{m.description || m.url}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <MountWarnings credentialIds={credentialIds} />
    </div>
  )
}

export function FieldBlock({
  label,
  htmlFor,
  hint,
  error,
  children,
  className,
}: {
  label: string
  htmlFor?: string
  hint?: React.ReactNode
  error?: string | null
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

export function MultiSelect({
  label,
  options,
  value,
  onChange,
  placeholder,
}: {
  label: string
  options: { id: string; label: string }[]
  value: string[]
  onChange: (v: string[]) => void
  placeholder: string
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" aria-label={label} className="w-full justify-between font-normal">
          <span className="truncate">
            {value.length ? (
              options
                .filter((o) => value.includes(o.id))
                .map((o) => o.label)
                .join(", ")
            ) : (
              <span className="text-muted-foreground">{placeholder}</span>
            )}
          </span>
          <ChevronsUpDownIcon className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="max-h-64 w-(--radix-popover-trigger-width) min-w-56 overflow-y-auto p-1.5">
        {options.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">Nothing available</p>}
        {options.map((o) => (
          <label key={o.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
            <Checkbox checked={value.includes(o.id)} onCheckedChange={(c) => onChange(c ? [...value, o.id] : value.filter((x) => x !== o.id))} />
            {o.label}
          </label>
        ))}
      </PopoverContent>
    </Popover>
  )
}
