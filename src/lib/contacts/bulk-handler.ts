/**
 * Bulk "Set Handled by" (docs/work-assignment.md, "Bulk Handled by").
 * Pure functions: which clients match the filters, who is suggested from
 * their history, and what a bulk action would change. The API route loads
 * the rows; migration 093 applies the change as one undoable batch.
 */
import { isContactSource, type ContactSource } from "./handled-by";

export type HandledFilter = "empty" | "set" | "any";

export interface BulkFilters {
  /** A source, "none" = not recorded, undefined = any. */
  source?: ContactSource | "none";
  tagId?: string;
  /** Chatted or bought within this many months; undefined = any time. */
  activeWithinMonths?: number;
  /** Nothing in this many months (or never); undefined = no limit. */
  inactiveForMonths?: number;
  handled: HandledFilter;
}

export type BulkMode = "set" | "suggested";

export interface ClientRow {
  id: string;
  name: string | null;
  handled_by: string | null;
  source: string | null;
}

/** One dated bit of history for a client. */
export interface HistoryEvent {
  contactId: string;
  at: string;
  kind: "job" | "chat" | "invoice";
  /** Who did it (job assignee, chat agent); null when nobody is named. */
  userId: string | null;
}

export interface ClientHistory {
  lastActivity: number | null;
  suggested: { userId: string; kind: "job" | "chat"; at: string } | null;
}

export const ACTIVITY_MONTHS = [3, 6, 12, 24] as const;
export const MAX_BULK = 10_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Reads filters from a request body; null = not valid. */
export function parseFilters(raw: unknown): BulkFilters | null {
  if (!raw || typeof raw !== "object") return { handled: "empty" };
  const o = raw as Record<string, unknown>;
  const f: BulkFilters = { handled: "empty" };
  if (o.handled !== undefined) {
    if (o.handled !== "empty" && o.handled !== "set" && o.handled !== "any") return null;
    f.handled = o.handled;
  }
  if (o.source !== undefined && o.source !== null && o.source !== "") {
    if (o.source !== "none" && !isContactSource(o.source)) return null;
    f.source = o.source as BulkFilters["source"];
  }
  if (o.tag_id !== undefined && o.tag_id !== null && o.tag_id !== "") {
    if (typeof o.tag_id !== "string" || !UUID_RE.test(o.tag_id)) return null;
    f.tagId = o.tag_id;
  }
  for (const [key, prop] of [["active_within_months", "activeWithinMonths"], ["inactive_for_months", "inactiveForMonths"]] as const) {
    const v = o[key];
    if (v === undefined || v === null || v === "") continue;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 120) return null;
    f[prop] = v;
  }
  if (f.activeWithinMonths && f.inactiveForMonths) return null;
  return f;
}

function monthsAgo(now: number, months: number): number {
  const d = new Date(now);
  d.setMonth(d.getMonth() - months);
  return d.getTime();
}

/**
 * Last activity and the suggested handler for each client: the person on
 * their most recent job or chat (whichever is later), if they're still in
 * the team. Invoices count as activity ("bought") but name nobody.
 */
export function summarizeHistory(events: readonly HistoryEvent[], members: ReadonlySet<string>): Map<string, ClientHistory> {
  const out = new Map<string, ClientHistory>();
  for (const e of events) {
    const t = Date.parse(e.at);
    if (!Number.isFinite(t)) continue;
    let h = out.get(e.contactId);
    if (!h) out.set(e.contactId, (h = { lastActivity: null, suggested: null }));
    if (h.lastActivity === null || t > h.lastActivity) h.lastActivity = t;
    if (e.kind !== "invoice" && e.userId && members.has(e.userId)) {
      if (!h.suggested || t > Date.parse(h.suggested.at)) h.suggested = { userId: e.userId, kind: e.kind, at: e.at };
    }
  }
  return out;
}

/** Filters that don't need history (source, handled); tag is applied by the loader. */
export function matchesBasic(c: ClientRow, f: BulkFilters): boolean {
  if (f.handled === "empty" && c.handled_by) return false;
  if (f.handled === "set" && !c.handled_by) return false;
  if (f.source === "none" && c.source) return false;
  if (f.source && f.source !== "none" && c.source !== f.source) return false;
  return true;
}

export function matchesActivity(lastActivity: number | null | undefined, f: BulkFilters, now: number): boolean {
  if (f.activeWithinMonths) return lastActivity != null && lastActivity >= monthsAgo(now, f.activeWithinMonths);
  if (f.inactiveForMonths) return lastActivity == null || lastActivity < monthsAgo(now, f.inactiveForMonths);
  return true;
}

export interface PlannedChange {
  contact_id: string;
  name: string | null;
  from: string | null;
  to: string;
  /** For suggestions: where the suggestion came from. */
  why?: "job" | "chat";
}

export interface BulkPlan {
  matching: number;
  changes: PlannedChange[];
  skipped: { has_handler: number; already: number; no_history: number };
}

/**
 * What a bulk action would do to the matching clients. Never overwrites a
 * client who already has a handler unless `replaceExisting`.
 */
export function planBulk(
  clients: readonly ClientRow[],
  opts: { mode: BulkMode; handlerId?: string; replaceExisting: boolean; history: ReadonlyMap<string, ClientHistory> },
): BulkPlan {
  const plan: BulkPlan = { matching: clients.length, changes: [], skipped: { has_handler: 0, already: 0, no_history: 0 } };
  for (const c of clients) {
    let to: string | undefined;
    let why: PlannedChange["why"];
    if (opts.mode === "set") to = opts.handlerId;
    else {
      const s = opts.history.get(c.id)?.suggested;
      if (s) {
        to = s.userId;
        why = s.kind;
      }
    }
    if (!to) {
      plan.skipped.no_history++;
      continue;
    }
    if (c.handled_by === to) {
      plan.skipped.already++;
      continue;
    }
    if (c.handled_by && !opts.replaceExisting) {
      plan.skipped.has_handler++;
      continue;
    }
    plan.changes.push({ contact_id: c.id, name: c.name, from: c.handled_by, to, ...(why ? { why } : {}) });
  }
  return plan;
}

/** "Renuka: 120, Ravi: 80", biggest first. */
export function countByPerson(changes: readonly PlannedChange[]): Array<{ user_id: string; count: number }> {
  const m = new Map<string, number>();
  for (const c of changes) m.set(c.to, (m.get(c.to) ?? 0) + 1);
  return [...m.entries()].map(([user_id, count]) => ({ user_id, count })).sort((a, b) => b.count - a.count);
}
