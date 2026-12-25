// Custom Domain & Live DNS Setup Wizard, Purge Cache dialog, and Relay Swap picker.
import {
  ArrowLeftRightIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  CloudIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LockIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SparklesIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react"
import * as React from "react"

import { CloudflareSetupDialog } from "@/components/cloudflare-setup"
import { DnsRecordRow, DnsRecordTable } from "@/components/dns-records"
import { FieldBlock } from "@/components/editors"
import { Callout, CopyButton, DemoTag, Mono, Pill, toastResult } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import {
  activateCustomDomain,
  pauseCustomDomain,
  purgeSiteCache,
  saveCustomDomain,
  saveSite,
  setSiteEnabled,
  verifyCustomDomain,
  type VerifySimOutcome,
} from "@/lib/actions"
import { fullTime, relTime } from "@/lib/format"
import { isWorkspaceAdmin } from "@/lib/perms"
import {
  CUSTOM_DOMAIN_STATUS_META,
  CUSTOM_DOMAIN_WWW_STATUS_META,
  customDomainErrorText,
  customDomainQuotaInfo,
  customDomainVerifyTxt,
  isActiveCustomDomainStatus,
  isDomainBlocked,
  isLikelyApexDomain,
  isWebAppsDomain,
  relayConnected,
  relayCustomDomainsCapable,
  relayEnabled,
  relayL7EdgeActive,
  relayPlanLabel,
  relayRestartRequired,
  savedCustomDomainProblem,
  siteQuotaInfo,
  validateCustomDomain,
  wwwRedirectErrorText,
} from "@/lib/relay"
import { confirm, useDb, useMe } from "@/lib/store"
import { toast } from "@/lib/toast"
import type { Db, ID, ObservedDns, WebSite } from "@/lib/types"
import { cn } from "@/lib/utils"
import { specOf, webHostingOn } from "@/lib/web"

function ObservedBlock({ title, obs, showTxt }: { title: string; obs: ObservedDns; showTxt?: boolean }) {
  const hasIps = obs.a.length > 0 || obs.aaaa.length > 0
  return (
    <div className="rounded-lg border bg-muted/25 px-3 py-2.5 text-xs">
      <p className="mb-1.5 font-medium text-foreground">{title}</p>
      <dl className="grid gap-1 sm:grid-cols-2">
        {showTxt && (
          <div className="flex items-center gap-1.5">
            <dt className="text-muted-foreground">Verification TXT:</dt>
            <dd className={cn("font-medium", obs.txtMatched ? "text-emerald-700 dark:text-emerald-400" : "text-amber-800 dark:text-amber-300")}>
              {obs.txtMatched ? "Matched" : "Not found"}
            </dd>
          </div>
        )}
        {obs.cname && (
          <div className="flex min-w-0 items-center gap-1.5">
            <dt className="shrink-0 text-muted-foreground">CNAME:</dt>
            <dd className="truncate font-mono">{obs.cname}</dd>
          </div>
        )}
        <div className="flex min-w-0 items-center gap-1.5 sm:col-span-2">
          <dt className="shrink-0 text-muted-foreground">Resolved IPs:</dt>
          <dd className="min-w-0 truncate font-mono">
            {hasIps ? [...obs.a, ...obs.aaaa].join(", ") : <span className="font-sans text-muted-foreground">None found</span>}
          </dd>
        </div>
      </dl>
      {obs.unexpectedIps.length > 0 && (
        <p className="mt-1.5 rounded-md border border-amber-600/30 bg-amber-500/10 px-2 py-1 text-amber-900 dark:text-amber-200">
          <strong>Unexpected IPs detected:</strong> <span className="font-mono">{obs.unexpectedIps.join(", ")}</span>. Remove old DNS records that don't belong
          to your Relay.
        </p>
      )}
      {obs.caaWarning && (
        <p className="mt-1.5 rounded-md border border-rose-600/30 bg-rose-500/10 px-2 py-1 text-rose-800 dark:text-rose-200">
          <strong>Certificate authority restriction (CAA):</strong> {obs.caaWarning}
        </p>
      )}
    </div>
  )
}

/** Every name this server's apps answer at, so nobody is told to delete a record that is still needed. */
function namesInUse(db: Db): Set<string> {
  const names = new Set<string>()
  for (const s of db.webSites) {
    if (db.config.web.base_domain) names.add(`${s.subdomain}.${db.config.web.base_domain}`)
    if (!s.customDomain) continue
    names.add(s.customDomain)
    if (s.customDomainWwwRedirect) names.add(`www.${s.customDomain}`)
  }
  return names
}

function OldDomainReminder({
  domain,
  www,
  inUse,
  verified,
  targets,
  onDismiss,
}: {
  domain: string
  www: boolean
  inUse: Set<string>
  /** Whether an app still uses this exact domain, so its verification record is still needed. */
  verified: boolean
  targets: string[]
  onDismiss: () => void
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" })
    // Wait for the confirmation dialog to close, because it moves focus when it does.
    const t = setTimeout(() => ref.current?.focus(), 300)
    return () => clearTimeout(t)
  }, [domain, www])

  const rows = [
    ...(verified ? [] : [{ type: "TXT", name: `_hortus-verify.${domain}`, value: "starts with hortus-verify=" }]),
    { type: "CNAME, A, AAAA", name: domain, value: targets.length > 0 ? `points to ${targets.join(", ")}` : "points to the Relay" },
    ...(www ? [{ type: "CNAME, A, AAAA", name: `www.${domain}`, value: `points to ${domain} or the Relay` }] : []),
  ].filter((r) => !inUse.has(r.name))
  if (rows.length === 0) return null
  return (
    <div ref={ref} role="group" aria-label="Old DNS records to delete" tabIndex={-1} className="outline-none">
      <Callout
        tone="amber"
        title={rows.length === 1 ? `Delete the old DNS record for ${rows[0].name}` : `Delete the old DNS records for ${domain}`}
        action={
          <Button type="button" size="sm" variant="outline" onClick={onDismiss}>
            Dismiss
          </Button>
        }
      >
        <p>hortus can't delete DNS records for you. At your DNS provider, delete the ones that match:</p>
        <ul className="mt-1.5 space-y-1.5">
          {rows.map((r) => (
            <li key={r.name} className="text-xs">
              <span className="flex items-center gap-1">
                <span className="font-mono font-medium">{r.name}</span>
                <CopyButton text={r.name} label={`Copy ${r.name}`} className="size-6" />
              </span>
              {r.type} · {r.value}
            </li>
          ))}
        </ul>
      </Callout>
    </div>
  )
}

// ───────────────────────── Custom Domain Dialog ─────────────────────────

const SIM_OUTCOMES: { value: VerifySimOutcome; label: string }[] = [
  { value: "verified", label: "DNS verified & HTTPS active" },
  { value: "dns_txt_missing", label: "Missing verification TXT record" },
  { value: "dns_target_mismatch", label: "DNS not pointing to Relay" },
  { value: "dns_mixed_ips", label: "Mixed IPs (old A record left behind)" },
  { value: "domain_in_use", label: "Domain in use on another server" },
  { value: "caa_forbidden", label: "Blocked by domain CAA record" },
  { value: "www_mismatch", label: "Main domain active, www DNS missing" },
]

export function CustomDomainDialog({ siteId, onClose }: { siteId: ID | null; onClose: () => void }) {
  const db = useDb()
  const me = useMe()
  const site = db.webSites.find((x) => x.id === siteId)
  const w = site && db.workspaces.find((x) => x.id === site.workspaceId)
  const admin = !!w && isWorkspaceAdmin(db, me, w)

  const [domainInput, setDomainInput] = React.useState("")
  const [wwwRedirect, setWwwRedirect] = React.useState(false)
  const [verifying, setVerifying] = React.useState(false)
  const [simOutcome, setSimOutcome] = React.useState<VerifySimOutcome>("verified")
  const [cloudflareOpen, setCloudflareOpen] = React.useState(false)
  // The domain this dialog last removed or replaced, to remind which DNS records to delete by hand.
  const [oldDomain, setOldDomain] = React.useState<{ name: string; www: boolean } | null>(null)
  const verifyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const uidp = React.useId()

  const cancelVerifyTimer = React.useCallback(() => {
    if (verifyTimerRef.current !== null) {
      clearTimeout(verifyTimerRef.current)
      verifyTimerRef.current = null
    }
  }, [])

  React.useEffect(() => {
    cancelVerifyTimer()
    if (!site) return
    setDomainInput(site.customDomain ?? "")
    setWwwRedirect(site.customDomainWwwRedirect)
    setVerifying(false)
    setSimOutcome("verified")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site?.id, site?.customDomain, site?.customDomainWwwRedirect])

  React.useEffect(() => cancelVerifyTimer, [cancelVerifyTimer])

  React.useEffect(() => {
    setCloudflareOpen(false)
    setOldDomain(null)
  }, [siteId])

  if (!site || !w) return null

  const r = db.relay
  const hosting = webHostingOn(db)
  const rEnabled = relayEnabled(db)
  const rConnected = relayConnected(db)
  const connecting = rEnabled && r?.connectionStatus === "connecting"
  const restartReq = relayRestartRequired(db)
  const capable = relayCustomDomainsCapable(db)
  const quota = customDomainQuotaInfo(db, me, site.id)
  const cleanDomain = domainInput.trim().toLowerCase()
  const startsWithWww = cleanDomain.startsWith("www.")
  const tooLongForWww = cleanDomain.length > 249
  const base = db.config.web.base_domain
  const isAppsDomain = isWebAppsDomain(db, cleanDomain)
  // The web apps domain can change to match a saved custom domain that already redirects www. Keep showing that redirect as on, so it can be turned off.
  const staleWww = isAppsDomain && cleanDomain === site.customDomain && site.customDomainWwwRedirect
  const effectiveWww = wwwRedirect && !startsWithWww && !tooLongForWww && (!isAppsDomain || staleWww)
  const validationErr = cleanDomain ? validateCustomDomain(db, cleanDomain, effectiveWww && !staleWww, site.id) : null
  const appsDomainAvailable = !!base && !validateCustomDomain(db, base, false, site.id)
  const appsDomainSaved = isAppsDomain && site.customDomain === cleanDomain
  const appsDomainLive = appsDomainSaved && site.enabled && site.customDomainStatus === "active"
  const hasWwwAddress = site.subdomain === "www"
  const wwwOwner = db.webSites.find((s) => s.subdomain === "www")
  const unchanged = cleanDomain === (site.customDomain ?? "") && effectiveWww === site.customDomainWwwRedirect

  const previewDomain = !validationErr && cleanDomain ? cleanDomain : site.customDomain
  const txtProof = previewDomain && r ? customDomainVerifyTxt(r.tunnelPublicKey, previewDomain) : null
  const targets = r?.edgeDnsTargets
  const previewIsAppsDomain = isWebAppsDomain(db, previewDomain)
  const apexHint = previewDomain ? previewIsAppsDomain || isLikelyApexDomain(previewDomain) : false
  const isActiveSaved = !!site.customDomain && isActiveCustomDomainStatus(site.customDomainStatus)
  const canVerifyBase = admin && site.enabled && site.visibility === "public" && isActiveSaved && rConnected && !restartReq
  const canVerify = canVerifyBase && unchanged

  const isPaused =
    site.customDomainStatus === "paused_disabled" ||
    site.customDomainStatus === "paused_quota" ||
    site.customDomainStatus === "blocked" ||
    site.customDomainStatus === "error"

  const saveBlockedByQuota = site.enabled && !isActiveSaved && quota.atLimit
  const savedDomainBlocked =
    !!site.customDomain && (!!isDomainBlocked(db, site.customDomain) || (site.customDomainWwwRedirect && !!isDomainBlocked(db, `www.${site.customDomain}`)))
  const savedDomainInvalid = site.customDomain ? savedCustomDomainProblem(db, site.customDomain) : null
  const activateDisabled = quota.atLimit || savedDomainBlocked || !!savedDomainInvalid || !unchanged

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault()
    if (!cleanDomain || saveBlockedByQuota) return
    const wwwOnlyUpdate = site.enabled && cleanDomain === site.customDomain && isActiveSaved
    const previous = site.customDomain ? { name: site.customDomain, www: site.customDomainWwwRedirect } : null
    const res = saveCustomDomain(site.id, cleanDomain, effectiveWww, me.id)
    const okMsg = !site.enabled
      ? "Custom domain saved (paused while app is off)"
      : wwwOnlyUpdate
        ? effectiveWww
          ? "www redirect enabled — waiting for DNS verification"
          : "www redirect turned off"
        : "Custom domain saved — waiting for DNS verification"
    if (toastResult(res, okMsg) && previous && (previous.name !== cleanDomain || (previous.www && !effectiveWww))) setOldDomain(previous)
  }

  const handleRemove = async () => {
    const ok = await confirm({
      title: `Remove ${site.customDomain}?`,
      description:
        "Visitors will no longer reach this app through this custom domain, and its edge HTTPS certificate will be removed. The default app address keeps working. DNS records aren't deleted automatically; you'll see which ones to delete next.",
      confirmText: "Remove domain",
      destructive: true,
    })
    if (!ok) return
    const previous = site.customDomain ? { name: site.customDomain, www: site.customDomainWwwRedirect } : null
    const res = saveCustomDomain(site.id, null, false, me.id)
    if (toastResult(res, "Custom domain removed")) {
      setOldDomain(previous)
      setDomainInput("")
      setWwwRedirect(false)
    }
  }

  const handleUseWww = async () => {
    const ok = await confirm({
      title: `Change this app's address to www.${base}?`,
      description: `The app will answer at www.${base} as well as its custom domain ${base}. Links to its current address, ${site.subdomain}.${base}, stop working.`,
      confirmText: "Change address",
    })
    if (!ok) return
    toastResult(saveSite(w.id, site.id, { ...specOf(site), subdomain: "www" }, site.enabled, me.id), `Address changed to www.${base}`)
  }

  const handlePause = async () => {
    const ok = await confirm({
      title: `Pause ${site.customDomain}?`,
      description:
        "Traffic to this custom domain stops and its slot is freed, while the app stays online at its default address. You can activate it again later.",
      confirmText: "Pause domain",
    })
    if (!ok) return
    toastResult(pauseCustomDomain(site.id, me.id), "Custom domain paused")
  }

  const handlePauseOther = async (targetSiteId: ID, targetDomain: string, targetAppName: string, targetWsName: string) => {
    const ok = await confirm({
      title: `Pause ${targetDomain}?`,
      description: `Traffic to ${targetDomain} on “${targetAppName}” (${targetWsName}) will stop and free a custom domain slot. That app stays online at its default address.`,
      confirmText: "Pause domain",
      destructive: true,
    })
    if (!ok) return
    toastResult(pauseCustomDomain(targetSiteId, me.id), `Paused ${targetDomain}`)
  }

  const handleVerify = () => {
    if (!canVerify || verifying) return
    cancelVerifyTimer()
    setVerifying(true)
    const targetId = site.id
    const targetDomain = site.customDomain
    const chosenOutcome = simOutcome === "www_mismatch" && !site.customDomainWwwRedirect ? "verified" : simOutcome
    verifyTimerRef.current = setTimeout(() => {
      verifyTimerRef.current = null
      setVerifying(false)
      const res = verifyCustomDomain(targetId, chosenOutcome)
      if (!res.ok) {
        toast.error(res.error)
      } else if (chosenOutcome === "verified") {
        toast.success(`${targetDomain} is verified and HTTPS is active`)
      } else {
        toast.message("DNS check found an issue — see details below")
      }
    }, 550)
  }

  const handleActivate = () => toastResult(activateCustomDomain(site.id, me.id), "Custom domain activated — verifying DNS")

  const cloudflareNeedsActivation = unchanged && isPaused && site.enabled && rConnected && !activateDisabled
  const cloudflareBlocked = !unchanged
    ? "Save your domain above first. Then hortus can add the records for you."
    : !site.enabled
      ? "Turn this app on first. Then hortus can add the records for you."
      : !rConnected
        ? "Available once the Relay is connected again."
        : savedDomainBlocked
          ? "Unavailable while this domain is blocked by the Relay."
          : cloudflareNeedsActivation
            ? "Activate this domain first. Then hortus can add the records for you."
            : !isActiveSaved
              ? "Your custom domain limit is reached. Pause another custom domain, then activate this one."
              : null

  const savedDomainRemoveCard = site.customDomain ? (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/30 px-3.5 py-2.5 text-sm">
      <div>
        <span className="font-mono font-medium">{site.customDomain}</span>
        <span className="ml-2 text-xs text-muted-foreground">
          {site.visibility === "private"
            ? "Saved (paused while Private)"
            : !hosting
              ? "Saved (web hosting is off)"
              : "Paused — your app stays online at its default address"}
        </span>
      </div>
      {admin && !restartReq && (
        <Button variant="outline" size="sm" onClick={() => void handleRemove()}>
          <Trash2Icon /> Remove
        </Button>
      )}
    </div>
  ) : null

  const stepIndex =
    site.customDomainStatus === "active" ? 2 : site.customDomainStatus === "provisioning_tls" ? 1 : site.customDomainStatus === "pending_dns" ? 0 : -1

  return (
    <Dialog open={!!siteId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <GlobeIcon className="size-4 text-muted-foreground" />
            Custom domain · {site.name}
            {site.customDomainStatus && (
              <Pill tone={CUSTOM_DOMAIN_STATUS_META[site.customDomainStatus].tone}>{CUSTOM_DOMAIN_STATUS_META[site.customDomainStatus].label}</Pill>
            )}
          </DialogTitle>
          <DialogDescription>
            {site.visibility === "private"
              ? "Custom domains are available for public apps."
              : "Serve this public app on your own domain with automatic HTTPS, HTTP/3, and edge caching."}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {oldDomain && (
            <OldDomainReminder
              domain={oldDomain.name}
              www={oldDomain.www}
              inUse={namesInUse(db)}
              verified={db.webSites.some((s) => s.customDomain === oldDomain.name)}
              targets={targets ? [targets.cnameTarget, ...targets.ipv4, ...targets.ipv6].filter((t) => t !== null) : []}
              onDismiss={() => setOldDomain(null)}
            />
          )}

          {/* Gate states */}
          {site.visibility === "private" ? (
            <div className="space-y-3">
              <Callout icon={<LockIcon />} title="Available on public apps only">
                Private apps stay end-to-end encrypted directly between visitors and your server
                {db.config.web.base_domain ? (
                  <>
                    {" "}
                    on{" "}
                    <Mono>
                      {site.subdomain}.{db.config.web.base_domain}
                    </Mono>
                  </>
                ) : (
                  ""
                )}
                , so custom domains aren't supported while the app is Private.
              </Callout>
              {savedDomainRemoveCard}
            </div>
          ) : !hosting ? (
            <div className="space-y-3">
              <Callout tone="amber" title="Web hosting is turned off">
                Custom domains can't be added or verified while web hosting is turned off on this server.
              </Callout>
              {savedDomainRemoveCard}
            </div>
          ) : !rEnabled ? (
            <div className="space-y-3">
              <Callout title="Requires a connected Relay">
                Custom domains with automatic HTTPS and edge routing are available when this hortus server is connected to a Relay.
              </Callout>
              {savedDomainRemoveCard}
            </div>
          ) : restartReq ? (
            <Callout tone="amber" title="Restart hortus to apply Relay changes">
              Relay configuration changed on this server. Restart hortus before editing or verifying custom domains.
            </Callout>
          ) : connecting ? (
            <div className="flex items-center gap-2.5 rounded-xl border bg-muted/30 px-4 py-6 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              Connecting to Relay… Custom domain settings will appear once the connection is ready.
            </div>
          ) : !capable ? (
            <div className="space-y-3">
              <Callout title="Not supported by connected Relay">
                Your connected Relay operates in encrypted passthrough mode only (no public edge routing), so per-app custom domains aren't available. Enable
                public edge delivery in Admin → Relay or connect an edge-enabled Relay.
              </Callout>
              {savedDomainRemoveCard}
            </div>
          ) : !quota.allowed ? (
            <div className="space-y-4">
              <Callout
                tone="amber"
                icon={<SparklesIcon />}
                title={quota.plan === "free" ? `0 of 0 custom domains — ${relayPlanLabel(quota.plan)}` : "Custom domains unavailable on this Relay"}
                action={
                  quota.upgradeUrl ? (
                    <Button asChild size="sm">
                      <a href={quota.upgradeUrl} target="_blank" rel="noopener noreferrer">
                        Upgrade plan <ExternalLinkIcon />
                      </a>
                    </Button>
                  ) : undefined
                }
              >
                {quota.plan === "free"
                  ? "Your Relay's Free plan includes 1 published app with edge caching at its default address, and 0 custom domains."
                  : "This Relay does not currently allow custom domains."}
                {quota.upgradeUrl ? " Upgrade your Relay plan to connect your own domains." : ""}
              </Callout>
              {savedDomainRemoveCard}
            </div>
          ) : (
            <>
              {/* Plan quota summary */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/25 px-3.5 py-2 text-xs">
                <span className="text-muted-foreground">
                  Custom domains:{" "}
                  <strong className="font-medium text-foreground">
                    {quota.maxCustomDomains > 0 ? `${quota.activeCount} of ${quota.effectiveCap}` : `${quota.activeCount} active (Unlimited)`}
                  </strong>
                  {quota.plan !== "oss" && ` · ${relayPlanLabel(quota.plan)}`}
                </span>
                {quota.atLimit && !isActiveCustomDomainStatus(site.customDomainStatus) && quota.upgradeUrl && (
                  <a
                    href={quota.upgradeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-sky-700 underline-offset-2 hover:underline dark:text-sky-400"
                  >
                    Upgrade plan <ExternalLinkIcon className="size-3" />
                  </a>
                )}
              </div>

              {/* Custom domain form */}
              <form id={`${uidp}-form`} onSubmit={handleSave} className="space-y-4">
                <FieldBlock
                  label="Domain name"
                  htmlFor={`${uidp}-domain`}
                  hint={
                    appsDomainAvailable && !isAppsDomain
                      ? `Enter a root domain (acme.dev) or subdomain (status.acme.dev). You can also use ${base} itself for one app. One custom domain per public app.`
                      : "Enter a root domain (acme.dev) or subdomain (status.acme.dev). One custom domain per public app."
                  }
                  error={validationErr}
                >
                  <Input
                    id={`${uidp}-domain`}
                    value={domainInput}
                    disabled={!admin}
                    onChange={(e) => {
                      const v = e.target.value.toLowerCase()
                      setDomainInput(v)
                      if (v.trim().startsWith("www.") || v.trim().length > 249) setWwwRedirect(false)
                    }}
                    placeholder="status.yourdomain.com"
                    className="font-mono text-[0.8125rem]"
                    spellCheck={false}
                    autoComplete="off"
                    aria-invalid={!!validationErr}
                  />
                </FieldBlock>

                <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-2.5">
                  <label htmlFor={`${uidp}-www`} className="text-sm">
                    <span className="font-medium">
                      Redirect {cleanDomain && !startsWithWww ? `www.${cleanDomain}` : "www.<domain>"} → {cleanDomain || "<domain>"}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {startsWithWww
                        ? "Unavailable when your primary domain already starts with www."
                        : tooLongForWww
                          ? "Domain is too long to add a www. prefix."
                          : isAppsDomain
                            ? staleWww
                              ? `www.${base} is now an app address, so this redirect no longer works. ${wwwRedirect ? "Turn it off." : "Select Update domain to save this change."}`
                              : `Unavailable because www.${base} is an app address on this server.`
                            : "Permanent redirect handled automatically at the Relay edge with its own HTTPS certificate. Missing www DNS never blocks your main domain."}
                    </span>
                  </label>
                  <Switch
                    id={`${uidp}-www`}
                    checked={effectiveWww}
                    disabled={!admin || !cleanDomain || startsWithWww || tooLongForWww || (isAppsDomain && !staleWww)}
                    onCheckedChange={setWwwRedirect}
                  />
                </div>

                {isAppsDomain && !validationErr && (admin || hasWwwAddress || !!wwwOwner) && (
                  <Callout
                    title={
                      hasWwwAddress
                        ? `This app ${appsDomainLive ? "also answers" : "will also answer"} at www.${base}`
                        : wwwOwner
                          ? `www.${base} belongs to ${wwwOwner.workspaceId === w.id ? `“${wwwOwner.name}”` : "an app in another workspace"}`
                          : `Want www.${base} to work too?`
                    }
                    action={
                      appsDomainSaved && admin && !hasWwwAddress && !wwwOwner ? (
                        <Button type="button" size="sm" variant="outline" onClick={() => void handleUseWww()}>
                          Use www as address
                        </Button>
                      ) : undefined
                    }
                  >
                    {hasWwwAddress
                      ? `Both addresses show the same app. Search engines are asked to index only ${base}.`
                      : wwwOwner
                        ? wwwOwner.enabled
                          ? `Visitors to www.${base} see that app instead of this one.`
                          : `That app is turned off, but it keeps the address www.${base}.`
                        : appsDomainSaved
                          ? `Change this app's address from ${site.subdomain}.${base} to www.${base}, so it answers at both names.`
                          : `Save ${base} first. Then you can change this app's address to www.${base}, so it answers at both names.`}
                  </Callout>
                )}

                {!site.enabled && (
                  <Callout tone="neutral" title="App is turned off">
                    You can save your domain name now, then turn this app on to activate and verify its custom domain.
                  </Callout>
                )}

                {site.enabled && !rConnected && (
                  <Callout tone="amber" title="Relay is disconnected">
                    DNS verification is unavailable while the Relay is offline. Reconnect the Relay under Admin → Relay, then verify DNS.
                  </Callout>
                )}

                {/* Quota full notice with Pause option */}
                {admin && saveBlockedByQuota && (
                  <Callout
                    tone="amber"
                    title={`Custom domain limit reached (${quota.activeCount} of ${quota.effectiveCap})`}
                    action={
                      quota.upgradeUrl ? (
                        <Button asChild size="sm" variant="outline">
                          <a href={quota.upgradeUrl} target="_blank" rel="noopener noreferrer">
                            Upgrade <ExternalLinkIcon />
                          </a>
                        </Button>
                      ) : undefined
                    }
                  >
                    <p>Pause another custom domain first to free a slot:</p>
                    {quota.accessibleActiveCustomDomains.length > 0 && (
                      <ul className="mt-2 space-y-1.5">
                        {quota.accessibleActiveCustomDomains.map((d) => (
                          <li
                            key={d.siteId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background/70 px-2.5 py-1.5 text-xs"
                          >
                            <span className="min-w-0 truncate">
                              <span className="font-mono font-medium">{d.customDomain}</span>{" "}
                              <span className="text-muted-foreground">
                                ({d.name} · {d.workspaceName})
                              </span>
                            </span>
                            {d.canPause && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-6 px-2 text-xs"
                                onClick={() => void handlePauseOther(d.siteId, d.customDomain, d.name, d.workspaceName)}
                              >
                                <PauseIcon className="size-3" /> Pause
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {quota.inaccessibleActiveCount > 0 && (
                      <p className="mt-1.5 text-xs">
                        +{quota.inaccessibleActiveCount} active custom {quota.inaccessibleActiveCount === 1 ? "domain" : "domains"} in workspaces you don't
                        manage.
                      </p>
                    )}
                  </Callout>
                )}

                {admin && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!cleanDomain || !!validationErr || unchanged || saveBlockedByQuota}
                      title={saveBlockedByQuota ? "Pause another custom domain first to free a slot" : undefined}
                    >
                      {site.customDomain ? "Update domain" : "Save custom domain"}
                    </Button>
                    {site.customDomain && isActiveSaved && (
                      <Button type="button" variant="outline" size="sm" onClick={() => void handlePause()}>
                        <PauseIcon /> Pause domain
                      </Button>
                    )}
                    {site.customDomain && isPaused && site.enabled && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={activateDisabled}
                        title={
                          !unchanged
                            ? "Save or revert your changes first"
                            : savedDomainBlocked
                              ? "This domain is currently blocked by the Relay"
                              : savedDomainInvalid
                                ? "This domain can't be used any more. Enter a different one."
                                : quota.atLimit
                                  ? "Pause another custom domain first to free a slot"
                                  : undefined
                        }
                        onClick={handleActivate}
                      >
                        <PlayIcon /> Activate domain
                      </Button>
                    )}
                    {site.customDomain && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="ml-auto text-muted-foreground hover:text-destructive"
                        onClick={() => void handleRemove()}
                      >
                        <Trash2Icon /> Remove
                      </Button>
                    )}
                  </div>
                )}
              </form>

              {/* Progress stepper & error alert for saved domain */}
              {site.customDomain && !(savedDomainInvalid && unchanged) && (
                <div className="space-y-3 border-t pt-4">
                  {stepIndex >= 0 && (
                    <ol className="grid grid-cols-3 gap-2 text-xs" aria-label="Setup progress">
                      {["1. Verify DNS", "2. Set up HTTPS", "3. Live"].map((step, i) => {
                        const done = stepIndex > i || (stepIndex === 2 && i === 2)
                        const current = stepIndex === i && stepIndex < 2
                        return (
                          <li
                            key={step}
                            aria-current={current ? "step" : undefined}
                            className={cn(
                              "flex items-center gap-1.5 rounded-lg border px-2.5 py-2 font-medium",
                              done
                                ? "border-emerald-600/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300"
                                : current
                                  ? "border-sky-600/30 bg-sky-500/10 text-sky-800 dark:text-sky-300"
                                  : "bg-muted/30 text-muted-foreground",
                            )}
                          >
                            {done ? (
                              <CheckCircle2Icon className="size-3.5 shrink-0" />
                            ) : current ? (
                              <Spinner className="size-3.5 shrink-0" />
                            ) : (
                              <span className="size-2 shrink-0 rounded-full bg-muted-foreground/40" />
                            )}
                            <span className="truncate">{step}</span>
                          </li>
                        )
                      })}
                    </ol>
                  )}

                  {site.customDomainError && (
                    <Callout
                      tone={site.customDomainStatus === "blocked" || site.customDomainStatus === "error" ? "rose" : "amber"}
                      icon={<CircleAlertIcon />}
                      title="Domain check issue"
                    >
                      {(site.customDomainError === "invalid_domain" && savedDomainInvalid) ||
                        customDomainErrorText(site.customDomainError, { hasUpgradeUrl: !!quota.upgradeUrl })}
                    </Callout>
                  )}

                  {site.customDomainStatus === "active" && (
                    <div className="rounded-xl border border-emerald-600/25 bg-emerald-500/8 px-3.5 py-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 font-medium text-emerald-900 dark:text-emerald-200">
                          <ShieldCheckIcon className="size-4" />
                          HTTPS certificate active (ECDSA P-384)
                        </span>
                        {site.customDomainCertNotAfter && (
                          <span className="text-muted-foreground" title={fullTime(site.customDomainCertNotAfter)}>
                            Renews automatically · expires {relTime(site.customDomainCertNotAfter)}
                          </span>
                        )}
                      </div>
                      {site.customDomainCertSha256 && (
                        <div className="mt-1.5 flex items-center gap-1 text-muted-foreground">
                          <span className="shrink-0">SHA-256:</span>
                          <span className="truncate font-mono">{site.customDomainCertSha256}</span>
                          <CopyButton text={site.customDomainCertSha256} label="Copy certificate SHA-256" className="size-6" />
                        </div>
                      )}
                    </div>
                  )}

                  {site.customDomainWwwRedirect && site.customDomainWwwStatus && site.customDomainWwwStatus !== "disabled" && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3.5 py-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-1.5 font-medium">
                          <span className="font-mono">www.{site.customDomain}</span>
                          <Pill tone={CUSTOM_DOMAIN_WWW_STATUS_META[site.customDomainWwwStatus].tone}>
                            {CUSTOM_DOMAIN_WWW_STATUS_META[site.customDomainWwwStatus].label}
                          </Pill>
                        </p>
                        {site.customDomainWwwError ? (
                          <p className="mt-1 text-amber-800 dark:text-amber-300">{wwwRedirectErrorText(db, site, { hasUpgradeUrl: !!quota.upgradeUrl })}</p>
                        ) : site.customDomainWwwStatus === "active" ? (
                          <p
                            className="mt-0.5 text-muted-foreground"
                            title={site.customDomainWwwCertNotAfter ? fullTime(site.customDomainWwwCertNotAfter) : undefined}
                          >
                            Redirects to https://{site.customDomain}
                            {site.customDomainWwwCertNotAfter ? ` · certificate expires ${relTime(site.customDomainWwwCertNotAfter)}` : ""}
                          </p>
                        ) : (
                          <p className="mt-0.5 text-muted-foreground">
                            {site.customDomainStatus === "active"
                              ? "Verifying www DNS record and HTTPS certificate independently."
                              : "Waits until the main domain is verified, then verifies www DNS independently."}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Live DNS Setup Wizard (works offline / immediately as domain is typed!) */}
              {previewDomain && txtProof && !(savedDomainInvalid && previewDomain === site.customDomain) && (
                <div className="space-y-3 border-t pt-4">
                  {admin && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3">
                      <div className="min-w-0 flex-1 basis-64">
                        <h3 className="flex items-center gap-1.5 text-sm font-medium">
                          <CloudIcon className="size-4 text-muted-foreground" /> Is your DNS on Cloudflare?
                        </h3>
                        <p id={`${uidp}-cf-hint`} className="mt-0.5 text-xs text-muted-foreground">
                          {cloudflareBlocked ?? "Let hortus add the records for you with a one-time API token. You review every change first."}
                        </p>
                      </div>
                      {cloudflareNeedsActivation ? (
                        <Button type="button" size="sm" variant="outline" aria-describedby={`${uidp}-cf-hint`} onClick={handleActivate}>
                          <PlayIcon /> Activate domain
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!!cloudflareBlocked || verifying}
                          aria-describedby={`${uidp}-cf-hint`}
                          onClick={() => setCloudflareOpen(true)}
                        >
                          Set up with Cloudflare
                        </Button>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">DNS records to add</h3>
                      <p className="text-xs text-muted-foreground">
                        {admin ? "Or add these records yourself at any DNS provider." : "Add these records at your DNS provider."} Ownership verification is
                        derived from this server's key — ready to configure right away.
                      </p>
                    </div>
                    {canVerifyBase && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={verifying || !unchanged}
                        title={!unchanged ? "Save your domain changes above before verifying DNS" : undefined}
                        onClick={handleVerify}
                      >
                        {verifying ? <Spinner className="size-3.5" /> : <RefreshCwIcon />} Verify DNS now
                      </Button>
                    )}
                  </div>

                  {canVerifyBase && !unchanged && cleanDomain && !validationErr && (
                    <p className="text-xs text-amber-800 dark:text-amber-300">
                      Click <strong>Update domain</strong> above to save {cleanDomain !== site.customDomain ? <Mono>{cleanDomain}</Mono> : "your changes"}{" "}
                      before verifying DNS.
                    </p>
                  )}

                  {/* Demo DNS check simulator right next to Verify DNS now */}
                  {canVerify && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed bg-muted/20 px-3 py-2">
                      <DemoTag />
                      <span className="text-xs text-muted-foreground">Simulate check result:</span>
                      <Select value={simOutcome} onValueChange={(v) => setSimOutcome(v as VerifySimOutcome)}>
                        <SelectTrigger size="sm" className="h-7 w-64 text-xs" aria-label="Simulated DNS check outcome">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {SIM_OUTCOMES.map((o) => (
                            <SelectItem key={o.value} value={o.value} disabled={o.value === "www_mismatch" && !site.customDomainWwwRedirect}>
                              {o.label}
                              {o.value === "www_mismatch" && !site.customDomainWwwRedirect ? " (enable www redirect)" : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  <DnsRecordTable>
                    <DnsRecordRow
                      type="TXT"
                      name={txtProof.recordName}
                      value={txtProof.value}
                      note="Required ownership proof. Keep this record in place so HTTPS certificates renew smoothly."
                    />
                    {!apexHint && targets?.cnameTarget && (
                      <DnsRecordRow type="CNAME" name={previewDomain} value={targets.cnameTarget} note="Recommended for subdomains." />
                    )}
                    {(apexHint || !targets?.cnameTarget) && (
                      <>
                        {(targets?.ipv4 ?? []).map((ip) => (
                          <DnsRecordRow key={`a-${ip}`} type="A" name={previewDomain} value={ip} />
                        ))}
                        {(targets?.ipv6 ?? []).map((ip) => (
                          <DnsRecordRow key={`aaaa-${ip}`} type="AAAA" name={previewDomain} value={ip} />
                        ))}
                        {targets?.cnameTarget && (
                          <DnsRecordRow
                            type="ALIAS"
                            name={previewDomain}
                            value={targets.cnameTarget}
                            note="If your DNS provider supports ALIAS/ANAME or CNAME flattening at the root, use this instead of A/AAAA records."
                          />
                        )}
                      </>
                    )}
                    {effectiveWww && !previewIsAppsDomain && (
                      <DnsRecordRow
                        type="CNAME"
                        name={`www.${previewDomain}`}
                        value={previewDomain}
                        note="Optional redirect from www to your main domain. No second TXT record needed."
                      />
                    )}
                  </DnsRecordTable>

                  {previewIsAppsDomain && (
                    <p className="text-xs text-muted-foreground">
                      A wildcard record (<Mono>*.{base}</Mono>) doesn't cover <Mono>{base}</Mono> itself, so it needs its own records. Existing email records
                      (MX, SPF, DKIM) keep working.
                    </p>
                  )}

                  <Callout tone="sky" title="Adding records in Cloudflare yourself? Turn Proxy OFF (DNS only)">
                    Set the cloud icon to <strong>DNS only (grey cloud)</strong> for these records. Proxying traffic hides your DNS records and blocks automatic
                    HTTPS certificate verification with your Relay.
                  </Callout>

                  {/* Observed DNS diagnostics */}
                  {(site.customDomainObserved || site.customDomainObservedWww) && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span className="font-medium text-foreground">Last DNS check{!unchanged && site.customDomain ? ` (${site.customDomain})` : ""}</span>
                        {site.customDomainCheckedAt && <span title={fullTime(site.customDomainCheckedAt)}>Checked {relTime(site.customDomainCheckedAt)}</span>}
                      </div>
                      {site.customDomainObserved && <ObservedBlock title={site.customDomain ?? previewDomain} obs={site.customDomainObserved} showTxt />}
                      {site.customDomainObservedWww && <ObservedBlock title={`www.${site.customDomain ?? previewDomain}`} obs={site.customDomainObservedWww} />}
                    </div>
                  )}

                  {/* SEO note */}
                  <p className="text-xs text-muted-foreground">
                    Your default address (
                    <Mono>
                      {site.subdomain}.{db.config.web.base_domain}
                    </Mono>
                    ) stays online for previews and webhooks, marked not to be indexed so search engines index only <Mono>{previewDomain}</Mono>.
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter className="mx-0 mb-0 border-t px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>

        {cloudflareOpen && site.customDomain && <CloudflareSetupDialog site={site} domain={site.customDomain} onClose={() => setCloudflareOpen(false)} />}
      </DialogContent>
    </Dialog>
  )
}

// ───────────────────────── Purge Edge Cache Dialog ─────────────────────────

export function PurgeCacheDialog({ siteId, onClose }: { siteId: ID | null; onClose: () => void }) {
  const db = useDb()
  const site = db.webSites.find((x) => x.id === siteId)
  const [scope, setScope] = React.useState<"site" | "prefix">("site")
  const [prefix, setPrefix] = React.useState("/assets/")
  const uidp = React.useId()

  React.useEffect(() => {
    if (siteId) {
      setScope("site")
      setPrefix("/assets/")
    }
  }, [siteId])

  if (!site) return null

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const r = purgeSiteCache(site.id, scope === "prefix" ? prefix : undefined)
    if (toastResult(r, scope === "prefix" ? `Edge cache cleared for ${prefix.trim()}` : `Edge cache cleared for ${site.name}`)) onClose()
  }

  return (
    <Dialog open={!!siteId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ZapIcon className="size-4 text-muted-foreground" />
              Purge edge cache · {site.name}
            </DialogTitle>
            <DialogDescription>
              Clear cached responses stored on the Relay edge across both the default address and any custom domain. Restarting the app also purges its cache
              automatically.
            </DialogDescription>
          </DialogHeader>
          <div className="my-4 space-y-4">
            <RadioGroup aria-label="Cache purge scope" value={scope} onValueChange={(v) => setScope(v as "site" | "prefix")} className="space-y-2">
              <label
                htmlFor={`${uidp}-all`}
                className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/50"
              >
                <RadioGroupItem id={`${uidp}-all`} value="site" className="mt-0.5" />
                <span>
                  <span className="font-medium">Entire app</span>
                  <span className="block text-xs text-muted-foreground">Immediately invalidates every cached asset and page for this app.</span>
                </span>
              </label>
              <label
                htmlFor={`${uidp}-pfx`}
                className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/50"
              >
                <RadioGroupItem id={`${uidp}-pfx`} value="prefix" className="mt-0.5" />
                <span>
                  <span className="font-medium">Specific path prefix</span>
                  <span className="block text-xs text-muted-foreground">Only clear URLs starting with a specific path.</span>
                </span>
              </label>
            </RadioGroup>
            {scope === "prefix" && (
              <FieldBlock label="Path prefix" htmlFor={`${uidp}-path`} hint="Must start with /. Applies to both default and custom domain URLs.">
                <Input
                  id={`${uidp}-path`}
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                  placeholder="/assets/"
                  className="font-mono text-[0.8125rem]"
                  autoFocus
                />
              </FieldBlock>
            )}
            {site.lastCachePurgeAt && (
              <p className="text-xs text-muted-foreground">
                Last purged <span title={fullTime(site.lastCachePurgeAt)}>{relTime(site.lastCachePurgeAt)}</span>.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={scope === "prefix" && !prefix.trim().startsWith("/")}>
              Purge cache
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ───────────────────────── Quota Swap Dialog (when turning on an app at Relay quota) ─────────────────────────

export function QuotaSwapDialog({ site, onClose }: { site: WebSite | null; onClose: () => void }) {
  const db = useDb()
  const me = useMe()
  const quota = siteQuotaInfo(db, me, site?.id)
  const swappable = quota.accessibleActiveSites.filter((s) => s.canSwap)
  const [swapId, setSwapId] = React.useState<string>("")
  const uidp = React.useId()

  React.useEffect(() => {
    if (site) setSwapId(swappable[0]?.siteId ?? "")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site?.id])

  if (!site) return null

  const effectiveSwapId = swappable.some((s) => s.siteId === swapId) ? swapId : (swappable[0]?.siteId ?? "")

  const runSwap = () => {
    if (!effectiveSwapId) return
    const res = setSiteEnabled(site.id, true, { swapSiteId: effectiveSwapId, actorUserId: me.id })
    if (toastResult(res, `Swapped active app — ${site.name} is starting…`)) onClose()
  }

  return (
    <Dialog open={!!site} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ArrowLeftRightIcon className="size-4 text-muted-foreground" />
            Published app limit reached ({quota.activeCount} of {quota.effectiveCap})
          </DialogTitle>
          <DialogDescription>
            Your Relay ({relayPlanLabel(quota.plan)}) allows {quota.effectiveCap} active published {quota.effectiveCap === 1 ? "app" : "apps"} at once. Swap
            with an active app below{quota.upgradeUrl ? " or upgrade your Relay plan" : ""} to turn on <strong>{site.name}</strong>.
          </DialogDescription>
        </DialogHeader>

        <div className="my-4 space-y-3">
          {swappable.length > 0 ? (
            <FieldBlock label="Turn off this app in exchange">
              <RadioGroup aria-label="Choose an active app to turn off" value={effectiveSwapId} onValueChange={setSwapId} className="space-y-1.5">
                {swappable.map((s) => {
                  const itemId = `${uidp}-swap-${s.siteId}`
                  return (
                    <label
                      key={s.siteId}
                      htmlFor={itemId}
                      className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/50"
                    >
                      <RadioGroupItem id={itemId} value={s.siteId} className="mt-0.5" />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{s.name}</span>
                        <span className="ml-1.5 text-xs text-muted-foreground">in {s.workspaceName}</span>
                        <span className="block truncate font-mono text-xs text-muted-foreground">
                          {s.canonicalHost}
                          {s.customDomain ? (s.customDomain === s.canonicalHost ? " · custom domain will also pause" : ` · pauses ${s.customDomain}`) : ""}
                        </span>
                      </span>
                    </label>
                  )
                })}
              </RadioGroup>
            </FieldBlock>
          ) : (
            <Callout tone="amber" title="No active apps you can swap">
              {quota.inaccessibleActiveCount > 0 || quota.accessibleActiveSites.length > 0
                ? "Active published app slots are currently held by workspaces you don't administer. Ask a Workspace Admin or System Admin to turn one off."
                : "No active apps are available to swap right now."}
            </Callout>
          )}
          {quota.inaccessibleActiveCount > 0 && (
            <p className="text-xs text-muted-foreground">
              +{quota.inaccessibleActiveCount} active {quota.inaccessibleActiveCount === 1 ? "app" : "apps"} in workspaces you don't have access to.
            </p>
          )}
        </div>

        <DialogFooter className="flex-wrap gap-2">
          {quota.upgradeUrl && (
            <Button asChild variant="outline" className="mr-auto">
              <a href={quota.upgradeUrl} target="_blank" rel="noopener noreferrer">
                Upgrade plan <ExternalLinkIcon />
              </a>
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!effectiveSwapId} onClick={runSwap}>
            <ArrowLeftRightIcon /> Swap &amp; turn on
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function canShowPurgeCache(db: ReturnType<typeof useDb>, site: WebSite): boolean {
  return site.enabled && site.visibility === "public" && relayL7EdgeActive(db)
}
