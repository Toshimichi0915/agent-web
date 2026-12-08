import {
  CirclePlayIcon,
  CircleStopIcon,
  ExternalLinkIcon,
  GlobeIcon,
  Link2Icon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  PowerIcon,
  RefreshCwIcon,
  RotateCwIcon,
  ScrollTextIcon,
  ServerIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react"
import * as React from "react"
import { Link } from "react-router"

import { canShowPurgeCache, CustomDomainDialog, PurgeCacheDialog, QuotaSwapDialog } from "@/components/custom-domain-dialog"
import { DialogForm, FieldBlock, FormDialog, RadioCards, useEdit } from "@/components/editors"
import { ResourceChecklist } from "@/components/sessions"
import { Callout, CopyButton, DemoTag, EmptyState, Pill, RowButton, RowMenu, toastResult, type Tone } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useBusy } from "@/hooks/use-busy"
import {
  deleteSite,
  reactivatePausedCustomDomains,
  reenablePausedSites,
  restartSite,
  restartWebSandbox,
  retryRelayCert,
  saveSite,
  setSiteEnabled,
  simulateSiteCrash,
  simulateWebSandboxCrash,
  startWebSandbox,
  stopWebSandbox,
} from "@/lib/actions"
import { focusOrHeir } from "@/lib/focus"
import { clockTime, fullTime, plural, relTime } from "@/lib/format"
import { isMember, isSysAdmin, isWorkspaceAdmin, ownerLabel, unavailableAccess } from "@/lib/perms"
import {
  CACHE_MODE_META,
  CUSTOM_DOMAIN_STATUS_META,
  CUSTOM_DOMAIN_WWW_STATUS_META,
  customDomainQuotaInfo,
  isActiveCustomDomainStatus,
  isDomainBlocked,
  isSubdomainBlocked,
  relayConnected,
  relayCustomDomainsCapable,
  relayEnabled,
  relayL7EdgeActive,
  relayPlanLabel,
  relayRestartRequired,
  siteCanonicalUrl,
  siteEdgeMode,
  siteQuotaInfo,
  siteTlsSummary,
} from "@/lib/relay"
import { confirm, getDb, useDb, useMe } from "@/lib/store"
import { dismissToast, toast } from "@/lib/toast"
import type { CacheMode, ID, WebSandbox, WebSite, WebSiteSpec, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"
import {
  canRestartSite,
  emptySpec,
  freePort,
  hasProblems,
  hostingOn,
  MAX_LOG_LINES,
  shortUrl,
  SITE_STATE_LABEL,
  siteCredentials,
  sitesOf,
  siteState,
  siteUrl,
  specOf,
  specProblems,
  webAppsOn,
  webSandboxOf,
  type SiteState,
} from "@/lib/web"
import { webErrorText } from "@/lib/wording"

const STATE_TONE: Record<SiteState, Tone> = {
  off: "neutral",
  hosting_off: "neutral",
  stopped: "amber",
  starting: "sky",
  running: "emerald",
  restarting: "sky",
  crash_loop: "rose",
}

export function SiteStatePill({ state }: { state: SiteState }) {
  return (
    <Pill tone={STATE_TONE[state]} icon={state === "starting" || state === "restarting" ? <Spinner decorative className="size-3" /> : undefined}>
      {SITE_STATE_LABEL[state]}
    </Pill>
  )
}

export function VisibilityPill({ visibility, cacheMode }: { visibility: WebSite["visibility"]; cacheMode?: CacheMode }) {
  const db = useDb()
  const edge = siteEdgeMode(db, { visibility })
  if (edge === "direct") {
    return visibility === "public" ? (
      <Pill tone="amber" icon={<GlobeIcon aria-hidden />} title="Anyone with the link can open it, without signing in.">
        Public
      </Pill>
    ) : (
      <Pill icon={<LockIcon aria-hidden />} title="Only members of this workspace can open it, after signing in to hortus.">
        Members only
      </Pill>
    )
  }
  if (visibility === "private") {
    return (
      <Pill
        icon={<LockIcon aria-hidden />}
        title="End-to-end encrypted straight to your server. Only members of this workspace can open it; the Relay never sees the content."
      >
        Private · Encrypted
      </Pill>
    )
  }
  if (edge === "l7_edge") {
    const cached = (cacheMode ?? "static_assets") !== "bypass"
    return (
      <Pill
        tone="sky"
        icon={<ZapIcon aria-hidden />}
        title="Public app accelerated by the Relay edge (HTTP/3, Brotli/gzip compression, traffic limits, and edge caching). Anyone with the link can open it without signing in."
      >
        {cached ? "Public · Edge cached" : "Public · Edge"}
      </Pill>
    )
  }
  return (
    <Pill
      tone="amber"
      icon={<GlobeIcon aria-hidden />}
      title="End-to-end encrypted straight to your server. Anyone with the link can open it without signing in."
    >
      Public · Encrypted
    </Pill>
  )
}

function SiteTlsPill({ site, hideWhenReady }: { site: WebSite; hideWhenReady?: boolean }) {
  const db = useDb()
  const me = useMe()
  const tls = siteTlsSummary(db, site)
  if (tls.state === "none" || (hideWhenReady && tls.state === "ready")) return null
  const expiryHint = tls.notAfter ? ` Expires ${relTime(tls.notAfter)}.` : ""
  const shaHint = tls.certSha256 ? ` SHA-256: ${tls.certSha256.slice(0, 12)}…` : ""
  const retryDisabled = !relayConnected(db) || relayRestartRequired(db)
  return (
    <span className="inline-flex items-center gap-1">
      <Pill
        tone={tls.tone}
        icon={
          tls.state === "provisioning" ? (
            <Spinner decorative className="size-3" />
          ) : tls.state === "ready" ? (
            <ShieldCheckIcon aria-hidden />
          ) : (
            <ShieldOffIcon aria-hidden />
          )
        }
        title={`${tls.detail}${expiryHint}${shaHint}`}
      >
        {tls.label}
      </Pill>
      {tls.state === "error" && tls.canRetryLocal && tls.certKey && isSysAdmin(me) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={retryDisabled}
          title={retryDisabled ? "Reconnect or restart the Relay before retrying HTTPS" : undefined}
          className="h-5 px-1.5 text-[0.6875rem]"
          onClick={() => toastResult(retryRelayCert(tls.certKey!), "HTTPS certificate renewed")}
        >
          <RefreshCwIcon className="size-3" /> Retry HTTPS
        </Button>
      )}
    </span>
  )
}

function Affixed({ before, after, ...input }: React.ComponentProps<"input"> & { before?: string; after?: string }) {
  return (
    <InputGroup>
      {before && <InputGroupAddon className="font-mono text-xs font-normal">{before}</InputGroupAddon>}
      <input
        data-slot="input-group-control"
        className="h-full min-w-0 flex-1 bg-transparent px-2.5 font-mono text-[0.8125rem] outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
        {...input}
      />
      {after && (
        <InputGroupAddon align="inline-end" className="max-w-[60%] min-w-0 font-mono text-xs font-normal">
          <span className="truncate">{after}</span>
        </InputGroupAddon>
      )}
    </InputGroup>
  )
}

const VISIBILITY = [
  ["private", "Workspace members", "People in this workspace, after signing in to hortus."],
  ["public", "Anyone with the link", "No sign-in. Search engines and strangers can reach it."],
] as const

const CACHE_MODES = (["static_assets", "respect_origin", "bypass"] as const).map(
  (mode) => [mode, CACHE_MODE_META[mode].label, CACHE_MODE_META[mode].description] as const,
)

export function SiteFields({
  w,
  value,
  onChange,
  siteId,
  idPrefix,
  disabled,
  offered,
}: {
  w: Workspace
  value: WebSiteSpec
  onChange: (v: WebSiteSpec) => void
  siteId?: ID
  idPrefix: string
  disabled?: boolean
  offered?: ID[]
}) {
  const db = useDb()
  const set = (patch: Partial<WebSiteSpec>) => onChange({ ...value, ...patch })
  const current = siteId ? db.webSites.find((s) => s.id === siteId) : undefined
  const problems = specProblems(db, w, value, siteId)
  const usable = siteCredentials(db, w).filter((c) => !offered || offered.includes(c.id))
  const missing = unavailableAccess(db, w, value.credentialIds, [])
  const base = db.config.web.base_domain ?? "your app domain"
  return (
    <>
      <FieldBlock
        label="Name"
        htmlFor={`${idPrefix}-name`}
        hint="Letters, digits, - and _. Shown in lists, and the agent uses it to refer to the app."
        error={value.name.trim() ? problems.name : null}
      >
        <Input
          id={`${idPrefix}-name`}
          value={value.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="dashboard"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
        />
      </FieldBlock>
      <FieldBlock
        label="Start command"
        htmlFor={`${idPrefix}-command`}
        hint="Runs in the folder below and keeps running. The app must listen on the port below, which is also in the PORT environment variable."
        error={value.command.trim() ? problems.command : null}
      >
        <Textarea
          id={`${idPrefix}-command`}
          value={value.command}
          onChange={(e) => set({ command: e.target.value })}
          rows={2}
          className="font-mono text-[0.8125rem]"
          placeholder="npm start"
          spellCheck={false}
          disabled={disabled}
        />
      </FieldBlock>
      <div className="grid gap-5 sm:grid-cols-[1fr_9rem]">
        <FieldBlock
          label="Folder"
          htmlFor={`${idPrefix}-cwd`}
          hint="For example web or apps/dashboard. Leave empty for the top of the workspace."
          error={problems.cwd}
        >
          <Affixed
            id={`${idPrefix}-cwd`}
            before="/workspace/"
            value={value.cwd === "." ? "" : value.cwd}
            onChange={(e) => set({ cwd: e.target.value || "." })}
            placeholder="(top folder)"
            spellCheck={false}
            autoComplete="off"
            disabled={disabled}
          />
        </FieldBlock>
        <FieldBlock label="Port" htmlFor={`${idPrefix}-port`} error={problems.port}>
          <Input
            id={`${idPrefix}-port`}
            type="number"
            inputMode="numeric"
            min={1024}
            max={65535}
            value={Number.isFinite(value.port) ? String(value.port) : ""}
            onChange={(e) => set({ port: e.target.value === "" ? NaN : Number(e.target.value) })}
            disabled={disabled}
          />
        </FieldBlock>
      </div>
      <FieldBlock
        label="Address"
        htmlFor={`${idPrefix}-subdomain`}
        hint={siteId ? "Changing it breaks links people already have." : "Leave empty to make one from the name."}
        error={problems.subdomain}
      >
        <Affixed
          id={`${idPrefix}-subdomain`}
          after={`.${base}`}
          value={value.subdomain}
          onChange={(e) => set({ subdomain: e.target.value.toLowerCase() })}
          placeholder={current?.subdomain ?? "automatic"}
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
        />
      </FieldBlock>
      <FieldBlock label="Who can open it">
        <RadioCards
          idPrefix={`${idPrefix}-visibility`}
          value={value.visibility}
          onChange={(visibility) => set({ visibility })}
          options={VISIBILITY}
          className="grid gap-2 sm:grid-cols-2"
          disabled={disabled}
        />
      </FieldBlock>
      {value.visibility === "private" && current?.visibility === "public" && current.customDomain && (
        <Callout
          tone="amber"
          title={
            isActiveCustomDomainStatus(current.customDomainStatus)
              ? `Custom domain ${current.customDomain} will pause`
              : `Custom domain ${current.customDomain} stays paused while Private`
          }
        >
          {isActiveCustomDomainStatus(current.customDomainStatus) ? (
            <>
              Private apps stay end-to-end encrypted on your default address only. Switching to Private pauses{" "}
              <span className="font-mono">{current.customDomain}</span> and clears its edge certificate immediately.
            </>
          ) : (
            <>
              Private apps stay end-to-end encrypted on your default address only. <span className="font-mono">{current.customDomain}</span> will remain saved
              as paused while the app is Private.
            </>
          )}
        </Callout>
      )}
      {value.visibility === "public" && relayEnabled(db) && db.relay && !db.relay.allowPublicSites && (
        <Callout
          tone="rose"
          title="Relay account verification required for public apps"
          action={
            !disabled ? (
              <Button type="button" size="sm" variant="outline" onClick={() => set({ visibility: "private" })}>
                Switch to Private
              </Button>
            ) : undefined
          }
        >
          Your Relay currently blocks publishing public apps until your account is verified. Switch to Workspace members (Private) or verify your Relay account
          first.
        </Callout>
      )}
      {value.visibility === "public" && (
        <Callout tone="amber" title="Public apps are on the open internet">
          hortus limits how fast visitors can send requests, but mistakes in the app itself, such as a missing login or serving files it shouldn't, are open to
          everyone. Don't give a public app credentials it doesn't need, and keep sensitive work in a separate workspace.
        </Callout>
      )}
      {value.visibility === "public" && relayL7EdgeActive(db) && (
        <FieldBlock
          label="Edge caching"
          hint="Controls how your Relay caches public responses. Responses with cookies or private headers are never shared across visitors."
        >
          <RadioCards
            idPrefix={`${idPrefix}-cache`}
            value={value.cacheMode ?? "static_assets"}
            onChange={(cacheMode) => set({ cacheMode })}
            options={CACHE_MODES}
            className="space-y-2"
            disabled={disabled}
          />
        </FieldBlock>
      )}
      <div className="space-y-1.5">
        <p className="text-sm font-medium">Credentials (optional)</p>
        <p className="text-xs text-muted-foreground">
          Their values become environment variables for this app only.{" "}
          {offered ? "Only the credentials the agent asked for can be used here." : "Only API key credentials turned on for this workspace can be used."}
        </p>
        <ResourceChecklist
          credentials={usable}
          connectors={[]}
          credentialIds={value.credentialIds}
          mcpServerIds={[]}
          onChange={(credentialIds) => set({ credentialIds })}
          disabled={disabled}
          empty={offered ? "The agent didn't ask for any credentials." : "No API key credentials are turned on for this workspace."}
        />
        {missing.length > 0 && (
          <Callout
            tone="rose"
            title={`${plural(missing.length, "credential")} no longer available`}
            action={
              !disabled && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => set({ credentialIds: value.credentialIds.filter((id) => !missing.some((m) => m.id === id)) })}
                >
                  Remove
                </Button>
              )
            }
          >
            {missing.map((m) => m.name).join(", ")} can't be used in this workspace any more.
          </Callout>
        )}
      </div>
    </>
  )
}

export const confirmPublic = () =>
  confirm({
    title: "Make this app public?",
    description: (
      <>
        <p>Anyone who has or guesses the link can open it without signing in, including people outside your organization.</p>
        <p>Check that the app has its own login if it shows anything private, and that it doesn't serve files from the workspace it shouldn't.</p>
      </>
    ),
    confirmText: "Make public",
  })

const confirmTurnOff = (site: WebSite) =>
  confirm({
    title: `Turn off ${site.name}?`,
    description:
      site.customDomain && isActiveCustomDomainStatus(site.customDomainStatus)
        ? `The app stops and its addresses (including ${site.customDomain}) stop responding. When you turn the app back on later, its custom domain stays paused until you activate it again.`
        : "The app stops and its address shows “not found” until it's turned on again. Its settings and logs are kept.",
    confirmText: "Turn off",
  })

function SiteForm({ w, site, onDone }: { w: Workspace; site: WebSite | null; onDone: () => void }) {
  const db = useDb()
  const me = useMe()
  const id = React.useId()
  const [busyDraft, runDraft] = useBusy()
  const [spec, setSpec] = React.useState<WebSiteSpec>(() => (site ? specOf(site) : emptySpec(freePort(db, w.id))))
  const [enabled, setEnabled] = React.useState(site?.enabled ?? true)
  const [swapSiteId, setSwapSiteId] = React.useState("")
  const ready = !hasProblems(specProblems(db, w, spec, site?.id))
  const url = site && siteUrl(db, site)
  const onRelay = relayEnabled(db)
  const quota = siteQuotaInfo(db, me, site?.id)
  const swappable = quota.accessibleActiveSites.filter((s) => s.canSwap)
  const needsSlot = enabled && !site?.enabled && quota.atLimit
  const effectiveSwapId = swappable.some((s) => s.siteId === swapSiteId) ? swapSiteId : (swappable[0]?.siteId ?? "")
  const publicUnverifiedBlocked = enabled && spec.visibility === "public" && onRelay && !!db.relay && !db.relay.allowPublicSites

  const saveWith = async (targetEnabled: boolean) => {
    const subdomain = spec.subdomain.trim().toLowerCase()
    if (targetEnabled && spec.visibility === "public" && onRelay && db.relay && !db.relay.allowPublicSites) return null
    if (spec.visibility === "public" && site?.visibility !== "public" && !(await confirmPublic())) return null
    if (
      site &&
      subdomain &&
      subdomain !== site.subdomain &&
      !(await confirm({
        title: "Change the address?",
        description: `Links to ${url ? shortUrl(url) : site.subdomain} stop working. People need the new address.`,
        confirmText: "Change address",
      }))
    )
      return null
    if (site?.enabled && !targetEnabled && !(await confirmTurnOff(site))) return null
    const useSwap = targetEnabled && !site?.enabled && quota.atLimit ? effectiveSwapId || undefined : undefined
    return saveSite(w.id, site?.id ?? null, { ...spec, subdomain: site && !subdomain ? site.subdomain : subdomain }, targetEnabled, me.id, {
      swapSiteId: useSwap,
    })
  }

  return (
    <DialogForm
      title={site ? `Edit ${site.name}` : "New web app"}
      description="Run a web app, API or dashboard from this workspace's files, at its own address."
      submitLabel={needsSlot ? (site ? "Swap & save" : "Swap & start") : site ? "Save" : enabled ? "Add app" : "Save as turned off"}
      errorTitle={site ? "Could not save the app" : "Could not add the app"}
      canSubmit={ready && !publicUnverifiedBlocked && (!needsSlot || !!effectiveSwapId) && !busyDraft}
      save={() => saveWith(enabled)}
      onSaved={() => {
        toast.success(needsSlot ? "Swapped active app — starting now…" : site ? "Saved" : enabled ? "App added. It's starting…" : "App saved as turned off")
        onDone()
      }}
      onCancel={onDone}
    >
      <SiteFields w={w} value={spec} onChange={setSpec} siteId={site?.id} idPrefix={id} />
      <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-2.5">
        <div className="text-sm">
          <label htmlFor={`${id}-on`} className="font-medium">
            {site ? "Turned on" : "Start it now"}
          </label>
          <p id={`${id}-on-hint`} className="text-xs text-muted-foreground">
            {site?.enabled
              ? "Saving restarts the app if you changed how it starts. Changing the port or address closes open connections."
              : onRelay
                ? "When off, the app is saved as a draft without using a Relay published-app slot."
                : "When off, the app is saved but doesn't run."}
          </p>
        </div>
        <Switch id={`${id}-on`} checked={enabled} onCheckedChange={setEnabled} aria-describedby={`${id}-on-hint`} />
      </div>
      {needsSlot && (
        <div className="space-y-3 rounded-xl border border-amber-600/30 bg-amber-500/8 p-3.5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-amber-950 dark:text-amber-200">
              Published app limit reached ({quota.activeCount} of {quota.effectiveCap}
              {quota.plan !== "oss" ? ` · ${relayPlanLabel(quota.plan)}` : ""})
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-xs"
                disabled={!ready || busyDraft}
                onClick={() =>
                  void runDraft(async () => {
                    const r = await saveWith(false)
                    if (r && toastResult(r, "App saved as turned off")) onDone()
                  })
                }
              >
                Save as turned off
              </Button>
              {quota.upgradeUrl && (
                <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                  <a href={quota.upgradeUrl} target="_blank" rel="noopener noreferrer">
                    Upgrade plan <ExternalLinkIcon className="size-3" />
                  </a>
                </Button>
              )}
            </div>
          </div>
          <p className="text-xs text-amber-900/90 dark:text-amber-200/90">Save this app as turned off, or swap it with an active app below.</p>
          {swappable.length > 0 ? (
            <RadioGroup value={effectiveSwapId} onValueChange={setSwapSiteId} className="space-y-1.5" aria-label="Active app to swap out">
              {swappable.map((s) => {
                const itemId = `${id}-swap-${s.siteId}`
                return (
                  <label
                    key={s.siteId}
                    htmlFor={itemId}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg border bg-background/80 px-2.5 py-2 text-xs has-data-[state=checked]:border-foreground/40"
                  >
                    <RadioGroupItem id={itemId} value={s.siteId} />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-medium text-foreground">{s.name}</span>{" "}
                      <span className="text-muted-foreground">
                        in {s.workspaceName} · {s.canonicalHost}
                        {s.customDomain ? (s.customDomain === s.canonicalHost ? " · custom domain will also pause" : ` · pauses ${s.customDomain}`) : ""}
                      </span>
                    </span>
                  </label>
                )
              })}
            </RadioGroup>
          ) : (
            <p className="text-xs text-amber-900/90 dark:text-amber-200/90">
              Active slots are held by workspaces you don't administer. Save as turned off or ask an admin to turn one off.
            </p>
          )}
          {quota.inaccessibleActiveCount > 0 && (
            <p className="text-[0.6875rem] text-muted-foreground">
              +{quota.inaccessibleActiveCount} active {quota.inaccessibleActiveCount === 1 ? "app" : "apps"} in workspaces you don't have access to.
            </p>
          )}
        </div>
      )}
    </DialogForm>
  )
}

const logTime = (iso: string) =>
  new Date(iso).toDateString() === new Date().toDateString()
    ? clockTime(iso)
    : `${new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${clockTime(iso)}`

function LogsView({ site }: { site: WebSite }) {
  const db = useDb()
  const [busy, run] = useBusy()
  const [errorsOnly, setErrorsOnly] = React.useState(false)
  const box = React.useRef<HTMLDivElement>(null)
  const stick = React.useRef(true)
  const lines = site.logs.slice(-MAX_LOG_LINES)
  const shown = errorsOnly ? lines.filter((l) => l.stream === "err") : lines
  const state = siteState(db, site)
  React.useLayoutEffect(() => {
    if (box.current && stick.current) box.current.scrollTop = box.current.scrollHeight
  }, [shown.length, errorsOnly])
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2">
          Logs of {site.name} <SiteStatePill state={state} />
        </DialogTitle>
        <DialogDescription>
          What the app printed, newest at the bottom. Values of secret credentials are hidden. The last {MAX_LOG_LINES.toLocaleString("en")} lines are kept
          until hortus restarts, even after a crash.
        </DialogDescription>
      </DialogHeader>
      <label className="flex w-fit items-center gap-2 text-[0.8125rem]">
        <Switch checked={errorsOnly} onCheckedChange={setErrorsOnly} /> Error output only
      </label>
      <div
        ref={box}
        tabIndex={0}
        role="log"
        aria-live="off"
        aria-label={`Logs of ${site.name}`}
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
        }}
        className="max-h-[55dvh] min-h-48 overflow-auto rounded-lg border bg-zinc-950 px-3 py-2 font-mono text-xs leading-relaxed text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {shown.length === 0 ? (
          <p className="text-zinc-400">{errorsOnly ? "No error output." : "Nothing yet."}</p>
        ) : (
          shown.map((l, i) => (
            <div key={i} className="flex gap-3 whitespace-pre-wrap">
              <span className="shrink-0 text-zinc-500 select-none" title={fullTime(l.at)}>
                {logTime(l.at)}
              </span>
              <span className={cn("min-w-0 break-all", l.stream === "err" && "text-rose-300")}>
                {l.stream === "err" && <span className="sr-only">Error output: </span>}
                {l.text}
              </span>
            </div>
          ))
        )}
      </div>
      <DialogFooter className="flex-row flex-wrap gap-2 sm:justify-between">
        <span className="flex items-center gap-2">
          <DemoTag />
          <Button variant="outline" size="sm" disabled={state !== "running"} onClick={() => simulateSiteCrash(site.id)}>
            Simulate a crash
          </Button>
        </span>
        <span className="flex flex-wrap items-center justify-end gap-2">
          <CopyButton text={shown.map((l) => `${l.at}  ${l.text}`).join("\n")} label={errorsOnly ? "Copy error output" : "Copy logs"} />
          <Button variant="outline" size="sm" aria-busy={busy} disabled={!canRestartSite(state)} onClick={() => void run(() => restartApp(site))}>
            <RotateCwIcon /> Restart app
          </Button>
        </span>
      </DialogFooter>
    </>
  )
}

async function restartApp(site: WebSite) {
  const pending = toast.message(`Restarting ${site.name}…`)
  const r = restartSite(site.id)
  if (r.ok) await new Promise((resolve) => setTimeout(resolve, 2400))
  dismissToast(pending)
  if (!toastResult(r)) return
  const db = getDb()
  const now = db.webSites.find((s) => s.id === site.id)
  const state = now ? siteState(db, now) : "off"
  const purged = r.value.cachePurged ? " · Edge cache cleared" : ""
  if (state === "running") toast.success(`${site.name} restarted${purged}`)
  else if (state === "starting" || state === "restarting")
    toast.message(`${site.name} restarted${purged}, but isn't accepting connections yet. If it doesn't come up, check its logs.`)
  else toast.error(`${site.name} stopped right after starting. Check its logs.`)
}

function LogsDialog({ site, onClose }: { site: WebSite | undefined; onClose: () => void }) {
  return (
    <Dialog open={!!site} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">{site && <LogsView site={site} />}</DialogContent>
    </Dialog>
  )
}

function SiteRow({
  site,
  w,
  onEdit,
  onLogs,
  onDomain,
  onPurge,
  onSwap,
}: {
  site: WebSite
  w: Workspace
  onEdit: () => void
  onLogs: () => void
  onDomain: () => void
  onPurge: () => void
  onSwap: () => void
}) {
  const db = useDb()
  const me = useMe()
  const [, run] = useBusy()
  const admin = isWorkspaceAdmin(db, me, w)
  const member = isMember(db, me, w)
  const hosting = hostingOn(db)
  const state = siteState(db, site)
  const { primaryUrl, defaultUrl, usesCustomDomain } = siteCanonicalUrl(db, site)
  const credentials = site.credentialIds.map((id) => db.credentials.find((c) => c.id === id)?.name ?? "a credential you can't see")
  const rEnabled = relayEnabled(db)
  const l7Active = relayL7EdgeActive(db)
  const rConnected = relayConnected(db)
  const rRestart = relayRestartRequired(db)
  const siteQuota = siteQuotaInfo(db, me)
  const showPurge = member && canShowPurgeCache(db, site)
  const purgeDisabled = !rConnected || rRestart
  const isPublicL7 = site.visibility === "public" && l7Active

  const setEnabled = (on: boolean) =>
    run(async () => {
      if (!on) {
        if (!(await confirmTurnOff(site))) return
        toastResult(setSiteEnabled(site.id, false, { actorUserId: me.id }), "Turned off")
        return
      }
      const blockedBeforeSwap =
        rRestart || !!isSubdomainBlocked(db, site.subdomain) || (site.visibility === "public" && !!db.relay && !db.relay.allowPublicSites)
      if (rEnabled && siteQuota.atLimit && !blockedBeforeSwap) {
        onSwap()
        return
      }
      toastResult(setSiteEnabled(site.id, true, { actorUserId: me.id }), "Turned on. It's starting…")
    })
  const remove = () =>
    run(async () => {
      const ok = await confirm({
        title: `Delete ${site.name}?`,
        description: "The app stops, its address stops working and its logs are deleted. Files in the workspace are not touched.",
        confirmText: "Delete app",
        destructive: true,
      })
      if (!ok) return
      deleteSite(site.id)
      toast.success("App deleted")
    })

  return (
    <li className="flex flex-wrap items-start gap-3 px-4 py-3">
      <GlobeIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
          <span className="break-all">{site.name}</span>
          <VisibilityPill visibility={site.visibility} cacheMode={site.cacheMode} />
          <SiteStatePill state={state} />
          <SiteTlsPill site={site} hideWhenReady={usesCustomDomain} />
        </p>
        {primaryUrl && (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="flex max-w-full items-center gap-0.5">
              {state === "running" ? (
                <a
                  href={primaryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-w-0 items-center gap-1 font-mono text-xs text-sky-700 underline-offset-2 hover:underline dark:text-sky-400"
                >
                  <span className="truncate">{shortUrl(primaryUrl)}</span>
                  <ExternalLinkIcon className="size-3 shrink-0" aria-hidden />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              ) : (
                <span className="truncate font-mono text-xs text-muted-foreground">{shortUrl(primaryUrl)}</span>
              )}
              <CopyButton text={primaryUrl} label={`Copy address of ${site.name}`} className="size-6" />
            </span>
            {usesCustomDomain && site.customDomainStatus && (
              <button
                type="button"
                onClick={onDomain}
                className="inline-flex items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                title="Manage custom domain and HTTPS details"
              >
                <Pill tone={CUSTOM_DOMAIN_STATUS_META[site.customDomainStatus].tone}>{CUSTOM_DOMAIN_STATUS_META[site.customDomainStatus].label}</Pill>
              </button>
            )}
            {usesCustomDomain && site.customDomainWwwRedirect && site.customDomainWwwStatus && site.customDomainWwwStatus !== "disabled" && (
              <Pill
                tone={CUSTOM_DOMAIN_WWW_STATUS_META[site.customDomainWwwStatus].tone}
                title={`www.${site.customDomain}: ${CUSTOM_DOMAIN_WWW_STATUS_META[site.customDomainWwwStatus].label}`}
              >
                www · {CUSTOM_DOMAIN_WWW_STATUS_META[site.customDomainWwwStatus].label}
              </Pill>
            )}
            {usesCustomDomain && defaultUrl && (
              <Pill title="Your default address stays online for previews and webhooks, marked not to be indexed so search engines index only your custom domain.">
                {shortUrl(defaultUrl)} (not indexed)
              </Pill>
            )}
          </div>
        )}
        {!usesCustomDomain && site.customDomain && site.customDomainStatus && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={onDomain}
              className="inline-flex items-center gap-1.5 rounded-md text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Link2Icon className="size-3 text-muted-foreground" aria-hidden />
              <span className="font-mono text-foreground">{site.customDomain}</span>
              <Pill tone={CUSTOM_DOMAIN_STATUS_META[site.customDomainStatus].tone}>{CUSTOM_DOMAIN_STATUS_META[site.customDomainStatus].label}</Pill>
            </button>
            {site.customDomainWwwRedirect && site.customDomainWwwStatus && site.customDomainWwwStatus !== "disabled" && (
              <Pill
                tone={CUSTOM_DOMAIN_WWW_STATUS_META[site.customDomainWwwStatus].tone}
                title={`www.${site.customDomain}: ${CUSTOM_DOMAIN_WWW_STATUS_META[site.customDomainWwwStatus].label}`}
              >
                www · {CUSTOM_DOMAIN_WWW_STATUS_META[site.customDomainWwwStatus].label}
              </Pill>
            )}
          </div>
        )}
        <p className="mt-0.5 line-clamp-2 text-xs break-all text-muted-foreground" title={site.command}>
          Port {site.port} · /workspace{site.cwd === "." ? "" : `/${site.cwd}`} · <span className="font-mono">{site.command}</span>
          {isPublicL7 && ` · ${CACHE_MODE_META[site.cacheMode].short}`}
        </p>
        {credentials.length > 0 && <p className="mt-0.5 text-xs text-muted-foreground">Credentials: {credentials.join(", ")}</p>}
        {state === "crash_loop" && (
          <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">
            The app keeps exiting{site.exitCode != null ? ` (exit code ${site.exitCode})` : ""}, so hortus stopped restarting it. Check the logs, fix the
            problem, then restart it.
          </p>
        )}
        {!site.enabled && site.lastError && <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">{webErrorText(site.lastError)}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {((rEnabled && site.visibility === "public" && (hosting || !!site.customDomain) && (admin || !!site.customDomain)) ||
          (!!site.customDomain && admin)) && (
          <Button variant="outline" size="sm" onClick={onDomain}>
            <Link2Icon /> {site.customDomain ? "Domain" : "Custom domain"}
          </Button>
        )}
        <Button variant="outline" size="sm" aria-label={`Logs of ${site.name}`} onClick={onLogs}>
          <ScrollTextIcon /> Logs
        </Button>
        <RowMenu label={`Actions for ${site.name}`}>
          {primaryUrl && state === "running" && (
            <DropdownMenuItem asChild>
              <a href={primaryUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon /> Open
              </a>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem disabled={!canRestartSite(state)} onSelect={() => void run(() => restartApp(site))}>
            <RotateCwIcon /> Restart app
          </DropdownMenuItem>
          {showPurge && (
            <DropdownMenuItem
              disabled={purgeDisabled}
              title={purgeDisabled ? (rRestart ? "Restart hortus to apply Relay changes" : "Relay is disconnected") : undefined}
              onSelect={onPurge}
            >
              <ZapIcon /> Purge edge cache
            </DropdownMenuItem>
          )}
          {(rEnabled || !!site.customDomain) && (hosting || !!site.customDomain) && (admin || !!site.customDomain) && (
            <DropdownMenuItem onSelect={onDomain}>
              <Link2Icon /> Custom domain…
            </DropdownMenuItem>
          )}
          {admin && (
            <>
              <DropdownMenuSeparator />
              {hosting && (
                <DropdownMenuItem onSelect={onEdit}>
                  <PencilIcon /> Edit
                </DropdownMenuItem>
              )}
              {(site.enabled || hosting) && (
                <DropdownMenuItem onSelect={() => void setEnabled(!site.enabled)}>
                  <PowerIcon /> {site.enabled ? "Turn off" : "Turn on"}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onSelect={() => void remove()}>
                <Trash2Icon /> Delete
              </DropdownMenuItem>
            </>
          )}
        </RowMenu>
      </div>
    </li>
  )
}

function useStateChanges(states: [ID, string][]): string {
  const key = JSON.stringify(states)
  const previous = React.useRef<Map<ID, string> | null>(null)
  const [changes, setChanges] = React.useState("")
  React.useEffect(() => {
    const now = JSON.parse(key) as [ID, string][]
    const before = previous.current
    previous.current = new Map(now)
    const changed = before ? now.filter(([id, text]) => before.has(id) && before.get(id) !== text).map(([, text]) => text) : []
    if (changed.length) setChanges(changed.join(" "))
  }, [key])
  return changes
}

export function WebSitesList({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const edit = useEdit<WebSite>()
  const [logsOf, setLogsOf] = React.useState<ID | null>(null)
  const [domainOf, setDomainOf] = React.useState<ID | null>(null)
  const [purgeOf, setPurgeOf] = React.useState<ID | null>(null)
  const [swapFor, setSwapFor] = React.useState<WebSite | null>(null)
  const admin = isWorkspaceAdmin(db, me, w)
  const hosting = hostingOn(db)
  const sites = sitesOf(db, w.id)
  const changes = useStateChanges(sites.map((s) => [s.id, `${s.name}: ${SITE_STATE_LABEL[siteState(db, s)]}.`]))
  const max = db.config.web.max_sites_per_workspace
  const full = sites.length >= max
  const rEnabled = relayEnabled(db)
  const l7Active = relayL7EdgeActive(db)
  const cdCapable = relayCustomDomainsCapable(db)
  const rRestart = relayRestartRequired(db)
  const siteQuota = siteQuotaInfo(db, me)
  const cdQuota = customDomainQuotaInfo(db, me)
  const pausedQuotaSites = sites.filter(
    (s) =>
      !s.enabled &&
      s.lastError === "relay_quota_exceeded" &&
      !isSubdomainBlocked(db, s.subdomain) &&
      !(s.visibility === "public" && db.relay && !db.relay.allowPublicSites),
  )
  const pausedQuotaDomains = sites.filter(
    (s) =>
      s.enabled &&
      s.visibility === "public" &&
      !!s.customDomain &&
      s.customDomainStatus === "paused_quota" &&
      !isDomainBlocked(db, s.customDomain) &&
      !(s.customDomainWwwRedirect && isDomainBlocked(db, `www.${s.customDomain}`)),
  )
  const canReenableSites = admin && hosting && rEnabled && !rRestart && pausedQuotaSites.length > 0 && siteQuota.activeCount < siteQuota.effectiveCap
  const canReactivateDomains =
    admin && hosting && rEnabled && !rRestart && pausedQuotaDomains.length > 0 && cdQuota.allowed && cdQuota.activeCount < cdQuota.effectiveCap
  const add = admin && hosting && (
    <Button onClick={() => edit.open()} disabled={full} aria-describedby={full ? `web-full-${w.id}` : undefined}>
      <PlusIcon /> New web app
    </Button>
  )
  return (
    <>
      {rEnabled && db.relay && (
        <div className="mb-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/25 px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={siteQuota.atLimit ? "amber" : "neutral"}>
                Published apps: {siteQuota.maxSites > 0 ? `${siteQuota.activeCount} / ${siteQuota.effectiveCap}` : `${siteQuota.activeCount} · Unlimited`}
              </Pill>
              {cdCapable && (
                <Pill tone={cdQuota.allowed ? (cdQuota.atLimit ? "amber" : "neutral") : "neutral"}>
                  Custom domains:{" "}
                  {!cdQuota.allowed
                    ? db.relay.plan === "free"
                      ? "0 / 0 (Free)"
                      : "Unavailable"
                    : cdQuota.maxCustomDomains > 0
                      ? `${cdQuota.activeCount} / ${cdQuota.effectiveCap}`
                      : `${cdQuota.activeCount} · Unlimited`}
                </Pill>
              )}
              <span className="text-muted-foreground">{relayPlanLabel(db.relay.plan)}</span>
            </div>
            <div className="flex items-center gap-2">
              {db.relay.upgradeUrl && (siteQuota.atLimit || !cdQuota.allowed || (cdCapable && cdQuota.atLimit)) && (
                <a
                  href={db.relay.upgradeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-sky-700 underline-offset-2 hover:underline dark:text-sky-400"
                >
                  Upgrade plan <ExternalLinkIcon className="size-3" />
                </a>
              )}
              {isSysAdmin(me) && (
                <Link to="/settings/admin/relay" className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                  Relay settings
                </Link>
              )}
            </div>
          </div>

          {db.relay.graceUntil && db.relay.upgradeUrl && (
            <Callout
              tone="amber"
              title={`Relay billing grace period ends ${relTime(db.relay.graceUntil)}`}
              action={
                <Button asChild size="sm" variant="outline">
                  <a href={db.relay.upgradeUrl} target="_blank" rel="noopener noreferrer">
                    Manage billing <ExternalLinkIcon />
                  </a>
                </Button>
              }
            >
              Your published apps and custom domains remain online during the grace period. Update billing before {fullTime(db.relay.graceUntil)} to avoid
              downgrading to the Free plan.
            </Callout>
          )}

          {canReenableSites && (
            <Callout
              tone="sky"
              title={`${plural(pausedQuotaSites.length, "paused app")} can be turned back on`}
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    const r = reenablePausedSites(w.id, me.id)
                    if (r.ok) toast.success(`Turned on ${plural(r.value, "app")}`)
                    else toast.error(r.error)
                  }}
                >
                  Re-enable paused {pausedQuotaSites.length === 1 ? "app" : "apps"}
                </Button>
              }
            >
              {db.relay.plan === "oss" ? "This Relay" : "Your Relay plan"} now has space for apps previously paused by{" "}
              {db.relay.plan === "oss" ? "its limit" : "the plan limit"} ({pausedQuotaSites.map((s) => s.name).join(", ")}). hortus never turns paused apps back
              on automatically.
            </Callout>
          )}

          {canReactivateDomains && (
            <Callout
              tone="sky"
              title={`${plural(pausedQuotaDomains.length, "paused custom domain")} can be re-activated`}
              action={
                <Button
                  size="sm"
                  onClick={() => {
                    const r = reactivatePausedCustomDomains(w.id, me.id)
                    if (r.ok) toast.success(`Re-activated ${plural(r.value, "custom domain")}`)
                    else toast.error(r.error)
                  }}
                >
                  Re-activate custom {pausedQuotaDomains.length === 1 ? "domain" : "domains"}
                </Button>
              }
            >
              {db.relay.plan === "oss" ? "This Relay" : "Your Relay plan"} now has custom domain slots available (
              {pausedQuotaDomains.map((s) => s.customDomain).join(", ")}). Re-activate them to resume DNS and HTTPS verification.
            </Callout>
          )}
        </div>
      )}

      {sites.length === 0 ? (
        <EmptyState
          icon={<GlobeIcon />}
          title="No web apps yet"
          description={
            !hosting
              ? undefined
              : admin
                ? "Add one here, or ask the agent in a session to host what it built."
                : "Ask the agent in a session to host what it built. A Workspace Admin approves it."
          }
          action={add || undefined}
        />
      ) : (
        <>
          {add && (
            <div className="mb-3 flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
              {full && (
                <p id={`web-full-${w.id}`} className="text-xs text-muted-foreground">
                  A workspace can have at most {plural(max, "web app")}.
                </p>
              )}
              {add}
            </div>
          )}
          <p role="status" className="sr-only">
            {changes}
          </p>
          <ul className="divide-y rounded-xl border bg-card">
            {sites.map((site) => (
              <SiteRow
                key={site.id}
                site={site}
                w={w}
                onEdit={() => edit.open(site)}
                onLogs={() => setLogsOf(site.id)}
                onDomain={() => setDomainOf(site.id)}
                onPurge={() => setPurgeOf(site.id)}
                onSwap={() => setSwapFor(site)}
              />
            ))}
          </ul>
          {!admin && hosting && (
            <p className="mt-2 text-xs text-muted-foreground">
              Only Workspace Admins can add, change, or turn off apps{cdCapable ? " and manage custom domains" : ""}. Anyone in the workspace can restart apps
              {l7Active ? ", purge public edge cache," : ""} and read logs.
            </p>
          )}
        </>
      )}
      <FormDialog {...edit.dialog}>
        <SiteForm w={w} site={edit.item} onDone={edit.close} />
      </FormDialog>
      <LogsDialog site={sites.find((s) => s.id === logsOf)} onClose={() => setLogsOf(null)} />
      <CustomDomainDialog siteId={domainOf} onClose={() => setDomainOf(null)} />
      <PurgeCacheDialog siteId={purgeOf} onClose={() => setPurgeOf(null)} />
      <QuotaSwapDialog site={swapFor} onClose={() => setSwapFor(null)} />
    </>
  )
}

function sandboxSummary(box: WebSandbox | undefined, on: number | null): { tone: Tone; label: string; detail: string } {
  if (!box || box.status === "stopped") {
    if (box?.error) return { tone: "amber", label: "Stopped", detail: webErrorText(box.error) }
    return {
      tone: "neutral",
      label: "Not running",
      detail: on ? "Start it to bring the turned-on apps online." : "It starts by itself when an app is turned on.",
    }
  }
  if (box.status === "starting") return { tone: "sky", label: "Starting", detail: "Apps are reachable in a few seconds." }
  return { tone: "emerald", label: "Running", detail: `Since ${relTime(box.since)}${on === null ? "" : ` · ${plural(on, "app")} turned on`}` }
}

function SandboxButtons({ w, box, named }: { w: Workspace; box: WebSandbox | undefined; named?: boolean }) {
  const db = useDb()
  const me = useMe()
  const [busy, run] = useBusy()
  const member = isMember(db, me, w)
  const admin = isWorkspaceAdmin(db, me, w)
  const live = !!box && box.status !== "stopped"
  const whose = member && !named ? "the web sandbox" : `the web sandbox of ${w.name}`
  const wrap = React.useRef<HTMLSpanElement>(null)
  const groupId = React.useId()
  const toButton = () => {
    const el = wrap.current
    const target = el?.querySelector<HTMLElement>("button:not(:disabled)") ?? el?.closest("li, section")?.querySelector<HTMLElement>("a, h2")
    if (target) focusOrHeir(target)
  }
  React.useEffect(() => {
    if (document.activeElement === wrap.current) toButton()
  }, [box?.status])

  const start = () => run(async () => void toastResult(startWebSandbox(w.id), "Starting…"))
  const restart = () =>
    run(async () => {
      const ok = await confirm({
        title: `Restart ${whose}?`,
        description:
          "Every app in it restarts from scratch and is unavailable for a few seconds. To restart a single app, use Restart app in its menu instead.",
        confirmText: "Restart",
      })
      if (ok) toastResult(restartWebSandbox(w.id), "Restarting…")
    })
  const stop = () =>
    run(async () => {
      const ok = await confirm({
        title: `Stop ${whose}?`,
        description: `Every app in it goes offline and open connections close. The apps stay turned on and come back when someone starts the sandbox again.${admin ? "" : " Its Workspace Admins are told that a System Admin stopped it."}`,
        confirmText: "Stop",
        destructive: true,
      })
      if (!ok) return
      stopWebSandbox(w.id, me.id)
      toast.success("Web sandbox stopped")
    })

  const label = (verb: string) => (member && !named ? undefined : `${verb} ${whose}`)
  return (
    <span
      ref={wrap}
      id={groupId}
      tabIndex={-1}
      className="flex shrink-0 flex-wrap items-center gap-1.5 outline-none"
      onFocus={(e) => e.target === e.currentTarget && setTimeout(toButton)}
    >
      {!live ? (
        <RowButton
          key="start"
          variant="outline"
          size="sm"
          heir={groupId}
          aria-busy={busy}
          disabled={webAppsOn(db, w) === 0}
          aria-label={label("Start")}
          onClick={() => void start()}
        >
          <CirclePlayIcon /> Start
        </RowButton>
      ) : (
        <>
          <RowButton
            key="restart"
            variant="outline"
            size="sm"
            heir={groupId}
            aria-busy={busy}
            disabled={box.status === "starting"}
            aria-label={label("Restart")}
            onClick={() => void restart()}
          >
            <RotateCwIcon /> Restart
          </RowButton>
          <RowButton key="stop" variant="outline" size="sm" heir={groupId} aria-busy={busy} aria-label={label("Stop")} onClick={() => void stop()}>
            <CircleStopIcon /> Stop
          </RowButton>
        </>
      )}
    </span>
  )
}

export function WebSandboxPanel({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const box = webSandboxOf(db, w.id)
  const summary = sandboxSummary(box, webAppsOn(db, w))
  const can = isWorkspaceAdmin(db, me, w) || isSysAdmin(me)
  const { web_cpus: cpus, web_mem_mb: memMb } = db.config.vm
  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <ServerIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
            Web sandbox
            <Pill tone={summary.tone} icon={box?.status === "starting" ? <Spinner decorative className="size-3" /> : undefined}>
              {summary.label}
            </Pill>
          </h2>
          <p className="text-xs text-muted-foreground">{summary.detail}</p>
          <p role="status" className="sr-only">
            Web sandbox: {summary.label}.
          </p>
        </div>
        {can && hostingOn(db) && <SandboxButtons w={w} box={box} />}
      </div>
      <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
        All apps in this workspace share one sandbox with {plural(cpus, "CPU core")} and {memMb >= 1024 ? `${+(memMb / 1024).toFixed(1)} GB` : `${memMb} MB`} of
        memory. It can read and change /workspace, but not caches, uploads or members' home folders.
      </p>
      {can && box?.status === "running" && (
        <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <DemoTag />
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={() => simulateWebSandboxCrash(w.id)}>
            Simulate sandbox crash
          </button>
        </p>
      )}
    </div>
  )
}

export function WebSandboxesList() {
  const db = useDb()
  const boxes = db.webSandboxes.filter((b) => (b.status !== "stopped" || b.error) && db.workspaces.some((w) => w.id === b.workspaceId))
  if (boxes.length === 0) return <EmptyState icon={<ServerIcon />} title="No web sandboxes are running." />
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {boxes.map((box) => {
        const w = db.workspaces.find((x) => x.id === box.workspaceId)!
        const summary = sandboxSummary(box, null)
        const apps = sitesOf(db, w.id).filter((s) => s.enabled)
        const publicApps = apps.filter((app) => app.visibility === "public").length
        return (
          <li key={box.workspaceId} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <ServerIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                <Link to={`/settings/workspace/${w.id}/web`} className="break-all hover:underline">
                  {w.name}
                </Link>
                <Pill tone={summary.tone}>{summary.label}</Pill>
                {publicApps > 0 && <Pill tone="amber">{publicApps} public</Pill>}
              </p>
              <p className="text-xs text-muted-foreground">
                {ownerLabel(db, w)} · {apps.map((app) => app.name).join(", ") || "no apps turned on"} · {summary.detail}
              </p>
            </div>
            {hostingOn(db) && <SandboxButtons w={w} box={box} named />}
          </li>
        )
      })}
    </ul>
  )
}
