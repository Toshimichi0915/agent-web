import { LLM_ROLES, modelSetupProblem, usesAgentModel, type LlmRole, type ModelSetupProblem } from "./llm"
import type { Db, ID, ModelConfig, ModelPreset, Workspace } from "./types"

export const defaultPreset = (db: Db): ModelPreset => db.config.model_presets.find((p) => p.id === db.config.default_model_preset) ?? db.config.model_presets[0]

export const workspacePreset = (db: Db, w: Pick<Workspace, "modelPresetId">): ModelPreset =>
  (w.modelPresetId && db.config.model_presets.find((p) => p.id === w.modelPresetId)) || defaultPreset(db)

export const workspacesUsing = (db: Db, presetId: ID) => db.workspaces.filter((w) => workspacePreset(db, w).id === presetId)

export function providerSets(db: Db) {
  const llm = db.llmProviders.filter((p) => p.kind === "llm")
  return {
    ready: new Set(llm.filter((p) => p.api !== null).map((p) => p.name)) as ReadonlySet<string>,
    missingApi: new Set(llm.filter((p) => p.api === null).map((p) => p.name)) as ReadonlySet<string>,
  }
}

export function roleSetupProblem(db: Db, m: ModelConfig | null | undefined): ModelSetupProblem | null {
  const { ready, missingApi } = providerSets(db)
  return modelSetupProblem(m ? { provider: m.provider, hasPrice: !!m.usd_per_mtok } : null, ready, missingApi)
}

export const presetProblemRoles = (db: Db, p: ModelPreset): LlmRole[] =>
  LLM_ROLES.filter((role) => !usesAgentModel(role, p.models[role]) && roleSetupProblem(db, p.models[role]) !== null)

export const presetNeedsSetup = (db: Db, p: ModelPreset) => presetProblemRoles(db, p).length > 0
