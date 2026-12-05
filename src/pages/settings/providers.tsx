import * as React from "react"
import { toast } from "sonner"
import {
  ChevronRightIcon,
  CopyIcon,
  CpuIcon,
  KeyRoundIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  StarIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { FieldBlock } from "@/components/editors"
import {
  Callout,
  EmptyState,
  PageHeader,
  Pill,
  RowMenu,
  SecretInput,
  Section,
  toastResult,
} from "@/components/shared"
import {
  createModelPreset,
  createProvider,
  defaultModelPreset,
  deleteModelPreset,
  deleteProvider,
  listProviderModels,
  presetWorkspaces,
  providerBlockers,
  saveProvider,
  setDefaultModelPreset,
  updateModelPreset,
  updateModelRole,
  workspaceModelPreset,
  type Result,
} from "@/lib/actions"
import { fullTime, plural, relTime } from "@/lib/format"
import {
  cannotDisableReasoning,
  DEFAULT_BASE_URL,
  defaultApiForProvider,
  effectiveBaseUrl,
  isLegacyNonReasoningOpenAi,
  isValidLlmProviderName,
  knownModelPrice,
  LLM_APIS,
  LLM_EFFORTS,
  LLM_ROLE_DESCRIPTIONS,
  LLM_ROLE_LABELS,
  LLM_ROLES,
  modelDisplayName,
  parseBaseUrl,
  SUGGESTED_MODELS,
} from "@/lib/llm"
import { confirm, useDb } from "@/lib/store"
import { cn } from "@/lib/utils"
import type {
  ID,
  LlmApi,
  LlmEffort,
  LlmProvider,
  LlmRole,
  ModelConfig,
  ModelPreset,
  ProviderModelOption,
} from "@/lib/types"

const DLG = "flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-xl"
const DLG_BODY = "min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4"
const STORED_PLACEHOLDER = "•••••••• (stored — leave empty to keep)"

const API_LABEL: Record<LlmApi, string> = {
  anthropic: "Anthropic Messages API",
  openai_responses: "OpenAI Responses API",
  openai_chat: "OpenAI Chat Completions API",
}

const API_SHORT: Record<LlmApi, string> = {
  anthropic: "Anthropic",
  openai_responses: "OpenAI Responses",
  openai_chat: "OpenAI Chat",
}

const API_DEFAULT_NAME: Record<LlmApi, string> = {
  anthropic: "anthropic",
  openai_responses: "openai",
  openai_chat: "openai-chat",
}

const API_BASE_HINT: Record<LlmApi, string> = {
  anthropic: `Leave empty for ${DEFAULT_BASE_URL.anthropic}, or enter a compatible endpoint without /v1 (for example https://openrouter.ai/api or http://127.0.0.1:11434).`,
  openai_responses: `Leave empty for ${DEFAULT_BASE_URL.openai_responses}, or enter a compatible endpoint such as https://openrouter.ai/api/v1 or http://127.0.0.1:11434/v1.`,
  openai_chat: `Leave empty for ${DEFAULT_BASE_URL.openai_chat}, or enter a compatible endpoint such as https://openrouter.ai/api/v1 or http://127.0.0.1:11434/v1.`,
}

const ROLE_INFO: Record<
  LlmRole,
  { description: string; defaultMaxTokens: number; preferNoReasoning?: boolean }
> = {
  agent: {
    description: LLM_ROLE_DESCRIPTIONS.agent,
    defaultMaxTokens: 16000,
  },
  classifier_stage1: {
    description: LLM_ROLE_DESCRIPTIONS.classifier_stage1,
    defaultMaxTokens: 8,
    preferNoReasoning: true,
  },
  classifier_stage2: {
    description: LLM_ROLE_DESCRIPTIONS.classifier_stage2,
    defaultMaxTokens: 16000,
  },
  pi_detector: {
    description: LLM_ROLE_DESCRIPTIONS.pi_detector,
    defaultMaxTokens: 16,
    preferNoReasoning: true,
  },
}

const EFFORT_LABEL: Record<LlmEffort, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
}

type ReasoningChoice = "default" | "off" | LlmEffort

const toReasoningChoice = (m: ModelConfig): ReasoningChoice =>
  m.reasoning === false ? "off" : (m.effort ?? "default")

function formatPrice(m: ModelConfig): string {
  if (m.usd_per_mtok)
    return `$${m.usd_per_mtok.input} / $${m.usd_per_mtok.output} per 1M tokens (custom)`
  const builtIn = knownModelPrice(m.model)
  return builtIn
    ? `$${builtIn.input} / $${builtIn.output} per 1M tokens`
    : "No price configured"
}

function formatReasoning(m: ModelConfig): string {
  if (m.reasoning === false)
    return cannotDisableReasoning(m.model)
      ? "Reasoning: lowest"
      : "Reasoning off"
  if (m.effort) return `Reasoning: ${EFFORT_LABEL[m.effort].toLowerCase()}`
  return "Reasoning: default"
}

function roleProblem(
  m: ModelConfig,
  providerNames: ReadonlySet<string>
): string | null {
  if (!providerNames.has(m.provider)) return "no API key"
  if (!m.usd_per_mtok && !knownModelPrice(m.model)) return "no price"
  return null
}

function providerUsageText(presets: ModelPreset[], provider: string): string {
  const parts = presets.flatMap((p) => {
    const n = LLM_ROLES.filter((r) => p.models[r].provider === provider).length
    if (!n) return []
    return [
      n === LLM_ROLES.length
        ? `all roles in “${p.name}”`
        : `${n} of ${LLM_ROLES.length} roles in “${p.name}”`,
    ]
  })
  return parts.length ? `Used by ${parts.join(", ")}` : "Not used by any preset"
}

function FormShell({
  title,
  description,
  submitLabel,
  canSubmit,
  error,
  onSubmit,
  onCancel,
  children,
}: {
  title: string
  description: string
  submitLabel: string
  canSubmit: boolean
  error: string | null
  onSubmit: () => void
  onCancel: () => void
  children: React.ReactNode
}) {
  return (
    <>
      <DialogHeader className="border-b px-5 py-4">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        <div className={DLG_BODY}>
          {children}
          {error && <Callout tone="rose">{error}</Callout>}
        </div>
        <DialogFooter className="mx-0 mb-0 border-t px-5 py-3">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canSubmit}>
            {submitLabel}
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}

function ProviderForm({
  item,
  existingNames,
  onDone,
}: {
  item: LlmProvider | null
  existingNames: ReadonlySet<string>
  onDone: () => void
}) {
  const initialApi: LlmApi =
    item?.api ??
    (existingNames.has("anthropic") ? "openai_responses" : "anthropic")
  const [api, setApi] = React.useState<LlmApi>(initialApi)
  const [name, setName] = React.useState(
    item?.name ??
      (existingNames.has(API_DEFAULT_NAME[initialApi])
        ? ""
        : API_DEFAULT_NAME[initialApi])
  )
  const [nameTouched, setNameTouched] = React.useState(!!item)
  const [apiKey, setApiKey] = React.useState("")
  const [baseUrl, setBaseUrl] = React.useState(item?.baseUrl ?? "")
  const [error, setError] = React.useState<string | null>(null)
  const trimmedName = name.trim()
  const invalidName =
    !item && !!trimmedName && !isValidLlmProviderName(trimmedName)
  const duplicate = !item && !!trimmedName && existingNames.has(trimmedName)
  const parsedUrl = parseBaseUrl(baseUrl)
  const baseUrlError = parsedUrl.ok ? null : parsedUrl.error
  const endpointChanged =
    !!item &&
    parsedUrl.ok &&
    effectiveBaseUrl(api, parsedUrl.value) !==
      effectiveBaseUrl(item.api ?? "anthropic", item.baseUrl)
  const needsKey = !item || endpointChanged

  return (
    <FormShell
      title={item ? `Edit provider “${item.name}”` : "Add model provider"}
      description="API keys are stored encrypted. After saving they are never shown again, only replaced."
      submitLabel={item ? "Save changes" : "Add provider"}
      canSubmit={
        !!trimmedName &&
        !invalidName &&
        !duplicate &&
        !baseUrlError &&
        (!needsKey || !!apiKey.trim())
      }
      error={error}
      onCancel={onDone}
      onSubmit={() => {
        const r = item
          ? saveProvider(item.name, {
              api,
              apiKey: apiKey.trim() || null,
              baseUrl: baseUrl.trim() || null,
            })
          : createProvider({
              name: trimmedName,
              api,
              apiKey: apiKey.trim(),
              baseUrl: baseUrl.trim() || null,
            })
        if (!r.ok) return setError(r.error)
        toast.success(
          item
            ? `Provider “${item.name}” updated`
            : `Provider “${trimmedName}” added`
        )
        onDone()
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FieldBlock label="API format" htmlFor="prov-api">
          <Select
            value={api}
            onValueChange={(v) => {
              const next = v as LlmApi
              setApi(next)
              setError(null)
              if (!item && !nameTouched)
                setName(
                  existingNames.has(API_DEFAULT_NAME[next])
                    ? ""
                    : API_DEFAULT_NAME[next]
                )
            }}
          >
            <SelectTrigger id="prov-api" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LLM_APIS.map((value) => (
                <SelectItem key={value} value={value}>
                  {API_LABEL[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldBlock>
        <FieldBlock
          label="Name"
          htmlFor="prov-name"
          hint={
            item
              ? "The provider name can't be changed."
              : "Lowercase letters, digits, - and _. For example: anthropic, openai, openrouter."
          }
          error={
            duplicate
              ? `A provider named “${trimmedName}” already exists. Edit it instead.`
              : invalidName
                ? "Use 1–64 lowercase letters, digits, - or _ (starting with a letter or digit)."
                : null
          }
        >
          <Input
            id="prov-name"
            value={name}
            disabled={!!item}
            maxLength={64}
            placeholder={API_DEFAULT_NAME[api]}
            className="font-mono text-[0.8125rem]"
            autoComplete="off"
            spellCheck={false}
            required
            onChange={(e) => {
              setName(e.target.value)
              setNameTouched(true)
              setError(null)
            }}
          />
        </FieldBlock>
      </div>
      <FieldBlock
        label="API key"
        htmlFor="prov-key"
        hint={
          item
            ? endpointChanged
              ? "Re-enter the API key because the endpoint changed. Stored keys are never sent to a different server."
              : "Stored and never shown again. Leave empty to keep it, or type a new key to replace it."
            : "Stored encrypted and never sent back to the browser. For a local server without authentication, enter any placeholder value."
        }
      >
        <SecretInput
          id="prov-key"
          value={apiKey}
          onChange={(v) => (setApiKey(v), setError(null))}
          placeholder={
            item && !endpointChanged
              ? STORED_PLACEHOLDER
              : api === "anthropic"
                ? "sk-ant-…"
                : "sk-…"
          }
        />
      </FieldBlock>
      <FieldBlock
        label="Base URL (optional)"
        htmlFor="prov-url"
        hint={API_BASE_HINT[api]}
        error={baseUrlError}
      >
        <Input
          id="prov-url"
          value={baseUrl}
          onChange={(e) => (setBaseUrl(e.target.value), setError(null))}
          placeholder={DEFAULT_BASE_URL[api]}
          maxLength={2000}
          className="font-mono text-[0.8125rem]"
          autoComplete="off"
          spellCheck={false}
        />
      </FieldBlock>
      {endpointChanged && !apiKey.trim() && (
        <Callout tone="amber">
          The endpoint now points at a different server. Enter the API key again
          so hortus never sends a stored key to another server.
        </Callout>
      )}
    </FormShell>
  )
}

function SearchKeyForm({
  configured,
  onDone,
}: {
  configured: boolean
  onDone: () => void
}) {
  const [apiKey, setApiKey] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  return (
    <FormShell
      title={
        configured ? "Update Brave Search API key" : "Set Brave Search API key"
      }
      description="Enables web search in agent sessions. The key is stored encrypted and never shown again."
      submitLabel="Save API key"
      canSubmit={!!apiKey.trim()}
      error={error}
      onCancel={onDone}
      onSubmit={() => {
        const r = saveProvider("search:brave", { apiKey: apiKey.trim() })
        if (!r.ok) return setError(r.error)
        toast.success("Brave Search API key saved")
        onDone()
      }}
    >
      <FieldBlock label="Brave Search API key" htmlFor="brave-key">
        <SecretInput
          id="brave-key"
          value={apiKey}
          onChange={(v) => (setApiKey(v), setError(null))}
          placeholder="BSA…"
        />
      </FieldBlock>
    </FormShell>
  )
}

function PresetForm({
  item,
  presets,
  copyFrom,
  initialName,
  isDefault,
  onDone,
}: {
  item: ModelPreset | null
  presets: ModelPreset[]
  copyFrom: ID
  initialName: string
  isDefault: boolean
  onDone: (createdId?: ID) => void
}) {
  const [name, setName] = React.useState(item?.name ?? initialName)
  const [description, setDescription] = React.useState(item?.description ?? "")
  const [source, setSource] = React.useState(copyFrom)
  const [sysAdminOnly, setSysAdminOnly] = React.useState(
    item?.sysAdminOnly ?? false
  )
  const [error, setError] = React.useState<string | null>(null)
  const trimmed = name.trim()
  const duplicate =
    !!trimmed &&
    presets.some(
      (p) => p.id !== item?.id && p.name.toLowerCase() === trimmed.toLowerCase()
    )
  return (
    <FormShell
      title={item ? `Edit preset “${item.name}”` : "New model preset"}
      description={
        item
          ? "Change how this preset is named and who can choose it. Workspaces using it keep using it."
          : "A preset is a named set of models, one for each role. It starts as a copy of another preset; change its models after creating it."
      }
      submitLabel={item ? "Save changes" : "Create preset"}
      canSubmit={!!trimmed && !duplicate}
      error={error}
      onCancel={() => onDone()}
      onSubmit={() => {
        if (item) {
          const r = updateModelPreset(item.id, {
            name,
            description,
            sysAdminOnly,
          })
          if (!r.ok) return setError(r.error)
          toast.success(`Preset “${trimmed}” saved`)
          return onDone()
        }
        const r = createModelPreset({
          name,
          description,
          sysAdminOnly,
          copyFrom: source,
        })
        if (!r.ok) return setError(r.error)
        toast.success(`Preset “${trimmed}” created`)
        onDone(r.value)
      }}
    >
      <FieldBlock
        label="Name"
        htmlFor="mp-name"
        hint="Shown to Workspace Admins when they choose a preset. For example: Economy, High quality, Local only."
        error={duplicate ? `A preset named “${trimmed}” already exists.` : null}
      >
        <Input
          id="mp-name"
          value={name}
          maxLength={48}
          autoComplete="off"
          required
          onChange={(e) => (setName(e.target.value), setError(null))}
        />
      </FieldBlock>
      <FieldBlock
        label="Description (optional)"
        htmlFor="mp-desc"
        hint="Helps Workspace Admins pick the right preset."
      >
        <Textarea
          id="mp-desc"
          value={description}
          maxLength={200}
          rows={2}
          placeholder="e.g. Cheaper models for experiments"
          onChange={(e) => (setDescription(e.target.value), setError(null))}
        />
      </FieldBlock>
      <div className="flex items-start justify-between gap-4 rounded-lg border px-3.5 py-3">
        <div className="min-w-0 space-y-0.5">
          <label htmlFor="mp-ws-admins" className="text-sm font-medium">
            Workspace Admins can choose this preset
          </label>
          <p id="mp-ws-admins-hint" className="text-xs text-muted-foreground">
            Turn off to keep it for workspaces you assign yourself, for example
            a preset with expensive models. Workspaces already using it keep it.
            {isDefault &&
              " While this preset is the default, every workspace can still use it through “Use the default”, but only System Admins can pin it."}
          </p>
        </div>
        <Switch
          id="mp-ws-admins"
          aria-describedby="mp-ws-admins-hint"
          checked={!sysAdminOnly}
          onCheckedChange={(v) => setSysAdminOnly(!v)}
        />
      </div>
      {!item && (
        <FieldBlock
          label="Copy models from"
          htmlFor="mp-source"
          hint="The new preset starts with the same model for every role."
        >
          <Select value={source} onValueChange={setSource}>
            <SelectTrigger id="mp-source" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {presets.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FieldBlock>
      )}
    </FormShell>
  )
}

const parseOptionalInt = (raw: string, max: number): Result<number | null> => {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }
  const n = Number(trimmed)
  if (!Number.isInteger(n) || n < 1 || n > max)
    return {
      ok: false,
      error: `Enter a whole number from 1 to ${max.toLocaleString()}.`,
    }
  return { ok: true, value: n }
}

function ModelRoleForm({
  preset,
  role,
  current,
  providers,
  onDone,
}: {
  preset: ModelPreset
  role: LlmRole
  current: ModelConfig
  providers: LlmProvider[]
  onDone: () => void
}) {
  const label = LLM_ROLE_LABELS[role]
  const info = ROLE_INFO[role]
  const [provider, setProvider] = React.useState(current.provider)
  const [model, setModel] = React.useState(current.model)
  const [reasoning, setReasoning] = React.useState<ReasoningChoice>(
    toReasoningChoice(current)
  )
  const [maxTokens, setMaxTokens] = React.useState(
    current.max_tokens !== undefined ? String(current.max_tokens) : ""
  )
  const [contextTokens, setContextTokens] = React.useState(
    current.context_tokens !== undefined ? String(current.context_tokens) : ""
  )
  const [inputUsd, setInputUsd] = React.useState(
    current.usd_per_mtok ? String(current.usd_per_mtok.input) : ""
  )
  const [outputUsd, setOutputUsd] = React.useState(
    current.usd_per_mtok ? String(current.usd_per_mtok.output) : ""
  )
  const [inputPriceError, setInputPriceError] = React.useState<string | null>(
    null
  )
  const [outputPriceError, setOutputPriceError] = React.useState<string | null>(
    null
  )
  const [maxTokensError, setMaxTokensError] = React.useState<string | null>(
    null
  )
  const [contextError, setContextError] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [remote, setRemote] = React.useState<ProviderModelOption[] | null>(null)
  const [filter, setFilter] = React.useState("")
  const [loading, setLoading] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const loadAbort = React.useRef<AbortController | null>(null)
  const loadSeq = React.useRef(0)
  const priceHintId = React.useId()

  React.useEffect(() => () => loadAbort.current?.abort(), [])

  const selectedProvider = providers.find((p) => p.name === provider) ?? null
  const api: LlmApi =
    selectedProvider?.api ??
    defaultApiForProvider(provider) ??
    "openai_responses"
  const builtIn = knownModelPrice(model)
  const effectiveMax = maxTokens.trim()
    ? Number(maxTokens)
    : info.defaultMaxTokens
  const reasoningAlwaysOn = cannotDisableReasoning(model)
  const lowBudgetWithReasoning =
    info.preferNoReasoning &&
    !isLegacyNonReasoningOpenAi(model) &&
    (reasoningAlwaysOn || reasoning !== "off") &&
    Number.isFinite(effectiveMax) &&
    effectiveMax > 0 &&
    effectiveMax < 256
  const filtered = React.useMemo(() => {
    if (!remote) return []
    const q = filter.trim().toLowerCase()
    return q ? remote.filter((m) => m.id.toLowerCase().includes(q)) : remote
  }, [remote, filter])

  const loadModels = async () => {
    if (!selectedProvider) return
    loadAbort.current?.abort()
    const controller = new AbortController()
    loadAbort.current = controller
    const seq = ++loadSeq.current
    setLoading(true)
    setLoadError(null)
    const r = await listProviderModels(selectedProvider.name, controller.signal)
    if (loadSeq.current !== seq || controller.signal.aborted) return
    setLoading(false)
    if (!r.ok) return setLoadError(r.error)
    setRemote(r.value)
    setFilter("")
    if (r.value.length === 0)
      setLoadError(
        `“${selectedProvider.name}” returned an empty model list. You can still type a model ID manually.`
      )
  }

  const clearPriceErrors = () => {
    setInputPriceError(null)
    setOutputPriceError(null)
    setError(null)
  }

  const pickRemote = (id: string) => {
    setModel(id)
    clearPriceErrors()
    setContextError(null)
    const entry = remote?.find((m) => m.id === id)
    setContextTokens(entry?.contextTokens ? String(entry.contextTokens) : "")
    const known = knownModelPrice(id)
    if (
      entry?.usdPerMtok &&
      (!known ||
        entry.usdPerMtok.input !== known.input ||
        entry.usdPerMtok.output !== known.output)
    ) {
      setInputUsd(String(entry.usdPerMtok.input))
      setOutputUsd(String(entry.usdPerMtok.output))
    } else {
      setInputUsd("")
      setOutputUsd("")
    }
  }

  const pickSuggested = (id: string) => {
    setModel(id)
    clearPriceErrors()
    setContextError(null)
    setInputUsd("")
    setOutputUsd("")
    setContextTokens("")
  }

  const submit = () => {
    let valid = true
    const hasIn = inputUsd.trim() !== ""
    const hasOut = outputUsd.trim() !== ""
    let usdPerMtok: { input: number; output: number } | null = null
    clearPriceErrors()
    if (hasIn && !hasOut) {
      setOutputPriceError("Enter an output price too, or clear both prices.")
      valid = false
    } else if (!hasIn && hasOut) {
      setInputPriceError("Enter an input price too, or clear both prices.")
      valid = false
    } else if (!hasIn && !builtIn) {
      setInputPriceError("Enter an input price (0 for local or free models).")
      setOutputPriceError("Enter an output price (0 for local or free models).")
      valid = false
    } else if (hasIn) {
      const input = Number(inputUsd)
      const output = Number(outputUsd)
      const badIn = !Number.isFinite(input) || input < 0 || input > 10_000
      const badOut = !Number.isFinite(output) || output < 0 || output > 10_000
      if (badIn) setInputPriceError("Enter a number from 0 to 10,000.")
      if (badOut) setOutputPriceError("Enter a number from 0 to 10,000.")
      if (badIn || badOut) valid = false
      else usdPerMtok = { input, output }
    }
    const parsedMax = parseOptionalInt(maxTokens, 1_000_000)
    setMaxTokensError(parsedMax.ok ? null : parsedMax.error)
    const parsedCtx = parseOptionalInt(contextTokens, 10_000_000)
    setContextError(parsedCtx.ok ? null : parsedCtx.error)
    if (!valid || !parsedMax.ok || !parsedCtx.ok) return
    const r = updateModelRole(preset.id, role, {
      provider: provider.trim(),
      model: model.trim(),
      reasoning:
        reasoning === "off" ? false : reasoning === "default" ? null : true,
      effort: reasoning === "off" || reasoning === "default" ? null : reasoning,
      maxTokens: parsedMax.value,
      contextTokens: parsedCtx.value,
      usdPerMtok,
    })
    if (!r.ok) return setError(r.error)
    toast.success(`${label} model updated in “${preset.name}”`)
    onDone()
  }

  return (
    <FormShell
      title={`Configure ${label} · ${preset.name}`}
      description={`${info.description} Applies to workspaces using the “${preset.name}” preset.`}
      submitLabel="Save model"
      canSubmit={!!provider.trim() && !!model.trim()}
      error={error}
      onCancel={onDone}
      onSubmit={submit}
    >
      <FieldBlock
        label="Provider"
        htmlFor="mr-provider"
        hint={
          !selectedProvider
            ? `Add an API key for “${provider}” on the AI & models page, or pick another configured provider.`
            : undefined
        }
      >
        <Select
          value={provider}
          onValueChange={(v) => {
            loadAbort.current?.abort()
            loadSeq.current++
            setLoading(false)
            setProvider(v)
            setRemote(null)
            setLoadError(null)
            setFilter("")
            setError(null)
          }}
        >
          <SelectTrigger id="mr-provider" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {!selectedProvider && (
              <SelectItem value={provider}>
                {provider} (no API key yet)
              </SelectItem>
            )}
            {providers.map((p) => (
              <SelectItem key={p.name} value={p.name}>
                {p.name} ({p.api ? API_SHORT[p.api] : "LLM"})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FieldBlock>

      <div className="space-y-2">
        <FieldBlock
          label="Model ID"
          htmlFor="mr-model"
          hint="Type any model ID, pick a common one below, or load the list from the provider."
        >
          <Input
            id="mr-model"
            value={model}
            maxLength={200}
            onChange={(e) => {
              setModel(e.target.value)
              clearPriceErrors()
            }}
            placeholder={SUGGESTED_MODELS[api][0]}
            className="font-mono text-[0.8125rem]"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </FieldBlock>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!selectedProvider || loading}
            onClick={() => void loadModels()}
          >
            {loading ? <Spinner /> : <RefreshCwIcon />}
            {loading ? "Loading…" : "Load models"}
          </Button>
          {loadError && (
            <p
              role="alert"
              className="min-w-0 text-xs [overflow-wrap:anywhere] text-destructive"
            >
              {loadError}
            </p>
          )}
        </div>
      </div>

      {remote && remote.length > 0 ? (
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p
              role="status"
              className="min-w-0 text-xs font-medium [overflow-wrap:anywhere] text-muted-foreground"
            >
              Loaded {remote.length} {remote.length === 1 ? "model" : "models"}{" "}
              from {provider}
            </p>
            {remote.length > 15 && (
              <Input
                aria-label="Filter loaded models"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.preventDefault()
                }}
                placeholder="Filter models…"
                className="h-7 w-full font-mono text-xs sm:w-48"
              />
            )}
          </div>
          <Select
            value={filtered.some((m) => m.id === model) ? model : ""}
            onValueChange={pickRemote}
            disabled={!filtered.length}
          >
            <SelectTrigger
              aria-label="Choose a loaded model"
              className="w-full font-mono text-[0.8125rem]"
            >
              <SelectValue
                placeholder={
                  filtered.length
                    ? `Select a model (${filtered.length} shown)…`
                    : "No models match that filter"
                }
              />
            </SelectTrigger>
            <SelectContent>
              {filtered.map((m) => (
                <SelectItem
                  key={m.id}
                  value={m.id}
                  className="font-mono text-[0.8125rem]"
                >
                  {m.id}
                  {m.usdPerMtok
                    ? ` ($${m.usdPerMtok.input} / $${m.usdPerMtok.output})`
                    : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <FieldBlock label="Common models" htmlFor="mr-common">
          <Select
            value={SUGGESTED_MODELS[api].includes(model) ? model : ""}
            onValueChange={pickSuggested}
          >
            <SelectTrigger id="mr-common" className="w-full">
              <SelectValue placeholder="Choose a suggested model…" />
            </SelectTrigger>
            <SelectContent>
              {SUGGESTED_MODELS[api].map((id) => {
                const p = knownModelPrice(id)
                return (
                  <SelectItem key={id} value={id}>
                    {id}
                    {p ? ` ($${p.input} / $${p.output} per 1M)` : ""}
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
        </FieldBlock>
      )}

      <FieldBlock
        label="Reasoning"
        htmlFor="mr-reasoning"
        hint={
          info.preferNoReasoning
            ? "Use Off for fast checks. If the chosen model cannot turn reasoning off, raise Max output tokens below so its answer is not cut off."
            : "Models that don't support reasoning ignore this setting."
        }
      >
        <Select
          value={reasoning}
          onValueChange={(v) => setReasoning(v as ReasoningChoice)}
        >
          <SelectTrigger id="mr-reasoning" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="default">Default</SelectItem>
            <SelectItem value="off">Off (lowest supported)</SelectItem>
            {LLM_EFFORTS.map((value) => (
              <SelectItem key={value} value={value}>
                {EFFORT_LABEL[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FieldBlock>

      {lowBudgetWithReasoning && (
        <Callout tone="amber">
          {reasoningAlwaysOn
            ? `“${model.trim()}” cannot turn reasoning off, and ${effectiveMax} output tokens is likely to be used up by reasoning before it can answer. Raise Max output tokens (for example to 512) or pick a model that supports disabling reasoning.`
            : `With reasoning enabled, ${effectiveMax} output tokens is likely to be used up before the model can answer. Set Reasoning to Off or raise Max output tokens (for example to 512).`}
        </Callout>
      )}

      <div className="space-y-1.5">
        <div className="grid gap-4 sm:grid-cols-2">
          <FieldBlock
            label={
              builtIn ? "Input $/1M tokens (optional)" : "Input $/1M tokens"
            }
            htmlFor="mr-in-usd"
            error={inputPriceError}
          >
            <Input
              id="mr-in-usd"
              type="number"
              min={0}
              max={10000}
              step="any"
              value={inputUsd}
              placeholder={builtIn ? String(builtIn.input) : "e.g. 0"}
              aria-describedby={
                !inputPriceError && !outputPriceError ? priceHintId : undefined
              }
              onChange={(e) => {
                setInputUsd(e.target.value)
                clearPriceErrors()
              }}
            />
          </FieldBlock>
          <FieldBlock
            label={
              builtIn ? "Output $/1M tokens (optional)" : "Output $/1M tokens"
            }
            htmlFor="mr-out-usd"
            error={outputPriceError}
          >
            <Input
              id="mr-out-usd"
              type="number"
              min={0}
              max={10000}
              step="any"
              value={outputUsd}
              placeholder={builtIn ? String(builtIn.output) : "e.g. 0"}
              aria-describedby={
                !inputPriceError && !outputPriceError ? priceHintId : undefined
              }
              onChange={(e) => {
                setOutputUsd(e.target.value)
                clearPriceErrors()
              }}
            />
          </FieldBlock>
        </div>
        {!inputPriceError && !outputPriceError && (
          <p id={priceHintId} className="text-xs text-muted-foreground">
            {builtIn
              ? `Built-in price: $${builtIn.input} input / $${builtIn.output} output per 1M tokens. Leave both empty to use it.`
              : "No built-in price is known for this model. Enter input and output prices (use 0 for local or free models) so spending limits work."}
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FieldBlock
          label="Max output tokens (optional)"
          htmlFor="mr-max-tok"
          hint={`Leave empty for the default (${info.defaultMaxTokens}).`}
          error={maxTokensError}
        >
          <Input
            id="mr-max-tok"
            type="number"
            min={1}
            max={1000000}
            step={1}
            value={maxTokens}
            placeholder={String(info.defaultMaxTokens)}
            onChange={(e) => {
              setMaxTokens(e.target.value)
              setMaxTokensError(null)
            }}
          />
        </FieldBlock>
        <FieldBlock
          label="Context window (optional)"
          htmlFor="mr-ctx-tok"
          hint="Tokens; leave empty for 200,000."
          error={contextError}
        >
          <Input
            id="mr-ctx-tok"
            type="number"
            min={1}
            max={10000000}
            step={1}
            value={contextTokens}
            placeholder="200000"
            onChange={(e) => {
              setContextTokens(e.target.value)
              setContextError(null)
            }}
          />
        </FieldBlock>
      </div>
    </FormShell>
  )
}

function WorkspaceNames({ items }: { items: { id: ID; name: string }[] }) {
  const shown = items.slice(0, 8)
  return (
    <ul className="list-disc space-y-0.5 pl-5">
      {shown.map((w) => (
        <li key={w.id}>{w.name}</li>
      ))}
      {items.length > shown.length && (
        <li>and {plural(items.length - shown.length, "more workspace")}</li>
      )}
    </ul>
  )
}

function PresetItem({
  preset: p,
  isDefault,
  usedBy,
  providerNames,
  expanded,
  onToggle,
  onEditRole,
  onEdit,
  onDuplicate,
  onMakeDefault,
  onDelete,
}: {
  preset: ModelPreset
  isDefault: boolean
  usedBy: { id: ID; name: string }[]
  providerNames: ReadonlySet<string>
  expanded: boolean
  onToggle: () => void
  onEditRole: (role: LlmRole) => void
  onEdit: () => void
  onDuplicate: () => void
  onMakeDefault: () => void
  onDelete: () => void
}) {
  const problems = LLM_ROLES.filter(
    (role) => !!roleProblem(p.models[role], providerNames)
  ).length
  const usage =
    usedBy.length === 0
      ? "Not used by any workspace"
      : usedBy.length <= 3
        ? `Used by ${usedBy.map((w) => w.name).join(", ")}`
        : `Used by ${plural(usedBy.length, "workspace")}`
  return (
    <li id={`preset-${p.id}`}>
      <div className="flex items-start gap-2 px-2 py-2">
        <button
          type="button"
          id={`preset-${p.id}-toggle`}
          aria-expanded={expanded}
          aria-controls={`preset-${p.id}-roles`}
          onClick={onToggle}
          className="flex min-w-0 flex-1 items-start gap-2 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-90"
            )}
          />
          <span className="min-w-0 flex-1 space-y-0.5">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-medium">{p.name}</span>
              {isDefault && (
                <Pill tone="emerald" icon={<StarIcon />}>
                  Default
                </Pill>
              )}
              {p.sysAdminOnly && <Pill>Only System Admins can assign</Pill>}
              {problems > 0 && (
                <Pill tone="amber" icon={<TriangleAlertIcon />}>
                  {problems === 1
                    ? "1 role needs setup"
                    : `${problems} roles need setup`}
                </Pill>
              )}
            </span>
            {p.description && (
              <span className="block text-[0.8125rem] text-muted-foreground">
                {p.description}
              </span>
            )}
            <span className="block text-xs text-muted-foreground">
              Agent: {modelDisplayName(p.models.agent.model)} · {usage}
            </span>
          </span>
        </button>
        <RowMenu label={`Actions for preset ${p.name}`}>
          <DropdownMenuItem onSelect={onEdit}>
            <PencilIcon /> Edit details
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onDuplicate}>
            <CopyIcon /> Duplicate
          </DropdownMenuItem>
          {!isDefault && (
            <DropdownMenuItem onSelect={onMakeDefault}>
              <StarIcon /> Make default
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={isDefault}
            onSelect={onDelete}
            className="items-start"
          >
            <Trash2Icon className="mt-0.5" />
            <span>
              Delete
              {isDefault && (
                <span className="block text-xs text-muted-foreground">
                  Make another preset the default first
                </span>
              )}
            </span>
          </DropdownMenuItem>
        </RowMenu>
      </div>
      {expanded && (
        <ul
          id={`preset-${p.id}-roles`}
          aria-label={`Models in ${p.name}`}
          className="mx-4 mb-3 divide-y rounded-lg border bg-muted/20"
        >
          {LLM_ROLES.map((role) => {
            const m = p.models[role]
            const label = LLM_ROLE_LABELS[role]
            const configured = providerNames.has(m.provider)
            const hasPrice = !!m.usd_per_mtok || !!knownModelPrice(m.model)
            return (
              <li key={role} className="flex items-start gap-3 px-3 py-3">
                <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <CpuIcon className="size-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-medium">{label}</span>
                    {!configured && (
                      <Pill tone="amber" icon={<TriangleAlertIcon />}>
                        No API key
                      </Pill>
                    )}
                    {!hasPrice && (
                      <Pill tone="amber" icon={<TriangleAlertIcon />}>
                        Price required
                      </Pill>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {ROLE_INFO[role].description}
                  </p>
                  <p className="font-mono text-xs break-all text-foreground">
                    {m.provider} / {m.model}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatReasoning(m)} · {formatPrice(m)}
                    {m.max_tokens
                      ? ` · max ${m.max_tokens.toLocaleString()} out`
                      : ""}
                    {m.context_tokens
                      ? ` · ${m.context_tokens.toLocaleString()} ctx`
                      : ""}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`Edit ${label} model in ${p.name}`}
                  onClick={() => onEditRole(role)}
                >
                  Edit
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </li>
  )
}

export function AiModels() {
  const db = useDb()
  const [providerDlg, setProviderDlg] = React.useState<{
    open: boolean
    item: LlmProvider | null
    key: number
  }>({ open: false, item: null, key: 0 })
  const [roleDlg, setRoleDlg] = React.useState<{
    open: boolean
    presetId: ID | null
    role: LlmRole | null
  }>({ open: false, presetId: null, role: null })
  const [presetDlg, setPresetDlg] = React.useState<{
    open: boolean
    item: ModelPreset | null
    copyFrom: ID
    initialName: string
    key: number
  }>({ open: false, item: null, copyFrom: "", initialName: "", key: 0 })
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [expanded, setExpanded] = React.useState<ReadonlySet<ID>>(
    () => new Set([db.config.default_model_preset])
  )

  const llmProviders = db.llmProviders.filter((p) => p.kind === "llm")
  const providerNames = new Set(llmProviders.map((p) => p.name))
  const brave = db.llmProviders.find((p) => p.name === "search:brave") ?? null
  const presets = db.config.model_presets
  const defaultPreset = defaultModelPreset(db)
  const rolePreset = presets.find((p) => p.id === roleDlg.presetId) ?? null
  const presetUsers = (p: ModelPreset) =>
    db.workspaces.filter((w) => workspaceModelPreset(db, w).id === p.id)

  const copyName = (base: string) => {
    const taken = new Set(presets.map((x) => x.name.toLowerCase()))
    for (let i = 1; ; i++) {
      const candidate = i === 1 ? `${base} (copy)` : `${base} (copy ${i})`
      if (!taken.has(candidate.toLowerCase())) return candidate.slice(0, 48)
    }
  }

  const toggleExpanded = (id: ID, open?: boolean) =>
    setExpanded((cur) => {
      const next = new Set(cur)
      if (open ?? !next.has(id)) next.add(id)
      else next.delete(id)
      return next
    })

  const revealPreset = (id: ID) => {
    toggleExpanded(id, true)
    requestAnimationFrame(() => {
      const el = document.getElementById(`preset-${id}-toggle`)
      el?.scrollIntoView({ behavior: "smooth", block: "center" })
      el?.focus({ preventScroll: true })
    })
  }
  const missing = presets
    .map((p) => ({
      preset: p,
      problems: LLM_ROLES.flatMap((role) => {
        const why = roleProblem(p.models[role], providerNames)
        return why ? [`${LLM_ROLE_LABELS[role]} (${why})`] : []
      }),
    }))
    .filter((x) => x.problems.length > 0)

  const openPreset = (
    item: ModelPreset | null,
    copyFrom: ID = defaultPreset.id,
    initialName = ""
  ) =>
    setPresetDlg((s) => ({
      open: true,
      item,
      copyFrom,
      initialName,
      key: s.key + 1,
    }))

  const removePreset = async (p: ModelPreset) => {
    const pinned = presetWorkspaces(db, p.id)
    if (
      await confirm({
        title: `Delete preset “${p.name}”?`,
        description: pinned.length ? (
          <>
            <p>
              These workspaces use it and will switch to the default preset “
              {defaultPreset.name}” for new requests, including in sessions
              already running:
            </p>
            <WorkspaceNames items={pinned} />
            <p>This can't be undone.</p>
          </>
        ) : (
          "No workspace uses it. This can't be undone."
        ),
        confirmText: "Delete preset",
        destructive: true,
      })
    ) {
      toastResult(deleteModelPreset(p.id), `Preset “${p.name}” deleted`)
    }
  }

  const makeDefault = async (p: ModelPreset) => {
    const following = db.workspaces.filter((w) => !w.modelPresetId)
    if (
      !(await confirm({
        title: `Make “${p.name}” the default preset?`,
        description: following.length ? (
          <>
            <p>
              These workspaces use the default and will switch from “
              {defaultPreset.name}” to “{p.name}” for new requests, including in
              sessions already running:
            </p>
            <WorkspaceNames items={following} />
            <p>New workspaces will also use “{p.name}”.</p>
          </>
        ) : (
          `No workspace uses the default right now, so nothing changes immediately. New workspaces will use “${p.name}”.`
        ),
        confirmText: "Make default",
      }))
    )
      return
    toastResult(
      setDefaultModelPreset(p.id),
      `“${p.name}” is now the default preset`
    )
  }

  const openProvider = (item: LlmProvider | null) =>
    setProviderDlg((s) => ({ open: true, item, key: s.key + 1 }))

  const removeProvider = async (p: LlmProvider) => {
    const uses = providerBlockers(db, p.name)
    if (uses.length) {
      await confirm({
        title: `“${p.name}” can't be deleted yet`,
        description: (
          <>
            <p>These model roles still use it:</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {uses.map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
            <p>Switch them to another provider first, then delete it.</p>
          </>
        ),
        confirmText: "OK",
        cancelText: "Close",
      })
      return
    }
    if (
      await confirm({
        title: `Delete provider “${p.name}”?`,
        description: "Its stored API key is destroyed and cannot be recovered.",
        confirmText: "Delete provider",
        destructive: true,
      })
    )
      toastResult(deleteProvider(p.name), `Provider “${p.name}” deleted`)
  }

  const removeSearch = async () => {
    if (
      await confirm({
        title: "Remove Brave Search API key?",
        description: "Web search will stop working until a new key is added.",
        confirmText: "Remove key",
        destructive: true,
      })
    )
      toastResult(
        deleteProvider("search:brave"),
        "Brave Search API key removed"
      )
  }

  return (
    <>
      <PageHeader
        title="AI & models"
        description="Add API keys for AI providers, and save sets of models (presets) that workspaces can choose from."
        actions={
          <Button onClick={() => openProvider(null)}>
            <PlusIcon /> Add provider
          </Button>
        }
      />

      {missing.length > 0 && (
        <div className="mb-6">
          <Callout tone="amber" title="Some models need setup">
            <p>
              A role needs an API key for its provider and a price for its
              model. Add the provider key below, or edit the role to pick a
              configured provider or enter a price.
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {missing.map(({ preset: p, problems }) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="font-medium underline underline-offset-2"
                    onClick={() => revealPreset(p.id)}
                  >
                    {p.name}
                  </button>
                  : {problems.join(", ")}
                </li>
              ))}
            </ul>
          </Callout>
        </div>
      )}

      <Section
        title="Model providers"
        description="API keys and endpoints for Anthropic, OpenAI Responses, or OpenAI Chat Completions compatible services."
      >
        {llmProviders.length === 0 ? (
          <EmptyState
            icon={<KeyRoundIcon />}
            title="No model providers configured"
            description="Add an Anthropic, OpenAI, OpenRouter, or self-hosted endpoint API key so agents can run."
          />
        ) : (
          <ul className="divide-y rounded-xl border bg-card">
            {llmProviders.map((p) => {
              return (
                <li key={p.name} className="flex items-start gap-3 px-4 py-3">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <KeyRoundIcon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm font-medium break-all">
                        {p.name}
                      </span>
                      {p.api && <Pill>{API_SHORT[p.api]}</Pill>}
                    </div>
                    <p
                      className="text-xs text-muted-foreground"
                      title={fullTime(p.updated)}
                    >
                      {providerUsageText(presets, p.name)} · updated{" "}
                      {relTime(p.updated)}
                    </p>
                    {p.baseUrl && (
                      <p className="text-xs text-muted-foreground">
                        Base URL{" "}
                        <span className="font-mono break-all">{p.baseUrl}</span>
                      </p>
                    )}
                  </div>
                  <RowMenu label={`Actions for ${p.name}`}>
                    <DropdownMenuItem onSelect={() => openProvider(p)}>
                      <PencilIcon /> Edit
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => void removeProvider(p)}
                    >
                      <Trash2Icon /> Delete
                    </DropdownMenuItem>
                  </RowMenu>
                </li>
              )
            })}
          </ul>
        )}
      </Section>

      <Section
        title="Model presets"
        description="A preset is a named set of models, one for each role. Workspaces use the default preset unless someone picks another one in the workspace's AI models settings. Changes apply to new requests immediately."
        actions={
          <Button variant="outline" size="sm" onClick={() => openPreset(null)}>
            <PlusIcon /> New preset
          </Button>
        }
      >
        <ul className="divide-y rounded-xl border bg-card">
          {presets.map((p) => (
            <PresetItem
              key={p.id}
              preset={p}
              isDefault={p.id === defaultPreset.id}
              usedBy={presetUsers(p)}
              providerNames={providerNames}
              expanded={expanded.has(p.id)}
              onToggle={() => toggleExpanded(p.id)}
              onEditRole={(role) =>
                setRoleDlg({ open: true, presetId: p.id, role })
              }
              onEdit={() => openPreset(p)}
              onDuplicate={() => openPreset(null, p.id, copyName(p.name))}
              onMakeDefault={() => void makeDefault(p)}
              onDelete={() => void removePreset(p)}
            />
          ))}
        </ul>
      </Section>

      <Section
        title="Web search"
        description="Optional Brave Search API key for web search in agent sessions."
      >
        <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <SearchIcon className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-medium">Brave Search</span>
              <Pill tone={brave ? "emerald" : "neutral"}>
                {brave ? "Configured" : "Not configured"}
              </Pill>
            </div>
            <p
              className="text-xs text-muted-foreground"
              title={brave ? fullTime(brave.updated) : undefined}
            >
              {brave
                ? `API key stored · updated ${relTime(brave.updated)}`
                : "Add a Brave Search API key to enable web search."}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSearchOpen(true)}
            >
              {brave ? "Update key" : "Set API key"}
            </Button>
            {brave && (
              <Button
                variant="ghost"
                size="sm"
                aria-label="Remove Brave Search API key"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => void removeSearch()}
              >
                Remove
              </Button>
            )}
          </div>
        </div>
      </Section>

      <Dialog
        open={providerDlg.open}
        onOpenChange={(open) => setProviderDlg((s) => ({ ...s, open }))}
      >
        <DialogContent className={DLG}>
          <ProviderForm
            key={providerDlg.key}
            item={providerDlg.item}
            existingNames={providerNames}
            onDone={() => setProviderDlg((s) => ({ ...s, open: false }))}
          />
        </DialogContent>
      </Dialog>
      <Dialog
        open={roleDlg.open}
        onOpenChange={(open) => setRoleDlg((s) => ({ ...s, open }))}
      >
        <DialogContent className={DLG}>
          {roleDlg.role && rolePreset && (
            <ModelRoleForm
              key={`${rolePreset.id}:${roleDlg.role}`}
              preset={rolePreset}
              role={roleDlg.role}
              current={rolePreset.models[roleDlg.role]}
              providers={llmProviders}
              onDone={() => setRoleDlg((s) => ({ ...s, open: false }))}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={presetDlg.open}
        onOpenChange={(open) => setPresetDlg((s) => ({ ...s, open }))}
      >
        <DialogContent className="flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-md">
          <PresetForm
            key={presetDlg.key}
            item={presetDlg.item}
            presets={presets}
            copyFrom={presetDlg.copyFrom}
            initialName={presetDlg.initialName}
            isDefault={presetDlg.item?.id === defaultPreset.id}
            onDone={(createdId) => {
              setPresetDlg((s) => ({ ...s, open: false }))
              if (createdId) revealPreset(createdId)
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={searchOpen} onOpenChange={setSearchOpen}>
        <DialogContent className="flex max-h-[92svh] flex-col gap-0 p-0 sm:max-w-md">
          {searchOpen && (
            <SearchKeyForm
              configured={!!brave}
              onDone={() => setSearchOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
