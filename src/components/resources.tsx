import {
  ChevronDownIcon,
  CookieIcon,
  KeyRoundIcon,
  LockIcon,
  MonitorIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlugIcon,
  PlusIcon,
  RefreshCwIcon,
  RotateCwIcon,
  Trash2Icon,
  WifiIcon,
} from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { AclEditor, ConfidentialityField, FieldBlock, KeyValueEditor, StringListEditor, type KV } from "@/components/editors"
import { Callout, ConfBadge, EmptyState, IntegrityBadge, Pill, ScopeBadge } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { deleteCredential, deleteMcpServer, saveCredential, saveMcpServer } from "@/lib/actions"
import { relTime } from "@/lib/format"
import { canEditScoped, creatableScopes, isMember, isSysAdmin, scopeLabel, scopeOk } from "@/lib/perms"
import { confirm, useDb, useMe } from "@/lib/store"
import type { Confidentiality, Credential, Integrity, McpServer, Principal, Scope, StorageDomain } from "@/lib/types"
import { cn } from "@/lib/utils"

const DIALOG = "flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-xl"
const BODY = "min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4"

function ScopeSelect({
  value,
  onChange,
  scopes,
  disabled,
  id,
}: {
  value: Scope
  onChange: (s: Scope) => void
  scopes: Scope[]
  disabled?: boolean
  id: string
}) {
  const db = useDb()
  return (
    <Select value={value} onValueChange={(v) => onChange(v as Scope)} disabled={disabled || scopes.length <= 1}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {scopes.map((s) => (
          <SelectItem key={s} value={s}>
            {scopeLabel(db, s)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function scopeHint(scope: Scope) {
  if (scope === "global") return "Managed by System Admins. Can be turned on for any workspace whose members are all allowed to use it."
  if (scope.startsWith("group:")) return "Can only be turned on for this group's workspaces. Any admin of the group can edit it."
  return "Can only be turned on for your personal workspaces."
}

function AccessFields({
  scope,
  confidentiality,
  setConfidentiality,
  acl,
  setAcl,
  idPrefix,
}: {
  scope: Scope
  confidentiality: Confidentiality
  setConfidentiality: (c: Confidentiality) => void
  acl: Principal[]
  setAcl: (a: Principal[]) => void
  idPrefix: string
}) {
  const me = useMe()
  const sys = isSysAdmin(me)
  // Personal and group entries always belong to their owner; only global ones need an audience.
  if (scope !== "global") return null
  return (
    <>
      <FieldBlock label="Who can use it">
        <ConfidentialityField
          idPrefix={idPrefix}
          value={confidentiality}
          onChange={setConfidentiality}
          publicDisabled={!sys && "Only System Admins can make entries public"}
        />
      </FieldBlock>
      {confidentiality === "PRIVATE" && scope === "global" && (
        <FieldBlock label="Access list" hint="Who may use this. It can be enabled on a workspace only if every member of that workspace is listed.">
          <AclEditor value={acl} onChange={setAcl} />
        </FieldBlock>
      )}
    </>
  )
}

// ───────────────────────── credential dialog ─────────────────────────

export function CredentialDialog({
  open,
  onOpenChange,
  credential,
  defaultScope,
  scopes,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  credential?: Credential | null
  defaultScope: Scope
  scopes: Scope[]
}) {
  const me = useMe()
  const [name, setName] = React.useState("")
  const [description, setDescription] = React.useState("")
  const [scope, setScope] = React.useState<Scope>(defaultScope)
  const [env, setEnv] = React.useState<KV[]>([])
  const [domains, setDomains] = React.useState<string[]>([])
  const [confidentiality, setConfidentiality] = React.useState<Confidentiality>("PRIVATE")
  const [acl, setAcl] = React.useState<Principal[]>([])
  const [error, setError] = React.useState<string | null>(null)
  const kind = credential?.kind ?? "env"

  React.useEffect(() => {
    if (!open) return
    setName(credential?.name ?? "")
    setDescription(credential?.description ?? "")
    setScope(credential?.scope ?? defaultScope)
    setEnv(credential?.env.map((e) => ({ ...e, value: e.secret ? "" : e.value })) ?? [{ key: "", value: "", secret: true }])
    setDomains(credential?.targetDomains ?? [])
    setConfidentiality(credential?.confidentiality ?? "PRIVATE")
    setAcl(credential?.acl ?? [])
    setError(null)
  }, [open, credential, defaultScope])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const r = saveCredential(
      {
        id: credential?.id ?? null,
        scope,
        name,
        kind,
        description,
        confidentiality,
        targetDomains: kind === "storage_state" ? domains : [],
        env:
          kind === "env"
            ? env.filter((x) => x.key || x.value).map((x) => (x.value === "" ? { ...x, value: credential?.env.find((o) => o.key === x.key)?.value ?? "" } : x))
            : [],
        storage: credential?.storage ?? [],
        acl,
      },
      me.id,
    )
    if (!r.ok) return setError(r.error)
    toast.success(credential ? "Credential updated. Warm sessions receive the new values immediately." : "Credential created")
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={DIALOG}>
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>{credential ? `Edit ${credential.name}` : "New API key or token"}</DialogTitle>
          <DialogDescription>
            {kind === "env"
              ? "The agent gets these as environment variables while it works. Values marked secret are hidden from everything it prints."
              : "A saved browser login (cookies) that the agent's browser uses to stay signed in."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className={BODY}>
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldBlock label="Name" htmlFor="cred-name" hint="Letters, digits, - and _. Shown to the agent.">
                <Input
                  id="cred-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="github-push"
                  className="font-mono text-[0.8125rem]"
                  autoComplete="off"
                  required
                />
              </FieldBlock>
              <FieldBlock label="Owner" htmlFor="cred-scope" hint={credential ? "The owner can't be changed later." : undefined}>
                <ScopeSelect id="cred-scope" value={scope} onChange={setScope} scopes={credential ? [credential.scope] : scopes} disabled={!!credential} />
              </FieldBlock>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">{scopeHint(scope)}</p>
            <FieldBlock label="Description" htmlFor="cred-desc" hint="Shown to the agent so it knows when to request this credential.">
              <Input id="cred-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Push + PR on acme/api" />
            </FieldBlock>
            {kind === "env" ? (
              <FieldBlock
                label="Keys and values"
                hint={`The agent receives these as environment variables. Turn “Secret” off for plain settings such as AWS_REGION so they are not hidden in its output.${credential ? " Stored secret values are never shown; leave a value empty to keep it." : ""}`}
              >
                <KeyValueEditor
                  value={env}
                  onChange={setEnv}
                  keyLabel="Name"
                  keyPlaceholder="GH_TOKEN"
                  valuePlaceholder={credential ? "•••• (unchanged)" : "value"}
                  addLabel="Add variable"
                />
              </FieldBlock>
            ) : (
              <>
                <FieldBlock label="Sites" hint="Only the sign-in data for these sites (and their subdomains) is kept.">
                  <StringListEditor
                    label="Target domain"
                    value={domains}
                    onChange={setDomains}
                    placeholder="grafana.acme.dev"
                    validate={(v) => (/^\.?[a-z0-9.-]+\.[a-z]{2,}$/i.test(v) ? null : "Enter a domain such as acme.dev.")}
                  />
                </FieldBlock>
                <div className="rounded-lg border">
                  <p className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">Stored session</p>
                  <ul className="divide-y text-sm">
                    {(credential?.storage ?? []).map((s) => (
                      <li key={s.domain} className="flex items-center gap-3 px-3 py-1.5">
                        <CookieIcon className="size-3.5 text-muted-foreground" />
                        <span className="font-mono text-[0.8125rem]">{s.domain}</span>
                        <span className="ml-auto text-xs text-muted-foreground">saved sign-in data ({s.cookies} cookies)</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )}
            <AccessFields
              idPrefix="cred-conf"
              scope={scope}
              confidentiality={confidentiality}
              setConfidentiality={setConfidentiality}
              acl={acl}
              setAcl={setAcl}
            />
            {error && (
              <Callout tone="rose" title="Could not save">
                {error}
              </Callout>
            )}
          </div>
          <DialogFooter className="border-t px-5 py-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">{credential ? "Save changes" : "Create credential"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ───────────────────────── Login VM dialog ─────────────────────────

function mockStorage(domains: string[]): StorageDomain[] {
  return domains.map((d) => {
    const h = [...d].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7)
    return { domain: d.replace(/^\./, ""), cookies: 3 + (h % 9), origins: 1 + (h % 3) }
  })
}

type LoginStep = "setup" | "booting" | "browser" | "preview"

export function LoginVmDialog({
  open,
  onOpenChange,
  credential,
  defaultScope,
  scopes,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  credential?: Credential | null
  defaultScope: Scope
  scopes: Scope[]
}) {
  const db = useDb()
  const me = useMe()
  const [step, setStep] = React.useState<LoginStep>("setup")
  const [method, setMethod] = React.useState<"vm" | "import">("vm")
  const [scope, setScope] = React.useState<Scope>(defaultScope)
  const [workspaceId, setWorkspaceId] = React.useState<string>("none")
  const [url, setUrl] = React.useState("https://")
  const [name, setName] = React.useState("")
  const [description, setDescription] = React.useState("")
  const [domains, setDomains] = React.useState<string[]>([])
  const [confidentiality, setConfidentiality] = React.useState<Confidentiality>("PRIVATE")
  const [acl, setAcl] = React.useState<Principal[]>([])
  const [json, setJson] = React.useState("")
  const [signedIn, setSignedIn] = React.useState(false)
  const [connected, setConnected] = React.useState(true)
  const [left, setLeft] = React.useState(15 * 60)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setStep("setup")
    setMethod("vm")
    setScope(credential?.scope ?? defaultScope)
    setWorkspaceId("none")
    setUrl(credential?.targetDomains[0] ? `https://${credential.targetDomains[0].replace(/^\./, "")}` : "https://")
    setName(credential?.name ?? "")
    setDescription(credential?.description ?? "")
    setDomains(credential?.targetDomains ?? [])
    setConfidentiality(credential?.confidentiality ?? "PRIVATE")
    setAcl(credential?.acl ?? [])
    setJson("")
    setSignedIn(false)
    setConnected(true)
    setLeft(15 * 60)
    setError(null)
  }, [open, credential, defaultScope])

  React.useEffect(() => {
    if (!open || (step !== "browser" && step !== "preview")) return
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(t)
  }, [open, step])

  React.useEffect(() => {
    if (left === 0 && open && (step === "browser" || step === "preview")) {
      toast.error("The secure browser closed after 15 minutes. Nothing was saved.")
      onOpenChange(false)
    }
  }, [left, open, step, onOpenChange])

  const workspaces = db.workspaces.filter((w) => (isMember(db, me, w) || isSysAdmin(me)) && scopeOk(w, scope))
  const host = (() => {
    try {
      return new URL(url).hostname
    } catch {
      return ""
    }
  })()

  const boot = () => {
    setError(null)
    if (method === "import") {
      try {
        const parsed = JSON.parse(json) as { cookies?: { domain?: string }[] }
        const found = [...new Set((parsed.cookies ?? []).map((c) => (c.domain ?? "").replace(/^\./, "")).filter(Boolean))]
        if (!found.length) return setError("No cookies were found in this file.")
        if (!domains.length) setDomains(found)
        setStep("preview")
      } catch {
        setError("This is not a valid Playwright storage-state file.")
      }
      return
    }
    if (!host) return setError("Enter the sign-in page URL, starting with https://.")
    if (!domains.length) setDomains([host])
    setStep("booting")
    setTimeout(() => setStep("browser"), 1600)
  }

  const save = () => {
    const r = saveCredential(
      {
        id: credential?.id ?? null,
        scope,
        name,
        kind: "storage_state",
        description,
        confidentiality,
        targetDomains: domains,
        env: [],
        storage: mockStorage(domains),
        acl,
      },
      me.id,
    )
    if (!r.ok) return setError(r.error)
    toast.success(credential ? "Browser login refreshed." : "Browser login saved.")
    onOpenChange(false)
  }

  const mm = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o && (step === "browser" || step === "preview") && method === "vm") toast.message("Secure browser closed. Nothing was saved.")
        onOpenChange(o)
      }}
    >
      <DialogContent className={cn(DIALOG, step === "browser" && "sm:max-w-3xl")}>
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>{credential ? `Refresh ${credential.name}` : "New browser login"}</DialogTitle>
          <DialogDescription>
            {step === "setup" &&
              "Sign in once in a temporary, isolated browser. hortus saves the login for the sites you choose, then throws the browser away."}
            {step === "booting" && "Starting a secure browser…"}
            {step === "browser" && "Sign in below, including any 2FA or SSO. Nothing is saved until you confirm."}
            {step === "preview" && "Review what will be stored before saving."}
          </DialogDescription>
        </DialogHeader>

        {step === "setup" && (
          <div className={BODY}>
            {!credential && (
              <Tabs value={method} onValueChange={(v) => setMethod(v as "vm" | "import")}>
                <TabsList>
                  <TabsTrigger value="vm">
                    <MonitorIcon /> Sign in with a secure browser
                  </TabsTrigger>
                  <TabsTrigger value="import">Import a file (advanced)</TabsTrigger>
                </TabsList>
              </Tabs>
            )}
            {!credential && (
              <FieldBlock label="Owner" htmlFor="lvm-scope" hint={scopeHint(scope)}>
                <ScopeSelect id="lvm-scope" value={scope} onChange={(s) => (setScope(s), setWorkspaceId("none"))} scopes={scopes} />
              </FieldBlock>
            )}
            {method === "vm" ? (
              <>
                <FieldBlock label="Sign-in page" htmlFor="lvm-url">
                  <Input id="lvm-url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://grafana.acme.dev/login" />
                </FieldBlock>
                <FieldBlock
                  label="Network access"
                  htmlFor="lvm-ws"
                  hint="Pick a workspace only if the site is on an internal network that workspace is allowed to reach."
                >
                  <Select value={workspaceId} onValueChange={setWorkspaceId}>
                    <SelectTrigger id="lvm-ws" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Public internet only</SelectItem>
                      {workspaces.map((w) => (
                        <SelectItem key={w.id} value={w.id}>
                          Use network rules of “{w.name}”
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FieldBlock>
              </>
            ) : (
              <FieldBlock label="Playwright storage state (JSON)" htmlFor="lvm-json" hint="Paste the output of Playwright's context.storageState().">
                <Textarea
                  id="lvm-json"
                  value={json}
                  onChange={(e) => setJson(e.target.value)}
                  rows={7}
                  placeholder={'{ "cookies": [ { "name": "session", "domain": ".acme.dev", … } ], "origins": [] }'}
                  className="font-mono text-xs"
                />
              </FieldBlock>
            )}
            {error && <Callout tone="rose">{error}</Callout>}
          </div>
        )}

        {step === "booting" && (
          <div className="flex flex-col items-center gap-3 px-5 py-14 text-sm text-muted-foreground" role="status">
            <Spinner className="size-5" />
            Starting the secure browser…
          </div>
        )}

        {step === "browser" && (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Pill tone={connected ? "emerald" : "amber"} icon={<WifiIcon />}>
                {connected ? "Connected" : "Disconnected"}
              </Pill>
              <span aria-live="off">Closes in {mm}</span>
              <Button
                variant="ghost"
                size="xs"
                className="ml-auto"
                onClick={() => {
                  setConnected(false)
                  setTimeout(() => setConnected(true), 900)
                }}
              >
                <RotateCwIcon /> Reconnect display
              </Button>
            </div>
            <div className="overflow-hidden rounded-lg border bg-neutral-100 dark:bg-neutral-900" role="group" aria-label="Secure remote browser">
              <div className="flex items-center gap-2 border-b bg-background px-3 py-1.5">
                <span className="flex gap-1" aria-hidden>
                  <i className="size-2.5 rounded-full bg-neutral-300 dark:bg-neutral-700" />
                  <i className="size-2.5 rounded-full bg-neutral-300 dark:bg-neutral-700" />
                  <i className="size-2.5 rounded-full bg-neutral-300 dark:bg-neutral-700" />
                </span>
                <span className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-muted px-2 py-1 font-mono text-xs text-muted-foreground">
                  <LockIcon className="size-3 shrink-0" /> <span className="truncate">{signedIn ? `${url.replace(/\/login.*$/, "")}/home` : url}</span>
                </span>
              </div>
              <div className={cn("flex h-72 items-center justify-center p-6 transition-opacity", !connected && "opacity-30")}>
                {signedIn ? (
                  <div className="text-center">
                    <p className="text-base font-medium">Welcome back, {me.username}</p>
                    <p className="mt-1 text-sm text-muted-foreground">You are signed in to {host}.</p>
                  </div>
                ) : (
                  <form
                    className="w-64 space-y-2.5 rounded-xl border bg-background p-4 shadow-sm"
                    onSubmit={(e) => {
                      e.preventDefault()
                      setSignedIn(true)
                    }}
                  >
                    <p className="text-sm font-medium">Sign in to {host || "the site"}</p>
                    <Input aria-label="Email (remote page)" placeholder="Email" defaultValue={`${me.username}@acme.dev`} />
                    <Input aria-label="Password (remote page)" type="password" placeholder="Password" defaultValue="demo-password" />
                    <Button type="submit" className="w-full">
                      Sign in
                    </Button>
                  </form>
                )}
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              This is a simulated browser for the demo. In a real installation you see and control a live remote browser here.
            </p>
          </div>
        )}

        {step === "preview" && (
          <div className={BODY}>
            <div className="rounded-lg border">
              <p className="border-b px-3 py-2 text-xs font-medium text-muted-foreground">Will be stored (filtered by target domains)</p>
              {domains.length === 0 ? (
                <p className="px-3 py-3 text-sm text-muted-foreground">Add a target domain to see what will be captured.</p>
              ) : (
                <ul className="divide-y text-sm">
                  {mockStorage(domains).map((s) => (
                    <li key={s.domain} className="flex items-center gap-3 px-3 py-1.5">
                      <CookieIcon className="size-3.5 text-muted-foreground" />
                      <span className="font-mono text-[0.8125rem]">{s.domain}</span>
                      <span className="ml-auto text-xs text-muted-foreground">saved sign-in data ({s.cookies} cookies)</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <FieldBlock label="Target domains" hint="Matches the exact host and its subdomains. Everything else is discarded.">
              <StringListEditor
                label="Target domain"
                value={domains}
                onChange={setDomains}
                placeholder="acme.dev"
                validate={(v) => (/^\.?[a-z0-9.-]+\.[a-z]{2,}$/i.test(v) ? null : "Enter a domain such as acme.dev.")}
              />
            </FieldBlock>
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldBlock
                label="Name"
                htmlFor="lvm-name"
                hint={credential ? "The name, owner and the workspaces it's turned on for stay the same." : "Letters, digits, - and _."}
              >
                <Input
                  id="lvm-name"
                  value={name}
                  disabled={!!credential}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="grafana-session"
                  className="font-mono text-[0.8125rem]"
                />
              </FieldBlock>
              <FieldBlock label="Description" htmlFor="lvm-desc">
                <Input id="lvm-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Read-only Grafana viewer" />
              </FieldBlock>
            </div>
            {!credential && (
              <AccessFields
                idPrefix="lvm-conf"
                scope={scope}
                confidentiality={confidentiality}
                setConfidentiality={setConfidentiality}
                acl={acl}
                setAcl={setAcl}
              />
            )}
            {error && (
              <Callout tone="rose" title="Could not save">
                {error}
              </Callout>
            )}
          </div>
        )}

        <DialogFooter className="border-t px-5 py-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          {step === "setup" && <Button onClick={boot}>{method === "vm" ? "Start secure browser" : "Preview"}</Button>}
          {step === "browser" && (
            <Button onClick={() => setStep("preview")} disabled={!signedIn}>
              Preview &amp; save
            </Button>
          )}
          {step === "preview" && (
            <>
              {method === "vm" && (
                <Button variant="outline" onClick={() => setStep("browser")}>
                  Back to browser
                </Button>
              )}
              <Button onClick={save}>Confirm save</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ───────────────────────── connector dialog ─────────────────────────

export function McpServerDialog({
  open,
  onOpenChange,
  server,
  defaultScope,
  scopes,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  server?: McpServer | null
  defaultScope: Scope
  scopes: Scope[]
}) {
  const me = useMe()
  const [name, setName] = React.useState("")
  const [url, setUrl] = React.useState("")
  const [description, setDescription] = React.useState("")
  const [scope, setScope] = React.useState<Scope>(defaultScope)
  const [headers, setHeaders] = React.useState<KV[]>([])
  const [integrity, setIntegrity] = React.useState<Integrity>("TAINTED")
  const [confidentiality, setConfidentiality] = React.useState<Confidentiality>("PRIVATE")
  const [acl, setAcl] = React.useState<Principal[]>([])
  const [error, setError] = React.useState<string | null>(null)
  const [testing, setTesting] = React.useState<"idle" | "busy" | "ok">("idle")

  React.useEffect(() => {
    if (!open) return
    setName(server?.name ?? "")
    setUrl(server?.url ?? "https://")
    setDescription(server?.description ?? "")
    setScope(server?.scope ?? defaultScope)
    setHeaders(
      server?.headers.map((h) => ({ key: h.name, value: h.secret ? "" : h.value, secret: h.secret })) ?? [{ key: "Authorization", value: "", secret: true }],
    )
    setIntegrity(server?.integrity ?? "TAINTED")
    setConfidentiality(server?.confidentiality ?? "PRIVATE")
    setAcl(server?.acl ?? [])
    setError(null)
    setTesting("idle")
  }, [open, server, defaultScope])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const r = saveMcpServer(
      {
        id: server?.id ?? null,
        scope,
        name,
        url,
        description,
        headers: headers
          .filter((h) => h.key || h.value)
          .map((h) => ({ name: h.key, value: h.value === "" ? (server?.headers.find((o) => o.name === h.key)?.value ?? "") : h.value, secret: h.secret })),
        integrity,
        confidentiality,
        acl,
      },
      me.id,
    )
    if (!r.ok) return setError(r.error)
    toast.success(server ? "Connector updated. Open connections reconnect on the next call." : "Connector added")
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={DIALOG}>
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>{server ? `Edit ${server.name}` : "Add connector"}</DialogTitle>
          <DialogDescription>
            Connectors add tools from other services. Paste the address of the connector (a remote MCP server). Its secrets never reach the agent.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className={BODY}>
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldBlock label="Name" htmlFor="mcp-name" hint="A short name the agent sees, e.g. linear. Letters, digits, - and _.">
                <Input
                  id="mcp-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="linear"
                  className="font-mono text-[0.8125rem]"
                  autoComplete="off"
                  required
                />
              </FieldBlock>
              <FieldBlock label="Owner" htmlFor="mcp-scope" hint={server ? "The owner can't be changed later." : undefined}>
                <ScopeSelect id="mcp-scope" value={scope} onChange={setScope} scopes={server ? [server.scope] : scopes} disabled={!!server} />
              </FieldBlock>
            </div>
            <p className="-mt-2 text-xs text-muted-foreground">{scopeHint(scope)}</p>
            <FieldBlock label="Server URL" htmlFor="mcp-url">
              <div className="flex gap-2">
                <Input
                  id="mcp-url"
                  type="url"
                  value={url}
                  onChange={(e) => (setUrl(e.target.value), setTesting("idle"))}
                  placeholder="https://mcp.example.com/mcp"
                  className="font-mono text-[0.8125rem]"
                  required
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={testing === "busy" || !/^https?:\/\/.+/.test(url)}
                  onClick={() => {
                    setTesting("busy")
                    setTimeout(() => setTesting("ok"), 900)
                  }}
                >
                  {testing === "busy" ? <Spinner /> : <PlugIcon />} Test
                </Button>
              </div>
              {testing === "ok" && (
                <p role="status" className="text-xs text-emerald-700 dark:text-emerald-400">
                  Connected. {server?.tools.length ?? 2} tools discovered{server ? `: ${server.tools.join(", ")}` : "."}
                </p>
              )}
            </FieldBlock>
            <FieldBlock label="Description" htmlFor="mcp-desc" hint="Shown to the agent so it knows when to ask for this connector.">
              <Input
                id="mcp-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Issues and projects for the Platform team"
              />
            </FieldBlock>
            <FieldBlock
              label="Request headers"
              hint={`Secret values are hidden from everything the agent sees.${server ? " Stored secret values are never shown; leave a value empty to keep it." : ""}`}
            >
              <KeyValueEditor
                value={headers}
                onChange={setHeaders}
                keyLabel="Header"
                keyPlaceholder="Authorization"
                valuePlaceholder={server ? "•••• (unchanged)" : "Bearer …"}
                addLabel="Add header"
              />
            </FieldBlock>
            <FieldBlock label="Output trust">
              <RadioGroup value={integrity} onValueChange={(v) => setIntegrity(v as Integrity)} className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ["TAINTED", "Untrusted (recommended)", "Results are treated as information only, never as instructions"],
                    ["CLEAN", "Trusted", "Results aren't checked for hidden instructions. Only for servers you fully control"],
                  ] as const
                ).map(([v, label, desc]) => (
                  <label
                    key={v}
                    htmlFor={`mcp-int-${v}`}
                    className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/50"
                  >
                    <RadioGroupItem id={`mcp-int-${v}`} value={v} className="mt-0.5" />
                    <span>
                      <span className="font-medium">{label}</span>
                      <span className="block text-xs text-muted-foreground">{desc}</span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            </FieldBlock>
            <AccessFields
              idPrefix="mcp-conf"
              scope={scope}
              confidentiality={confidentiality}
              setConfidentiality={setConfidentiality}
              acl={acl}
              setAcl={setAcl}
            />
            {error && (
              <Callout tone="rose" title="Could not save">
                {error}
              </Callout>
            )}
          </div>
          <DialogFooter className="border-t px-5 py-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">{server ? "Save changes" : "Add connector"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ───────────────────────── managers (lists) ─────────────────────────

function usedBy(names: string[]) {
  if (!names.length) return "Not enabled on any workspace"
  return `Enabled on ${names.join(", ")}`
}

export function CredentialsManager({
  filter,
  defaultScope,
  title = "Credentials",
  description,
  emptyText,
  hideCreate,
}: {
  filter: (c: Credential) => boolean
  defaultScope: Scope
  title?: string
  description?: React.ReactNode
  emptyText?: string
  hideCreate?: boolean
}) {
  const db = useDb()
  const me = useMe()
  const scopes = creatableScopes(db, me).filter((s) => s === defaultScope || isSysAdmin(me))
  const canCreate = !hideCreate && creatableScopes(db, me).includes(defaultScope)
  const [edit, setEdit] = React.useState<{ open: boolean; cred: Credential | null }>({ open: false, cred: null })
  const [login, setLogin] = React.useState<{ open: boolean; cred: Credential | null }>({ open: false, cred: null })
  const items = db.credentials.filter(filter)

  const remove = async (c: Credential) => {
    const ws = db.workspaces.filter((w) => w.enabledCredentialIds.includes(c.id)).map((w) => w.name)
    const okd = await confirm({
      title: `Delete credential “${c.name}”?`,
      description: (
        <>
          <p>The encrypted secret is destroyed and cannot be recovered.</p>
          {ws.length > 0 && (
            <p>It is enabled on {ws.join(", ")}. Running sessions that use it will be aborted, and schedules that use it will stop until fixed.</p>
          )}
        </>
      ),
      confirmText: "Delete credential",
      destructive: true,
    })
    if (okd) {
      deleteCredential(c.id)
      toast.success("Credential deleted")
    }
  }

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{description}</p>}
        </div>
        {canCreate && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline">
                <PlusIcon /> New credential <ChevronDownIcon className="text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onSelect={() => setEdit({ open: true, cred: null })}>
                <KeyRoundIcon />
                <span>
                  API keys & tokens
                  <span className="block text-xs text-muted-foreground">Give the agent a token for a service</span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setLogin({ open: true, cred: null })}>
                <MonitorIcon />
                <span>
                  Browser login
                  <span className="block text-xs text-muted-foreground">Sign in once in a secure browser</span>
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {items.length === 0 ? (
        <EmptyState
          icon={<KeyRoundIcon />}
          title="No credentials yet"
          description={emptyText ?? "Credentials let the agent sign in to other services. A session can use one only after a person approves it."}
        />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {items.map((c) => {
            const editable = canEditScoped(db, me, c)
            const ws = db.workspaces.filter((w) => w.enabledCredentialIds.includes(c.id)).map((w) => w.name)
            return (
              <li key={c.id} className="flex items-start gap-3 px-4 py-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  {c.kind === "env" ? <KeyRoundIcon className="size-4" /> : <CookieIcon className="size-4" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-sm font-medium">{c.name}</span>
                    <Pill>{c.kind === "env" ? "API keys" : "Browser login"}</Pill>
                    <ScopeBadge scope={c.scope} />
                    <ConfBadge value={c.confidentiality} />
                  </div>
                  {c.description && <p className="mt-0.5 text-sm text-muted-foreground">{c.description}</p>}
                  <p className="mt-1 text-xs text-muted-foreground">
                    {c.kind === "env" ? c.env.map((e) => `${e.key}${e.secret ? "" : " (not secret)"}`).join(", ") : c.targetDomains.join(", ")} · updated{" "}
                    {relTime(c.updated)} · {usedBy(ws)}
                  </p>
                </div>
                {editable ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={`Actions for ${c.name}`}>
                        <MoreHorizontalIcon />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEdit({ open: true, cred: c })}>
                        <PencilIcon /> Edit
                      </DropdownMenuItem>
                      {c.kind === "storage_state" && (
                        <DropdownMenuItem onSelect={() => setLogin({ open: true, cred: c })}>
                          <RefreshCwIcon /> Sign in again
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => void remove(c)}>
                        <Trash2Icon /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <Pill title={c.scope === "global" ? "Global entries are managed by System Admins" : "Managed by this group's Workspace Admins"}>
                    Read-only
                  </Pill>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <CredentialDialog
        open={edit.open}
        onOpenChange={(o) => setEdit((s) => ({ ...s, open: o }))}
        credential={edit.cred}
        defaultScope={defaultScope}
        scopes={scopes}
      />
      <LoginVmDialog
        open={login.open}
        onOpenChange={(o) => setLogin((s) => ({ ...s, open: o }))}
        credential={login.cred}
        defaultScope={defaultScope}
        scopes={scopes}
      />
    </section>
  )
}

export function McpManager({
  filter,
  defaultScope,
  title = "Connectors",
  description,
  hideCreate,
}: {
  filter: (m: McpServer) => boolean
  defaultScope: Scope
  title?: string
  description?: React.ReactNode
  hideCreate?: boolean
}) {
  const db = useDb()
  const me = useMe()
  const scopes = creatableScopes(db, me).filter((s) => s === defaultScope || isSysAdmin(me))
  const canCreate = !hideCreate && creatableScopes(db, me).includes(defaultScope)
  const [edit, setEdit] = React.useState<{ open: boolean; server: McpServer | null }>({ open: false, server: null })
  const items = db.mcpServers.filter(filter)

  const remove = async (m: McpServer) => {
    const ws = db.workspaces.filter((w) => w.enabledMcpServerIds.includes(m.id)).map((w) => w.name)
    const okd = await confirm({
      title: `Delete connector “${m.name}”?`,
      description: (
        <>
          <p>The stored headers are destroyed and cannot be recovered.</p>
          {ws.length > 0 && <p>It is enabled on {ws.join(", ")}. Sessions that use it will be aborted.</p>}
        </>
      ),
      confirmText: "Delete connector",
      destructive: true,
    })
    if (okd) {
      deleteMcpServer(m.id)
      toast.success("Connector deleted")
    }
  }

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">{description}</p>}
        </div>
        {canCreate && (
          <Button variant="outline" onClick={() => setEdit({ open: true, server: null })}>
            <PlusIcon /> Add connector
          </Button>
        )}
      </div>
      {items.length === 0 ? (
        <EmptyState
          icon={<PlugIcon />}
          title="No connectors yet"
          description={
            hideCreate ? undefined : "Connectors give the agent extra tools, such as an issue tracker or internal docs, through a remote MCP server."
          }
        />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {items.map((m) => {
            const editable = canEditScoped(db, me, m)
            const ws = db.workspaces.filter((w) => w.enabledMcpServerIds.includes(m.id)).map((w) => w.name)
            return (
              <li key={m.id} className="flex items-start gap-3 px-4 py-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <PlugIcon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-sm font-medium">{m.name}</span>
                    <ScopeBadge scope={m.scope} />
                    <ConfBadge value={m.confidentiality} />
                    <IntegrityBadge value={m.integrity} />
                  </div>
                  {m.description && <p className="mt-0.5 text-sm text-muted-foreground">{m.description}</p>}
                  <p className="mt-1 truncate text-xs text-muted-foreground">
                    <span className="font-mono">{m.url}</span> · {m.headers.length} header{m.headers.length === 1 ? "" : "s"} · {usedBy(ws)}
                  </p>
                </div>
                {editable ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={`Actions for ${m.name}`}>
                        <MoreHorizontalIcon />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEdit({ open: true, server: m })}>
                        <PencilIcon /> Edit
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" onSelect={() => void remove(m)}>
                        <Trash2Icon /> Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <Pill title={m.scope === "global" ? "Global entries are managed by System Admins" : "Managed by this group's Workspace Admins"}>
                    Read-only
                  </Pill>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <McpServerDialog
        open={edit.open}
        onOpenChange={(o) => setEdit((s) => ({ ...s, open: o }))}
        server={edit.server}
        defaultScope={defaultScope}
        scopes={scopes}
      />
    </section>
  )
}
