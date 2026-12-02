/**
 * Read-only backup of the production Supabase project.
 *
 *   node scripts/backup-prod.ts
 *
 * Exports, into <BACKUP_DIR>/prod-<UTC timestamp>/ (default
 * BACKUP_DIR: ~/crm-backups, always outside the repo):
 *   - tables/<table>.json   every table/view the REST API exposes, all rows
 *   - auth_users.json       Supabase Auth users (login accounts)
 *   - storage_files.json    every file in every bucket: name, size, dates
 *                           (a list only; file contents are not downloaded)
 *   - manifest.json         when, which project, row counts, any errors
 *
 * Uses NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from
 * .env.local. Only GET / list requests: nothing is written to Supabase.
 * Never prints keys.
 *
 * The files hold personal and financial data; keep the folder private.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, isAbsolute } from "node:path";

const PAGE = 1000;
const REPO_ROOT = resolve(import.meta.dirname, "..");

function readEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(raw);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const env = { ...readEnvFile(join(REPO_ROOT, ".env.local")), ...process.env } as Record<string, string | undefined>;
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
const SERVICE_KEY = env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY (.env.local).");
  process.exit(1);
}

const backupRoot = resolve(env.BACKUP_DIR || join(homedir(), "crm-backups"));
const rel = relative(REPO_ROOT, backupRoot);
if (!rel.startsWith("..") && !isAbsolute(rel)) {
  console.error(`Refusing to write a backup inside the repo (${backupRoot}). Set BACKUP_DIR elsewhere.`);
  process.exit(1);
}
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = join(backupRoot, `prod-${stamp}`);
mkdirSync(join(outDir, "tables"), { recursive: true });

const headers = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };

async function getJson(url: string, extra: Record<string, string> = {}, method = "GET", body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { ...headers, ...extra, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 200)}`);
  return { json: text ? JSON.parse(text) : null, headers: res.headers };
}

interface OpenApi {
  paths: Record<string, unknown>;
  definitions?: Record<string, { properties?: Record<string, { description?: string }> }>;
}

async function listTables(): Promise<Array<{ name: string; pk: string[] }>> {
  const { json } = await getJson(`${SUPABASE_URL}/rest/v1/`, { Accept: "application/openapi+json" });
  const spec = json as OpenApi;
  return Object.keys(spec.paths)
    .filter((p) => p !== "/" && !p.startsWith("/rpc/"))
    .map((p) => p.slice(1))
    .sort()
    .map((name) => {
      const props = spec.definitions?.[name]?.properties ?? {};
      const pk = Object.entries(props)
        .filter(([, v]) => v.description?.includes("<pk/>"))
        .map(([k]) => k);
      return { name, pk };
    });
}

async function exportTable(name: string, pk: string[]): Promise<number> {
  const rows: unknown[] = [];
  const order = pk.length ? `&order=${pk.map((c) => `${encodeURIComponent(c)}.asc`).join(",")}` : "";
  let total = Infinity;
  for (let from = 0; from < total; from += PAGE) {
    const { json, headers: h } = await getJson(
      `${SUPABASE_URL}/rest/v1/${encodeURIComponent(name)}?select=*${order}`,
      { Range: `${from}-${from + PAGE - 1}`, "Range-Unit": "items", Prefer: "count=exact" },
    );
    const page = json as unknown[];
    rows.push(...page);
    const range = h.get("content-range"); // e.g. "0-999/4321"
    total = range && range.includes("/") && range.split("/")[1] !== "*" ? Number(range.split("/")[1]) : rows.length;
    if (page.length === 0) break;
  }
  if (Number.isFinite(total) && rows.length !== total) {
    throw new Error(`row count mismatch: got ${rows.length}, expected ${total}`);
  }
  writeFileSync(join(outDir, "tables", `${name}.json`), JSON.stringify(rows));
  return rows.length;
}

async function exportAuthUsers(): Promise<number> {
  const users: unknown[] = [];
  for (let page = 1; ; page++) {
    const { json } = await getJson(`${SUPABASE_URL}/auth/v1/admin/users?page=${page}&per_page=${PAGE}`);
    const batch = ((json as { users?: unknown[] }).users ?? []) as unknown[];
    users.push(...batch);
    if (batch.length < PAGE) break;
  }
  writeFileSync(join(outDir, "auth_users.json"), JSON.stringify(users));
  return users.length;
}

async function listBucketFiles(bucket: string, prefix = ""): Promise<unknown[]> {
  const files: unknown[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { json } = await getJson(
      `${SUPABASE_URL}/storage/v1/object/list/${encodeURIComponent(bucket)}`,
      {},
      "POST",
      { prefix, limit: PAGE, offset, sortBy: { column: "name", order: "asc" } },
    );
    const items = json as Array<{ name: string; id: string | null; metadata?: { size?: number } | null; created_at?: string; updated_at?: string }>;
    for (const it of items) {
      const path = prefix ? `${prefix}/${it.name}` : it.name;
      if (it.id === null) files.push(...(await listBucketFiles(bucket, path))); // folder
      else files.push({ bucket, path, size: it.metadata?.size ?? null, created_at: it.created_at, updated_at: it.updated_at });
    }
    if (items.length < PAGE) break;
  }
  return files;
}

async function exportStorageList(): Promise<{ buckets: number; files: number }> {
  const { json } = await getJson(`${SUPABASE_URL}/storage/v1/bucket`);
  const buckets = json as Array<{ id: string; public: boolean; file_size_limit: number | null; allowed_mime_types: string[] | null }>;
  const files: unknown[] = [];
  for (const b of buckets) files.push(...(await listBucketFiles(b.id)));
  writeFileSync(join(outDir, "storage_files.json"), JSON.stringify({ buckets, files }));
  return { buckets: buckets.length, files: files.length };
}

const manifest: Record<string, unknown> = {
  started_at: new Date().toISOString(),
  project: new URL(SUPABASE_URL).hostname,
  tables: {} as Record<string, number>,
  errors: {} as Record<string, string>,
};
const tableCounts = manifest.tables as Record<string, number>;
const errors = manifest.errors as Record<string, string>;

const tables = await listTables();
console.log(`Backing up ${tables.length} tables from ${manifest.project} ...`);
for (const t of tables) {
  try {
    tableCounts[t.name] = await exportTable(t.name, t.pk);
  } catch (e) {
    errors[`table:${t.name}`] = e instanceof Error ? e.message : String(e);
  }
}
try {
  manifest.auth_users = await exportAuthUsers();
} catch (e) {
  errors.auth_users = e instanceof Error ? e.message : String(e);
}
try {
  manifest.storage = await exportStorageList();
} catch (e) {
  errors.storage = e instanceof Error ? e.message : String(e);
}
manifest.finished_at = new Date().toISOString();
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));

const totalRows = Object.values(tableCounts).reduce((a, b) => a + b, 0);
console.log(`Saved to: ${outDir}`);
console.log(`Tables: ${Object.keys(tableCounts).length} exported, ${totalRows} rows`);
console.log(`Auth users: ${manifest.auth_users ?? "failed"}`);
console.log(`Storage: ${JSON.stringify(manifest.storage ?? "failed")}`);
const errCount = Object.keys(errors).length;
if (errCount) {
  console.log(`Errors (${errCount}):`);
  for (const [k, v] of Object.entries(errors)) console.log(`  ${k}: ${v}`);
  process.exit(2);
}
console.log("No errors.");
