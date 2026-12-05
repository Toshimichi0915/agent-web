// Web app building blocks shared by the workspace Web apps page, workspace settings,
// the request_web_site approval card and the admin panel.
import * as React from "react"
import { Link } from "react-router"
import { toast } from "sonner"
import {
  CirclePlayIcon,
  CircleStopIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  PowerIcon,
  RotateCwIcon,
  ScrollTextIcon,
  ServerIcon,
  Trash2Icon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { FieldBlock } from "@/components/editors"
import {
  Callout,
  CopyButton,
  DemoTag,
  EmptyState,
  Pill,
  RowMenu,
  toastResult,
  type Tone,
} from "@/components/shared"
import {
  deleteSite,
  restartSite,
  restartWebSandbox,
  saveSite,
  setSiteEnabled,
  simulateSiteCrash,
  simulateWebSandboxCrash,
  startWebSandbox,
  stopWebSandbox,
} from "@/lib/actions"
import { clockTime, fullTime, plural, relTime } from "@/lib/format"
import {
  envCollisions,
  isMember,
  isSysAdmin,
  isWorkspaceAdmin,
  ownerLabel,
  workspaceAdmins,
} from "@/lib/perms"
import { confirm, useDb, useMe } from "@/lib/store"
import type { Db, ID, WebSite, WebSiteSpec, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  canManageSites,
  cwdError,
  emptySiteSpec,
  SITE_NAME_RE,
  liveWebSandboxes,
  SITE_STATE_LABEL,
  siteState,
  siteUrl,
  subdomainError,
  webErrorText,
  webHostingOn,
  webSandboxOf,
  type SiteState,
} from "@/lib/web"

/** Time of a log line; includes the date when it isn't from today. */
const logTime = (iso: string) =>
  new Date(iso).toDateString() === new Date().toDateString()
    ? clockTime(iso)
    : `${new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${clockTime(iso)}`

const STATE_TONE: Record<SiteState, Tone> = {
  off: "neutral",
  starting: "sky",
  running: "emerald",
  crash_loop: "rose",
  stopped: "amber",
  hosting_off: "neutral",
}

export function SiteStatePill({ state }: { state: SiteState }) {
  return (
    <Pill
      tone={STATE_TONE[state]}
      icon={state === "starting" ? <Spinner className="size-3" /> : undefined}
    >
      {SITE_STATE_LABEL[state]}
    </Pill>
  )
}

export function VisibilityPill({
  visibility,
}: {
  visibility: WebSite["visibility"]
}) {
  return visibility === "public" ? (
    <Pill
      tone="amber"
      icon={<GlobeIcon />}
      title="Anyone with the link can open it, without signing in."
    >
      Public
    </Pill>
  ) : (
    <Pill
      icon={<LockIcon />}
      title="Only members of this workspace can open it, after signing in to hortus."
    >
      Private
    </Pill>
  )
}

// ───────────────────────── editor fields ─────────────────────────

/** Editable web app settings, shared by the app dialog and the request_web_site approval card. */
export function SiteFields({
  workspaceId,
  value,
  onChange,
  idPrefix,
  siteId,
}: {
  workspaceId: ID
  value: WebSiteSpec
  onChange: (v: WebSiteSpec) => void
  idPrefix: string
  siteId?: ID
}) {
  const db = useDb()
  const w = db.workspaces.find((x) => x.id === workspaceId)
  const set = (patch: Partial<WebSiteSpec>) => onChange({ ...value, ...patch })
  const creds = db.credentials.filter(
    (c) => c.kind === "env" && w?.enabledCredentialIds.includes(c.id)
  )
  const chosen = db.credentials.filter((c) =>
    value.credentialIds.includes(c.id)
  )
  const missing = value.credentialIds.filter(
    (id) => !creds.some((c) => c.id === id)
  )
  const collisions = envCollisions(chosen)
  const sub = value.subdomain.trim().toLowerCase()
  const subTaken =
    !!sub && db.webSites.some((x) => x.id !== siteId && x.subdomain === sub)
  const portTaken = db.webSites.find(
    (x) =>
      x.workspaceId === workspaceId && x.id !== siteId && x.port === value.port
  )
  const base = db.config.web.base_domain ?? "apps.example.net"
  const current = siteId ? db.webSites.find((x) => x.id === siteId) : undefined
  const name = value.name.trim()
  const nameError =
    name && !SITE_NAME_RE.test(name)
      ? "Use only letters, digits, - and _ (no spaces)."
      : name &&
          db.webSites.some(
            (x) =>
              x.workspaceId === workspaceId &&
              x.id !== siteId &&
              x.name === name
          )
        ? "Another app in this workspace has this name."
        : null
  const [portText, setPortText] = React.useState(String(value.port))
  React.useEffect(() => {
    if (Number(portText) !== value.port)
      setPortText(
        Number.isFinite(value.port) && value.port > 0 ? String(value.port) : ""
      )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.port])

  return (
    <div className="space-y-5">
      <FieldBlock
        label="Name"
        htmlFor={`${idPrefix}-name`}
        hint="Letters, digits, - and _. Shown in lists and used by the agent to refer to the app."
        error={nameError}
      >
        <Input
          id={`${idPrefix}-name`}
          aria-invalid={!!nameError}
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="docs"
          autoComplete="off"
        />
      </FieldBlock>
      <FieldBlock
        label="Start command"
        htmlFor={`${idPrefix}-cmd`}
        hint="Runs in the folder below and keeps running. The app must listen on localhost at the port below, which is also in the PORT environment variable."
      >
        <Textarea
          id={`${idPrefix}-cmd`}
          value={value.command}
          onChange={(e) => set({ command: e.target.value })}
          rows={2}
          className="font-mono text-[0.8125rem]"
          placeholder="npm start"
          spellCheck={false}
        />
      </FieldBlock>
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <FieldBlock
          label="Folder"
          htmlFor={`${idPrefix}-cwd`}
          error={cwdError(value.cwd)}
        >
          <InputGroup>
            <InputGroupAddon>
              <InputGroupText className="font-mono text-xs">
                /workspace/
              </InputGroupText>
            </InputGroupAddon>
            <InputGroupInput
              id={`${idPrefix}-cwd`}
              value={value.cwd === "." ? "" : value.cwd}
              onChange={(e) =>
                set({ cwd: e.target.value.replace(/^\/+/, "") || "." })
              }
              placeholder="(top folder)"
              className="font-mono text-[0.8125rem]"
              spellCheck={false}
            />
          </InputGroup>
        </FieldBlock>
        <FieldBlock
          label="Port"
          htmlFor={`${idPrefix}-port`}
          error={
            !(value.port >= 1024 && value.port <= 65535)
              ? "Use 1024–65535"
              : portTaken
                ? `Used by ${portTaken.name}`
                : null
          }
        >
          <Input
            id={`${idPrefix}-port`}
            type="number"
            min={1024}
            max={65535}
            value={portText}
            onChange={(e) => {
              setPortText(e.target.value)
              set({
                port:
                  e.target.value === ""
                    ? NaN
                    : Math.trunc(Number(e.target.value)),
              })
            }}
          />
        </FieldBlock>
      </div>
      <FieldBlock
        label="Address"
        htmlFor={`${idPrefix}-sub`}
        hint={
          current
            ? "Changing it breaks links people already have."
            : "Leave empty to pick one from the name."
        }
        error={
          subdomainError(sub) ??
          (subTaken ? "This address is already taken." : null)
        }
      >
        <InputGroup>
          <InputGroupInput
            id={`${idPrefix}-sub`}
            value={value.subdomain}
            onChange={(e) => set({ subdomain: e.target.value.toLowerCase() })}
            placeholder={current?.subdomain ?? "automatic"}
            className="font-mono text-[0.8125rem]"
            spellCheck={false}
            autoComplete="off"
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText className="font-mono text-xs">
              .{base}
            </InputGroupText>
          </InputGroupAddon>
        </InputGroup>
      </FieldBlock>
      <FieldBlock label="Who can open it">
        <RadioGroup
          aria-label="Who can open it"
          value={value.visibility}
          onValueChange={(v) =>
            set({ visibility: v as WebSiteSpec["visibility"] })
          }
          className="grid gap-2 sm:grid-cols-2"
        >
          {(
            [
              [
                "private",
                "Workspace members",
                "People in this workspace, after signing in to hortus.",
                <LockIcon key="i" />,
              ],
              [
                "public",
                "Anyone with the link",
                "No sign-in. Search engines and strangers can reach it.",
                <GlobeIcon key="i" />,
              ],
            ] as const
          ).map(([v, label, desc, icon]) => (
            <label
              key={v}
              htmlFor={`${idPrefix}-vis-${v}`}
              className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/50"
            >
              <RadioGroupItem
                id={`${idPrefix}-vis-${v}`}
                value={v}
                className="mt-0.5"
              />
              <span>
                <span className="flex items-center gap-1.5 font-medium [&_svg]:size-3.5">
                  {icon} {label}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {desc}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>
        {value.visibility === "public" && (
          <div className="mt-2">
            <Callout tone="amber" title="Public apps are on the open internet">
              hortus limits traffic, but bugs in the app itself (such as missing
              logins or showing files it shouldn't) are exposed to everyone.
              Don't give a public app credentials it doesn't need, and keep
              sensitive work in a separate workspace.
            </Callout>
          </div>
        )}
      </FieldBlock>
      <FieldBlock
        label="Credentials (optional)"
        hint="Their values become environment variables for this app only. Only API key credentials turned on for this workspace can be used."
      >
        {creds.length === 0 && missing.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-2.5 text-[0.8125rem] text-muted-foreground">
            No API key credentials are turned on for this workspace.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border" aria-label="Credentials">
            {creds.map((c) => {
              const id = `${idPrefix}-cred-${c.id}`
              return (
                <li key={c.id} className="flex items-start gap-2.5 px-3 py-2">
                  <Checkbox
                    id={id}
                    className="mt-0.5"
                    checked={value.credentialIds.includes(c.id)}
                    onCheckedChange={(on) =>
                      set({
                        credentialIds: on
                          ? [...value.credentialIds, c.id]
                          : value.credentialIds.filter((x) => x !== c.id),
                      })
                    }
                  />
                  <label
                    htmlFor={id}
                    className="min-w-0 flex-1 cursor-pointer text-sm"
                  >
                    <span className="font-mono text-[0.8125rem] font-medium">
                      {c.name}
                    </span>
                    <span className="block truncate font-mono text-xs text-muted-foreground">
                      {c.env.map((e) => e.key).join(", ")}
                    </span>
                  </label>
                </li>
              )
            })}
            {missing.map((id) => (
              <li
                key={id}
                className="flex items-center gap-2.5 px-3 py-2 text-sm text-muted-foreground"
              >
                <Checkbox
                  checked
                  onCheckedChange={() =>
                    set({
                      credentialIds: value.credentialIds.filter(
                        (x) => x !== id
                      ),
                    })
                  }
                  aria-label="Remove unavailable credential"
                />
                {db.credentials.find((c) => c.id === id)?.name ??
                  "Deleted credential"}{" "}
                — not available in this workspace
              </li>
            ))}
          </ul>
        )}
        {collisions.length > 0 && (
          <p className="mt-1.5 text-xs text-destructive">
            {collisions[0].key} is set by both “{collisions[0].names[0]}” and “
            {collisions[0].names[1]}”. Pick only one.
          </p>
        )}
      </FieldBlock>
    </div>
  )
}

/** Live problems that should block saving, mirroring the server's checks. */
export function siteSpecProblems(
  db: Db,
  workspaceId: ID,
  v: WebSiteSpec,
  siteId?: ID
): boolean {
  const sub = v.subdomain.trim().toLowerCase()
  const creds = db.credentials.filter((c) => v.credentialIds.includes(c.id))
  const name = v.name.trim()
  return (
    !SITE_NAME_RE.test(name) ||
    db.webSites.some(
      (x) => x.workspaceId === workspaceId && x.id !== siteId && x.name === name
    ) ||
    !v.command.trim() ||
    !!cwdError(v.cwd) ||
    !!subdomainError(sub) ||
    !(v.port >= 1024 && v.port <= 65535) ||
    (!!sub &&
      db.webSites.some((x) => x.id !== siteId && x.subdomain === sub)) ||
    db.webSites.some(
      (x) =>
        x.workspaceId === workspaceId && x.id !== siteId && x.port === v.port
    ) ||
    envCollisions(creds).length > 0
  )
}

export const confirmPublic = () =>
  confirm({
    title: "Make this app public?",
    description: (
      <>
        <p>
          Anyone who has or guesses the link can open it without signing in,
          including people outside your organization.
        </p>
        <p className="mt-2">
          Check that the app has its own login if it shows anything private, and
          that it doesn't serve files it shouldn't from the workspace.
        </p>
      </>
    ),
    confirmText: "Make public",
  })

export function SiteDialog({
  workspaceId,
  site,
  open,
  onClose,
}: {
  workspaceId: ID
  site: WebSite | null
  open: boolean
  onClose: () => void
}) {
  const db = useDb()
  const me = useMe()
  const [spec, setSpec] = React.useState<WebSiteSpec>(emptySiteSpec)
  const [enabled, setEnabled] = React.useState(true)
  const uidp = React.useId()

  React.useEffect(() => {
    if (!open) return
    if (site) {
      setSpec({
        name: site.name,
        subdomain: site.subdomain,
        command: site.command,
        port: site.port,
        cwd: site.cwd,
        visibility: site.visibility,
        credentialIds: [...site.credentialIds],
      })
      setEnabled(site.enabled)
    } else {
      const used = new Set(
        db.webSites
          .filter((x) => x.workspaceId === workspaceId)
          .map((x) => x.port)
      )
      let port = 3000
      while (used.has(port)) port++
      setSpec({ ...emptySiteSpec(), port })
      setEnabled(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, site?.id])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const next =
      site && !spec.subdomain.trim()
        ? { ...spec, subdomain: site.subdomain }
        : spec
    if (
      spec.visibility === "public" &&
      site?.visibility !== "public" &&
      !(await confirmPublic())
    )
      return
    if (
      site &&
      next.subdomain.trim().toLowerCase() !== site.subdomain &&
      !(await confirm({
        title: "Change the address?",
        description: `Links to ${site.subdomain} will stop working. People need the new address.`,
        confirmText: "Change address",
      }))
    )
      return
    if (
      site?.enabled &&
      !enabled &&
      !(await confirm({
        title: `Turn off ${site.name}?`,
        description:
          "The app stops and its address shows “not found” until it's turned on again.",
        confirmText: "Turn off",
      }))
    )
      return
    const r = saveSite(workspaceId, site?.id ?? null, next, enabled, me.id)
    if (
      toastResult(
        r,
        site ? "Saved" : enabled ? "App added. It's starting…" : "App added"
      )
    )
      onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={(e) => void submit(e)}>
          <DialogHeader>
            <DialogTitle>
              {site ? `Edit ${site.name}` : "New web app"}
            </DialogTitle>
            <DialogDescription>
              Run a web app, API or dashboard from this workspace's files, at
              its own address.
            </DialogDescription>
          </DialogHeader>
          <div className="my-5">
            <SiteFields
              idPrefix={uidp}
              workspaceId={workspaceId}
              value={spec}
              onChange={setSpec}
              siteId={site?.id}
            />
          </div>
          <div className="mb-5 flex items-start justify-between gap-4 rounded-lg border px-3 py-2.5">
            <label htmlFor={`${uidp}-on`} className="text-sm">
              <span className="font-medium">
                {site ? "Turned on" : "Start it now"}
              </span>
              <span className="block text-xs text-muted-foreground">
                {site?.enabled
                  ? "Saving restarts the app if you changed how it starts. Changing the port or address closes open connections."
                  : "When off, the app is saved but not running."}
              </span>
            </label>
            <Switch
              id={`${uidp}-on`}
              checked={enabled}
              onCheckedChange={setEnabled}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={siteSpecProblems(db, workspaceId, spec, site?.id)}
            >
              {site ? "Save" : "Add app"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ───────────────────────── logs ─────────────────────────

export function LogsDialog({
  siteId,
  onClose,
}: {
  siteId: ID | null
  onClose: () => void
}) {
  const db = useDb()
  const site = db.webSites.find((x) => x.id === siteId)
  const boxRef = React.useRef<HTMLDivElement>(null)
  const stick = React.useRef(true)
  const [errorsOnly, setErrorsOnly] = React.useState(false)
  const lines = (site?.logs ?? []).filter(
    (l) => !errorsOnly || l.stream === "err"
  )
  const count = lines.length
  React.useEffect(() => {
    stick.current = true
  }, [siteId])
  React.useEffect(() => {
    const el = boxRef.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [count, siteId, errorsOnly])
  const state = site ? siteState(db, site) : "off"
  const canRestart =
    !!site?.enabled && (state === "running" || state === "crash_loop")
  return (
    <Dialog open={!!site} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            Logs: {site?.name} {site && <SiteStatePill state={state} />}
          </DialogTitle>
          <DialogDescription>
            What the app printed, newest at the bottom. Values of secret
            credentials are hidden. The last 2,000 lines are kept, even after a
            crash.
          </DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-2 text-[0.8125rem]">
          <Switch checked={errorsOnly} onCheckedChange={setErrorsOnly} /> Errors
          only
        </label>
        <div
          ref={boxRef}
          onScroll={(e) => {
            const el = e.currentTarget
            stick.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 24
          }}
          tabIndex={0}
          role="log"
          aria-live="polite"
          aria-label={`Logs of ${site?.name ?? "app"}`}
          className="max-h-[55dvh] min-h-48 overflow-auto rounded-lg border bg-zinc-950 px-3 py-2 font-mono text-xs leading-relaxed text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {count === 0 ? (
            <p className="text-zinc-400">
              {errorsOnly ? "No errors." : "Nothing yet."}
            </p>
          ) : (
            lines.map((l, i) => (
              <div key={i} className="flex gap-3 whitespace-pre-wrap">
                <span
                  className="shrink-0 text-zinc-500 select-none"
                  title={fullTime(l.at)}
                >
                  {logTime(l.at)}
                </span>
                <span
                  className={cn(
                    "min-w-0 break-all",
                    l.stream === "err" && "text-rose-300"
                  )}
                >
                  {l.stream === "err" && (
                    <span className="sr-only">Error: </span>
                  )}
                  {l.text}
                </span>
              </div>
            ))
          )}
        </div>
        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <span className="flex items-center gap-2">
            <DemoTag />
            <Button
              variant="outline"
              size="sm"
              disabled={!site?.enabled || state !== "running"}
              onClick={() => site && simulateSiteCrash(site.id)}
            >
              Simulate a crash
            </Button>
          </span>
          <span className="flex items-center gap-2">
            <CopyButton
              text={lines.map((l) => `${l.at}  ${l.text}`).join("\n")}
              label={errorsOnly ? "Copy errors" : "Copy logs"}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={!canRestart}
              onClick={() =>
                site && toastResult(restartSite(site.id), "Restarting…")
              }
            >
              <RotateCwIcon /> Restart app
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ───────────────────────── list of apps ─────────────────────────

export function WebSitesList({
  w,
  showAdd = true,
}: {
  w: Workspace
  showAdd?: boolean
}) {
  const db = useDb()
  const me = useMe()
  const admin = canManageSites(db, me, w)
  const member = isMember(db, me, w)
  const hosting = webHostingOn(db)
  const sites = db.webSites.filter((x) => x.workspaceId === w.id)
  const [editing, setEditing] = React.useState<WebSite | null>(null)
  const [adding, setAdding] = React.useState(false)
  const [logsOf, setLogsOf] = React.useState<ID | null>(null)
  const full = sites.length >= db.config.web.max_sites_per_workspace

  const toggle = async (site: WebSite, on: boolean) => {
    if (!on) {
      const ok = await confirm({
        title: `Turn off ${site.name}?`,
        description:
          "The app stops and its address shows “not found” until it's turned on again. Its settings and logs are kept.",
        confirmText: "Turn off",
      })
      if (!ok) return
    }
    toastResult(
      setSiteEnabled(site.id, on),
      on ? "Turned on. It's starting…" : "Turned off"
    )
  }
  const remove = async (site: WebSite) => {
    const ok = await confirm({
      title: `Delete ${site.name}?`,
      description:
        "The app stops, its address stops working and its logs are deleted. Files in the workspace are not touched.",
      confirmText: "Delete app",
      destructive: true,
    })
    if (!ok) return
    deleteSite(site.id)
    toast.success("App deleted")
  }

  const add = showAdd && admin && hosting && (
    <Button
      onClick={() => setAdding(true)}
      disabled={full}
      title={
        full
          ? `A workspace can have at most ${db.config.web.max_sites_per_workspace} web apps.`
          : undefined
      }
    >
      <PlusIcon /> New web app
    </Button>
  )

  return (
    <>
      {sites.length === 0 ? (
        <EmptyState
          icon={<GlobeIcon />}
          title="No web apps yet"
          description={
            !hosting
              ? "Web hosting is turned off on this hortus server."
              : admin
                ? "Add one here, or ask the agent in a session to host what it built."
                : "Ask the agent in a session to host what it built. A Workspace Admin approves it."
          }
          action={add || undefined}
        />
      ) : (
        <>
          {add && <div className="mb-3 flex justify-end">{add}</div>}
          <ul className="divide-y rounded-xl border bg-card">
            {sites.map((site) => {
              const state = siteState(db, site)
              const url = siteUrl(db, site)
              const credNames = site.credentialIds.map(
                (id) =>
                  db.credentials.find((c) => c.id === id)?.name ??
                  "deleted credential"
              )
              const canRestart =
                member &&
                site.enabled &&
                (state === "running" || state === "crash_loop")
              return (
                <li
                  key={site.id}
                  className="flex flex-wrap items-start gap-3 px-4 py-3"
                >
                  <GlobeIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {site.name}
                      <VisibilityPill visibility={site.visibility} />
                      <SiteStatePill state={state} />
                    </p>
                    {url ? (
                      <span className="mt-0.5 flex max-w-full items-center gap-0.5">
                        {state === "running" ? (
                          <a
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-w-0 items-center gap-1 truncate font-mono text-xs text-sky-700 underline-offset-2 hover:underline dark:text-sky-400"
                          >
                            {url.replace(/^https?:\/\//, "")}{" "}
                            <ExternalLinkIcon className="size-3 shrink-0" />
                          </a>
                        ) : (
                          <span className="truncate font-mono text-xs text-muted-foreground">
                            {url.replace(/^https?:\/\//, "")}
                          </span>
                        )}
                        <CopyButton
                          text={url}
                          label={`Copy address of ${site.name}`}
                          className="size-6"
                        />
                      </span>
                    ) : null}
                    <p
                      className="mt-0.5 truncate text-xs text-muted-foreground"
                      title={site.command}
                    >
                      Port {site.port} · /workspace
                      {site.cwd === "." ? "" : `/${site.cwd}`} ·{" "}
                      <span className="font-mono">{site.command}</span>
                    </p>
                    {credNames.length > 0 && (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Credentials: {credNames.join(", ")}
                      </p>
                    )}
                    {state === "crash_loop" && (
                      <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">
                        The app keeps exiting
                        {site.exitCode != null
                          ? ` (exit code ${site.exitCode})`
                          : ""}
                        , so hortus stopped restarting it. Check the logs, fix
                        the problem, then restart it.
                      </p>
                    )}
                    {!site.enabled && site.lastError && (
                      <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">
                        {webErrorText(site.lastError)}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {member && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setLogsOf(site.id)}
                      >
                        <ScrollTextIcon /> Logs
                      </Button>
                    )}
                    {(member || admin) && (
                      <RowMenu label={`Actions for ${site.name}`}>
                        {url && state === "running" && (
                          <DropdownMenuItem asChild>
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <ExternalLinkIcon /> Open
                            </a>
                          </DropdownMenuItem>
                        )}
                        {member && (
                          <DropdownMenuItem
                            disabled={!canRestart}
                            onSelect={() =>
                              toastResult(restartSite(site.id), "Restarting…")
                            }
                          >
                            <RotateCwIcon /> Restart app
                          </DropdownMenuItem>
                        )}
                        {admin && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              disabled={!hosting}
                              onSelect={() => setEditing(site)}
                            >
                              <PencilIcon /> Edit
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={!site.enabled && !hosting}
                              onSelect={() => void toggle(site, !site.enabled)}
                            >
                              <PowerIcon />{" "}
                              {site.enabled ? "Turn off" : "Turn on"}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => void remove(site)}
                            >
                              <Trash2Icon /> Delete
                            </DropdownMenuItem>
                          </>
                        )}
                      </RowMenu>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
          {!admin && member && (
            <p className="mt-2 text-xs text-muted-foreground">
              Only Workspace Admins can add, change or turn off apps. Anyone in
              the workspace can restart them and read their logs.
            </p>
          )}
          {!member && (
            <p className="mt-2 text-xs text-muted-foreground">
              Logs and restarting are only available to members of this
              workspace.
            </p>
          )}
        </>
      )}
      <SiteDialog
        workspaceId={w.id}
        site={editing}
        open={adding || !!editing}
        onClose={() => (setAdding(false), setEditing(null))}
      />
      <LogsDialog siteId={logsOf} onClose={() => setLogsOf(null)} />
    </>
  )
}

// ───────────────────────── web sandbox ─────────────────────────

function sandboxSummary(
  db: Db,
  w: Workspace
): { tone: Tone; label: string; detail: string } {
  const vm = webSandboxOf(db, w.id)
  const on = db.webSites.filter(
    (x) => x.workspaceId === w.id && x.enabled
  ).length
  if (!vm || vm.status === "stopped") {
    if (vm?.error)
      return { tone: "amber", label: "Stopped", detail: webErrorText(vm.error) }
    return {
      tone: "neutral",
      label: "Not running",
      detail: on
        ? "Start it to bring the turned-on apps online."
        : "It starts by itself when an app is turned on.",
    }
  }
  if (vm.status === "starting")
    return {
      tone: "sky",
      label: "Starting",
      detail: "Apps are reachable in a few seconds.",
    }
  return {
    tone: "emerald",
    label: "Running",
    detail: `Since ${relTime(vm.since)} · ${plural(on, "app")} turned on`,
  }
}

/** Status and Start / Restart / Stop controls for a workspace's web sandbox. */
export function WebSandboxPanel({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const can = isWorkspaceAdmin(db, me, w) || isSysAdmin(me)
  const vmRunning = webSandboxOf(db, w.id)?.status === "running"
  const vm = webSandboxOf(db, w.id)
  const live = !!vm && vm.status !== "stopped"
  const on = db.webSites.some((x) => x.workspaceId === w.id && x.enabled)
  const sum = sandboxSummary(db, w)
  const c = db.config.vm

  const stop = async () => {
    const ok = await confirm({
      title: "Stop the web sandbox?",
      description:
        "Every app in this workspace goes offline and open connections close. The apps stay turned on and come back when you start the sandbox again.",
      confirmText: "Stop",
      destructive: true,
    })
    if (!ok) return
    stopWebSandbox(w.id, me.id)
    toast.success("Web sandbox stopped")
  }
  const restart = async () => {
    const ok = await confirm({
      title: "Restart the web sandbox?",
      description:
        "Every app in this workspace restarts from scratch and is unavailable for a few seconds. Use this if apps are stuck; to restart a single app, use Restart app in its menu instead.",
      confirmText: "Restart",
    })
    if (ok) toastResult(restartWebSandbox(w.id), "Restarting…")
  }

  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <ServerIcon className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
            Web sandbox{" "}
            <Pill
              tone={sum.tone}
              icon={
                vm?.status === "starting" ? (
                  <Spinner className="size-3" />
                ) : undefined
              }
            >
              {sum.label}
            </Pill>
          </p>
          <p className="text-xs text-muted-foreground">{sum.detail}</p>
        </div>
        {can && webHostingOn(db) && (
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {!live ? (
              <Button
                variant="outline"
                size="sm"
                disabled={!on}
                onClick={() => toastResult(startWebSandbox(w.id), "Starting…")}
              >
                <CirclePlayIcon /> Start
              </Button>
            ) : (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={vm?.status === "starting"}
                  onClick={() => void restart()}
                >
                  <RotateCwIcon /> Restart
                </Button>
                <Button variant="outline" size="sm" onClick={() => void stop()}>
                  <CircleStopIcon /> Stop
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
        {can && vmRunning && (
          <span className="float-right ml-2 inline-flex items-center gap-1.5">
            <DemoTag />
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              onClick={() => simulateWebSandboxCrash(w.id)}
            >
              Simulate sandbox crash
            </button>
          </span>
        )}
        All apps in this workspace share one sandbox with{" "}
        {plural(c.web_cpus, "CPU core")} and{" "}
        {c.web_mem_mb >= 1024
          ? `${+(c.web_mem_mb / 1024).toFixed(1)} GB`
          : `${c.web_mem_mb} MB`}{" "}
        of memory. It can read and change /workspace, but not caches, uploads or
        members' home folders.
      </p>
    </div>
  )
}

/** Server-wide list of running web sandboxes (System Admin overview). */
export function WebSandboxesList() {
  const db = useDb()
  const live = liveWebSandboxes(db)
  if (live.length === 0)
    return (
      <EmptyState icon={<ServerIcon />} title="No web sandboxes are running." />
    )
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {live.map((vm) => {
        const w = db.workspaces.find((x) => x.id === vm.workspaceId)
        if (!w) return null
        const apps = db.webSites.filter(
          (x) => x.workspaceId === w.id && x.enabled
        )
        const pub = apps.filter((x) => x.visibility === "public").length
        return (
          <li
            key={vm.workspaceId}
            className="flex flex-wrap items-center gap-3 px-4 py-3"
          >
            <ServerIcon className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                <Link
                  to={`/settings/workspace/${w.id}/web`}
                  className="hover:underline"
                >
                  {w.name}
                </Link>
                <Pill tone={vm.status === "running" ? "emerald" : "sky"}>
                  {vm.status === "running" ? "Running" : "Starting"}
                </Pill>
                {pub > 0 && <Pill tone="amber">{pub} public</Pill>}
              </p>
              <p className="text-xs text-muted-foreground">
                {ownerLabel(db, w)} ·{" "}
                {apps.map((a) => a.name).join(", ") || "no apps"} · since{" "}
                {relTime(vm.since)}
              </p>
            </div>
            <AdminSandboxButtons w={w} />
          </li>
        )
      })}
    </ul>
  )
}

function AdminSandboxButtons({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const stop = async () => {
    const ok = await confirm({
      title: `Stop the web sandbox of ${w.name}?`,
      description: `All of its apps go offline until a Workspace Admin or System Admin starts it again.${workspaceAdmins(db, w).includes(me.id) ? "" : " Its Workspace Admins are notified that a System Admin stopped it."}`,
      confirmText: "Stop",
      destructive: true,
    })
    if (!ok) return
    stopWebSandbox(w.id, me.id)
    toast.success("Web sandbox stopped")
  }
  const restart = async () => {
    const ok = await confirm({
      title: `Restart the web sandbox of ${w.name}?`,
      description:
        "All of its apps restart from scratch and are unavailable for a few seconds.",
      confirmText: "Restart",
    })
    if (ok) toastResult(restartWebSandbox(w.id), "Restarting…")
  }
  return (
    <span className="flex items-center gap-1.5">
      <Button variant="outline" size="sm" onClick={() => void restart()}>
        <RotateCwIcon /> Restart
      </Button>
      <Button variant="outline" size="sm" onClick={() => void stop()}>
        <CircleStopIcon /> Stop
      </Button>
    </span>
  )
}
