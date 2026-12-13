/**
 * Checks what the Compliance screens send (docs/work-assignment.md, "Compliance calendar").
 */

import { parseRule, type ComplianceRule } from "./schedule";

const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface TypeInput {
  name?: string;
  team?: string | null;
  rule?: ComplianceRule;
  target_days_before?: number;
  priority?: (typeof PRIORITIES)[number];
  notes?: string | null;
  active?: boolean;
}

export function isDate(v: unknown): v is string {
  return typeof v === "string" && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

/** A filing type from a request body; `full` = adding a new one (name and rule needed). */
export function parseTypeInput(b: Record<string, unknown>, full: boolean): TypeInput | { error: string } {
  const out: TypeInput = {};
  if (full || "name" in b) {
    const name = typeof b.name === "string" ? b.name.trim() : "";
    if (!name || name.length > 120) return { error: "Give the filing a name (up to 120 letters)" };
    out.name = name;
  }
  if ("team" in b) {
    const team = typeof b.team === "string" ? b.team.trim() : "";
    if (team.length > 60) return { error: "Team name is too long" };
    out.team = team || null;
  }
  if (full || "rule" in b) {
    const rule = parseRule(b.rule);
    if ("error" in rule) return rule;
    out.rule = rule;
  }
  if ("target_days_before" in b) {
    const n = b.target_days_before;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 60) return { error: "Days before must be 0 to 60" };
    out.target_days_before = n;
  }
  if ("priority" in b) {
    if (!PRIORITIES.includes(b.priority as (typeof PRIORITIES)[number])) return { error: "Unknown priority" };
    out.priority = b.priority as TypeInput["priority"];
  }
  if ("notes" in b) {
    const notes = typeof b.notes === "string" ? b.notes.trim() : "";
    if (notes.length > 500) return { error: "Notes are too long" };
    out.notes = notes || null;
  }
  if ("active" in b) {
    if (typeof b.active !== "boolean") return { error: "Bad on/off value" };
    out.active = b.active;
  }
  return out;
}
