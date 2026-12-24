import {
  ChevronRightIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LockIcon,
  PauseCircleIcon,
  PowerOffIcon,
  RadioIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  ShieldOffIcon,
  TriangleAlertIcon,
  WifiOffIcon,
  ZapIcon,
} from "lucide-react"
import * as React from "react"

import { Callout, CommitInput, CopyButton, DemoTag, EmptyState, Mono, PageHeader, Pill, Row, Rows, Section, toastResult } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  applyRelayDemoPreset,
  pauseCustomDomain,
  reconnectRelay,
  retryRelayCert,
  setSiteEnabled,
  simulateRelayCertErrorDemo,
  simulateRelayConnectingDemo,
  toggleRelayAllowPublicDemo,
  toggleRelayDisconnectDemo,
  toggleRelayGraceDemo,
  toggleRelayTransportDemo,
  updateRelayConfig,
  type RelayDemoPreset,
} from "@/lib/actions"
import { fullTime, relTime } from "@/lib/format"
import {
  activeLocalRelayCerts,
  CUSTOM_DOMAIN_STATUS_META,
  CUSTOM_DOMAIN_WWW_STATUS_META,
  customDomainErrorText,
  effectiveCustomDomainCap,
  effectiveSiteCap,
  eligibleActiveCustomDomains,
  eligibleActiveSites,
  isActiveCustomDomainStatus,
  RELAY_STATUS_META,
  relayCaaRecords,
  relayConnected,
  relayCustomDomainsCapable,
  relayEnabled,
  relayL7EdgeActive,
  relayPlanLabel,
  relayRestartRequired,
  relayServerSupportsL7,
  relayServerSupportsWildcard,
  relaySshActive,
  relayUsesWildcardCert,
  savedCustomDomainProblem,
  siteCanonicalUrl,
  siteEdgeMode,
  validateRelayEndpoint,
  wwwRedirectErrorText,
} from "@/lib/relay"
import { confirm, useDb, useMe } from "@/lib/store"
import { toast } from "@/lib/toast"
import type { RelayCapability, RelayTlsCert, RelayTransport } from "@/lib/types"
import { cn } from "@/lib/utils"
import { webHostingOn } from "@/lib/web"

function RestartPill() {
  return <Pill title="Saved now; takes effect the next time the hortus server restarts.">Applies after restart</Pill>
}

const CAPABILITY_LABEL: Record<RelayCapability, { label: string; hint: string }> = {
  dns01_wildcard: {
    label: "Wildcard HTTPS",
    hint: "Automatic wildcard certificates for private and default web app addresses.",
  },
  tls_alpn01: {
    label: "Per-app HTTPS",
    hint: "Automatic single-hostname certificates for individual apps.",
  },
  l7_public_edge: {
    label: "Public edge caching",
    hint: "Fast HTTP/3 delivery, compression, and static-asset caching for public web apps.",
  },
  custom_domains: {
    label: "Custom domains",
    hint: "Attach your own domains to public web apps with automatic HTTPS.",
  },
}

const PRESETS: { id: RelayDemoPreset; label: string }[] = [
  { id: "managed_paid", label: "Managed Pro (10 apps · 5 domains)" },
  { id: "managed_free", label: "Managed Free (1 app · 0 domains)" },
  { id: "oss_full", label: "Self-hosted OSS (Full)" },
  { id: "oss_l4", label: "Self-hosted OSS (Encrypted only)" },
  { id: "direct", label: "Relay off (Direct hosting)" },
]

function detectActivePreset(db: ReturnType<typeof useDb>): RelayDemoPreset {
  if (!relayEnabled(db) || !db.relay) return "direct"
  if (db.relay.plan === "paid") return "managed_paid"
  if (db.relay.plan === "free") return "managed_free"
  return db.relay.l7PublicEdge ? "oss_full" : "oss_l4"
}

function certScopeLabel(cert: RelayTlsCert): string {
  if (cert.certKey === "console") return "Console"
  if (cert.certKey === "web_wildcard") return "Private & default apps"
  return `Single app (${cert.certKey.replace(/^site:/, "")})`
}

function DemoRelayControls() {
  const db = useDb()
  const r = db.relay
  const on = relayEnabled(db) && !!r
  const connected = relayConnected(db)
  const activePreset = detectActivePreset(db)

  return (
    <Section
      title="Relay preview scenarios"
      actions={<DemoTag />}
      description="Switch between Managed plans, self-hosted Relays, and simulated network states to preview how hortus adapts."
    >
      <div className="space-y-3 rounded-xl border border-dashed bg-muted/20 p-4">
        <div>
          <p className="mb-2 text-xs font-medium text-muted-foreground">Relay mode &amp; plan</p>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <Button
                key={p.id}
                type="button"
                size="sm"
                variant={activePreset === p.id ? "default" : "outline"}
                onClick={() => {
                  applyRelayDemoPreset(p.id)
                  toast.success(`Switched preview to ${p.label}`)
                }}
              >
                {p.label}
              </Button>
            ))}
          </div>
        </div>
        {on && r && (
          <div className="border-t pt-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Simulate runtime events</p>
            <div className="flex flex-wrap gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!connected}
                title={!connected ? "Reconnect the Relay before toggling tunnel transport" : undefined}
                onClick={() => {
                  toggleRelayTransportDemo()
                  toast.success("Switched tunnel transport")
                }}
              >
                {r.connectionStatus === "connected_ws" ? "Use QUIC (UDP 443)" : "Fallback to WebSocket"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  simulateRelayConnectingDemo()
                  toast.success(r.connectionStatus === "connecting" ? "Connected" : "Simulating connecting state")
                }}
              >
                {r.connectionStatus === "connecting" ? "Finish connecting" : "Simulate connecting"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  toggleRelayDisconnectDemo()
                  toast.success(r.connectionStatus === "disconnected" ? "Reconnected" : "Simulated Relay disconnect")
                }}
              >
                {r.connectionStatus === "disconnected" ? "Simulate reconnect" : "Simulate disconnect"}
              </Button>
              {r.upgradeUrl && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    toggleRelayGraceDemo()
                    toast.success(r.graceUntil ? "Cleared billing grace banner" : "Simulated billing grace period")
                  }}
                >
                  {r.graceUntil ? "Clear billing grace" : "Simulate billing grace"}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  toggleRelayAllowPublicDemo()
                  toast.success(r.allowPublicSites ? "Public apps now require account verification" : "Public apps verified and allowed")
                }}
              >
                {r.allowPublicSites ? "Require verification for public apps" : "Allow public apps"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  simulateRelayCertErrorDemo()
                  toast.error("Simulated local HTTPS certificate renewal error")
                }}
              >
                Simulate HTTPS error
              </Button>
            </div>
          </div>
        )}
      </div>
    </Section>
  )
}

export function AdminRelay() {
  const db = useDb()
  const me = useMe()
  const [caaOpen, setCaaOpen] = React.useState(false)
  const [advancedOpen, setAdvancedOpen] = React.useState(false)

  const on = relayEnabled(db)
  const r = db.relay
  const cfg = db.config.relay

  if (!on || !r) {
    return (
      <>
        <PageHeader
          title="Relay"
          description="Connect this server behind NAT or a firewall for automatic HTTPS, public web app caching, custom domains, and SSH over port 443."
        />
        <Section>
          <EmptyState
            icon={<RadioIcon />}
            title="Relay is turned off"
            description={
              r
                ? `This server is enrolled with ${cfg.endpoint ?? "a Relay"} (${r.consoleHost}), but Relay is currently turned off. Re-enable it to resume automatic HTTPS, public edge caching, and SSH over port 443.`
                : "Your server is currently using direct hosting. Enroll with a hortus Relay on the server to get zero-config HTTPS, edge caching for public apps, custom domains, and SSH over port 443."
            }
            action={
              r ? (
                <Button
                  onClick={() => {
                    updateRelayConfig({ enabled: true })
                    toast.success("Relay enabled")
                  }}
                >
                  <RadioIcon /> Enable Relay
                </Button>
              ) : undefined
            }
          />
          <div className="mt-4 rounded-xl border bg-card p-4">
            <p className="mb-3 text-xs font-medium text-muted-foreground">
              {r ? "Or re-enable / re-enroll from your server's terminal" : "Enroll from your server's terminal"}
            </p>
            <div className="space-y-3">
              {r && (
                <div>
                  <p className="mb-1 text-xs font-medium">Re-enable saved enrollment</p>
                  <div className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3">
                    <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs">hortus relay enable</code>
                    <CopyButton text="hortus relay enable" label="Copy enable Relay command" />
                  </div>
                </div>
              )}
              <div>
                <p className="mb-1 text-xs font-medium">Managed Relay</p>
                <div className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3">
                  <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs">hortus relay login</code>
                  <CopyButton text="hortus relay login" label="Copy managed Relay login command" />
                </div>
              </div>
              <div>
                <p className="mb-1 text-xs font-medium">Self-hosted Relay</p>
                <div className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3">
                  <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs">
                    hortus relay enroll --endpoint relay.example.net --token &lt;token&gt;
                  </code>
                  <CopyButton text="hortus relay enroll --endpoint relay.example.net --token <token>" label="Copy self-hosted Relay enroll command" />
                </div>
              </div>
            </div>
          </div>
        </Section>
        <DemoRelayControls />
      </>
    )
  }

  const statusMeta = RELAY_STATUS_META[r.connectionStatus]
  const connected = relayConnected(db)
  const restartReq = relayRestartRequired(db)
  const hosting = webHostingOn(db)
  const serverSupportsL7 = relayServerSupportsL7(db)
  const serverSupportsWildcard = relayServerSupportsWildcard(db)
  const l7Active = relayL7EdgeActive(db)
  const cdCapable = relayCustomDomainsCapable(db)
  const activeSites = eligibleActiveSites(db)
  const activeCustomDomains = eligibleActiveCustomDomains(db)
  const siteCap = effectiveSiteCap(db)
  const cdCap = effectiveCustomDomainCap(db)
  const siteUnlimited = r.maxWebSites === 0
  const cdUnlimited = cdCapable && r.customDomainsAllowed && r.maxCustomDomains === 0
  const sitePct = siteUnlimited ? 0 : Math.min(100, Math.round((activeSites.length / Math.max(1, siteCap)) * 100))
  const cdPct = !cdCapable || !r.customDomainsAllowed || cdUnlimited ? 0 : Math.min(100, Math.round((activeCustomDomains.length / Math.max(1, cdCap)) * 100))

  const pausedQuotaSites = db.webSites.filter((s) => !s.enabled && s.lastError === "relay_quota_exceeded")
  const pausedQuotaDomains = db.webSites.filter((s) => s.enabled && s.customDomain && s.customDomainStatus === "paused_quota")

  const caaGroups = relayCaaRecords(db)
  const usesWildcard = relayUsesWildcardCert(db)
  const localCerts = activeLocalRelayCerts(db)
  const isOss = r.plan === "oss"

  // Read-only edge certificates (public app default addresses + custom domains + independent www redirects)
  const edgeCertRows =
    hosting && l7Active
      ? [
          ...activeSites
            .filter((s) => s.visibility === "public" && !!s.subdomainEdgeTls && !!db.config.web.base_domain)
            .map((s) => {
              const edge = s.subdomainEdgeTls!
              return {
                key: `edge-sub-${s.id}`,
                host: `${s.subdomain}.${db.config.web.base_domain}`,
                scope: `Public app (${s.name})`,
                status: edge.status === "active" ? "Active" : edge.status === "provisioning_tls" ? "Setting up…" : "Needs attention",
                tone: (edge.status === "active" ? "emerald" : edge.status === "provisioning_tls" ? "sky" : "rose") as "emerald" | "sky" | "rose",
                error: edge.message || (edge.error ? customDomainErrorText(edge.error, { hasUpgradeUrl: !!r.upgradeUrl }) : null),
                notAfter: edge.certNotAfter,
                sha256: edge.certSha256,
              }
            }),
          ...activeSites
            .filter(
              (s) =>
                s.visibility === "public" &&
                !!s.customDomain &&
                (s.customDomainStatus === "active" || s.customDomainStatus === "provisioning_tls" || s.customDomainStatus === "error"),
            )
            .flatMap((s) => {
              const st = s.customDomainStatus!
              const rows = [
                {
                  key: `edge-cd-${s.id}`,
                  host: s.customDomain!,
                  scope: `Custom domain (${s.name})`,
                  status: CUSTOM_DOMAIN_STATUS_META[st].label,
                  tone: CUSTOM_DOMAIN_STATUS_META[st].tone,
                  error: s.customDomainError
                    ? (s.customDomainError === "invalid_domain" && savedCustomDomainProblem(db, s.customDomain!)) ||
                      customDomainErrorText(s.customDomainError, { hasUpgradeUrl: !!r.upgradeUrl })
                    : null,
                  notAfter: s.customDomainCertNotAfter,
                  sha256: s.customDomainCertSha256,
                },
              ]
              if (s.customDomainWwwRedirect && s.customDomainWwwStatus && s.customDomainWwwStatus !== "disabled") {
                const wst = s.customDomainWwwStatus
                rows.push({
                  key: `edge-www-${s.id}`,
                  host: `www.${s.customDomain!}`,
                  scope: `www redirect (${s.name})`,
                  status: CUSTOM_DOMAIN_WWW_STATUS_META[wst].label,
                  tone: CUSTOM_DOMAIN_WWW_STATUS_META[wst].tone,
                  error: s.customDomainWwwError ? wwwRedirectErrorText(db, s, { hasUpgradeUrl: !!r.upgradeUrl }) : null,
                  notAfter: s.customDomainWwwCertNotAfter ?? null,
                  sha256: null,
                })
              }
              return rows
            }),
        ]
      : []

  const disableSite = async (siteId: string, siteName: string, workspaceName: string) => {
    const ok = await confirm({
      title: `Disable “${siteName}”?`,
      description: `This turns off “${siteName}” in ${workspaceName} and frees its published app slot immediately. Its files and settings are kept so a Workspace Admin can turn it back on later.`,
      confirmText: "Disable app",
      destructive: true,
    })
    if (!ok) return
    toastResult(setSiteEnabled(siteId, false, { actorUserId: me.id }), `“${siteName}” turned off`)
  }

  const handlePauseDomain = async (siteId: string, domain: string, siteName: string) => {
    const ok = await confirm({
      title: `Pause custom domain ${domain}?`,
      description: `Traffic to ${domain} will stop and its custom-domain slot will be freed. “${siteName}” stays online at its default address.`,
      confirmText: "Pause domain",
      destructive: true,
    })
    if (!ok) return
    toastResult(pauseCustomDomain(siteId, me.id), `${domain} paused`)
  }

  const statusIcon =
    r.connectionStatus === "connecting" || r.connectionStatus === "reconnecting" || r.connectionStatus === "draining" ? (
      <Spinner className="size-4" />
    ) : r.connectionStatus === "disconnected" ? (
      <WifiOffIcon className="size-5" />
    ) : r.connectionStatus === "config_mismatch" || r.connectionStatus === "restart_required" ? (
      <TriangleAlertIcon className="size-5" />
    ) : (
      <RadioIcon className="size-5" />
    )

  const reconnectDisabled = restartReq || r.connectionStatus === "config_mismatch"
  const toggleRelayEnabled = async (enabled: boolean) => {
    if (!enabled) {
      const ok = await confirm({
        title: "Turn off Relay?",
        description:
          "Your Console, published web apps, custom domains, and SSH over port 443 will stop routing through this Relay until you turn it back on. Existing enrollment details are kept.",
        confirmText: "Turn off Relay",
        destructive: true,
      })
      if (!ok) return
      updateRelayConfig({ enabled: false })
      toast.success("Relay turned off")
      return
    }
    updateRelayConfig({ enabled: true })
    toast.success("Relay enabled")
  }

  return (
    <>
      <PageHeader
        title="Relay"
        description="Outbound tunnel connection, published app quotas, custom domain DNS targets, and automatic HTTPS certificates."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={reconnectDisabled}
              title={
                restartReq
                  ? "Restart hortus to apply pending Relay configuration changes"
                  : r.connectionStatus === "config_mismatch"
                    ? "Fix the domain mismatch before reconnecting"
                    : undefined
              }
              onClick={() => toastResult(reconnectRelay(), "Relay reconnected")}
            >
              <RefreshCwIcon /> Reconnect
            </Button>
            {r.upgradeUrl && (
              <Button asChild size="sm">
                <a href={r.upgradeUrl} target="_blank" rel="noopener noreferrer">
                  {r.plan === "free" ? "Upgrade plan" : "Manage billing"} <ExternalLinkIcon />
                </a>
              </Button>
            )}
          </div>
        }
      />

      {/* Connection status card & active alerts */}
      <Section>
        <div
          className={cn(
            "rounded-xl border bg-card p-4",
            !connected && "border-amber-600/35",
            r.connectionStatus === "disconnected" || r.connectionStatus === "config_mismatch" ? "border-rose-600/35" : "",
          )}
        >
          <div className="flex flex-wrap items-start gap-3.5">
            <div
              className={cn(
                "flex size-10 shrink-0 items-center justify-center rounded-full",
                statusMeta.tone === "emerald" && "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                statusMeta.tone === "sky" && "bg-sky-500/15 text-sky-700 dark:text-sky-300",
                statusMeta.tone === "amber" && "bg-amber-500/15 text-amber-800 dark:text-amber-300",
                statusMeta.tone === "rose" && "bg-rose-500/15 text-rose-700 dark:text-rose-300",
                statusMeta.tone === "neutral" && "bg-muted text-muted-foreground",
              )}
            >
              {statusIcon}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{statusMeta.label}</span>
                <Pill tone={r.plan === "paid" ? "violet" : r.plan === "free" ? "amber" : "neutral"}>{relayPlanLabel(r.plan)}</Pill>
                {l7Active ? (
                  <Pill tone="sky" icon={<ZapIcon />} title="Public apps are delivered through the Relay edge with compression and optional caching.">
                    Public edge active
                  </Pill>
                ) : (
                  <Pill icon={<LockIcon />} title="All apps stay end-to-end encrypted directly to this server.">
                    Encrypted only
                  </Pill>
                )}
              </div>
              <p className="mt-0.5 text-sm text-muted-foreground">{statusMeta.description}</p>
              {r.lastError && <p className="mt-1 text-xs text-rose-700 dark:text-rose-400">{r.lastError}</p>}
            </div>
          </div>

          <dl className="mt-4 grid gap-3 border-t pt-3.5 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">Relay server</dt>
              <dd className="mt-0.5 truncate font-mono text-[0.8125rem]">{cfg.endpoint ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Relay node</dt>
              <dd className="mt-0.5 font-mono text-[0.8125rem]">{r.relayId ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Latency</dt>
              <dd className="mt-0.5 tabular-nums">{r.rttMs !== null ? `${r.rttMs} ms` : "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Enrolled</dt>
              <dd className="mt-0.5" title={fullTime(r.enrolledAt)}>
                {relTime(r.enrolledAt)}
              </dd>
            </div>
          </dl>
        </div>

        <div className="mt-3 space-y-2.5">
          {r.graceUntil && r.upgradeUrl && (
            <Callout
              tone="amber"
              icon={<TriangleAlertIcon />}
              title={`Billing grace period ends ${relTime(r.graceUntil)}`}
              action={
                <Button asChild size="sm" variant="outline">
                  <a href={r.upgradeUrl} target="_blank" rel="noopener noreferrer">
                    Update billing <ExternalLinkIcon />
                  </a>
                </Button>
              }
            >
              Update your payment details before <span className="font-medium">{fullTime(r.graceUntil)}</span> to avoid pausing extra published apps and custom
              domains. Your oldest app stays online regardless.
            </Callout>
          )}
          {restartReq && (
            <Callout tone="amber" icon={<TriangleAlertIcon />} title="Server restart required">
              Relay settings were updated in configuration. Restart the hortus server to reconnect with the new settings.
            </Callout>
          )}
          {r.connectionStatus === "config_mismatch" && (
            <Callout tone="rose" icon={<ShieldAlertIcon />} title="Domain mismatch with Relay enrollment">
              The Console or web app domain in your server settings doesn't match the domains registered with this Relay (<Mono>{r.consoleHost}</Mono>). Update
              your configuration or re-enroll with <Mono>{isOss ? "hortus relay enroll" : "hortus relay login"}</Mono>.
            </Callout>
          )}
          {!r.allowPublicSites && (
            <Callout
              tone="amber"
              icon={<ShieldAlertIcon />}
              title="Public web apps require Relay account verification"
              action={
                r.upgradeUrl ? (
                  <Button asChild size="sm" variant="outline">
                    <a href={r.upgradeUrl} target="_blank" rel="noopener noreferrer">
                      Verify account <ExternalLinkIcon />
                    </a>
                  </Button>
                ) : undefined
              }
            >
              Private apps continue working normally. Public apps stay paused until your Relay account is verified.
            </Callout>
          )}
          {(r.blockedSni.length > 0 || r.blockedDomains.length > 0) && (
            <Callout tone="rose" icon={<ShieldOffIcon />} title="Blocked addresses on this Relay">
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                {r.blockedSni.map((b) => (
                  <li key={`sni-${b.subdomain}`}>
                    <Mono>{b.subdomain}</Mono> — {b.reason}
                  </li>
                ))}
                {r.blockedDomains.map((b) => (
                  <li key={`dom-${b.domain}`}>
                    <Mono>{b.domain}</Mono> — {b.reason}
                  </li>
                ))}
              </ul>
            </Callout>
          )}
        </div>
      </Section>

      {/* Plan & usage quotas */}
      <Section title={isOss ? "Usage & limits" : "Plan & usage"}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border bg-card p-4">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs font-medium text-muted-foreground">Published web apps</p>
              <span className="text-xs text-muted-foreground tabular-nums">
                {siteUnlimited ? `${activeSites.length} active · Unlimited` : `${activeSites.length} of ${siteCap}`}
              </span>
            </div>
            <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
              {activeSites.length}
              {!siteUnlimited && <span className="text-base font-normal text-muted-foreground"> / {siteCap}</span>}
            </p>
            {!siteUnlimited && (
              <div
                className="mt-2.5 h-2 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={sitePct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Published web apps quota used"
              >
                <div
                  className={cn("h-full rounded-full", sitePct >= 100 ? "bg-amber-500" : sitePct >= 80 ? "bg-sky-500" : "bg-brand")}
                  style={{ width: `${sitePct}%` }}
                />
              </div>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {siteUnlimited
                ? "No published app limit on this Relay. Oldest apps take priority up to the server's capacity."
                : `If ${isOss ? "capacity" : "your plan"} limits shrink, the oldest apps stay online and newer ones pause cleanly.`}
            </p>
          </div>

          <div className="rounded-xl border bg-card p-4">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs font-medium text-muted-foreground">Custom domains</p>
              <span className="text-xs text-muted-foreground tabular-nums">
                {!cdCapable
                  ? "Not supported"
                  : !r.customDomainsAllowed
                    ? "0 of 0"
                    : cdUnlimited
                      ? `${activeCustomDomains.length} active · Unlimited`
                      : `${activeCustomDomains.length} of ${cdCap}`}
              </span>
            </div>
            <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
              {!cdCapable ? (
                <span className="text-base font-medium text-muted-foreground">Unavailable</span>
              ) : !r.customDomainsAllowed ? (
                <>
                  0 <span className="text-base font-normal text-muted-foreground">/ 0</span>
                </>
              ) : (
                <>
                  {activeCustomDomains.length}
                  {!cdUnlimited && <span className="text-base font-normal text-muted-foreground"> / {cdCap}</span>}
                </>
              )}
            </p>
            {cdCapable && r.customDomainsAllowed && !cdUnlimited && (
              <div
                className="mt-2.5 h-2 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={cdPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Custom domains quota used"
              >
                <div
                  className={cn("h-full rounded-full", cdPct >= 100 ? "bg-amber-500" : cdPct >= 80 ? "bg-sky-500" : "bg-brand")}
                  style={{ width: `${cdPct}%` }}
                />
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {!cdCapable
                  ? serverSupportsL7
                    ? "Enable Public edge caching below to support custom domains on public apps."
                    : "Your current Relay server supports encrypted passthrough only."
                  : !r.customDomainsAllowed
                    ? r.plan === "free"
                      ? "Custom domains aren't included on the Free plan."
                      : "Custom domains aren't enabled on this Relay."
                    : "Available on public apps. Pausing a domain never takes the app offline."}
              </span>
              {cdCapable && !r.customDomainsAllowed && r.upgradeUrl && (
                <a
                  href={r.upgradeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2"
                >
                  Upgrade <ExternalLinkIcon className="size-3" />
                </a>
              )}
            </div>
          </div>
        </div>
      </Section>

      {/* Active apps & custom domains across workspaces (metadata-only) */}
      <Section
        title="Active apps across workspaces"
        description={`Ordered oldest first (the order kept if ${isOss ? "capacity" : "plan"} limits shrink). Shows routing metadata only — no workspace files or private app data.`}
      >
        {activeSites.length === 0 ? (
          <EmptyState
            icon={<GlobeIcon />}
            title="No published apps"
            description="When a Workspace Admin publishes a web app, its routing status and custom domain appear here."
          />
        ) : (
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>App &amp; workspace</TableHead>
                  <TableHead>Address &amp; delivery</TableHead>
                  <TableHead>Custom domain</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeSites.map((s) => {
                  const w = db.workspaces.find((x) => x.id === s.workspaceId)
                  const urls = siteCanonicalUrl(db, s)
                  const mode = siteEdgeMode(db, s)
                  const cdActive = !!s.customDomain && isActiveCustomDomainStatus(s.customDomainStatus)
                  return (
                    <TableRow key={s.id}>
                      <TableCell className="whitespace-normal">
                        <p className="text-sm font-medium">{s.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {w?.name ?? "Unknown workspace"} · created <span title={fullTime(s.created)}>{relTime(s.created)}</span>
                        </p>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        {urls.primaryUrl && (
                          <a
                            href={urls.primaryUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-xs text-foreground underline-offset-2 hover:underline"
                          >
                            {urls.primaryUrl.replace(/^https?:\/\//, "")}
                            <ExternalLinkIcon className="size-3 shrink-0 text-muted-foreground" />
                          </a>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {s.visibility === "private" ? (
                            <Pill icon={<LockIcon />}>Private · Encrypted</Pill>
                          ) : mode === "l7_edge" ? (
                            <Pill tone="sky" icon={<ZapIcon />}>
                              Public · Edge
                            </Pill>
                          ) : (
                            <Pill tone="amber" icon={<GlobeIcon />}>
                              Public · Encrypted
                            </Pill>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        {s.customDomain ? (
                          <div>
                            <p className="font-mono text-xs">{s.customDomain}</p>
                            {s.customDomainStatus && (
                              <Pill className="mt-1" tone={CUSTOM_DOMAIN_STATUS_META[s.customDomainStatus].tone}>
                                {CUSTOM_DOMAIN_STATUS_META[s.customDomainStatus].label}
                              </Pill>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {cdActive && s.customDomain && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={restartReq}
                              title={restartReq ? "Restart hortus to apply pending Relay changes first" : undefined}
                              onClick={() => void handlePauseDomain(s.id, s.customDomain!, s.name)}
                            >
                              <PauseCircleIcon /> Pause domain
                            </Button>
                          )}
                          <Button type="button" size="sm" variant="outline" onClick={() => void disableSite(s.id, s.name, w?.name ?? "this workspace")}>
                            <PowerOffIcon /> Disable
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}

        {(pausedQuotaSites.length > 0 || pausedQuotaDomains.length > 0) && (
          <div className="mt-3">
            <Callout tone="neutral" title={isOss ? "Paused by capacity limits" : "Paused by plan limits"}>
              <p>
                {pausedQuotaSites.length > 0 && (
                  <>
                    <strong>{pausedQuotaSites.length}</strong> paused {pausedQuotaSites.length === 1 ? "app" : "apps"} (
                    {pausedQuotaSites.map((s) => s.name).join(", ")})
                  </>
                )}
                {pausedQuotaSites.length > 0 && pausedQuotaDomains.length > 0 && " and "}
                {pausedQuotaDomains.length > 0 && (
                  <>
                    <strong>{pausedQuotaDomains.length}</strong> paused custom {pausedQuotaDomains.length === 1 ? "domain" : "domains"} (
                    {pausedQuotaDomains.map((s) => s.customDomain).join(", ")})
                  </>
                )}
                . To avoid surprises, hortus never re-enables paused items automatically — Workspace Admins can re-enable them in one click from their
                workspace's Web apps page once slots are free.
              </p>
            </Callout>
          </div>
        )}
      </Section>

      {/* Instance identity & negotiated capabilities */}
      <Section title="Instance identity & features">
        <Rows>
          <Row label="Instance ID">
            <Mono>{r.instanceId}</Mono>
          </Row>
          <Row label="Console address">
            <Mono>{r.consoleHost}</Mono>
          </Row>
          <Row label="Default web apps domain" description="Used for each app's built-in address.">
            {r.webBaseDomain ? <Mono>*.{r.webBaseDomain}</Mono> : <span className="text-sm text-muted-foreground">Off</span>}
          </Row>
          <Row label="Tunnel public key" description="Ed25519 key identifying this server. Used to verify custom domain ownership TXT records.">
            <span className="max-w-52 truncate font-mono text-xs text-muted-foreground" title={r.tunnelPublicKey}>
              {r.tunnelPublicKey}
            </span>
            <CopyButton text={r.tunnelPublicKey} label="Copy tunnel public key" />
          </Row>
          <Row label="Active features">
            <div className="flex flex-wrap justify-end gap-1.5">
              {r.capabilities
                .filter((cap) => {
                  if (cap === "l7_public_edge") return l7Active
                  if (cap === "custom_domains") return cdCapable
                  if (cap === "dns01_wildcard") return usesWildcard
                  return true
                })
                .map((cap) => (
                  <Pill key={cap} tone={cap === "l7_public_edge" || cap === "custom_domains" ? "sky" : "neutral"} title={CAPABILITY_LABEL[cap].hint}>
                    {cap === "tls_alpn01" && usesWildcard ? "Per-app HTTPS (fallback)" : CAPABILITY_LABEL[cap].label}
                  </Pill>
                ))}
              {relaySshActive(db) && (
                <Pill tone="emerald" title="Members can connect with SSH and SFTP through the Relay on port 443.">
                  SSH over port 443
                </Pill>
              )}
            </div>
          </Row>
        </Rows>
      </Section>

      {/* HTTPS certificates (ECDSA P-384) */}
      <Section
        title="HTTPS certificates"
        description="Automatic ECDSA P-384 certificates. Private keys for your Console and private apps stay on this server and are never shared with the Relay."
        actions={
          <Pill
            tone="neutral"
            title={
              usesWildcard ? "One local wildcard certificate covers all private and default app addresses." : "Each private app gets its own local certificate."
            }
          >
            {usesWildcard ? "Mode: Wildcard HTTPS" : "Mode: Per-app HTTPS"}
          </Pill>
        }
      >
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Hostname &amp; scope</TableHead>
                <TableHead>Encryption</TableHead>
                <TableHead>Status &amp; expiry</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {localCerts.map((c) => {
                const errored = !!c.lastError || !c.certSha256
                return (
                  <TableRow key={c.certKey}>
                    <TableCell className="whitespace-normal">
                      <p className="font-mono text-xs font-medium">{c.sanDns}</p>
                      <p className="text-xs text-muted-foreground">{certScopeLabel(c)}</p>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <Pill icon={<LockIcon />}>Local key · Encrypted</Pill>
                      <p className="mt-1 text-[0.6875rem] text-muted-foreground">ECDSA P-384</p>
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {errored ? (
                          <Pill tone="rose" icon={<ShieldOffIcon />}>
                            Needs attention
                          </Pill>
                        ) : (
                          <Pill tone="emerald" icon={<ShieldCheckIcon />}>
                            Active
                          </Pill>
                        )}
                        {c.notAfter && (
                          <span className="text-xs text-muted-foreground" title={fullTime(c.notAfter)}>
                            Expires {relTime(c.notAfter)}
                          </span>
                        )}
                      </div>
                      {c.lastError && <p className="mt-1 text-xs text-rose-700 dark:text-rose-400">{c.lastError}</p>}
                      {c.certSha256 && (
                        <div className="mt-1 flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
                          <span className="font-mono">SHA-256: {c.certSha256.slice(0, 16)}…</span>
                          <CopyButton text={c.certSha256} label={`Copy SHA-256 for ${c.sanDns}`} className="size-5" />
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant={errored ? "default" : "outline"}
                        disabled={restartReq || !connected}
                        title={restartReq ? "Restart hortus to apply Relay changes" : !connected ? "Reconnect the Relay first" : undefined}
                        onClick={() => toastResult(retryRelayCert(c.certKey), `Renewed HTTPS certificate for ${c.sanDns}`)}
                      >
                        <RefreshCwIcon /> {errored ? "Retry HTTPS" : "Renew"}
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}

              {edgeCertRows.map((ec) => (
                <TableRow key={ec.key}>
                  <TableCell className="whitespace-normal">
                    <p className="font-mono text-xs font-medium">{ec.host}</p>
                    <p className="text-xs text-muted-foreground">{ec.scope}</p>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <Pill tone="sky" icon={<ZapIcon />}>
                      Relay edge
                    </Pill>
                    <p className="mt-1 text-[0.6875rem] text-muted-foreground">ECDSA P-384</p>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Pill tone={ec.tone}>{ec.status}</Pill>
                      {ec.notAfter && (
                        <span className="text-xs text-muted-foreground" title={fullTime(ec.notAfter)}>
                          Expires {relTime(ec.notAfter)}
                        </span>
                      )}
                    </div>
                    {ec.error && <p className="mt-1 text-xs text-rose-700 dark:text-rose-400">{ec.error}</p>}
                    {ec.sha256 && (
                      <div className="mt-1 flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
                        <span className="font-mono">SHA-256: {ec.sha256.slice(0, 16)}…</span>
                        <CopyButton text={ec.sha256} label={`Copy SHA-256 for ${ec.host}`} className="size-5" />
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <span className="text-xs text-muted-foreground">Managed by Relay</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      {/* Edge DNS targets & optional CAA records */}
      {(() => {
        const showEdgeTargets = cdCapable && !!r.edgeDnsTargets
        if (!showEdgeTargets && caaGroups.length === 0) return null
        return (
          <Section
            title={showEdgeTargets ? "Custom domain DNS & CAA records" : "DNS CAA records"}
            description={
              showEdgeTargets
                ? "Targets for pointing custom domains at this Relay. Workspace Admins also see exact copyable records inside each app's Custom domain setup."
                : "Optional DNS CAA records if your domain restricts which certificate authorities may issue HTTPS certificates."
            }
          >
            {showEdgeTargets && r.edgeDnsTargets && (
              <Rows>
                {r.edgeDnsTargets.cnameTarget && (
                  <Row label="CNAME target" description="Recommended for subdomains such as status.yourdomain.com.">
                    <Mono>{r.edgeDnsTargets.cnameTarget}</Mono>
                    <CopyButton text={r.edgeDnsTargets.cnameTarget} label="Copy CNAME target" />
                  </Row>
                )}
                {r.edgeDnsTargets.ipv4.length > 0 && (
                  <Row label="IPv4 addresses (A)" description="For root domains (such as yourdomain.com) when your DNS provider doesn't support ALIAS/ANAME.">
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {r.edgeDnsTargets.ipv4.map((ip) => (
                        <span key={ip} className="inline-flex items-center gap-1">
                          <Mono>{ip}</Mono>
                          <CopyButton text={ip} label={`Copy IPv4 ${ip}`} className="size-6" />
                        </span>
                      ))}
                    </div>
                  </Row>
                )}
                {r.edgeDnsTargets.ipv6.length > 0 && (
                  <Row label="IPv6 addresses (AAAA)">
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {r.edgeDnsTargets.ipv6.map((ip) => (
                        <span key={ip} className="inline-flex items-center gap-1">
                          <Mono>{ip}</Mono>
                          <CopyButton text={ip} label={`Copy IPv6 ${ip}`} className="size-6" />
                        </span>
                      ))}
                    </div>
                  </Row>
                )}
              </Rows>
            )}

            {caaGroups.length > 0 && (
              <div className={cn("overflow-hidden rounded-xl border bg-card", showEdgeTargets && "mt-3")}>
                <button
                  type="button"
                  aria-expanded={caaOpen}
                  onClick={() => setCaaOpen((o) => !o)}
                  className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronRightIcon className={cn("size-4 shrink-0 text-muted-foreground transition-transform", caaOpen && "rotate-90")} />
                  <span>Optional DNS CAA records</span>
                  <span className="ml-auto text-xs font-normal text-muted-foreground">For domains that restrict certificate authorities</span>
                </button>
                {caaOpen && (
                  <div className="space-y-4 border-t px-4 py-3.5">
                    {caaGroups.map((g) => (
                      <div key={g.zoneLabel} className="space-y-2">
                        <div>
                          <p className="text-xs font-semibold">{g.zoneLabel}</p>
                          <p className="text-xs text-muted-foreground">{g.description}</p>
                        </div>
                        <div className="space-y-1.5">
                          {g.records.map((rec, idx) => {
                            const line = `${rec.host} IN CAA 0 ${rec.tag} "${rec.value}"`
                            return (
                              <div key={`${rec.host}-${rec.tag}-${idx}`} className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1.5 pr-1.5 pl-3">
                                <code className="min-w-0 flex-1 overflow-x-auto font-mono text-[0.75rem]">{line}</code>
                                <CopyButton text={line} label={`Copy CAA record for ${rec.host}`} />
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Section>
        )
      })()}

      {/* Editable Relay daemon settings */}
      <Section title="Relay settings" description="How this server connects to the Relay and manages automatic HTTPS certificates.">
        <Rows>
          <Row
            label={
              <span className="flex flex-wrap items-center gap-2">
                Enable Relay connection <RestartPill />
              </span>
            }
            htmlFor="relay-enabled"
            description="Turn off to switch back to direct hosting without deleting your Relay enrollment."
          >
            <Switch id="relay-enabled" checked={cfg.enabled} onCheckedChange={(checked) => void toggleRelayEnabled(checked)} />
          </Row>

          <Row
            label={
              <span className="flex flex-wrap items-center gap-2">
                Tunnel connection mode <RestartPill />
              </span>
            }
            htmlFor="relay-transport"
            description="Auto uses fast QUIC over UDP 443 and falls back automatically to encrypted WebSocket over TCP 443 if UDP is blocked."
          >
            <Select
              value={cfg.transport}
              onValueChange={(v) => {
                updateRelayConfig({ transport: v as RelayTransport })
                toast.success("Saved")
              }}
            >
              <SelectTrigger id="relay-transport" className="w-full sm:w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Auto (QUIC + WebSocket fallback)</SelectItem>
                <SelectItem value="quic">QUIC only (UDP 443)</SelectItem>
                <SelectItem value="ws">WebSocket only (TCP 443)</SelectItem>
              </SelectContent>
            </Select>
          </Row>

          <Row
            label={
              <span className="flex flex-wrap items-center gap-2">
                Public edge caching &amp; custom domains <RestartPill />
              </span>
            }
            htmlFor="relay-l7"
            description={
              serverSupportsL7
                ? "Accelerate public apps through the Relay edge with compression, static caching, and custom domains. Private apps and the Console always stay end-to-end encrypted."
                : "Your current Relay server supports encrypted passthrough only, so public edge caching and custom domains aren't available."
            }
          >
            <Switch
              id="relay-l7"
              checked={cfg.l7_public_edge && serverSupportsL7}
              disabled={!serverSupportsL7}
              onCheckedChange={(checked) => {
                if (checked) {
                  updateRelayConfig({ l7_public_edge: true })
                  toast.success("Public edge enabled")
                  return
                }
                const cdCount = activeCustomDomains.length
                void confirm({
                  title: "Switch to encrypted-only mode?",
                  description:
                    cdCount > 0
                      ? `Public apps will stop using Relay edge caching, and ${cdCount} active custom ${cdCount === 1 ? "domain" : "domains"} will pause until re-activated manually. Public apps stay online at their default addresses.`
                      : "Public apps will stop using Relay edge caching and custom domains, and instead run end-to-end encrypted directly from this server.",
                  confirmText: "Turn off public edge",
                  destructive: true,
                }).then((ok) => {
                  if (!ok) return
                  updateRelayConfig({ l7_public_edge: false })
                  toast.success("Switched to encrypted-only mode")
                })
              }}
            />
          </Row>

          <Row
            label={
              <span className="flex flex-wrap items-center gap-2">
                SSH over port 443 <RestartPill />
              </span>
            }
            htmlFor="relay-ssh"
            description="Let members connect with SSH and SFTP through the Relay when direct SSH ports are blocked by a firewall."
          >
            <Switch
              id="relay-ssh"
              checked={cfg.ssh_enabled}
              onCheckedChange={(checked) => {
                updateRelayConfig({ ssh_enabled: checked })
                toast.success("Saved")
              }}
            />
          </Row>

          <Row
            label={
              <span className="flex flex-wrap items-center gap-2">
                Wildcard HTTPS for private apps <RestartPill />
              </span>
            }
            htmlFor="relay-wildcard"
            description={
              serverSupportsWildcard
                ? "Use one local wildcard certificate for private apps instead of issuing one per app (faster startup when supported by the Relay)."
                : "Your current Relay server doesn't advertise automatic wildcard DNS certificates; per-app HTTPS will be used instead."
            }
          >
            <Switch
              id="relay-wildcard"
              checked={cfg.acme.prefer_dns01_wildcard && serverSupportsWildcard}
              disabled={!serverSupportsWildcard}
              onCheckedChange={(checked) => {
                updateRelayConfig({ acme: { prefer_dns01_wildcard: checked } })
                toast.success("Saved")
              }}
            />
          </Row>

          <Row
            label={
              <span className="flex flex-wrap items-center gap-2">
                Certificate contact email <RestartPill />
              </span>
            }
            htmlFor="relay-email"
            description="Optional email registered with your certificate authority for expiration notices."
          >
            <CommitInput
              id="relay-email"
              value={cfg.acme.contact_email ?? ""}
              allowEmpty
              placeholder="ops@yourdomain.com"
              onCommit={(v) => {
                const clean = v.trim()
                if (clean && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return { ok: false, error: "Enter a valid email address." }
                return updateRelayConfig({ acme: { contact_email: clean || null } })
              }}
            />
          </Row>
        </Rows>

        {/* Advanced settings */}
        <div className="mt-3 overflow-hidden rounded-xl border bg-card">
          <button
            type="button"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((o) => !o)}
            className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronRightIcon className={cn("size-4 shrink-0 text-muted-foreground transition-transform", advancedOpen && "rotate-90")} />
            <span>Advanced Relay &amp; certificate settings</span>
            <span className="ml-auto text-xs font-normal text-muted-foreground">Self-hosted endpoints, pinning, custom CA</span>
          </button>
          {advancedOpen && (
            <div className="border-t">
              <Rows className="rounded-none border-0">
                <Row
                  label={
                    <span className="flex flex-wrap items-center gap-2">
                      Relay server address <RestartPill />
                    </span>
                  }
                  htmlFor="relay-endpoint"
                  description="Host name (and optional port) of the Relay server, without https://."
                >
                  <CommitInput
                    id="relay-endpoint"
                    value={cfg.endpoint ?? ""}
                    placeholder="tunnel.hortus.dev"
                    className="[&_input]:font-mono [&_input]:text-[0.8125rem]"
                    onCommit={(v) => {
                      const check = validateRelayEndpoint(db, v)
                      if (!check.ok) return check
                      return updateRelayConfig({ endpoint: check.value })
                    }}
                  />
                </Row>
                <Row
                  label={
                    <span className="flex flex-wrap items-center gap-2">
                      Certificate authority directory URL <RestartPill />
                    </span>
                  }
                  htmlFor="relay-acme-dir"
                  description="Directory URL for automatic HTTPS certificates (Let's Encrypt production by default)."
                >
                  <CommitInput
                    id="relay-acme-dir"
                    value={cfg.acme.directory_url}
                    className="[&_input]:font-mono [&_input]:text-[0.8125rem]"
                    onCommit={(v) => {
                      try {
                        const parsed = new URL(v)
                        if (parsed.protocol !== "https:" || !parsed.hostname) {
                          return { ok: false, error: "Enter a valid https:// certificate directory URL." }
                        }
                      } catch {
                        return { ok: false, error: "Enter a valid https:// certificate directory URL." }
                      }
                      return updateRelayConfig({ acme: { directory_url: v } })
                    }}
                  />
                </Row>
                <Row
                  label={
                    <span className="flex flex-wrap items-center gap-2">
                      Custom certificate authority bundle path <RestartPill />
                    </span>
                  }
                  htmlFor="relay-acme-ca"
                  description="Optional PEM file path to trust a private certificate authority (for example, an internal Pebble or step-ca server)."
                >
                  <CommitInput
                    id="relay-acme-ca"
                    value={cfg.acme.ca_bundle ?? ""}
                    allowEmpty
                    placeholder="/etc/hortus/acme-ca.pem"
                    className="[&_input]:font-mono [&_input]:text-[0.8125rem]"
                    onCommit={(v) => updateRelayConfig({ acme: { ca_bundle: v.trim() || null } })}
                  />
                </Row>
                <Row
                  label={
                    <span className="flex flex-wrap items-center gap-2">
                      Relay certificate pin <RestartPill />
                    </span>
                  }
                  htmlFor="relay-pin"
                  description="Optional 64-character hex SHA-256 public key pin for self-hosted Relays."
                >
                  <CommitInput
                    id="relay-pin"
                    value={cfg.spki_pin ?? ""}
                    allowEmpty
                    placeholder="64-character hex SHA-256"
                    className="[&_input]:font-mono [&_input]:text-[0.8125rem]"
                    onCommit={(v) => {
                      const clean = v.trim().toLowerCase()
                      if (clean && !/^[0-9a-f]{64}$/.test(clean)) {
                        return { ok: false, error: "Enter a 64-character hexadecimal SHA-256 fingerprint (no sha256/ prefix)." }
                      }
                      return updateRelayConfig({ spki_pin: clean || null })
                    }}
                  />
                </Row>
                <Row
                  label={
                    <span className="flex flex-wrap items-center gap-2">
                      Relay server certificate authority bundle path <RestartPill />
                    </span>
                  }
                  htmlFor="relay-ca"
                  description="Optional PEM file path to trust a private certificate authority for the Relay tunnel connection."
                >
                  <CommitInput
                    id="relay-ca"
                    value={cfg.ca_bundle ?? ""}
                    allowEmpty
                    placeholder="/etc/hortus/relay-ca.pem"
                    className="[&_input]:font-mono [&_input]:text-[0.8125rem]"
                    onCommit={(v) => updateRelayConfig({ ca_bundle: v.trim() || null })}
                  />
                </Row>
                <Row
                  label={
                    <span className="flex flex-wrap items-center gap-2">
                      Allow private network Relay address <RestartPill />
                    </span>
                  }
                  htmlFor="relay-private-ep"
                  description="Only enable when connecting to a self-hosted Relay on a private network address."
                >
                  <Switch
                    id="relay-private-ep"
                    checked={cfg.allow_private_endpoint}
                    onCheckedChange={(checked) => {
                      updateRelayConfig({ allow_private_endpoint: checked })
                      toast.success("Saved")
                    }}
                  />
                </Row>
              </Rows>
            </div>
          )}
        </div>
      </Section>

      <DemoRelayControls />
    </>
  )
}
