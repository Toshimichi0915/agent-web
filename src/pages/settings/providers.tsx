import * as React from "react"
import { toast } from "sonner"
import {
  CpuIcon,
  KeyRoundIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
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
  createProvider,
  deleteProvider,
  listProviderModels,
  providerBlockers,
  saveProvider,
  updateModelRole,
  type Result,
} from "@/lib/actions"
import { fullTime, relTime } from "@/lib/format"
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
  LLM_ROLE_LABELS,
  LLM_ROLES,
  parseBaseUrl,
  SUGGESTED_MODELS,
} from "@/lib/llm"
import { confirm, useDb } from "@/lib/store"
import type {
  LlmApi,
  LlmEffort,
  LlmProvider,
  LlmRole,
  ModelConfig,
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
    description: "Plans work, answers questions and runs tools in sessions.",
    defaultMaxTokens: 16000,
  },
  classifier_stage1: {
    description:
      "Quickly decides whether a tool call needs a full safety review.",
    defaultMaxTokens: 8,
    preferNoReasoning: true,
  },
  classifier_stage2: {
    description: "Reviews flagged tool calls, plans and scheduled tasks.",
    defaultMaxTokens: 16000,
  },
  pi_detector: {
    description:
      "Scans untrusted files, web pages and messages for hidden instructions.",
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
  role,
  current,
  providers,
  onDone,
}: {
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
    const r = updateModelRole(role, {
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
    toast.success(`${label} model updated`)
    onDone()
  }

  return (
    <FormShell
      title={`Configure ${label}`}
      description={info.description}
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

export function AiModels() {
  const db = useDb()
  const [providerDlg, setProviderDlg] = React.useState<{
    open: boolean
    item: LlmProvider | null
    key: number
  }>({ open: false, item: null, key: 0 })
  const [roleDlg, setRoleDlg] = React.useState<{
    open: boolean
    role: LlmRole | null
  }>({ open: false, role: null })
  const [searchOpen, setSearchOpen] = React.useState(false)

  const llmProviders = db.llmProviders.filter((p) => p.kind === "llm")
  const providerNames = new Set(llmProviders.map((p) => p.name))
  const brave = db.llmProviders.find((p) => p.name === "search:brave") ?? null
  const missingRoles = LLM_ROLES.filter(
    (role) => !providerNames.has(db.config.models[role].provider)
  )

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
        description="Configure LLM provider API keys, custom endpoints, and which model each part of hortus uses."
        actions={
          <Button onClick={() => openProvider(null)}>
            <PlusIcon /> Add provider
          </Button>
        }
      />

      {missingRoles.length > 0 && (
        <div className="mb-6">
          <Callout tone="amber" title="Model provider API key missing">
            {missingRoles.map((role) => LLM_ROLE_LABELS[role]).join(", ")}{" "}
            {missingRoles.length === 1 ? "points" : "point"} at a provider with
            no API key configured yet. Add a provider key below or switch those
            roles to a configured provider.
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
              const uses = providerBlockers(db, p.name)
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
                      {uses.length
                        ? `Used by ${uses.join(", ")}`
                        : "Not assigned to any role"}{" "}
                      · updated {relTime(p.updated)}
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
        title="Models"
        description="Choose which provider and model each role uses. Changes are saved to hortusd.json and apply to new requests immediately."
      >
        <ul className="divide-y rounded-xl border bg-card">
          {LLM_ROLES.map((role) => {
            const m = db.config.models[role]
            const label = LLM_ROLE_LABELS[role]
            const configured = providerNames.has(m.provider)
            const hasPrice = !!m.usd_per_mtok || !!knownModelPrice(m.model)
            return (
              <li key={role} className="flex items-start gap-3 px-4 py-3">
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
                  aria-label={`Edit ${label} model`}
                  onClick={() => setRoleDlg({ open: true, role })}
                >
                  Edit
                </Button>
              </li>
            )
          })}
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
          {roleDlg.role && (
            <ModelRoleForm
              key={roleDlg.role}
              role={roleDlg.role}
              current={db.config.models[roleDlg.role]}
              providers={llmProviders}
              onDone={() => setRoleDlg((s) => ({ ...s, open: false }))}
            />
          )}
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
