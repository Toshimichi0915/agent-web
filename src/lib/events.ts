import { EVENT_TYPES, type EventType } from "./types"
import { EVENT_LABELS as EVENT_LABEL } from "./wording"

export { EVENT_LABEL, EVENT_TYPES }

export const ALL_EVENTS: string[] = ["*"]
export const ACTIONABLE_EVENTS: string[] = EVENT_TYPES.filter((e) => e !== "turn_completed")

export function eventPreset(events: readonly string[], visible: readonly EventType[] = EVENT_TYPES): "actionable" | "all" | "custom" {
  if (events.includes("*")) return "all"
  const shown = events.filter((e) => visible.includes(e as EventType))
  const actionable = visible.filter((e) => e !== "turn_completed")
  return shown.length === actionable.length && actionable.every((e) => shown.includes(e)) ? "actionable" : "custom"
}

export function summarizeEvents(events: string[], visible: readonly EventType[] = EVENT_TYPES): string {
  const preset = eventPreset(events, visible)
  if (preset !== "custom") return preset === "all" ? "All events" : "Actionable events"
  const shown = events.filter((e) => visible.includes(e as EventType))
  return shown.length <= 2 ? shown.map((e) => EVENT_LABEL[e as EventType] ?? e).join(", ") || "No events" : `${shown.length} events`
}
