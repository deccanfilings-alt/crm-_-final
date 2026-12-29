// Compliance import (docs/work-assignment.md, "Compliance calendar").
// A sheet saved as CSV, one row per client: client name and/or phone, the
// filings they have, who does them (optional) and from when (optional).
// Filings can be one cell ("GSTR-1; GSTR-3B; TDS") or one column per filing
// with a tick (Y / Yes / 1 / ✓ / x). Optional GSTIN and business name
// (migration 109): one mobile can own several businesses, so the same client
// can be on several rows, one per GSTIN, each with its own filings. Pure; the
// API loads the account's clients, filings and team and calls planComplianceImport.

import { matchStaff, phoneKey, type Member } from "@/lib/contacts/handler-import";
import { describeConflict, earliestStart, findConflict } from "./conflicts";
import { cleanBusinessName, cleanGstin, linkKey } from "./gstin";

export const MAX_COMPLIANCE_IMPORT_ROWS = 5000;

export interface ImportInput {
  line: number;
  client: string;
  phone: string;
  /** Filing names or codes, separated by ; | or new lines (commas too, as a last try). */
  filings: string;
  person: string;
  starts_on: string;
  /** Migration 109: which registration these filings are for (blank = the main one). */
  gstin?: string;
  business?: string;
}

export interface ImportType {
  id: string;
  code: string;
  name: string;
  active: boolean;
  rule: { kind: string };
}

export interface ImportContact {
  id: string;
  name: string | null;
  phone: string | null;
  /** The client record's own GSTIN and company, if filled in. */
  gstin?: string | null;
  company?: string | null;
}

export interface FilingMatch {
  text: string;
  type_id: string | null;
  type_name: string | null;
  /** Several filings fit; the monthly one was taken. */
  guessed: boolean;
}

export interface PlannedRow {
  line: number;
  client_text: string;
  contact: { id: string; name: string | null } | null;
  problem: string | null;
  /** Shown in the preview: e.g. which of two clients with one mobile was picked. */
  note?: string | null;
  filings: FilingMatch[];
  person_text: string;
  person_id: string | null;
  starts_on: string;
  /** "" = the client's main registration. */
  gstin: string;
  business_name: string | null;
}

export interface PlannedLink {
  contact_id: string;
  type_id: string;
  assignee_id: string | null;
  starts_on: string;
  /** Only when the row had a GSTIN. */
  gstin?: string;
  business_name?: string | null;
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const base = (s: string) => key(s.replace(/\(.*?\)/g, ""));
const nameKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const words = (s: string | null | undefined) =>
  new Set(nameKey(s ?? "").split(" ").filter((w) => w.length > 1));

/**
 * Several clients share one mobile (one person, several businesses). Pick the
 * one this row is for: the record's own GSTIN, then a client that already has
 * filings for this GSTIN, then the closest name or company. Null = no way to tell.
 */
export function pickSharedPhone(
  hits: readonly ImportContact[],
  row: { client: string; business?: string; gstin: string },
  gstinsOf: ReadonlyMap<string, ReadonlySet<string>>,
): { contact: ImportContact; why: string } | null {
  const exact = hits.filter((c) => c.name && nameKey(c.name) === nameKey(row.client));
  if (exact.length === 1) return { contact: exact[0], why: "name" };
  if (row.gstin) {
    const own = hits.filter((c) => (c.gstin ?? "").trim().toUpperCase() === row.gstin);
    if (own.length === 1) return { contact: own[0], why: "GSTIN" };
    const linked = hits.filter((c) => gstinsOf.get(c.id)?.has(row.gstin));
    if (linked.length === 1) return { contact: linked[0], why: "GSTIN" };
  }
  const want = new Set([...words(row.client), ...words(row.business)]);
  if (want.size === 0) return null;
  const scored = hits
    .map((c) => {
      const have = new Set([...words(c.name), ...words(c.company)]);
      let n = 0;
      for (const w of want) if (have.has(w)) n++;
      return { c, n };
    })
    .sort((a, b) => b.n - a.n);
  if (scored[0].n > 0 && (scored.length < 2 || scored[0].n > scored[1].n)) return { contact: scored[0].c, why: "closest name" };
  return null;
}

/** Which filing a piece of text means. */
export function matchFiling(text: string, types: readonly ImportType[]): FilingMatch {
  const t = text.trim();
  const k = key(t);
  const active = types.filter((x) => x.active);
  const none: FilingMatch = { text: t, type_id: null, type_name: null, guessed: false };
  if (!k) return none;
  const exact = active.find((x) => key(x.code) === k || key(x.name) === k);
  if (exact) return { text: t, type_id: exact.id, type_name: exact.name, guessed: false };
  const byBase = active.filter((x) => base(x.name) === k || base(x.code.replace(/_(M|Q|Y)$/, "")) === k);
  if (byBase.length === 1) return { text: t, type_id: byBase[0].id, type_name: byBase[0].name, guessed: false };
  if (byBase.length > 1) {
    const pick = byBase.find((x) => x.rule.kind === "monthly") ?? byBase[0];
    return { text: t, type_id: pick.id, type_name: pick.name, guessed: true };
  }
  return none;
}

/** Split a filings cell and match each piece (commas only when that helps). */
export function matchFilings(cell: string, types: readonly ImportType[]): FilingMatch[] {
  const out: FilingMatch[] = [];
  for (const piece of cell.split(/[;|\n]+/).map((p) => p.trim()).filter(Boolean)) {
    const m = matchFiling(piece, types);
    if (m.type_id || !piece.includes(",")) {
      out.push(m);
      continue;
    }
    for (const part of piece.split(",").map((p) => p.trim()).filter(Boolean)) out.push(matchFiling(part, types));
  }
  return out;
}

/** "2026-04-01", "01/04/2026", "1-4-2026" -> "2026-04-01"; blank -> fallback; else null. */
export function parseStart(v: string, fallback: string): string | null {
  const s = v.trim();
  if (!s) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!m) return null;
  const [, d, mo, y] = m;
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** Truthy tick in a one-column-per-filing sheet. */
export function isTick(v: string): boolean {
  return /^(y|yes|1|true|x|✓|✔|done|applicable)$/i.test(v.trim());
}

export function planComplianceImport(
  rows: readonly ImportInput[],
  ctx: {
    types: readonly ImportType[];
    contacts: readonly ImportContact[];
    members: readonly Member[];
    today: string;
    /** `${contactId}|${gstin}` -> codes of the filings already on for that GSTIN (for the monthly/QRMP check). */
    existing?: ReadonlyMap<string, readonly string[]>;
    /** linkKey(contact, type, gstin) of every filing the clients already have (on or paused). */
    existingLinks?: ReadonlySet<string>;
  },
): { rows: PlannedRow[]; links: PlannedLink[] } {
  const codeOf = new Map(ctx.types.map((t) => [t.id, t.code]));
  const nameOf = new Map(ctx.types.map((t) => [t.code, t.name]));
  // Codes each client will have: already on, plus rows accepted above.
  const willHave = new Map<string, Set<string>>();
  const floor = earliestStart(ctx.today);
  // GSTINs each client already has filings for.
  const gstinsOf = new Map<string, Set<string>>();
  for (const k of ctx.existingLinks ?? []) {
    const [cid, , g] = k.split("|");
    if (g) gstinsOf.set(cid, new Set([...(gstinsOf.get(cid) ?? []), g]));
  }
  const byPhone = new Map<string, ImportContact[]>();
  const byName = new Map<string, ImportContact[]>();
  for (const c of ctx.contacts) {
    const p = phoneKey(c.phone);
    if (p) byPhone.set(p, [...(byPhone.get(p) ?? []), c]);
    const n = c.name ? nameKey(c.name) : "";
    if (n) byName.set(n, [...(byName.get(n) ?? []), c]);
  }

  const planned: PlannedRow[] = [];
  const links = new Map<string, PlannedLink>();
  for (const r of rows) {
    let contact: ImportContact | null = null;
    let problem: string | null = null;
    let note: string | null = null;
    const p = phoneKey(r.phone);
    const phoneHits = p ? (byPhone.get(p) ?? []) : [];
    const nameHits = r.client.trim() ? (byName.get(nameKey(r.client)) ?? []) : [];
    if (phoneHits.length === 1) contact = phoneHits[0];
    else if (phoneHits.length > 1) {
      // Same number on several clients (one person, several businesses).
      const pick = pickSharedPhone(phoneHits, { client: r.client, business: r.business, gstin: cleanGstin(r.gstin ?? "") ?? "" }, gstinsOf);
      contact = pick?.contact ?? null;
      if (!contact) {
        const names = phoneHits.map((c) => c.name || "no name").join(" / ");
        problem = `${phoneHits.length} clients have this phone (${names}); put one of these names in Client Name`;
      } else if (pick && pick.why !== "name") {
        note = `Same mobile as ${phoneHits.filter((c) => c.id !== contact!.id).map((c) => c.name || "another client").join(", ")}; matched by ${pick.why}`;
      }
    } else if (nameHits.length === 1) contact = nameHits[0];
    else if (nameHits.length > 1) problem = "Two clients have this name; add the phone";
    else problem = r.client.trim() || r.phone.trim() ? "Client not found in Contacts" : "No client name or phone";

    const filings = matchFilings(r.filings, ctx.types);
    const known = filings.filter((f) => f.type_id);
    if (!problem && !filings.length) problem = "No filings in this row";
    else if (!problem && !known.length) problem = "None of these filings are in the calendar";

    let personId: string | null = null;
    if (r.person.trim()) {
      personId = matchStaff(r.person, ctx.members).user_id;
      if (!personId && !problem) problem = `"${r.person.trim()}" isn't on the team`;
    }

    const gstin = cleanGstin(r.gstin ?? "");
    const business = gstin ? cleanBusinessName(r.business ?? "") : null;
    if (gstin === null && !problem) problem = `GSTIN "${(r.gstin ?? "").trim()}" doesn't look right`;
    // The client already has this filing with no GSTIN: adding it again for a
    // GSTIN would make two tasks a month for one business.
    if (gstin && contact && !problem) {
      const dup = known.find((f) => ctx.existingLinks?.has(linkKey(contact!.id, f.type_id!, "")));
      if (dup) problem = `Already has ${dup.type_name} with no GSTIN: remove that one on the client's Compliance tab, then import again`;
    }

    const start = parseStart(r.starts_on, ctx.today);
    if (!start && !problem) problem = `Start date "${r.starts_on.trim()}" isn't a date`;
    else if (start && start < floor && !problem) problem = "Start date can be at most a year back";

    // Monthly and quarterly (QRMP) versions of one return can't go together.
    // Per GSTIN: one business can be monthly while another is quarterly.
    if (!problem && contact) {
      const reg = `${contact.id}|${gstin ?? ""}`;
      const set = new Set([...(willHave.get(reg) ?? ctx.existing?.get(reg) ?? []), ...known.map((f) => codeOf.get(f.type_id!) ?? "")]);
      const pair = findConflict(set);
      if (pair) problem = `Would have both ${describeConflict(pair, nameOf)}: pick one`;
      else willHave.set(reg, set);
    }

    planned.push({
      line: r.line,
      client_text: r.client.trim() || r.phone.trim(),
      contact: contact ? { id: contact.id, name: contact.name } : null,
      problem,
      note,
      filings,
      person_text: r.person.trim(),
      person_id: personId,
      starts_on: start ?? ctx.today,
      gstin: gstin ?? "",
      business_name: business,
    });
    if (!problem && contact) {
      for (const f of known) {
        links.set(linkKey(contact.id, f.type_id!, gstin), {
          contact_id: contact.id,
          type_id: f.type_id!,
          assignee_id: personId,
          starts_on: start ?? ctx.today,
          ...(gstin ? { gstin, business_name: business } : {}),
        });
      }
    }
  }
  return { rows: planned, links: [...links.values()] };
}
