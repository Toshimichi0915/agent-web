import { EVENT_TYPES, type EventType } from "./types"
import { EVENT_LABELS as EVENT_LABEL } from "./wording"

export { EVENT_LABEL, EVENT_TYPES }

export const ALL_EVENTS: string[] = ["*"]
export const ACTIONABLE_EVENTS: string[] = EVENT_TYPES.filter((e) => e !== "turn_completed")

export function eventPreset(events: readonly string[]): "actionable" | "all" | "custom" {
  if (events.includes("*")) return "all"
  return events.length === ACTIONABLE_EVENTS.length && ACTIONABLE_EVENTS.every((e) => events.includes(e)) ? "actionable" : "custom"
}

export function summarizeEvents(events: string[]): string {
  const preset = eventPreset(events)
  if (preset !== "custom") return preset === "all" ? "All events" : "Actionable events"
  return events.length <= 2 ? events.map((e) => EVENT_LABEL[e as EventType] ?? e).join(", ") : `${events.length} events`
}
