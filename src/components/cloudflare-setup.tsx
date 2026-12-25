// One-time "Set up with Cloudflare" flow: paste a token, review the record changes, apply them.
import { CheckCircle2Icon, CloudIcon, ExternalLinkIcon } from "lucide-react"
import * as React from "react"

import { DnsRecordRow, DnsRecordTable } from "@/components/dns-records"
import { FieldBlock } from "@/components/editors"
import { Callout, CopyButton, DemoTag, Mono, Pill, SecretInput } from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import {
  applyCloudflareSetup,
  CLOUDFLARE_SCENARIOS,
  CLOUDFLARE_TOKEN_URL,
  likelyZoneName,
  previewCloudflareSetup,
  type CloudflareApplied,
  type CloudflareFailure,
  type CloudflarePlan,
  type CloudflareRecord,
  type CloudflareScenario,
} from "@/lib/cloudflare"
import { CUSTOM_DOMAIN_STATUS_META, CUSTOM_DOMAIN_WWW_STATUS_META, customDomainErrorText, wwwRedirectErrorText } from "@/lib/relay"
import { useDb, useMe } from "@/lib/store"
import type { WebSite } from "@/lib/types"

const isTraffic = (r: CloudflareRecord) => !r.name.startsWith("_hortus-verify.")
const count = (n: number) => `${n} ${n === 1 ? "record" : "records"}`
const sameRecord = (a: CloudflareRecord, b: CloudflareRecord) => recordsAsText([a]) === recordsAsText([b])
const recordsAsText = (records: CloudflareRecord[]) =>
  records.map((r) => `${r.name}\t${r.type}\t${r.content}\t${r.proxied ? "Proxied" : "DNS only"}`).join("\n")

function RecordList({ title, records, action }: { title: string; records: CloudflareRecord[]; action?: React.ReactNode }) {
  if (records.length === 0) return null
  return (
    <section className="space-y-1.5">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        {action}
      </div>
      <DnsRecordTable>
        {records.map((r) => (
          <DnsRecordRow
            key={`${r.type}-${r.name}-${r.content}`}
            type={r.type}
            name={r.name}
            value={r.content}
            note={r.proxied ? "Proxied through Cloudflare (orange cloud)" : undefined}
          />
        ))}
      </DnsRecordTable>
    </section>
  )
}

/** The records were just added, so the usual "add the records below" advice would be wrong here. */
function firstCheckText(site: WebSite): string {
  if (site.customDomainError === "dns_txt_missing") return "The new verification record isn't visible yet."
  if (site.customDomainError === "dns_target_mismatch") return "The domain doesn't point to the Relay yet."
  if (site.customDomainError === "dns_mixed_ips") return "The domain still returns some old IP addresses."
  return customDomainErrorText(site.customDomainError)
}

function DeletedRecords({ records, title = `Deleted ${count(records.length)}` }: { records: CloudflareRecord[]; title?: string }) {
  if (records.length === 0) return null
  return (
    <div className="space-y-1.5">
      <RecordList
        title={title}
        records={records}
        action={
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            Copy all <CopyButton text={recordsAsText(records)} label="Copy all of these records" className="size-7" />
          </span>
        }
      />
      <p className="text-xs text-muted-foreground">
        Copy these now if you might need to restore them in Cloudflare. They aren't shown again after you close this window.
      </p>
    </div>
  )
}

function FailureCallout({
  failure,
  zoneName,
  earlierTimeout,
  onManual,
}: {
  failure: CloudflareFailure
  zoneName: string
  earlierTimeout: boolean
  onManual: () => void
}) {
  // The button that was pressed is disabled while waiting and loses focus, so continue from the message.
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => ref.current?.focus(), [failure])
  const title = {
    unavailable: "Setup can't run right now",
    global_key: "Use an API token",
    no_zone: "Domain not found with this token",
    no_target: "The Relay can't be used for this setup yet",
    cloudflare_error: "Cloudflare returned an error",
    timeout: "Cloudflare didn't respond in time",
    plan_changed: "Records changed in Cloudflare",
  }[failure.reason]
  return (
    <div ref={ref} role="alert" tabIndex={-1} className="outline-none">
      <Callout tone={failure.reason === "timeout" || failure.reason === "plan_changed" ? "amber" : "rose"} title={title}>
        {failure.reason === "timeout" ? (
          <p>The changes may or may not have been saved. Check the current records to see.</p>
        ) : failure.reason === "plan_changed" ? (
          <p>
            {earlierTimeout
              ? "These records changed after you reviewed them, possibly because your earlier attempt was saved late. This attempt changed nothing."
              : "Someone changed these records after you reviewed them, so hortus didn't change anything."}{" "}
            Review the updated list below.
          </p>
        ) : (
          <>
            <p>
              {failure.message}
              {failure.code !== undefined && ` (code ${failure.code})`}
            </p>
            {failure.reason === "no_zone" && (
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                <li>The token may be missing the Zone: Read permission.</li>
                <li>The token may be limited to a domain other than {zoneName}.</li>
                <li>{zoneName} may not be active on Cloudflare yet.</li>
              </ul>
            )}
            {failure.reason === "cloudflare_error" && <p>Check that the token is complete, hasn't expired, and has Zone: Read and DNS: Edit.</p>}
            <p className="mt-1">
              {earlierTimeout ? "This attempt changed nothing, but the changes you approved earlier may have been saved." : "No DNS records were changed."}{" "}
              <button type="button" className="font-medium underline underline-offset-2" onClick={onManual}>
                Add the records yourself instead
              </button>
            </p>
          </>
        )}
      </Callout>
    </div>
  )
}

/** Mount only while open: the token lives in this component's state and is gone once it closes. */
export function CloudflareSetupDialog({ site, domain, onClose }: { site: WebSite; domain: string; onClose: () => void }) {
  const db = useDb()
  const me = useMe()
  const [token, setToken] = React.useState("")
  const [scenario, setScenario] = React.useState<CloudflareScenario>(site.customDomainStatus === "active" ? "ready" : "existing")
  const [plan, setPlan] = React.useState<CloudflarePlan | null>(null)
  const [failure, setFailure] = React.useState<CloudflareFailure | null>(null)
  const [applied, setApplied] = React.useState<CloudflareApplied | null>(null)
  // Records an unanswered request tried to delete. Those missing from the next preview were deleted.
  const [unconfirmed, setUnconfirmed] = React.useState<CloudflareRecord[]>([])
  const [timedOut, setTimedOut] = React.useState(false)
  const [busy, setBusy] = React.useState<"preview" | "apply" | null>(null)
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const titleRef = React.useRef<HTMLHeadingElement>(null)
  const uidp = React.useId()
  const zoneName = plan?.zoneName ?? likelyZoneName(domain)
  const step = applied ? "done" : plan ? "review" : "token"

  React.useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )

  // Each step or newly read plan replaces what was shown, so move focus to the title. An error message takes focus itself.
  const shown = React.useRef({ step, plan })
  React.useEffect(() => {
    if (shown.current.step === step && shown.current.plan === plan) return
    shown.current = { step, plan }
    if (!failure) titleRef.current?.focus()
  }, [step, plan, failure])

  const after = (kind: "preview" | "apply", task: () => void) => {
    if (busy) return
    setBusy(kind)
    timer.current = setTimeout(() => {
      timer.current = null
      setBusy(null)
      task()
    }, 700)
  }

  const preview = () =>
    after("preview", () => {
      const r = previewCloudflareSetup(site.id, token, scenario, me.id)
      setPlan(r.ok ? r.value : null)
      setFailure(r.ok ? null : r.failure)
    })

  const apply = () => {
    if (!plan) return
    after("apply", () => {
      const r = applyCloudflareSetup(site.id, token, plan.hash, scenario, me.id)
      if (r.ok) {
        setToken("")
        setFailure(null)
        setApplied(r.value)
        return
      }
      if (r.failure.reason === "timeout") {
        setTimedOut(true)
        setUnconfirmed((prev) => [...prev, ...plan.remove.filter((x) => !prev.some((y) => sameRecord(x, y)))])
      }
      setFailure(r.failure)
      if (r.failure.plan) setPlan(r.failure.plan)
    })
  }

  const deletedEarlier = plan && failure?.reason !== "timeout" ? unconfirmed.filter((x) => ![...plan.remove, ...plan.keep].some((y) => sameRecord(x, y))) : []
  const nothingToChange = !!plan && plan.remove.length + plan.create.length === 0
  const outcomeUnknown = failure?.reason === "timeout"
  const replacesTraffic = !!plan && plan.remove.some(isTraffic)
  const usesAddresses = !!applied && [...applied.plan.keep, ...applied.plan.create].some((r) => r.type === "A" || r.type === "AAAA")
  const live = !!applied && !applied.checkProblem && site.customDomainStatus === "active" && !site.customDomainError
  const wwwWaiting = !!applied && site.customDomainWwwRedirect && !!site.customDomainWwwStatus && site.customDomainWwwStatus !== "active"
  // Closing by accident would lose the only copy of the deleted records.
  const keepOpen = busy === "apply" || unconfirmed.length > 0 || (!!applied && applied.plan.remove.length > 0)
  const changedRecords = !!applied && applied.plan.remove.length + applied.plan.create.length > 0

  return (
    <Dialog open onOpenChange={(o) => !o && busy !== "apply" && onClose()}>
      <DialogContent
        className="flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-2xl"
        showCloseButton={busy !== "apply"}
        onInteractOutside={(e) => keepOpen && e.preventDefault()}
        onEscapeKeyDown={(e) => keepOpen && e.preventDefault()}
      >
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle ref={titleRef} tabIndex={-1} className="flex items-center gap-2 pr-8 outline-none">
            <CloudIcon className="size-4 shrink-0 text-muted-foreground" />
            {step === "token"
              ? "Set up with Cloudflare"
              : step === "review"
                ? nothingToChange
                  ? "Records are already correct"
                  : "Review DNS changes"
                : "DNS setup finished"}
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {step === "token" ? (
              <>
                hortus adds the DNS records for <strong>{domain}</strong> in your Cloudflare account. Nothing changes until you approve it.
              </>
            ) : step === "review" ? (
              nothingToChange ? (
                <>
                  Everything <strong>{domain}</strong> needs is already in Cloudflare. You can check DNS now.
                </>
              ) : (
                <>
                  These records will change in <strong>{zoneName}</strong> on Cloudflare. All changes are saved together, or none are.
                </>
              )
            ) : (
              <>
                Results for <strong>{domain}</strong>.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <p role="status" className="sr-only">
            {busy === "preview" ? "Reading records from Cloudflare…" : busy === "apply" ? (nothingToChange ? "Checking DNS…" : "Saving to Cloudflare…") : ""}
          </p>
          {failure && <FailureCallout failure={failure} zoneName={zoneName} earlierTimeout={timedOut} onManual={onClose} />}
          {step === "token" && <DeletedRecords records={unconfirmed} title={`${count(unconfirmed.length)} that may have been deleted`} />}

          {step === "token" && (
            <form
              id={`${uidp}-form`}
              className="space-y-5"
              onSubmit={(e) => {
                e.preventDefault()
                if (token.trim()) preview()
              }}
            >
              <div className="space-y-2">
                <h3 className="text-sm font-medium">1. Create an API token</h3>
                <p className="text-xs text-muted-foreground">Cloudflare opens with the right permissions already selected. Before you create the token:</p>
                <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                  <li>
                    Under Zone Resources, choose only <Mono>{zoneName}</Mono>.
                  </li>
                  <li>Under TTL, set an end date soon, such as tomorrow.</li>
                </ul>
                <Button asChild size="sm" variant="outline">
                  <a href={CLOUDFLARE_TOKEN_URL} target="_blank" rel="noopener noreferrer">
                    Create token in Cloudflare <ExternalLinkIcon />
                  </a>
                </Button>
              </div>

              <FieldBlock
                label="2. Paste the token"
                htmlFor={`${uidp}-token`}
                hint="Used only for this setup and never saved. It needs Zone: Read and DNS: Edit. A Global API Key won't work."
              >
                <SecretInput id={`${uidp}-token`} value={token} onChange={setToken} placeholder="Cloudflare API token" />
              </FieldBlock>

              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed bg-muted/20 px-3 py-2">
                <DemoTag />
                <span className="text-xs text-muted-foreground">Any token works here. Simulate:</span>
                <Select value={scenario} onValueChange={(v) => setScenario(v as CloudflareScenario)}>
                  <SelectTrigger size="sm" className="h-7 w-64 text-xs" aria-label="Simulated Cloudflare situation">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CLOUDFLARE_SCENARIOS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </form>
          )}

          {step === "review" && plan && (
            <>
              {replacesTraffic && !outcomeUnknown && (
                <Callout tone="amber" title="This can take a current website offline">
                  <ul className="list-disc space-y-0.5 pl-4">
                    <li>Any site served through the deleted records stops working at these names.</li>
                    <li>
                      Other names that point to them are affected too, such as email whose MX record targets {domain}
                      {site.customDomainWwwRedirect ? "" : `, or a www.${domain} CNAME`}.
                    </li>
                    <li>HTTPS starts only after the Relay gets a certificate, usually within a few minutes.</li>
                  </ul>
                </Callout>
              )}
              <DeletedRecords records={deletedEarlier} />
              <RecordList title={`Delete ${count(plan.remove.length)}`} records={plan.remove} />
              <RecordList title={`Add ${count(plan.create.length)}`} records={plan.create} />
              <RecordList title={`Keep ${count(plan.keep.length)}`} records={plan.keep} />
              {!nothingToChange && <p className="text-xs text-muted-foreground">No other records in {zoneName} are changed, including email (MX) records.</p>}
            </>
          )}

          {step === "done" && applied && (
            <>
              {live ? (
                <Callout tone="emerald" icon={<CheckCircle2Icon />} title={`${domain} is live with HTTPS`}>
                  {changedRecords ? "The DNS records are in place and verified." : "The DNS records are verified."}
                </Callout>
              ) : (
                <Callout tone="sky" title="The records are in place. DNS may take a few minutes to update">
                  <p>You can close this window. The Relay keeps checking and turns on HTTPS automatically.</p>
                  <p className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    Status:
                    {site.customDomainStatus && (
                      <Pill tone={CUSTOM_DOMAIN_STATUS_META[site.customDomainStatus].tone}>{CUSTOM_DOMAIN_STATUS_META[site.customDomainStatus].label}</Pill>
                    )}
                  </p>
                  {(applied.checkProblem || site.customDomainError) && <p className="mt-1">Last check: {applied.checkProblem ?? firstCheckText(site)}</p>}
                </Callout>
              )}
              {wwwWaiting && site.customDomainWwwStatus && (
                <Callout tone={live ? "amber" : "sky"} title={`www.${domain} isn't redirecting yet`}>
                  <p className="flex flex-wrap items-center gap-1.5">
                    Status:
                    <Pill tone={CUSTOM_DOMAIN_WWW_STATUS_META[site.customDomainWwwStatus].tone}>
                      {CUSTOM_DOMAIN_WWW_STATUS_META[site.customDomainWwwStatus].label}
                    </Pill>
                  </p>
                  <p className="mt-1">
                    {!live
                      ? "The Relay checks this after the main domain is verified."
                      : site.customDomainWwwError
                        ? wwwRedirectErrorText(db, site)
                        : "The Relay checks it separately. This doesn't affect the main domain."}
                  </p>
                </Callout>
              )}
              <DeletedRecords records={[...deletedEarlier, ...applied.plan.remove]} />
              <RecordList title={`Added ${count(applied.plan.create.length)}`} records={applied.plan.create} />
              <div className="space-y-1 text-xs text-muted-foreground">
                <p>hortus didn't save your token. You can delete it in Cloudflare now.</p>
                {usesAddresses && <p>Some records use the Relay's IP addresses. If those addresses change, run this setup again.</p>}
              </div>
            </>
          )}
        </div>

        <DialogFooter className="mx-0 mb-0 border-t px-5 py-3">
          {step === "token" ? (
            <>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" form={`${uidp}-form`} disabled={!token.trim()} aria-disabled={!!busy} className="aria-disabled:opacity-60">
                {busy && <Spinner className="size-3.5" />} {busy ? "Reading records…" : "Review changes"}
              </Button>
            </>
          ) : step === "review" ? (
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={!!busy}
                onClick={() => {
                  setPlan(null)
                  setFailure(null)
                }}
              >
                Back
              </Button>
              {outcomeUnknown ? (
                <Button type="button" aria-disabled={!!busy} className="aria-disabled:opacity-60" onClick={preview}>
                  {busy && <Spinner className="size-3.5" />} Check current records
                </Button>
              ) : (
                <Button
                  type="button"
                  variant={plan && plan.remove.length > 0 ? "destructive" : "default"}
                  aria-disabled={!!busy}
                  className="aria-disabled:opacity-60"
                  onClick={apply}
                >
                  {busy && <Spinner className="size-3.5" />}{" "}
                  {busy
                    ? nothingToChange
                      ? "Checking DNS…"
                      : "Saving to Cloudflare…"
                    : nothingToChange
                      ? "Check DNS now"
                      : plan && plan.remove.length > 0
                        ? plan.create.length > 0
                          ? `Delete ${plan.remove.length} and add ${plan.create.length}`
                          : `Delete ${count(plan.remove.length)}`
                        : `Add ${count(plan?.create.length ?? 0)}`}
                </Button>
              )}
            </>
          ) : (
            <Button type="button" onClick={onClose}>
              Done
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
