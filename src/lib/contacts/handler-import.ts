/**
 * Past-records import of Handled by (docs/work-assignment.md, "Import Handled by").
 * A CSV saved from the old Excel: one column says which client (phone, email
 * or name), one says who handled them (a staff name or email). Pure helpers;
 * the API matches against the account and applies it as one undoable batch.
 */

export const MAX_IMPORT_ROWS = 20_000;
export type MatchBy = "phone" | "email" | "name";

/** CSV text to rows. Handles quotes, "" escapes, line breaks in quotes, a BOM, and ; or tab separators. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const sep = count("\t") > count(",") && count("\t") >= count(";") ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9@]+/g, " ").trim();

/** Best guesses for the client column, how to match it, and the handled-by column. */
export function guessColumns(headers: readonly string[]): { client: number; matchBy: MatchBy; staff: number } {
  const h = headers.map(norm);
  const find = (words: string[]) => h.findIndex((x) => words.some((w) => x === w || x.includes(w)));
  const staff = find(["handled by", "handledby", "handler", "staff", "executive", "assigned to", "employee", "agent", "handled"]);
  const notStaff = (i: number) => (i === staff ? -1 : i);
  const phone = notStaff(find(["phone", "mobile", "whatsapp", "contact no", "contact number", "number"]));
  if (phone >= 0) return { client: phone, matchBy: "phone", staff };
  const email = notStaff(find(["email", "e mail", "mail"]));
  if (email >= 0) return { client: email, matchBy: "email", staff };
  return { client: notStaff(find(["client name", "customer name", "client", "customer", "name"])), matchBy: "name", staff };
}

/** Last 10 digits: "+91 98480 22338", "919848022338" and "09848022338" are the same number. */
export function phoneKey(v: string | null | undefined): string | null {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : null;
}

export function clientKey(by: MatchBy, v: string | null | undefined): string | null {
  if (by === "phone") return phoneKey(v);
  const s = norm(String(v ?? ""));
  return s || null;
}

export interface Member {
  user_id: string;
  full_name: string | null;
  email?: string | null;
}

export type StaffHow = "name" | "email" | "first name" | "chosen" | "skipped" | null;

/**
 * Recognise a staff name from the sheet: full name, then email, then a first
 * name only one member has. `chosen` maps the sheet's text (as typed) to a
 * user id, or to "skip"; it wins over guessing.
 */
export function matchStaff(
  text: string,
  members: readonly Member[],
  chosen: Readonly<Record<string, string>> = {},
): { user_id: string | null; how: StaffHow } {
  const pick = chosen[text];
  if (pick === "skip") return { user_id: null, how: "skipped" };
  if (pick && members.some((m) => m.user_id === pick)) return { user_id: pick, how: "chosen" };
  const t = norm(text);
  if (!t) return { user_id: null, how: null };
  const byName = members.filter((m) => m.full_name && norm(m.full_name) === t);
  if (byName.length === 1) return { user_id: byName[0].user_id, how: "name" };
  const byEmail = members.filter((m) => m.email && norm(m.email) === t);
  if (byEmail.length === 1) return { user_id: byEmail[0].user_id, how: "email" };
  if (!t.includes(" ")) {
    const byFirst = members.filter((m) => m.full_name && norm(m.full_name).split(" ")[0] === t);
    if (byFirst.length === 1) return { user_id: byFirst[0].user_id, how: "first name" };
  }
  return { user_id: null, how: null };
}

export interface ImportRow {
  client: string;
  staff: string;
}
export interface ContactRow {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  handled_by: string | null;
}

export interface ImportPlan {
  rows: number;
  changes: Array<{ contact_id: string; name: string | null; from: string | null; to: string }>;
  /** One entry per distinct staff text in the sheet. */
  staff: Array<{ text: string; rows: number; user_id: string | null; how: StaffHow }>;
  skipped: {
    blank: number;
    not_found: number;
    /** The client value matches more than one client in the CRM. */
    ambiguous: number;
    /** Staff name not recognised (or marked skip). */
    unknown_staff: number;
    /** The same client listed with different staff. */
    conflict: number;
    already: number;
    has_handler: number;
  };
  not_found_sample: string[];
  conflict_sample: string[];
}

export function planImport(
  rows: readonly ImportRow[],
  opts: {
    matchBy: MatchBy;
    contacts: readonly ContactRow[];
    members: readonly Member[];
    chosen?: Readonly<Record<string, string>>;
    replaceExisting: boolean;
  },
): ImportPlan {
  const plan: ImportPlan = {
    rows: rows.length,
    changes: [],
    staff: [],
    skipped: { blank: 0, not_found: 0, ambiguous: 0, unknown_staff: 0, conflict: 0, already: 0, has_handler: 0 },
    not_found_sample: [],
    conflict_sample: [],
  };

  const index = new Map<string, ContactRow[]>();
  for (const c of opts.contacts) {
    const raw = opts.matchBy === "phone" ? c.phone : opts.matchBy === "email" ? c.email : c.name;
    const k = clientKey(opts.matchBy, raw);
    if (k) index.set(k, [...(index.get(k) ?? []), c]);
  }

  const staffSeen = new Map<string, ImportPlan["staff"][number]>();
  const wanted = new Map<string, { contact: ContactRow; to: string; label: string }>();
  const conflicted = new Set<string>();

  for (const r of rows) {
    const k = clientKey(opts.matchBy, r.client);
    const staffText = r.staff.trim();
    if (!k || !staffText) {
      plan.skipped.blank++;
      continue;
    }
    let s = staffSeen.get(staffText);
    if (!s) {
      s = { text: staffText, rows: 0, ...matchStaff(staffText, opts.members, opts.chosen) };
      staffSeen.set(staffText, s);
    }
    s.rows++;
    const found = index.get(k);
    if (!found) {
      plan.skipped.not_found++;
      if (plan.not_found_sample.length < 20) plan.not_found_sample.push(r.client);
      continue;
    }
    if (found.length > 1) {
      plan.skipped.ambiguous++;
      continue;
    }
    if (!s.user_id) {
      plan.skipped.unknown_staff++;
      continue;
    }
    const c = found[0];
    if (conflicted.has(c.id)) {
      plan.skipped.conflict++;
      continue;
    }
    const prev = wanted.get(c.id);
    if (prev && prev.to !== s.user_id) {
      // Listed twice with different people: leave this client alone.
      wanted.delete(c.id);
      conflicted.add(c.id);
      plan.skipped.conflict += 2;
      if (plan.conflict_sample.length < 20) plan.conflict_sample.push(c.name || r.client);
      continue;
    }
    if (!prev) wanted.set(c.id, { contact: c, to: s.user_id, label: r.client });
  }

  for (const { contact: c, to } of wanted.values()) {
    if (c.handled_by === to) plan.skipped.already++;
    else if (c.handled_by && !opts.replaceExisting) plan.skipped.has_handler++;
    else plan.changes.push({ contact_id: c.id, name: c.name, from: c.handled_by, to });
  }
  plan.staff = [...staffSeen.values()].sort((a, b) => b.rows - a.rows);
  return plan;
}
