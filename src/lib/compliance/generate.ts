/**
 * Compliance calendar: make the tasks (docs/work-assignment.md, "Compliance calendar").
 *
 * For every client filing, one task per period whose legal due date falls
 * in the next LOOKAHEAD_DAYS days (and on or after the filing's start day):
 * "GSTR-3B (monthly) · Nov 2026", target date = N days before the legal date,
 * legal_due_date kept on the task. A government extension (override)
 * replaces that period's legal date. Running it again makes nothing new:
 * the database keeps one task per client, filing, period and GSTIN (109).
 *
 * Who gets it: the person on the client's filing, else the client's
 * Handled by person, else whoever added the filing. Only current members
 * of the account; if none, it's reported as "nobody to give it to".
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { logTaskEvents } from "@/lib/tasks/events";
import { earliestStart } from "./conflicts";
import { gstinReady, registrationLabel } from "./gstin";
import { addDays, formatDue, occurrencesBetween, parseRule, targetDate, taskTitle, type ComplianceRule } from "./schedule";

/** Tasks appear this many days before their legal due date (about a month ahead). */
export const LOOKAHEAD_DAYS = 40;

export interface PlanType {
  id: string;
  account_id: string;
  name: string;
  rule: ComplianceRule;
  target_days_before: number;
  priority: string;
  notes?: string | null;
}

export interface PlanLink {
  contact_id: string;
  account_id: string;
  compliance_type_id: string;
  assignee_id: string | null;
  starts_on: string;
  created_by: string | null;
  /** Migration 109: which GSTIN ('' = the main one) and its business name. */
  gstin?: string;
  business_name?: string | null;
}

export interface TaskRow {
  account_id: string;
  title: string;
  description: string;
  assignee_id: string;
  agent_id: string;
  contact_id: string;
  priority: string;
  status: "todo";
  target_date: string;
  legal_due_date: string;
  compliance_type_id: string;
  compliance_period: string;
  /** Only sent once migration 109 is in. */
  compliance_gstin?: string;
  source: "compliance";
}

export interface PlanInput {
  types: PlanType[];
  links: PlanLink[];
  /** contact id -> Handled by user id */
  handledBy: Map<string, string | null>;
  /** user ids that are members, per account */
  members: Map<string, Set<string>>;
  /** `${typeId}|${periodKey}` -> extended legal date */
  overrides: Map<string, string>;
  /** `${contactId}|${typeId}|${periodKey}|${gstin}` of tasks that already exist */
  existing: Set<string>;
  today: string;
  lookaheadDays?: number;
}

export interface PlanResult {
  rows: TaskRow[];
  /** Filings with a task due but nobody to give it to. */
  unassigned: { account_id: string; contact_id: string; compliance_type_id: string; period: string; gstin?: string }[];
  /** Tasks already there (not made again). */
  already: number;
}

/** Pure: which tasks to make. */
export function planComplianceTasks(input: PlanInput): PlanResult {
  const to = addDays(input.today, input.lookaheadDays ?? LOOKAHEAD_DAYS);
  const types = new Map(input.types.map((t) => [t.id, t]));
  const out: PlanResult = { rows: [], unassigned: [], already: 0 };

  for (const link of input.links) {
    const type = types.get(link.compliance_type_id);
    if (!type || type.account_id !== link.account_id) continue;
    // From the filing's start day, so periods already due when it was added
    // still get a task (catch-up), but never more than a year back.
    const floor = earliestStart(input.today);
    const from = link.starts_on < floor ? floor : link.starts_on;
    if (from > to) continue;
    // Look a year further back so an extended period still counts.
    const gstin = link.gstin ?? "";
    const reg = registrationLabel(gstin, link.business_name);
    for (const occ of occurrencesBetween(type.rule, addDays(from, -400), to)) {
      const legal = input.overrides.get(`${type.id}|${occ.key}`) ?? occ.due;
      if (legal < from || legal > to) continue;
      const taskKey = `${link.contact_id}|${type.id}|${occ.key}|${gstin}`;
      if (input.existing.has(taskKey)) {
        out.already++;
        continue;
      }
      const members = input.members.get(link.account_id) ?? new Set<string>();
      const ok = (id: string | null | undefined): id is string => !!id && members.has(id);
      const handler = input.handledBy.get(link.contact_id);
      const person = ok(link.assignee_id) ? link.assignee_id : ok(handler) ? handler : ok(link.created_by) ? link.created_by : null;
      if (!person) {
        out.unassigned.push({ account_id: link.account_id, contact_id: link.contact_id, compliance_type_id: type.id, period: occ.label, ...(gstin ? { gstin } : {}) });
        continue;
      }
      const extended = legal !== occ.due;
      const late = legal < input.today;
      out.rows.push({
        account_id: link.account_id,
        title: reg ? `${taskTitle(type.name, occ)} · ${reg}`.slice(0, 200) : taskTitle(type.name, occ),
        description: [
          gstin ? `GSTIN: ${gstin}${reg !== gstin ? ` (${reg})` : ""}.` : "",
          `Legal due date: ${formatDue(legal)}${extended ? " (extended)" : ""}.`,
          late ? "Catch-up: the legal date had already passed when this task was made." : "",
          `Period: ${occ.label}.`,
          type.notes?.trim() || "",
        ]
          .filter(Boolean)
          .join(" "),
        assignee_id: person,
        // The person who set up the filing counts as the task's creator, so
        // they can approve or change it; else the assignee.
        agent_id: ok(link.created_by) ? link.created_by : person,
        contact_id: link.contact_id,
        priority: type.priority,
        status: "todo",
        target_date: targetDate(legal, type.target_days_before, input.today),
        legal_due_date: legal,
        compliance_type_id: type.id,
        compliance_period: occ.key,
        ...(gstin ? { compliance_gstin: gstin } : {}),
        source: "compliance",
      });
      input.existing.add(taskKey);
    }
  }
  return out;
}

// ── database ─────────────────────────────────────────────────────────────

/** Missing table/column: migration 106 isn't applied yet. */
export function isMissingSchema(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return err.code === "42P01" || err.code === "42703" || err.code === "PGRST205" || err.code === "PGRST204" || /does not exist|schema cache/i.test(err.message ?? "");
}

type Db = SupabaseClient;

// Rows are typed by the caller: some column lists are built at run time (migration 109).
async function fetchAll<T>(make: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { code?: string; message?: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make(from, from + 999);
    if (error) throw error;
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

const chunks = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

export interface RunResult {
  ready: boolean;
  created: number;
  already: number;
  unassigned: PlanResult["unassigned"];
}

/**
 * Makes the due tasks. `accountId` limits it to one account (the "Create
 * now" button), `contactId` to one client (right after adding filings).
 * Uses the service-role client: callers check who is asking.
 */
export async function runComplianceTasks(db: Db, opts: { today: string; accountId?: string; contactId?: string; lookaheadDays?: number }): Promise<RunResult> {
  const empty: RunResult = { ready: true, created: 0, already: 0, unassigned: [] };
  try {
    let typesQ = db.from("compliance_types").select("id, account_id, name, rule, target_days_before, priority, notes").eq("active", true);
    if (opts.accountId) typesQ = typesQ.eq("account_id", opts.accountId);
    const { data: rawTypes, error: typesErr } = await typesQ;
    if (typesErr) throw typesErr;
    const types: PlanType[] = [];
    for (const t of rawTypes ?? []) {
      const rule = parseRule(t.rule);
      if (!("error" in rule)) types.push({ ...t, rule });
    }
    if (!types.length) return empty;
    const typeIds = types.map((t) => t.id);

    // Migration 109 in? Then links and tasks carry a GSTIN.
    const ready109 = await gstinReady(db);
    const linkFields = `contact_id, account_id, compliance_type_id, assignee_id, starts_on, created_by${ready109 ? ", gstin, business_name" : ""}`;
    const links = await fetchAll<PlanLink>((a, b) => {
      let q = db.from("client_compliances").select(linkFields).eq("active", true).in("compliance_type_id", typeIds);
      if (opts.accountId) q = q.eq("account_id", opts.accountId);
      if (opts.contactId) q = q.eq("contact_id", opts.contactId);
      return q.order("id").range(a, b);
    });
    if (!links.length) return empty;

    const contactIds = [...new Set(links.map((l) => l.contact_id))];
    const handledBy = new Map<string, string | null>();
    for (const part of chunks(contactIds, 200)) {
      const { data, error } = await db.from("contacts").select("id, handled_by").in("id", part);
      if (error && !isMissingSchema(error)) throw error;
      for (const c of data ?? []) handledBy.set(c.id, (c as { handled_by?: string | null }).handled_by ?? null);
    }

    const accountIds = [...new Set(links.map((l) => l.account_id))];
    const members = new Map<string, Set<string>>();
    const profiles = await fetchAll<{ user_id: string; account_id: string }>((a, b) => db.from("profiles").select("user_id, account_id").in("account_id", accountIds).order("user_id").range(a, b));
    for (const p of profiles) {
      if (!members.has(p.account_id)) members.set(p.account_id, new Set());
      members.get(p.account_id)!.add(p.user_id);
    }

    const overrides = new Map<string, string>();
    const { data: ov, error: ovErr } = await db.from("compliance_due_overrides").select("compliance_type_id, period_key, due_date").in("compliance_type_id", typeIds);
    if (ovErr) throw ovErr;
    for (const o of ov ?? []) overrides.set(`${o.compliance_type_id}|${o.period_key}`, o.due_date);

    // First pass without "existing", to learn which periods are in play.
    const probe = planComplianceTasks({ types, links, handledBy, members, overrides, existing: new Set(), today: opts.today, lookaheadDays: opts.lookaheadDays });
    const periods = [...new Set([...probe.rows.map((r) => r.compliance_period)])];
    const existing = new Set<string>();
    for (const part of chunks(periods, 50)) {
      const rows = await fetchAll<{ contact_id: string; compliance_type_id: string; compliance_period: string; compliance_gstin?: string | null }>((a, b) =>
        db
          .from("action_items")
          .select(`contact_id, compliance_type_id, compliance_period${ready109 ? ", compliance_gstin" : ""}`)
          .in("compliance_type_id", typeIds)
          .in("compliance_period", part)
          .order("id")
          .range(a, b),
      );
      for (const r of rows) existing.add(`${r.contact_id}|${r.compliance_type_id}|${r.compliance_period}|${r.compliance_gstin ?? ""}`);
    }

    const plan = planComplianceTasks({ types, links, handledBy, members, overrides, existing, today: opts.today, lookaheadDays: opts.lookaheadDays });
    let created = 0;
    for (const part of chunks(plan.rows, 100)) {
      const ins = await db.from("action_items").insert(part).select("id, account_id, compliance_period, legal_due_date");
      let made = ins.data ?? [];
      if (ins.error) {
        if (ins.error.code !== "23505") throw ins.error;
        // Someone made one of these meanwhile: add them one by one, skipping duplicates.
        made = [];
        for (const row of part) {
          const one = await db.from("action_items").insert(row).select("id, account_id, compliance_period, legal_due_date").single();
          if (one.data) made.push(one.data);
          else if (one.error && one.error.code !== "23505") throw one.error;
        }
      }
      created += made.length;
      await logTaskEvents(
        db,
        made.map((t) => ({
          action_item_id: t.id,
          account_id: t.account_id,
          actor_id: null,
          event: "created_from_recurrence" as const,
          to_value: `Compliance calendar, legal due ${t.legal_due_date}`,
        })),
      );
    }
    return { ready: true, created, already: plan.already, unassigned: plan.unassigned };
  } catch (err) {
    if (isMissingSchema(err as { code?: string; message?: string })) return { ready: false, created: 0, already: 0, unassigned: [] };
    throw err;
  }
}
