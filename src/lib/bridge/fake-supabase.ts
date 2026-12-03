/**
 * Test-only in-memory stand-in for the Supabase client: just the query
 * builder calls the bridge uses (select / insert / update / upsert / delete with
 * eq / in filters, limit, single / maybeSingle), with unique keys and
 * "missing table" errors. Not used by app code.
 */
import { randomUUID } from "node:crypto";

type Row = Record<string, unknown>;
type Result = { data: unknown; error: { code?: string; message: string } | null };

export interface FakeDb {
  tables: Record<string, Row[]>;
  /** Unique keys per table, e.g. jobs: [["account_id","website_order_id","website_item_id"]]. */
  unique: Record<string, string[][]>;
  /** Tables that behave as if their migration wasn't applied. */
  missing: Set<string>;
  /** Make the next write to this table fail. */
  failNextWrite: Set<string>;
  client: unknown;
}

export function createFakeDb(seed: Record<string, Row[]> = {}, unique: Record<string, string[][]> = {}): FakeDb {
  const db: FakeDb = { tables: {}, unique, missing: new Set(), failNextWrite: new Set(), client: null };
  for (const [t, rows] of Object.entries(seed)) db.tables[t] = rows.map((r) => ({ ...r }));

  const keyOf = (row: Row, cols: string[]) => JSON.stringify(cols.map((c) => row[c] ?? null));

  function from(table: string) {
    let mode: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: Row | Row[] | undefined;
    let upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
    let returning = false;
    let single: "single" | "maybe" | null = null;
    let limit: number | null = null;
    let orderBy: { col: string; asc: boolean } | null = null;
    const filters: Array<(r: Row) => boolean> = [];

    const run = (): Result => {
      if (db.missing.has(table)) return { data: null, error: { code: "42P01", message: `relation "${table}" does not exist` } };
      const rows = (db.tables[table] ??= []);
      const match = (r: Row) => filters.every((f) => f(r));
      let out: Row[] = [];

      if (mode !== "select" && db.failNextWrite.has(table)) {
        db.failNextWrite.delete(table);
        return { data: null, error: { code: "XX000", message: `write to ${table} failed` } };
      }

      if (mode === "select") {
        out = rows.filter(match);
        if (orderBy) {
          const { col, asc } = orderBy;
          out = [...out].sort((a, b) => String(a[col] ?? "").localeCompare(String(b[col] ?? "")) * (asc ? 1 : -1));
        }
      } else if (mode === "update") {
        out = rows.filter(match);
        for (const r of out) Object.assign(r, payload);
      } else if (mode === "delete") {
        out = rows.filter(match);
        db.tables[table] = rows.filter((r) => !match(r));
      } else {
        const list = (Array.isArray(payload) ? payload : [payload]).filter(Boolean) as Row[];
        for (const input of list) {
          const row: Row = { id: randomUUID(), created_at: new Date().toISOString(), ...input };
          const clash = (db.unique[table] ?? []).some((cols) => rows.some((r) => keyOf(r, cols) === keyOf(row, cols)));
          if (clash) {
            if (mode === "upsert" && upsertOpts.ignoreDuplicates) continue;
            return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
          }
          rows.push(row);
          out.push(row);
        }
      }

      if (limit !== null) out = out.slice(0, limit);
      const data = mode === "select" || returning ? out.map((r) => ({ ...r })) : null;
      if (single) {
        const one = Array.isArray(data) ? data[0] ?? null : null;
        if (single === "single" && !one) return { data: null, error: { code: "PGRST116", message: "no rows" } };
        return { data: one, error: null };
      }
      return { data, error: null };
    };

    const b: Record<string, unknown> = {
      select: () => {
        if (mode !== "select") returning = true;
        return b;
      },
      insert: (p: Row | Row[]) => ((mode = "insert"), (payload = p), b),
      update: (p: Row) => ((mode = "update"), (payload = p), b),
      delete: () => ((mode = "delete"), b),
      upsert: (p: Row | Row[], opts: typeof upsertOpts = {}) => ((mode = "upsert"), (payload = p), (upsertOpts = opts), b),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b),
      is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
      lt: (c: string, v: unknown) => (filters.push((r) => r[c] !== null && r[c] !== undefined && String(r[c]) < String(v)), b),
      gte: (c: string, v: unknown) => (filters.push((r) => r[c] !== null && r[c] !== undefined && String(r[c]) >= String(v)), b),
      lte: (c: string, v: unknown) => (filters.push((r) => r[c] !== null && r[c] !== undefined && String(r[c]) <= String(v)), b),
      order: (c: string, o: { ascending?: boolean } = {}) => ((orderBy = { col: c, asc: o.ascending !== false }), b),
      limit: (n: number) => ((limit = n), b),
      single: () => ((single = "single"), Promise.resolve(run())),
      maybeSingle: () => ((single = "maybe"), Promise.resolve(run())),
      then: (res: (v: Result) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return b;
  }

  db.client = { from };
  return db;
}
