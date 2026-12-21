import {
  CableIcon,
  ContainerIcon,
  DownloadIcon,
  HardDriveIcon,
  PencilIcon,
  PlusIcon,
  PowerIcon,
  RotateCwIcon,
  ScrollTextIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react"
import * as React from "react"
import { Link } from "react-router"

import { DialogForm, FieldBlock, FormDialog, useEdit } from "@/components/editors"
import { Affixed, LogPanel, SandboxButtons, useStateChanges } from "@/components/sandbox"
import { ResourceChecklist } from "@/components/sessions"
import {
  Callout,
  CopyButton,
  CopyField,
  DemoTag,
  EmptyState,
  IconBtn,
  Mono,
  Pill,
  RowButton,
  RowMenu,
  toastResult,
  UnavailableMenuItem,
  type Tone,
} from "@/components/shared"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { useBusy } from "@/hooks/use-busy"
import { fullTime, listAnd, mb, plural, relTime } from "@/lib/format"
import { isMember, isSysAdmin, isWorkspaceAdmin, ownerLabel, unavailableAccess } from "@/lib/perms"
import {
  deleteService,
  deleteVolume,
  removeUnusedImages,
  resetServicesDisk,
  restartService,
  restartServiceSandbox,
  saveService,
  setServiceEnabled,
  simulateServiceCrash,
  simulateServiceSandboxFailure,
  startServiceSandbox,
  stopServiceSandbox,
  updateServiceImage,
} from "@/lib/service-actions"
import {
  applyPreset,
  canRestartService,
  canUpdateService,
  diskReset,
  emptyService,
  enabledServices,
  filledEnv,
  freeVolumeName,
  hadCrashed,
  looksSecret,
  maxServiceMemory,
  MIN_SERVICE_MEMORY_MB,
  missingSecrets,
  mountProblems,
  presetFor,
  pruneProblem,
  registryCredentials,
  SERVICE_PRESETS,
  SERVICE_STATE_LABEL,
  serviceAddresses,
  serviceHost,
  serviceProblems,
  serviceSandboxOf,
  servicesOf,
  servicesOn,
  serviceSpecOf,
  serviceState,
  shortDigest,
  volumeName,
  volumesOf,
  volumeUsers,
  type ServicePreset,
  type ServiceState,
} from "@/lib/services"
import { sshServer, sshSnippets } from "@/lib/ssh"
import { confirm, getDb, useDb, useMe } from "@/lib/store"
import { dismissToast, toast } from "@/lib/toast"
import type { ContainerService, Db, EnvVar, ID, ServiceMount, ServiceSandbox, ServiceSpec, ServiceVolume, Workspace } from "@/lib/types"
import { cn } from "@/lib/utils"
import { MAX_LOG_LINES, siteCredentials, webOwnerProblem } from "@/lib/web"
import { ownerRestoredText, serviceErrorText } from "@/lib/wording"

const STATE_TONE: Record<ServiceState, Tone> = {
  off: "neutral",
  feature_off: "neutral",
  stopped: "amber",
  starting: "sky",
  updating: "sky",
  running: "emerald",
  crash_loop: "rose",
}

function ServiceStatePill({ state }: { state: ServiceState }) {
  return (
    <Pill tone={STATE_TONE[state]} icon={state === "starting" || state === "updating" ? <Spinner decorative className="size-3" /> : undefined}>
      {SERVICE_STATE_LABEL[state]}
    </Pill>
  )
}

// ───────────────────────── form ─────────────────────────

function PortsInput({
  value,
  onChange,
  ...input
}: Omit<React.ComponentProps<"input">, "value" | "onChange"> & { value: number[]; onChange: (v: number[]) => void }) {
  const parse = (text: string) =>
    text
      .split(/[\s,]+/)
      .filter(Boolean)
      .map((part) => (/^\d+$/.test(part) ? Number(part) : NaN))
  const [text, setText] = React.useState(value.join(", "))
  const shown = parse(text).join() === value.join() ? text : value.join(", ")
  return (
    <Input
      {...input}
      value={shown}
      autoComplete="off"
      onChange={(e) => {
        setText(e.target.value)
        onChange(parse(e.target.value))
      }}
    />
  )
}

const NEW_VOLUME = "new"

/** After the last row of a list is removed, its remove button is gone: continue at the list's Add button. */
function focusAddButton(e: React.MouseEvent<HTMLElement>) {
  const group = e.currentTarget.closest("[role=group]")
  setTimeout(() => group?.querySelector<HTMLElement>("[data-add-row]")?.focus())
}

function MountsEditor({
  w,
  value,
  onChange,
  serviceId,
  serviceName,
  idPrefix,
  disabled,
  defaultPath,
  showMissing,
}: {
  w: Workspace
  value: ServiceMount[]
  onChange: (v: ServiceMount[]) => void
  serviceId?: ID
  serviceName: string
  idPrefix: string
  disabled?: boolean
  defaultPath?: string
  showMissing?: boolean
}) {
  const db = useDb()
  const volumes = volumesOf(db, w.id)
  const set = (i: number, patch: Partial<ServiceMount>) => onChange(value.map((m, j) => (j === i ? { ...m, ...patch } : m)))
  const taken = value.map((m) => m.newName)
  const suggestion = defaultPath && !value.some((m) => m.mountPath.trim() === defaultPath) ? defaultPath : ""
  const add = () =>
    onChange([...value, { volumeId: null, newName: freeVolumeName(db, w, serviceName.trim() || "service", taken), mountPath: suggestion, readOnly: false }])
  return (
    <div role="group" aria-labelledby={`${idPrefix}-volumes-label`} className="space-y-2">
      <div>
        <p id={`${idPrefix}-volumes-label`} className="text-sm font-medium">
          Volumes
        </p>
        <p className="text-xs text-muted-foreground">
          Folders whose data is kept when the service restarts, its image is updated, or the service is deleted. One service at a time can write to a volume;
          others can read it.
        </p>
      </div>
      {value.length === 0 && (
        <Callout tone="amber" icon={<TriangleAlertIcon />} title="This service's data is temporary">
          Without a volume, everything it stores is lost each time it restarts or its image is updated. That's fine for caches and tools, but not for databases.
        </Callout>
      )}
      {value.map((m, i) => {
        const problems = mountProblems(db, w, value, i, serviceId)
        const id = `${idPrefix}-mount-${i}`
        const label = `Volume ${i + 1}`
        const pathError = m.mountPath || showMissing ? problems.path : undefined
        return (
          <div key={i} className="space-y-2 rounded-lg border p-2.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium">{label}</span>
              {m.volumeId ? <Pill>Existing</Pill> : <Pill tone="sky">New</Pill>}
              {!disabled && (
                <IconBtn
                  label={`Remove volume ${i + 1} from this service`}
                  size="icon-sm"
                  className="ml-auto"
                  onClick={(e) => {
                    onChange(value.filter((_, j) => j !== i))
                    if (i === value.length - 1) focusAddButton(e)
                  }}
                >
                  <Trash2Icon />
                </IconBtn>
              )}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="space-y-1 text-xs text-muted-foreground">
                <span className="sr-only">{label}: </span>Volume
                <NativeSelect
                  className="w-full text-foreground"
                  aria-describedby={m.volumeId && problems.volume ? `${id}-volume` : undefined}
                  aria-invalid={!!m.volumeId && !!problems.volume}
                  value={m.volumeId ?? NEW_VOLUME}
                  disabled={disabled}
                  onChange={(e) =>
                    set(
                      i,
                      e.target.value === NEW_VOLUME
                        ? { volumeId: null, newName: freeVolumeName(db, w, serviceName.trim() || "service", taken), readOnly: false }
                        : { volumeId: e.target.value, newName: "" },
                    )
                  }
                >
                  <NativeSelectOption value={NEW_VOLUME}>Create a new volume</NativeSelectOption>
                  {volumes.map((v) => {
                    const writer = volumeUsers(db, v.id).find((u) => u.service.id !== serviceId && !u.mount.readOnly)
                    return (
                      <NativeSelectOption key={v.id} value={v.id}>
                        {v.name}
                        {writer ? ` (${writer.service.name} writes to it)` : volumeUsers(db, v.id).length ? "" : " (not in use)"}
                      </NativeSelectOption>
                    )
                  })}
                </NativeSelect>
              </label>
              {!m.volumeId && (
                <label className="space-y-1 text-xs text-muted-foreground">
                  <span className="sr-only">{label}: </span>Name of the new volume
                  <Input
                    aria-describedby={problems.volume ? `${id}-volume` : undefined}
                    aria-invalid={!!problems.volume}
                    value={m.newName}
                    disabled={disabled}
                    onChange={(e) => set(i, { newName: e.target.value })}
                    placeholder="postgres-data"
                    className="font-mono text-[0.8125rem] text-foreground"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
              )}
              <label className={cn("space-y-1 text-xs text-muted-foreground", !m.volumeId && "sm:col-span-2")}>
                <span className="sr-only">{label}: </span>Folder inside the container
                <Input
                  aria-describedby={pathError ? `${id}-path` : undefined}
                  aria-invalid={!!pathError}
                  value={m.mountPath}
                  disabled={disabled}
                  onChange={(e) => set(i, { mountPath: e.target.value })}
                  placeholder="/data"
                  className="font-mono text-[0.8125rem] text-foreground"
                  autoComplete="off"
                  spellCheck={false}
                />
              </label>
              {m.volumeId && (
                <label className="flex w-fit items-center gap-2 text-[0.8125rem]">
                  <Checkbox checked={m.readOnly} disabled={disabled} onCheckedChange={(on) => set(i, { readOnly: on === true })} /> Read-only
                </label>
              )}
            </div>
            {problems.volume && (
              <p id={`${id}-volume`} role="alert" className="text-xs text-destructive">
                {problems.volume}
              </p>
            )}
            {pathError && (
              <p id={`${id}-path`} role="alert" className="text-xs text-destructive">
                {pathError}
              </p>
            )}
          </div>
        )
      })}
      {!disabled && (
        <Button type="button" variant="outline" size="sm" data-add-row="" onClick={add}>
          <PlusIcon /> Add volume{suggestion && <span className="font-mono text-xs font-normal text-muted-foreground">at {suggestion}</span>}
        </Button>
      )}
    </div>
  )
}

function EnvEditor({
  value,
  onChange,
  idPrefix,
  disabled,
  error,
}: {
  value: EnvVar[]
  onChange: (v: EnvVar[]) => void
  idPrefix: string
  disabled?: boolean
  error?: string
}) {
  const set = (i: number, patch: Partial<EnvVar>) => onChange(value.map((e, j) => (j === i ? { ...e, ...patch } : e)))
  const secret = looksSecret(value)
  const described = error ? `${idPrefix}-env-error` : undefined
  return (
    <div role="group" aria-labelledby={`${idPrefix}-env-label`} className="space-y-2">
      <div>
        <p id={`${idPrefix}-env-label`} className="text-sm font-medium">
          Settings (environment variables)
        </p>
        <p className="text-xs text-muted-foreground">
          Not for passwords: everyone in the workspace and the agent can read these values. Use a credential below for anything secret.
        </p>
      </div>
      {value.map((e, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_2rem] items-center gap-2">
          <Input
            aria-label={`Name of variable ${i + 1}`}
            aria-describedby={described}
            aria-invalid={!!error && (e.key ? error.split(/[\s.]+/).includes(e.key) : !!e.value)}
            value={e.key}
            disabled={disabled}
            placeholder="POSTGRES_DB"
            onChange={(x) => set(i, { key: x.target.value.trim() })}
            className="font-mono text-[0.8125rem]"
            autoComplete="off"
            spellCheck={false}
          />
          <Input
            aria-label={`Value of ${e.key || `variable ${i + 1}`}`}
            value={e.value}
            disabled={disabled}
            placeholder="app"
            onChange={(x) => set(i, { value: x.target.value })}
            className="font-mono text-[0.8125rem]"
            autoComplete="off"
            spellCheck={false}
          />
          {!disabled && (
            <IconBtn
              label={`Remove ${e.key || `variable ${i + 1}`}`}
              size="icon-sm"
              onClick={(x) => {
                onChange(value.filter((_, j) => j !== i))
                if (i === value.length - 1) focusAddButton(x)
              }}
            >
              <Trash2Icon />
            </IconBtn>
          )}
        </div>
      ))}
      {error && (
        <p id={`${idPrefix}-env-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {secret.length > 0 && (
        <Callout tone="amber" icon={<TriangleAlertIcon />}>
          {listAnd(secret)} {secret.length === 1 ? "looks" : "look"} like a secret. Save it as a credential instead, so its value stays hidden.
        </Callout>
      )}
      {disabled ? (
        value.length === 0 && <p className="text-sm text-muted-foreground">None.</p>
      ) : (
        <Button type="button" variant="outline" size="sm" data-add-row="" onClick={() => onChange([...value, { key: "", value: "" }])}>
          <PlusIcon /> Add variable
        </Button>
      )}
    </div>
  )
}

export function ServiceFields({
  w,
  value,
  onChange,
  serviceId,
  idPrefix,
  disabled,
  review,
  showMissing = review,
}: {
  w: Workspace
  value: ServiceSpec
  onChange: (v: ServiceSpec) => void
  serviceId?: ID
  idPrefix: string
  disabled?: boolean
  review?: boolean // show every setting, for people who approve a request
  showMissing?: boolean // also point out required fields that are still empty
}) {
  const db = useDb()
  const set = (patch: Partial<ServiceSpec>) => onChange({ ...value, ...patch })
  const problems = serviceProblems(db, w, value, serviceId)
  const missing = unavailableAccess(db, w, [...value.credentialIds, ...(value.registryCredentialId ? [value.registryCredentialId] : [])], [])
  const registries = registryCredentials(db, w)
  const preset = presetFor(value.image)
  const needs = missingSecrets(db, value)
  const provider = needs.length ? siteCredentials(db, w).find((c) => needs.every((key) => c.env.some((e) => e.key === key))) : undefined
  const advanced = [value.entrypoint, value.command, value.healthcheck, value.memoryMb].some(Boolean)
  const [open, setOpen] = React.useState(review || (!!serviceId && advanced))
  const advancedProblem = problems.entrypoint || problems.command || problems.healthcheck || problems.memory || problems.grace
  const mono = { className: "font-mono text-[0.8125rem]", spellCheck: false, autoComplete: "off", disabled } as const
  return (
    <>
      <FieldBlock
        label="Name"
        htmlFor={`${idPrefix}-name`}
        hint={
          serviceId
            ? "Also its address. If you change it, apps and scripts that connect to the old address stop working."
            : "Also its address: apps and sessions in this workspace connect to it by this name."
        }
        error={value.name.trim() || showMissing ? problems.name : null}
      >
        <Affixed
          id={`${idPrefix}-name`}
          after={serviceHost("")}
          value={value.name}
          onChange={(e) => set({ name: e.target.value.toLowerCase() })}
          placeholder="db"
          spellCheck={false}
          autoComplete="off"
          disabled={disabled}
        />
      </FieldBlock>
      <div className="grid gap-5 sm:grid-cols-[1fr_11rem]">
        <FieldBlock
          label="Container image"
          htmlFor={`${idPrefix}-image`}
          hint="From Docker Hub, unless it starts with another registry, such as ghcr.io/acme/db:1."
          error={value.image.trim() || showMissing ? problems.image : null}
        >
          <Input id={`${idPrefix}-image`} value={value.image} onChange={(e) => set({ image: e.target.value })} placeholder="postgres:17" {...mono} />
        </FieldBlock>
        <FieldBlock label="Ports" htmlFor={`${idPrefix}-ports`} hint="Separated by commas. Leave empty if nothing connects to it." error={problems.ports}>
          <PortsInput id={`${idPrefix}-ports`} value={value.ports} onChange={(ports) => set({ ports })} placeholder="5432" {...mono} />
        </FieldBlock>
      </div>
      <FieldBlock
        label="Registry sign-in (optional)"
        htmlFor={`${idPrefix}-registry`}
        hint={
          registries.length
            ? "Only for private images. Used to download the image; the service itself never sees it."
            : "Only for private images. To use one, turn on an API key credential with REGISTRY_USERNAME and REGISTRY_PASSWORD for this workspace."
        }
        error={problems.registry}
      >
        <NativeSelect
          id={`${idPrefix}-registry`}
          className="w-full"
          value={value.registryCredentialId ?? ""}
          disabled={disabled || (!registries.length && !value.registryCredentialId)}
          onChange={(e) => set({ registryCredentialId: e.target.value || null })}
        >
          <NativeSelectOption value="">None (public image)</NativeSelectOption>
          {registries.map((c) => (
            <NativeSelectOption key={c.id} value={c.id}>
              {c.name}
            </NativeSelectOption>
          ))}
          {value.registryCredentialId && !registries.some((c) => c.id === value.registryCredentialId) && (
            <NativeSelectOption value={value.registryCredentialId}>No longer available</NativeSelectOption>
          )}
        </NativeSelect>
      </FieldBlock>
      <MountsEditor
        w={w}
        value={value.mounts}
        onChange={(mounts) => set({ mounts })}
        serviceId={serviceId}
        serviceName={value.name}
        idPrefix={idPrefix}
        disabled={disabled}
        defaultPath={preset?.mountPath}
        showMissing={showMissing}
      />
      {problems.mounts && problems.mounts !== "Check the volumes." && (
        <p role="alert" className="text-xs text-destructive">
          {problems.mounts}
        </p>
      )}
      <EnvEditor value={value.env} onChange={(env) => set({ env })} idPrefix={idPrefix} disabled={disabled} error={problems.env} />
      <div className="space-y-1.5">
        <p className="text-sm font-medium">Credentials (optional)</p>
        <p className="text-xs text-muted-foreground">
          Their values become environment variables for this service only. Only API key credentials turned on for this workspace can be used.
        </p>
        {needs.length > 0 && (
          <Callout tone="amber" icon={<TriangleAlertIcon />} title={`${preset?.label} needs ${listAnd(needs)} to start`}>
            {provider ? (
              <>
                The credential {provider.name} has it.
                {!disabled && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-2 flex"
                    onClick={() => set({ credentialIds: [...value.credentialIds, provider.id] })}
                  >
                    Use {provider.name}
                  </Button>
                )}
              </>
            ) : (
              <>
                Create an API key credential that sets it, turn it on for this workspace, then tick it here.{" "}
                <Link className="underline underline-offset-2" to={`/settings/workspace/${w.id}/resources`}>
                  Open Data & access
                </Link>
              </>
            )}
          </Callout>
        )}
        <ResourceChecklist
          credentials={siteCredentials(db, w)}
          connectors={[]}
          credentialIds={value.credentialIds}
          mcpServerIds={[]}
          onChange={(credentialIds) => set({ credentialIds })}
          disabled={disabled}
          empty="No API key credentials are turned on for this workspace."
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
                  onClick={() => {
                    const gone = new Set(missing.map((m) => m.id))
                    set({
                      credentialIds: value.credentialIds.filter((id) => !gone.has(id)),
                      registryCredentialId: value.registryCredentialId && gone.has(value.registryCredentialId) ? null : value.registryCredentialId,
                    })
                  }}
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
      <details className="group rounded-lg border" open={open || !!advancedProblem} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer rounded-lg px-3 py-2.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Advanced
          <span className="block text-xs font-normal text-muted-foreground">Start command, health check, memory limit and shutdown time</span>
        </summary>
        <div className="space-y-5 border-t px-3 py-3">
          <FieldBlock
            label="Command"
            htmlFor={`${idPrefix}-command`}
            hint="Replaces the image's own command. Shell features such as && and $VARIABLES don't work here. Leave empty for the default."
            error={problems.command}
          >
            <Input
              id={`${idPrefix}-command`}
              value={value.command}
              onChange={(e) => set({ command: e.target.value })}
              placeholder={disabled ? "Default of the image" : "redis-server --appendonly yes"}
              {...mono}
            />
          </FieldBlock>
          <FieldBlock
            label="Entrypoint"
            htmlFor={`${idPrefix}-entrypoint`}
            hint="The program the command is passed to. Leave empty for the image's default."
            error={problems.entrypoint}
          >
            <Input
              id={`${idPrefix}-entrypoint`}
              value={value.entrypoint}
              onChange={(e) => set({ entrypoint: e.target.value })}
              placeholder={disabled ? "Default of the image" : "/docker-entrypoint.sh"}
              {...mono}
            />
          </FieldBlock>
          <FieldBlock
            label="Health check"
            htmlFor={`${idPrefix}-health`}
            hint="Runs inside the container; the service counts as ready once it succeeds. Leave empty to only wait for its ports."
            error={problems.healthcheck}
          >
            <Input
              id={`${idPrefix}-health`}
              value={value.healthcheck}
              onChange={(e) => set({ healthcheck: e.target.value })}
              placeholder={disabled ? "None" : "pg_isready -U postgres"}
              {...mono}
            />
          </FieldBlock>
          <div className="grid gap-5 sm:grid-cols-2">
            <FieldBlock
              label="Memory limit (MB)"
              htmlFor={`${idPrefix}-memory`}
              hint="Leave empty to share the sandbox's memory with the other services."
              error={problems.memory}
            >
              <Input
                id={`${idPrefix}-memory`}
                type="number"
                min={MIN_SERVICE_MEMORY_MB}
                max={maxServiceMemory(db)}
                value={value.memoryMb === null || Number.isNaN(value.memoryMb) ? "" : String(value.memoryMb)}
                onChange={(e) => set({ memoryMb: e.target.value === "" ? null : Number(e.target.value) })}
                placeholder="No limit"
                disabled={disabled}
              />
            </FieldBlock>
            <FieldBlock
              label="Time to shut down (seconds)"
              htmlFor={`${idPrefix}-grace`}
              hint="How long it gets to save its data before it's forced to stop."
              error={problems.grace}
            >
              <Input
                id={`${idPrefix}-grace`}
                type="number"
                min={5}
                max={60}
                value={Number.isFinite(value.stopGraceS) ? String(value.stopGraceS) : ""}
                onChange={(e) => set({ stopGraceS: e.target.value === "" ? NaN : Number(e.target.value) })}
                disabled={disabled}
              />
            </FieldBlock>
          </div>
        </div>
      </details>
    </>
  )
}

const confirmTurnOff = (s: ContainerService) =>
  confirm({
    title: `Turn off ${s.name}?`,
    description: `The service stops and apps that use it can't connect until it's turned on again. Its settings and ${s.mounts.length ? "the data in its volumes" : "logs"} are kept.`,
    confirmText: "Turn off",
  })

function ServiceForm({ w, service, onDone }: { w: Workspace; service: ContainerService | null; onDone: () => void }) {
  const db = useDb()
  const me = useMe()
  const id = React.useId()
  const [spec, setSpec] = React.useState<ServiceSpec>(() => (service ? serviceSpecOf(service) : emptyService()))
  const [enabled, setEnabled] = React.useState(service?.enabled ?? true)
  const [template, setTemplate] = React.useState<string | null>(null)
  const [untouched, setUntouched] = React.useState(spec) // what the form held before the person changed anything
  const [showMissing, setShowMissing] = React.useState(false)
  const running = !!service && serviceState(db, service) !== "off" && serviceSandboxOf(db, w.id)?.status === "running"
  const newImage = !!service && spec.image.trim() !== service.image
  const pickTemplate = async (p: ServicePreset) => {
    const typed = (s: ServiceSpec) => JSON.stringify({ ...s, name: "", env: filledEnv(s.env) })
    const keepName = spec.name.trim() && spec.name !== untouched.name ? spec.name.trim() : undefined
    if (
      typed(spec) !== typed(untouched) &&
      !(await confirm({
        title: `Replace what you entered with the ${p.label} template?`,
        description: `The image, ports, volumes, variables, credentials and advanced settings are replaced.${keepName ? " The name stays." : ""}`,
        confirmText: "Use template",
      }))
    )
      return
    const next = applyPreset(db, w, p, keepName)
    setTemplate(p.id)
    setSpec(next)
    setUntouched(keepName ? { ...next, name: "" } : next)
    setShowMissing(false)
  }
  const save = async () => {
    const name = spec.name.trim()
    if (Object.keys(serviceProblems(db, w, spec, service?.id)).length) {
      setShowMissing(true)
      await new Promise((resolve) => setTimeout(resolve))
      const first = document.getElementById(`${id}-name`)?.closest("form")?.querySelector<HTMLElement>("[aria-invalid=true]")
      first?.focus()
      if (first) return null
    }
    if (
      service &&
      name !== service.name &&
      !(await confirm({
        title: "Change the address?",
        description: `${serviceHost(service.name)} stops working. Anything that connects to it needs the new address, ${serviceHost(name)}.`,
        confirmText: "Change address",
      }))
    )
      return null
    if (service?.enabled && !enabled && !(await confirmTurnOff(service))) return null
    return saveService(w.id, service?.id ?? null, spec, enabled, me.id)
  }
  return (
    <DialogForm
      title={service ? `Edit ${service.name}` : "New service"}
      description="Run a database, cache or any other container that sessions and web apps in this workspace can connect to."
      submitLabel={service ? "Save" : "Add service"}
      errorTitle={service ? "Could not save the service" : "Could not add the service"}
      noValidate
      save={save}
      onSaved={() => {
        toast.success(service ? "Saved" : enabled ? "Service added. Downloading its image…" : "Service added")
        onDone()
      }}
      onCancel={onDone}
    >
      {!service && (
        <div role="group" aria-labelledby={`${id}-templates`} className="space-y-1.5">
          <p id={`${id}-templates`} className="text-sm font-medium">
            Start from a template
          </p>
          <div className="flex flex-wrap gap-1.5">
            {SERVICE_PRESETS.map((p) => (
              <Button
                key={p.id}
                type="button"
                size="sm"
                variant={template === p.id ? "secondary" : "outline"}
                aria-pressed={template === p.id}
                onClick={() => void pickTemplate(p)}
              >
                {p.label}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Fills in the image, port and a volume for its data. You can change everything below.</p>
        </div>
      )}
      <ServiceFields key={template} w={w} value={spec} onChange={setSpec} serviceId={service?.id} idPrefix={id} showMissing={showMissing} />
      <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-2.5">
        <div className="text-sm">
          <label htmlFor={`${id}-on`} className="font-medium">
            {service ? "Turned on" : "Start it now"}
          </label>
          <p id={`${id}-on-hint`} className="text-xs text-muted-foreground">
            {running && enabled
              ? newImage
                ? "Saving downloads the new image first. The current version keeps running until the download has finished."
                : "Saving restarts the service if you changed how it runs. Its volumes are kept."
              : "When off, the service is saved but doesn't run."}
          </p>
        </div>
        <Switch id={`${id}-on`} checked={enabled} onCheckedChange={setEnabled} aria-describedby={`${id}-on-hint`} />
      </div>
    </DialogForm>
  )
}

// ───────────────────────── list ─────────────────────────

async function restartWithToast(service: ContainerService) {
  const pending = toast.message(`Restarting ${service.name}…`)
  const r = restartService(service.id)
  if (r.ok) await new Promise((resolve) => setTimeout(resolve, 2700))
  dismissToast(pending)
  if (!toastResult(r)) return
  const db = getDb()
  const now = db.services.find((s) => s.id === service.id)
  const state = now ? serviceState(db, now) : "off"
  if (state === "running") toast.success(`${service.name} restarted`)
  else if (state === "starting") toast.message(`${service.name} restarted but isn't ready yet. If it doesn't come up, check its logs.`)
  else toast.error(`${service.name} didn't start again. Check its logs.`)
}

function ServiceLogs({ service }: { service: ContainerService }) {
  const db = useDb()
  const [busy, run] = useBusy()
  const state = serviceState(db, service)
  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2">
          Logs of {service.name} <ServiceStatePill state={state} />
        </DialogTitle>
        <DialogDescription>
          What the container printed, newest at the bottom. Values of secret credentials are hidden. The last {MAX_LOG_LINES.toLocaleString("en")} lines are
          kept until hortus restarts.
        </DialogDescription>
      </DialogHeader>
      <LogPanel
        name={service.name}
        logs={service.logs}
        demo={
          <>
            <DemoTag />
            <Button variant="outline" size="sm" disabled={state !== "running"} onClick={() => simulateServiceCrash(service.id)}>
              Simulate a crash
            </Button>
            <Button variant="outline" size="sm" disabled={!canUpdateService(state)} onClick={() => toastResult(updateServiceImage(service.id, true))}>
              Simulate a failed download
            </Button>
          </>
        }
      >
        <Button variant="outline" size="sm" aria-busy={busy} disabled={!canRestartService(state)} onClick={() => void run(() => restartWithToast(service))}>
          <RotateCwIcon /> Restart service
        </Button>
      </LogPanel>
    </>
  )
}

/** Every setting as plain text, for people who can't change them. */
function ServiceDetails({ service: s }: { service: ContainerService }) {
  const db = useDb()
  const credential = (id: ID) => db.credentials.find((c) => c.id === id)?.name ?? "A credential that no longer exists"
  const mono = (lines: string[]) =>
    lines.map((line) => (
      <span key={line} className="block font-mono text-[0.8125rem] break-all">
        {line}
      </span>
    ))
  const rows: [string, React.ReactNode][] = [
    ["Container image", mono([s.image])],
    ["Registry sign-in", s.registryCredentialId ? credential(s.registryCredentialId) : "None (public image)"],
    ["Address", s.ports.length ? mono(serviceAddresses(s)) : "Accepts no connections"],
    [
      "Volumes",
      s.mounts.length ? mono(s.mounts.map((m) => `${volumeName(db, m)} at ${m.mountPath}${m.readOnly ? " (read-only)" : ""}`)) : "None. Its data is temporary.",
    ],
    ["Environment variables", s.env.length ? mono(s.env.map((e) => `${e.key}=${e.value}`)) : "None"],
    ["Credentials", s.credentialIds.map(credential).join(", ") || "None"],
    ["Command", s.command ? mono([s.command]) : "Default of the image"],
    ["Entrypoint", s.entrypoint ? mono([s.entrypoint]) : "Default of the image"],
    ["Health check", s.healthcheck ? mono([s.healthcheck]) : "None"],
    ["Memory limit", s.memoryMb ? mb(s.memoryMb) : "None"],
    ["Time to shut down", plural(s.stopGraceS, "second")],
  ]
  return (
    <dl className="divide-y text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="grid gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[11rem_1fr]">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const NOT_CONNECTABLE: Partial<Record<ServiceState, string>> = {
  off: "This service is turned off, so nothing can connect until a Workspace Admin turns it on.",
  feature_off: "Container services are turned off on this hortus server, so nothing can connect.",
  stopped: "The service sandbox is stopped, so nothing can connect until a Workspace Admin starts it.",
  starting: "This service is still starting. Connections fail until it's running.",
  crash_loop: "This service keeps crashing, so nothing can connect. Check its logs.",
}

function ConnectInfo({ service, w }: { service: ContainerService; w: Workspace }) {
  const db = useDb()
  const server = w.sshEnabled ? sshServer(db) : null
  const ssh = server && sshSnippets(db, w)?.primary.ssh
  const unreachable = NOT_CONNECTABLE[serviceState(db, service)]
  return (
    <>
      <DialogHeader>
        <DialogTitle>Connect to {service.name}</DialogTitle>
        <DialogDescription>The service isn't reachable from the internet. Only this workspace can connect to it.</DialogDescription>
      </DialogHeader>
      {unreachable && service.ports.length > 0 && (
        <Callout tone="amber" icon={<TriangleAlertIcon />}>
          {unreachable}
        </Callout>
      )}
      {service.ports.length === 0 ? (
        <p className="text-sm text-muted-foreground">This service has no ports, so nothing can connect to it. A Workspace Admin can add one in its settings.</p>
      ) : (
        <div className="space-y-5">
          <section className="space-y-2">
            <h3 className="text-sm font-medium">From this workspace</h3>
            <p className="text-xs text-muted-foreground">
              Use this address in web apps, in Execution sessions, over SSH and in command checks of schedules. Plan sessions can't connect to services.
            </p>
            {serviceAddresses(service).map((address) => (
              <CopyField key={address} value={address} label={`Copy ${address}`} />
            ))}
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-medium">From your own computer</h3>
            {ssh ? (
              <>
                <p className="text-xs text-muted-foreground">
                  Run this and leave it open, then connect your database tool to <Mono>{`localhost:${service.ports[0]}`}</Mono>. You need an{" "}
                  <Link className="underline underline-offset-2" to="/settings/ssh-keys">
                    SSH key
                  </Link>{" "}
                  in hortus.
                </p>
                {service.ports.map((port) => (
                  <CopyField
                    key={port}
                    value={ssh.replace(/^ssh/, `ssh -N -L ${port}:${serviceHost(service.name)}:${port}`)}
                    label={`Copy SSH tunnel for port ${port}`}
                  />
                ))}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                {server === null && w.sshEnabled
                  ? "This needs SSH, which is turned off on this hortus server."
                  : "This needs SSH, which a Workspace Admin turned off for this workspace."}
              </p>
            )}
          </section>
        </div>
      )}
    </>
  )
}

const updateConfirm = (s: ContainerService) =>
  confirm({
    title: `Update the image of ${s.name}?`,
    description: hadCrashed(s)
      ? `hortus downloads the newest ${s.image} and starts the service with it. Its volumes are kept, and if the download fails nothing changes.`
      : `hortus downloads the newest ${s.image} while the current version keeps running, then switches over. The service is unavailable for a few seconds during the switch. Its volumes are kept, and if the download fails nothing changes.`,
    confirmText: "Update image",
  })

const RESTART_BLOCKED: Partial<Record<ServiceState, string>> = {
  off: "The service is turned off.",
  feature_off: "Container services are turned off on this server.",
  stopped: "The service sandbox is stopped.",
  updating: "An update is in progress.",
}

function ServiceRow({
  service,
  w,
  onEdit,
  onView,
  onLogs,
  onConnect,
}: {
  service: ContainerService
  w: Workspace
  onEdit: () => void
  onView: () => void
  onLogs: () => void
  onConnect: () => void
}) {
  const db = useDb()
  const me = useMe()
  const [, run] = useBusy()
  const admin = isWorkspaceAdmin(db, me, w)
  const on = servicesOn(db)
  const state = serviceState(db, service)
  const credentials = service.credentialIds.map((id) => db.credentials.find((c) => c.id === id)?.name ?? "a credential you can't see")
  const addresses = serviceAddresses(service)

  const setEnabled = (next: boolean) =>
    run(async () => {
      if (!next && !(await confirmTurnOff(service))) return
      toastResult(setServiceEnabled(service.id, next), next ? "Turned on. It's starting…" : "Turned off")
    })
  const update = () =>
    run(async () => {
      if (await updateConfirm(service)) toastResult(updateServiceImage(service.id), "Downloading the newest image…")
    })
  const remove = () =>
    run(async () => {
      const kept = service.mounts.map((m) => volumeName(db, m))
      const ok = await confirm({
        title: `Delete ${service.name}?`,
        description: (
          <>
            <p>The service stops and its address, settings and logs are deleted.</p>
            <p>
              {kept.length
                ? `Its ${kept.length === 1 ? "volume" : "volumes"} ${listAnd(kept)} ${kept.length === 1 ? "is" : "are"} kept, so you can use the data in another service. Delete ${kept.length === 1 ? "it" : "them"} under Volumes when you no longer need ${kept.length === 1 ? "it" : "them"}.`
                : "It has no volumes, so everything it stored is lost."}
            </p>
          </>
        ),
        confirmText: "Delete service",
        destructive: true,
      })
      if (!ok) return
      deleteService(service.id)
      toast.success("Service deleted")
    })

  return (
    <li className="flex flex-wrap items-start gap-3 px-4 py-3">
      <ContainerIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 basis-60">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
          <span className="break-all">{service.name}</span>
          <ServiceStatePill state={state} />
        </p>
        {addresses.map((address) => (
          <span key={address} className="mt-0.5 flex max-w-full items-center gap-0.5">
            <span className="truncate font-mono text-xs">{address}</span>
            <CopyButton text={address} label={`Copy ${address}`} className="size-6" />
          </span>
        ))}
        {addresses.length === 0 && <p className="mt-0.5 text-xs text-muted-foreground">Accepts no connections</p>}
        <p className="mt-0.5 text-xs break-all text-muted-foreground">
          Image <span className="font-mono">{service.image}</span>
          {service.resolvedDigest && (
            <span title={service.resolvedDigest}>
              {" "}
              · image ID <span className="font-mono">{shortDigest(service.resolvedDigest)}</span>
            </span>
          )}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-1.5">
          {service.mounts.map((m) => (
            <Pill key={m.volumeId} icon={<HardDriveIcon aria-hidden />}>
              {volumeName(db, m)} <span className="font-mono font-normal text-muted-foreground">{m.mountPath}</span>
              {m.readOnly && " (read-only)"}
            </Pill>
          ))}
          {service.mounts.length === 0 && <Pill tone="amber">Temporary data</Pill>}
        </p>
        {credentials.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Credentials: {credentials.join(", ")}</p>}
        {state === "updating" && (
          <p className="mt-1 text-xs text-muted-foreground">
            {hadCrashed(service)
              ? "Downloading the new image. The service starts with it afterwards."
              : "Downloading the new image. The current version keeps running until then."}
          </p>
        )}
        {state === "crash_loop" && (
          <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">
            The service keeps exiting{service.exitCode != null ? ` (exit code ${service.exitCode})` : ""}, so hortus stopped restarting it. Check the logs, fix
            the problem, then restart it.
          </p>
        )}
        {service.lastError && state !== "updating" && <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">{serviceErrorText(service.lastError)}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <RowButton variant="outline" size="sm" aria-label={`Connect to ${service.name}`} onClick={onConnect}>
          <CableIcon /> Connect
        </RowButton>
        <Button variant="outline" size="sm" aria-label={`Logs of ${service.name}`} onClick={onLogs}>
          <ScrollTextIcon /> Logs
        </Button>
        <RowMenu label={`Actions for ${service.name}`}>
          {canRestartService(state) ? (
            <DropdownMenuItem onSelect={() => void run(() => restartWithToast(service))}>
              <RotateCwIcon /> Restart service
            </DropdownMenuItem>
          ) : (
            <UnavailableMenuItem why={RESTART_BLOCKED[state] ?? "Only while the service runs."}>
              <RotateCwIcon /> Restart service
            </UnavailableMenuItem>
          )}
          {!(admin && on) && (
            <DropdownMenuItem onSelect={onView}>
              <SlidersHorizontalIcon /> View settings
            </DropdownMenuItem>
          )}
          {admin && (
            <>
              {on &&
                (canUpdateService(state) ? (
                  <DropdownMenuItem onSelect={() => void update()}>
                    <DownloadIcon /> Update image
                  </DropdownMenuItem>
                ) : (
                  <UnavailableMenuItem
                    why={state === "updating" ? "An update is in progress." : state === "off" ? "Turn the service on first." : "Only while the service runs."}
                  >
                    <DownloadIcon /> Update image
                  </UnavailableMenuItem>
                ))}
              <DropdownMenuSeparator />
              {on && (
                <DropdownMenuItem onSelect={onEdit}>
                  <PencilIcon /> Edit
                </DropdownMenuItem>
              )}
              {(service.enabled || on) && (
                <DropdownMenuItem onSelect={() => void setEnabled(!service.enabled)}>
                  <PowerIcon /> {service.enabled ? "Turn off" : "Turn on"}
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

export function ServicesList({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const edit = useEdit<ContainerService>()
  const [logsOf, setLogsOf] = React.useState<ID | null>(null)
  const [connectTo, setConnectTo] = React.useState<ID | null>(null)
  const [viewing, setViewing] = React.useState<ID | null>(null)
  const admin = isWorkspaceAdmin(db, me, w)
  const on = servicesOn(db)
  const services = servicesOf(db, w.id)
  const changes = useStateChanges(services.map((s) => [s.id, `${s.name}: ${SERVICE_STATE_LABEL[serviceState(db, s)]}.`]))
  const max = db.config.services.max_services_per_workspace
  const full = services.length >= max
  const logs = services.find((s) => s.id === logsOf)
  const connect = services.find((s) => s.id === connectTo)
  const view = services.find((s) => s.id === viewing)
  const add = admin && on && (
    <Button onClick={() => edit.open()} disabled={full} aria-describedby={full ? `services-full-${w.id}` : undefined}>
      <PlusIcon /> New service
    </Button>
  )
  return (
    <>
      {services.length === 0 ? (
        <EmptyState
          icon={<ContainerIcon />}
          title="No services yet"
          description={
            !on
              ? undefined
              : admin
                ? "Add a database, cache or other container here, or ask the agent in a session to set one up."
                : "Ask the agent in a session to set up a database or cache. A Workspace Admin approves it."
          }
          action={add || undefined}
        />
      ) : (
        <>
          {add && (
            <div className="mb-3 flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
              {full && (
                <p id={`services-full-${w.id}`} className="text-xs text-muted-foreground">
                  A workspace can have at most {plural(max, "service")}.
                </p>
              )}
              {add}
            </div>
          )}
          <p role="status" className="sr-only">
            {changes}
          </p>
          <ul className="divide-y rounded-xl border bg-card">
            {services.map((s) => (
              <ServiceRow
                key={s.id}
                service={s}
                w={w}
                onEdit={() => edit.open(s)}
                onView={() => setViewing(s.id)}
                onLogs={() => setLogsOf(s.id)}
                onConnect={() => setConnectTo(s.id)}
              />
            ))}
          </ul>
          {!admin && on && (
            <p className="mt-2 text-xs text-muted-foreground">
              Only Workspace Admins can add, change, update or turn off services. Anyone in the workspace can connect to them, restart them and read their logs.
            </p>
          )}
        </>
      )}
      <FormDialog {...edit.dialog}>
        <ServiceForm w={w} service={edit.item} onDone={edit.close} />
      </FormDialog>
      <Dialog open={!!logs} onOpenChange={(open) => !open && setLogsOf(null)}>
        <DialogContent className="sm:max-w-3xl">{logs && <ServiceLogs service={logs} />}</DialogContent>
      </Dialog>
      <Dialog open={!!connect} onOpenChange={(open) => !open && setConnectTo(null)}>
        {/* Focus starts on the dialog, not on a copy button: there the first Escape would only close the button's tooltip. */}
        <DialogContent
          className="sm:max-w-xl"
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            if (e.target instanceof HTMLElement) e.target.focus()
          }}
        >
          {connect && <ConnectInfo service={connect} w={w} />}
        </DialogContent>
      </Dialog>
      <Dialog open={!!view} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-xl">
          {view && (
            <>
              <DialogHeader className="border-b px-5 py-4">
                <DialogTitle>Settings of {view.name}</DialogTitle>
                <DialogDescription>
                  {admin ? "These can't be changed while container services are turned off on this server." : "Only Workspace Admins can change these."}
                </DialogDescription>
              </DialogHeader>
              <div
                tabIndex={0}
                role="group"
                aria-label={`Settings of ${view.name}`}
                className="min-h-0 flex-1 overflow-y-auto rounded-b-xl px-5 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <ServiceDetails service={view} />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

// ───────────────────────── volumes ─────────────────────────

export function VolumesList({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const [, run] = useBusy()
  const admin = isWorkspaceAdmin(db, me, w)
  const volumes = volumesOf(db, w.id)
  const sized = serviceSandboxOf(db, w.id)?.status === "running"
  const remove = (v: ServiceVolume) =>
    run(async () => {
      const ok = await confirm({
        title: `Delete volume ${v.name}?`,
        description: (
          <>
            <p>Everything in it{v.lastServiceName ? `, last used by the service ${v.lastServiceName},` : ""} is permanently deleted. hortus keeps no copy.</p>
            <p>This cannot be undone.</p>
          </>
        ),
        confirmText: "Delete volume",
        destructive: true,
        requireText: v.name,
      })
      if (ok) toastResult(deleteVolume(v.id), "Volume deleted")
    })
  if (!volumes.length)
    return (
      <EmptyState
        icon={<HardDriveIcon />}
        title="No volumes yet"
        description="Volumes keep a service's data when it restarts. Add one while creating or editing a service."
      />
    )
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card">
        {volumes.map((v) => {
          const users = volumeUsers(db, v.id)
          const why = users.length
            ? `${listAnd(users.map((u) => u.service.name))} ${users.length === 1 ? "uses" : "use"} it. Remove it from the service first.`
            : null
          return (
            <li key={v.id} className="flex items-center gap-3 px-4 py-3">
              <HardDriveIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  <span className="break-all">{v.name}</span>
                  {users.length ? <Pill tone="emerald">In use</Pill> : <Pill>Not in use</Pill>}
                </p>
                <p className="text-xs break-words text-muted-foreground">
                  {users.length
                    ? `Used by ${listAnd(users.map((u) => `${u.service.name} at ${u.mount.mountPath}${u.mount.readOnly ? " (read-only)" : ""}`))}`
                    : v.lastServiceName
                      ? `Last used by ${v.lastServiceName}`
                      : "Never used"}{" "}
                  · <span title={fullTime(v.created)}>created {relTime(v.created)}</span>
                </p>
              </div>
              <span className="shrink-0 text-[0.8125rem] text-muted-foreground tabular-nums">
                {sized ? mb(v.sizeMb) : <span title="Sizes are measured while the service sandbox runs.">Size unknown</span>}
              </span>
              {admin && (
                <RowMenu label={`Actions for volume ${v.name}`}>
                  {why ? (
                    <UnavailableMenuItem why={why}>
                      <Trash2Icon /> Delete volume
                    </UnavailableMenuItem>
                  ) : (
                    <DropdownMenuItem variant="destructive" onSelect={() => void remove(v)}>
                      <Trash2Icon /> Delete volume
                    </DropdownMenuItem>
                  )}
                </RowMenu>
              )}
            </li>
          )
        })}
      </ul>
      {!sized && <p className="mt-2 text-xs text-muted-foreground">Sizes are measured while the service sandbox runs.</p>}
    </>
  )
}

// ───────────────────────── service sandbox ─────────────────────────

function sandboxSummary(db: Db, w: Workspace, box: ServiceSandbox | undefined, on: number | null): { tone: Tone; label: string; detail: string } {
  if (!box || box.status === "stopped") {
    const restored = (box?.error === "user_disabled" || box?.error === "no_active_admin") && !webOwnerProblem(db, w) ? box.error : null
    if (restored && on !== 0) return { tone: "amber", label: "Stopped", detail: ownerRestoredText(restored, "services") }
    if (box?.error && !restored) return { tone: "amber", label: "Stopped", detail: serviceErrorText(box.error) }
    return {
      tone: "neutral",
      label: "Not running",
      detail: on ? "Once a Workspace Admin starts it, the turned-on services come back." : "It starts by itself when a service is turned on.",
    }
  }
  if (box.status === "starting") return { tone: "sky", label: "Starting", detail: "Services are reachable once their images are downloaded." }
  return { tone: "emerald", label: "Running", detail: `Since ${relTime(box.since)}${on === null ? "" : ` · ${plural(on, "service")} turned on`}` }
}

function ServiceSandboxButtons({ w, box, named }: { w: Workspace; box: ServiceSandbox | undefined; named?: boolean }) {
  const db = useDb()
  const me = useMe()
  const admin = isWorkspaceAdmin(db, me, w)
  const mine = isMember(db, me, w) && !named
  const whose = mine ? "the service sandbox" : `the service sandbox of ${w.name}`
  const temporary = enabledServices(db, w.id).filter((s) => !s.mounts.length)
  const lost = temporary.length
    ? ` ${listAnd(temporary.map((s) => s.name))} ${temporary.length === 1 ? "has" : "have"} no volume and lose${temporary.length === 1 ? "s" : ""} ${temporary.length === 1 ? "its" : "their"} data.`
    : ""
  return (
    <SandboxButtons
      status={box?.status ?? "stopped"}
      name={mine ? undefined : whose}
      canStart={enabledServices(db, w.id).length > 0}
      onStart={admin ? async () => void toastResult(startServiceSandbox(w.id), "Starting…") : undefined}
      onRestart={async () => {
        const ok = await confirm({
          title: `Restart ${whose}?`,
          description: `Every service in it is unavailable for a short time. Data in volumes is kept.${lost} To restart a single service, use Restart service in its menu instead.`,
          confirmText: "Restart",
        })
        if (ok) toastResult(restartServiceSandbox(w.id), "Restarting…")
      }}
      onStop={async () => {
        const ok = await confirm({
          title: `Stop ${whose}?`,
          description: `Every service in it goes offline and open connections close. Data in volumes is kept.${lost} The services stay turned on and come back when a Workspace Admin starts the sandbox again.${admin ? "" : " Its Workspace Admins are told that a System Admin stopped it."}`,
          confirmText: "Stop",
          destructive: true,
        })
        if (!ok) return
        stopServiceSandbox(w.id, me.id)
        toast.success("Service sandbox stopped")
      }}
    />
  )
}

/** The sandbox that runs the services, and the disk that holds their images and volumes. */
export function ServiceSandboxPanel({ w }: { w: Workspace }) {
  const db = useDb()
  const me = useMe()
  const [, run] = useBusy()
  const box = serviceSandboxOf(db, w.id)
  const summary = sandboxSummary(db, w, box, enabledServices(db, w.id).length)
  const admin = isWorkspaceAdmin(db, me, w)
  const can = admin || isSysAdmin(me)
  const { service_cpus: cpus, service_mem_mb: memMb } = db.config.vm
  const unused = box?.unusedImagesMb ?? 0
  const pruneBlocked = unused ? pruneProblem(db, w) : "There are no unused images."
  const reset = diskReset(db, w)
  const used = w.usageMb.services

  const prune = () =>
    run(async () => {
      const ok = await confirm({
        title: "Remove unused images?",
        description: "Frees disk space by removing old versions of images that no service uses. Services and volumes aren't touched.",
        confirmText: "Remove images",
      })
      if (!ok) return
      const r = removeUnusedImages(w.id)
      if (toastResult(r)) toast.success(`Freed ${mb(r.value)}`)
    })
  const eraseDisk = () =>
    run(async () => {
      const volumes = volumesOf(db, w.id).map((v) => v.name)
      const ok = await confirm({
        title: reset.forced ? "Reset the disk and delete all volumes?" : "Reset the services disk?",
        description: reset.forced ? (
          <>
            <p>
              {volumes.length ? `The ${plural(volumes.length, "volume")} ${listAnd(volumes)} and everything in them are` : "Everything on the disk is"}{" "}
              permanently deleted, and every service is turned off.
            </p>
            <p>Settings of the services are kept, but you have to add volumes again before turning them on. This cannot be undone.</p>
          </>
        ) : (
          "Deletes the downloaded images and gives the disk space back to the server. There are no volumes left on it. Images are downloaded again when a service starts."
        ),
        confirmText: reset.forced ? "Delete everything and reset" : "Reset disk",
        destructive: true,
        requireText: reset.forced ? w.name : undefined,
      })
      if (ok) toastResult(resetServicesDisk(w.id), "Services disk reset")
    })

  return (
    <section className="rounded-xl border bg-card px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <ServerIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
            Service sandbox
            <Pill tone={summary.tone} icon={box?.status === "starting" ? <Spinner decorative className="size-3" /> : undefined}>
              {summary.label}
            </Pill>
          </h2>
          <p className="text-xs text-muted-foreground">{summary.detail}</p>
          <p role="status" className="sr-only">
            Service sandbox: {summary.label}.
          </p>
        </div>
        {can && servicesOn(db) && <ServiceSandboxButtons w={w} box={box} />}
      </div>
      <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
        All services in this workspace share one sandbox with {plural(cpus, "CPU core")} and {mb(memMb)} of memory. It's separate from sessions and web apps,
        and can't see /workspace, caches or uploads.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-2">
        <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Services disk:</span> {mb(used)} used by volumes and images
          {unused > 0 && `, ${mb(unused)} of it by unused images`}. It counts toward the workspace's disk quota of {mb(w.quotaMb)}.
        </p>
        {admin && (
          <RowMenu label="Services disk actions">
            {pruneBlocked ? (
              <UnavailableMenuItem why={pruneBlocked}>
                <ContainerIcon /> Remove unused images
              </UnavailableMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => void prune()}>
                <ContainerIcon /> Remove unused images
              </DropdownMenuItem>
            )}
            {reset.blocked ? (
              <UnavailableMenuItem why={reset.blocked}>
                <Trash2Icon /> Reset services disk
              </UnavailableMenuItem>
            ) : (
              <DropdownMenuItem variant="destructive" onSelect={() => void eraseDisk()}>
                <Trash2Icon /> Reset services disk
              </DropdownMenuItem>
            )}
          </RowMenu>
        )}
      </div>
      {can && box?.status === "running" && (
        <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <DemoTag />
          <button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
            onClick={() => simulateServiceSandboxFailure(w.id, "vm_crash_loop")}
          >
            Simulate sandbox crash
          </button>
          <button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
            onClick={() => simulateServiceSandboxFailure(w.id, "service_disk_fsck_failed")}
          >
            Simulate a damaged disk
          </button>
        </p>
      )}
    </section>
  )
}

export function ServiceSandboxesList() {
  const db = useDb()
  const boxes = db.serviceSandboxes.filter((b) => (b.status !== "stopped" || b.error) && db.workspaces.some((w) => w.id === b.workspaceId))
  if (boxes.length === 0) return <EmptyState icon={<ServerIcon />} title="No service sandboxes are running." />
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {boxes.map((box) => {
        const w = db.workspaces.find((x) => x.id === box.workspaceId)!
        const summary = sandboxSummary(db, w, box, null)
        const names = enabledServices(db, w.id).map((s) => s.name)
        return (
          <li key={box.workspaceId} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <ServerIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <div className="min-w-0 flex-1 basis-60">
              <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                <Link to={`/settings/workspace/${w.id}/services`} className="break-all hover:underline">
                  {w.name}
                </Link>
                <Pill tone={summary.tone}>{summary.label}</Pill>
              </p>
              <p className="text-xs text-muted-foreground">
                {ownerLabel(db, w)} · {names.join(", ") || "no services turned on"} · {mb(w.usageMb.services)} on disk · {summary.detail}
              </p>
            </div>
            {servicesOn(db) && <ServiceSandboxButtons w={w} box={box} named />}
          </li>
        )
      })}
    </ul>
  )
}
