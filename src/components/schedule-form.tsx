import { CalendarClockIcon, EyeIcon, RefreshCwIcon, ShieldCheckIcon } from "lucide-react"
import * as React from "react"
import { toast } from "sonner"

import { FieldBlock, ResourceChecklist } from "@/components/editors"
import { Callout } from "@/components/shared"
import { SkillPreviewSheet } from "@/components/skills"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { saveSchedule, validateSchedule } from "@/lib/actions"
import { describeRule, formatFloating, formFromRule, nextOccurrences, ruleFromForm, TIMEZONES, WEEKDAYS, type RuleForm } from "@/lib/rrule"
import { discoverWorkspaceContext, shortHash } from "@/lib/skills"
import { useDb, useMe } from "@/lib/store"
import type { ID, Schedule, ScheduleSpec } from "@/lib/types"
import { cn } from "@/lib/utils"

export function NextFirings({ rrule, dtstart, tzid }: { rrule: string; dtstart: string; tzid: string }) {
  const next = React.useMemo(() => nextOccurrences(rrule, dtstart, tzid, 5), [rrule, dtstart, tzid])
  return (
    <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-xs font-medium">
        <CalendarClockIcon className="size-3.5" /> {describeRule(rrule)}
      </p>
      {next.length ? (
        <ol className="mt-1.5 grid gap-x-4 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-2">
          {next.map((d) => (
            <li key={d.toISOString()} className="tabular-nums">
              {formatFloating(d)}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">No upcoming runs for this rule.</p>
      )}
      <p className="mt-1.5 text-[0.6875rem] text-muted-foreground">Next 5 runs, shown in {tzid}.</p>
    </div>
  )
}

/** Editable schedule fields, shared by the schedule dialog and the request_schedule approval card. */
export function ScheduleFields({
  workspaceId,
  value,
  onChange,
  idPrefix,
  compact,
  readOnly,
}: {
  workspaceId: ID
  value: ScheduleSpec
  onChange: (v: ScheduleSpec) => void
  idPrefix: string
  compact?: boolean
  readOnly?: boolean
}) {
  const db = useDb()
  const w = db.workspaces.find((x) => x.id === workspaceId)
  const [form, setForm] = React.useState<RuleForm>(() => formFromRule(value.rrule))
  const [previewOpen, setPreviewOpen] = React.useState(false)
  const set = (patch: Partial<ScheduleSpec>) => onChange({ ...value, ...patch })
  const setRule = (patch: Partial<RuleForm>) => {
    const next = { ...form, ...patch }
    setForm(next)
    set({ rrule: ruleFromForm(next) })
  }
  const creds = db.credentials.filter((c) => w?.enabledCredentialIds.includes(c.id))
  const mcp = db.mcpServers.filter((m) => w?.enabledMcpServerIds.includes(m.id))
  const size = new Blob([value.prompt]).size

  const wsSkills = React.useMemo(() => {
    if (!w) return []
    const ctx = discoverWorkspaceContext(db, w, null, { includeDisabledWorkspace: true })
    return ctx.skills.filter((s) => s.source === "workspace" && !!s.canonicalPath)
  }, [db, w])

  const selectedPath = value.skillPath ?? ""
  const selectedSkill = selectedPath ? (wsSkills.find((s) => s.canonicalPath === selectedPath) ?? null) : null
  const skillHashMismatch = !!selectedPath && !!value.skillSha256 && !!selectedSkill && selectedSkill.sha256 !== value.skillSha256
  const skillVersionMode: "pinned" | "live" = value.skillSha256 ? "pinned" : "live"

  const chooseSkill = (v: string) => {
    if (v === "__none") {
      set({ skillPath: null, skillSha256: null })
      return
    }
    const found = wsSkills.find((s) => s.canonicalPath === v)
    set({ skillPath: v, skillSha256: found ? found.sha256 : null })
  }

  return (
    <div className="space-y-5">
      <fieldset disabled={readOnly} className="min-w-0 space-y-5">
        <FieldBlock label="Name" htmlFor={`${idPrefix}-name`}>
          <Input id={`${idPrefix}-name`} value={value.name} onChange={(e) => set({ name: e.target.value })} placeholder="Nightly dependency audit" />
        </FieldBlock>
        <FieldBlock label="Mode">
          <RadioGroup
            value={value.mode}
            disabled={readOnly}
            onValueChange={(v) => set({ mode: v as "plan" | "execution", ...(v === "plan" ? { credentialIds: [], mcpServerIds: [] } : {}) })}
            className="grid gap-2 sm:grid-cols-2"
          >
            {(
              [
                ["plan", "Plan", "Read-only research. Stops at a plan for you to approve before anything changes."],
                ["execution", "Execution", "Runs unattended with the credentials you select below."],
              ] as const
            ).map(([v, label, desc]) => (
              <label
                key={v}
                htmlFor={`${idPrefix}-mode-${v}`}
                className={cn(
                  "flex items-start gap-2.5 rounded-lg border p-3 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/50",
                  readOnly ? "cursor-not-allowed opacity-70" : "cursor-pointer",
                )}
              >
                <RadioGroupItem id={`${idPrefix}-mode-${v}`} value={v} className="mt-0.5" />
                <span>
                  <span className="font-medium">{label}</span>
                  <span className="block text-xs text-muted-foreground">{desc}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
        </FieldBlock>
        <FieldBlock
          label="Prompt"
          htmlFor={`${idPrefix}-prompt`}
          hint={`${(size / 1024).toFixed(1)} KB of 32 KB. ${selectedPath ? "Passed alongside the selected skill on every run." : "Each run starts from this exact prompt."}`}
          error={size > 32 * 1024 ? "The prompt must be 32 KB or smaller." : null}
        >
          <Textarea
            id={`${idPrefix}-prompt`}
            value={value.prompt}
            onChange={(e) => set({ prompt: e.target.value })}
            rows={compact ? 4 : 5}
            placeholder="What should the agent do on every run?"
          />
        </FieldBlock>
      </fieldset>
      <FieldBlock
        label="Workspace skill (optional)"
        htmlFor={`${idPrefix}-skill`}
        hint="Run a reusable skill from this workspace on every run. Personal skills cannot be used on schedules."
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={selectedPath || "__none"} disabled={readOnly} onValueChange={chooseSkill}>
              <SelectTrigger id={`${idPrefix}-skill`} className="min-w-0 flex-1">
                <SelectValue placeholder="None — run prompt only" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none">None — run prompt only</SelectItem>
                {selectedPath && !selectedSkill && (
                  <SelectItem value={selectedPath} className="font-mono text-xs">
                    Unavailable: {selectedPath}
                  </SelectItem>
                )}
                {wsSkills.map((sk) => (
                  <SelectItem key={sk.canonicalPath!} value={sk.canonicalPath!}>
                    <span className="font-mono">{sk.userInvocable ? `/${sk.handle}` : sk.name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">{sk.canonicalPath}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {selectedSkill && (
              <Button type="button" variant="outline" size="sm" onClick={() => setPreviewOpen(true)}>
                <EyeIcon /> Preview
              </Button>
            )}
          </div>

          {selectedPath && w && !w.loadWorkspaceInstructions && (
            <Callout tone="amber" title="Workspace files are turned off">
              This schedule can't run with a workspace skill while “Load instructions and skills from workspace files” is off. Choose “None” above or turn it
              back on in Workspace settings.
            </Callout>
          )}

          {selectedPath && !selectedSkill && (
            <Callout tone="amber" title="Skill file unavailable">
              <span className="font-mono">{selectedPath}</span> is missing or unreadable. Pick another skill or choose “None”.
            </Callout>
          )}

          {selectedPath && selectedSkill && (
            <div className="space-y-2 rounded-lg border bg-muted/25 p-3">
              <RadioGroup
                value={skillVersionMode}
                disabled={readOnly}
                onValueChange={(v) => set({ skillSha256: v === "pinned" ? selectedSkill.sha256 : null })}
                className="grid gap-2 sm:grid-cols-2"
                aria-label="Skill version mode"
              >
                <label
                  htmlFor={`${idPrefix}-sk-pin`}
                  className={cn(
                    "flex items-start gap-2.5 rounded-lg border bg-background p-2.5 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/40",
                    readOnly ? "cursor-not-allowed opacity-70" : "cursor-pointer",
                  )}
                >
                  <RadioGroupItem id={`${idPrefix}-sk-pin`} value="pinned" className="mt-0.5" />
                  <span>
                    <span className="flex items-center gap-1 font-medium">
                      <ShieldCheckIcon className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                      Trust this exact version
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      Recommended. Trusted by safety checks; pauses automatically if the file changes.
                    </span>
                  </span>
                </label>
                <label
                  htmlFor={`${idPrefix}-sk-live`}
                  className={cn(
                    "flex items-start gap-2.5 rounded-lg border bg-background p-2.5 text-sm has-data-[state=checked]:border-foreground/40 has-data-[state=checked]:bg-muted/40",
                    readOnly ? "cursor-not-allowed opacity-70" : "cursor-pointer",
                  )}
                >
                  <RadioGroupItem id={`${idPrefix}-sk-live`} value="live" className="mt-0.5" />
                  <span>
                    <span className="font-medium">Always use latest file</span>
                    <span className="block text-xs text-muted-foreground">Picks up edits automatically, but runs with standard safety checks.</span>
                  </span>
                </label>
              </RadioGroup>

              {skillVersionMode === "pinned" && !skillHashMismatch && (
                <p className="text-xs text-muted-foreground">
                  Trusted version <span className="font-mono">{shortHash(value.skillSha256!)}</span>.
                </p>
              )}

              {skillHashMismatch && (
                <Callout
                  tone="amber"
                  title="Skill file changed"
                  action={
                    !readOnly ? (
                      <Button type="button" size="sm" variant="outline" onClick={() => set({ skillSha256: selectedSkill.sha256 })}>
                        <RefreshCwIcon /> Trust latest ({shortHash(selectedSkill.sha256)})
                      </Button>
                    ) : undefined
                  }
                >
                  This schedule trusted version <span className="font-mono">{shortHash(value.skillSha256!)}</span>, while the file on disk is now{" "}
                  <span className="font-mono">{shortHash(selectedSkill.sha256)}</span>. Preview the file before trusting the updated version.
                </Callout>
              )}
            </div>
          )}
        </div>
        <SkillPreviewSheet open={previewOpen} onOpenChange={setPreviewOpen} skill={selectedSkill} workspace={w ?? null} />
      </FieldBlock>
      <fieldset disabled={readOnly} className="min-w-0 space-y-5">
        {value.mode === "execution" ? (
          <FieldBlock label="Credentials & connectors" hint="Unattended runs cannot ask for more access, so select everything the task needs.">
            <div className="rounded-lg border p-2.5">
              <ResourceChecklist
                credentials={creds}
                mcpServers={mcp}
                credentialIds={value.credentialIds}
                mcpServerIds={value.mcpServerIds}
                onChange={(c, m) => set({ credentialIds: c, mcpServerIds: m })}
                disabled={readOnly}
              />
            </div>
          </FieldBlock>
        ) : (
          <p className="text-xs text-muted-foreground">Plan-mode schedules never use credentials or connectors.</p>
        )}
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Repeat</legend>
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <label htmlFor={`${idPrefix}-preset`} className="text-xs text-muted-foreground">
                Frequency
              </label>
              <Select value={form.preset} disabled={readOnly} onValueChange={(v) => setRule({ preset: v as RuleForm["preset"], raw: value.rrule })}>
                <SelectTrigger id={`${idPrefix}-preset`} className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hourly">Hourly</SelectItem>
                  <SelectItem value="daily">Daily</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="monthly">Monthly</SelectItem>
                  <SelectItem value="custom">Custom rule (advanced)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {(form.preset === "hourly" || form.preset === "daily") && (
              <div className="space-y-1.5">
                <label htmlFor={`${idPrefix}-interval`} className="text-xs text-muted-foreground">
                  Every
                </label>
                <div className="flex items-center gap-1.5">
                  <Input
                    id={`${idPrefix}-interval`}
                    type="number"
                    min={1}
                    value={form.interval}
                    onChange={(e) => setRule({ interval: Math.max(1, Number(e.target.value) || 1) })}
                    className="w-20"
                  />
                  <span className="text-sm text-muted-foreground">{form.preset === "hourly" ? "hour(s)" : "day(s)"}</span>
                </div>
              </div>
            )}
            {form.preset === "monthly" && (
              <div className="space-y-1.5">
                <label htmlFor={`${idPrefix}-mday`} className="text-xs text-muted-foreground">
                  Day of month
                </label>
                <Input
                  id={`${idPrefix}-mday`}
                  type="number"
                  min={1}
                  max={28}
                  value={form.monthDay}
                  onChange={(e) => setRule({ monthDay: Number(e.target.value) || 1 })}
                  className="w-20"
                />
              </div>
            )}
            {form.preset !== "custom" && (
              <div className="space-y-1.5">
                <label htmlFor={`${idPrefix}-time`} className="text-xs text-muted-foreground">
                  {form.preset === "hourly" ? "At minute" : "At"}
                </label>
                {form.preset === "hourly" ? (
                  <Input
                    id={`${idPrefix}-time`}
                    type="number"
                    min={0}
                    max={59}
                    value={Number(form.time.split(":")[1])}
                    onChange={(e) => setRule({ time: `00:${String(Math.min(59, Math.max(0, Number(e.target.value) || 0))).padStart(2, "0")}` })}
                    className="w-20"
                  />
                ) : (
                  <Input
                    id={`${idPrefix}-time`}
                    type="time"
                    value={form.time}
                    onChange={(e) => setRule({ time: e.target.value || "09:00" })}
                    className="w-28"
                  />
                )}
              </div>
            )}
          </div>
          {form.preset === "weekly" && (
            <ToggleGroup
              type="multiple"
              variant="outline"
              disabled={readOnly}
              value={form.days}
              onValueChange={(v) => v.length && setRule({ days: v })}
              aria-label="Days of the week"
              className="flex-wrap"
            >
              {WEEKDAYS.map((dday) => (
                <ToggleGroupItem key={dday.id} value={dday.id} className="px-2.5">
                  {dday.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          {form.preset === "custom" && (
            <FieldBlock
              label="Recurrence rule (iCalendar format)"
              htmlFor={`${idPrefix}-raw`}
              hint={`Minimum interval is ${db.config.limits.min_schedule_interval_min} minutes.`}
            >
              <Input
                id={`${idPrefix}-raw`}
                value={form.raw}
                onChange={(e) => setRule({ raw: e.target.value })}
                className="font-mono text-[0.8125rem]"
                placeholder="FREQ=WEEKLY;BYDAY=MO,TH;BYHOUR=9;BYMINUTE=0"
              />
            </FieldBlock>
          )}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-3">
          <FieldBlock label="Starting" htmlFor={`${idPrefix}-start`}>
            <Input id={`${idPrefix}-start`} type="datetime-local" value={value.dtstart} onChange={(e) => set({ dtstart: e.target.value })} />
          </FieldBlock>
          <FieldBlock label="Time zone" htmlFor={`${idPrefix}-tz`}>
            <Select value={value.tzid} disabled={readOnly} onValueChange={(v) => set({ tzid: v })}>
              <SelectTrigger id={`${idPrefix}-tz`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...new Set([value.tzid, ...TIMEZONES])].map((tz) => (
                  <SelectItem key={tz} value={tz}>
                    {tz}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldBlock>
          <FieldBlock label="Stop each run after (minutes)" htmlFor={`${idPrefix}-rt`}>
            <Input
              id={`${idPrefix}-rt`}
              type="number"
              min={1}
              value={value.maxRuntimeMin}
              onChange={(e) => set({ maxRuntimeMin: Number(e.target.value) || 0 })}
            />
          </FieldBlock>
        </div>
        <NextFirings rrule={value.rrule} dtstart={value.dtstart} tzid={value.tzid} />
      </fieldset>
    </div>
  )
}

export function ScheduleDialog({
  open,
  onOpenChange,
  workspaceId,
  schedule,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  workspaceId: ID
  schedule: Schedule | null
}) {
  const db = useDb()
  const me = useMe()
  const blank = React.useCallback(
    (): ScheduleSpec => ({
      name: "",
      prompt: "",
      mode: "plan",
      credentialIds: [],
      mcpServerIds: [],
      rrule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0",
      dtstart: `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T09:00`,
      tzid: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      maxRuntimeMin: 30,
      skillPath: null,
      skillSha256: null,
    }),
    [],
  )
  const [spec, setSpec] = React.useState<ScheduleSpec>(blank)
  const [error, setError] = React.useState<string | null>(null)
  const [key, setKey] = React.useState(0)

  React.useEffect(() => {
    if (!open) return
    setSpec(
      schedule
        ? {
            name: schedule.name,
            prompt: schedule.prompt,
            mode: schedule.mode,
            credentialIds: schedule.credentialIds,
            mcpServerIds: schedule.mcpServerIds,
            rrule: schedule.rrule,
            dtstart: schedule.dtstart,
            tzid: schedule.tzid,
            maxRuntimeMin: schedule.maxRuntimeMin,
            skillPath: schedule.skillPath,
            skillSha256: schedule.skillSha256,
          }
        : blank(),
    )
    setError(null)
    setKey((k) => k + 1)
  }, [open, schedule, blank])

  const live = validateSchedule(db, { ...spec, workspaceId, enabled: schedule?.enabled ?? true })
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const r = saveSchedule(
      {
        ...spec,
        skillPath: spec.skillPath ?? null,
        skillSha256: spec.skillPath ? (spec.skillSha256 ?? null) : null,
        id: schedule?.id ?? null,
        workspaceId,
        enabled: schedule?.enabled ?? true,
      },
      me.id,
    )
    if (!r.ok) return setError(r.error)
    toast.success(schedule ? "Schedule updated" : "Schedule created")
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b px-5 py-4">
          <DialogTitle>{schedule ? "Edit schedule" : "New schedule"}</DialogTitle>
          <DialogDescription>Scheduled runs are unattended: they cannot be chatted with, and they close automatically when finished.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <ScheduleFields key={key} idPrefix="sch" workspaceId={workspaceId} value={spec} onChange={(v) => (setSpec(v), setError(null))} />
            {error && (
              <div className="mt-4">
                <Callout tone="rose" title="Could not save">
                  {error}
                </Callout>
              </div>
            )}
          </div>
          <DialogFooter className="mx-0 mb-0 items-center border-t px-5 py-3">
            {live && spec.name && spec.prompt && <p className="mr-auto text-xs text-destructive">{live}</p>}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">{schedule ? "Save changes" : "Create schedule"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
