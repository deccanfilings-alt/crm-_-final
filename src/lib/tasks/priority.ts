/**
 * Tasks and recurring rules name the middle priority differently:
 * action_items accept low | normal | high | urgent (migration 060),
 * task_recurrences accept low | medium | high | urgent (migration 062).
 * Translate at the boundary so neither table refuses the row.
 */
const SHARED = ["low", "high", "urgent"];

/** For a task_recurrences row. Unknown or empty → "medium". */
export function toRulePriority(p: unknown): string {
  return typeof p === "string" && SHARED.includes(p) ? p : "medium";
}

/** For an action_items row. Unknown or empty → "normal". */
export function toTaskPriority(p: unknown): string {
  return typeof p === "string" && SHARED.includes(p) ? p : "normal";
}
