import { beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------
// Tiny in-memory Supabase: enough of the query builder for these routes.
// ---------------------------------------------------------------
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, noClicksColumn: false, noTaskColumns: false, role: "agent" as string }));

function query(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let op: "select" | "update" | "insert" | "upsert" = "select";
  let payload: Row | Row[] | null = null;
  let ignoreDup = false;
  const rows = () => (db.tables[table] ??= []);
  const run = (): { data: unknown; error: null | { code: string; message: string } } => {
    if (op === "insert") {
      const list = (Array.isArray(payload) ? payload : [payload!]).map((r) => ({ id: crypto.randomUUID(), ...r }));
      rows().push(...list);
      return { data: list, error: null };
    }
    if (op === "upsert") {
      if (db.noTaskColumns && (payload as Row[]).some((r) => "action_item_id" in r || "contact_id" in r)) {
        return { data: null, error: { code: "PGRST204", message: "Could not find the 'contact_id' column" } };
      }
      if (db.noClicksColumn && (payload as Row[]).some((r) => "clicks" in r)) {
        return { data: null, error: { code: "PGRST204", message: "Could not find the 'clicks' column" } };
      }
      for (const r of payload as Row[]) {
        if (rows().some((x) => x.id === r.id)) {
          if (!ignoreDup) Object.assign(rows().find((x) => x.id === r.id)!, r);
        } else rows().push({ ...r });
      }
      return { data: null, error: null };
    }
    const hit = rows().filter((r) => filters.every((f) => f(r)));
    if (op === "update") hit.forEach((r) => Object.assign(r, payload));
    return { data: hit, error: null };
  };
  const b: Record<string, unknown> = {
    select: () => b,
    insert: (p: Row) => ((op = "insert"), (payload = p), b),
    update: (p: Row) => ((op = "update"), (payload = p), b),
    upsert: (p: Row[], o?: { ignoreDuplicates?: boolean }) => ((op = "upsert"), (payload = p), (ignoreDup = !!o?.ignoreDuplicates), b),
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    gt: (c: string, v: string) => (filters.push((r) => String(r[c]) > v), b),
    gte: () => b,
    lt: () => b,
    range: () => b,
    in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), b),
    not: (c: string, _op: string, v: string) => (filters.push((r) => !v.replace(/[()]/g, "").split(",").includes(String(r[c]))), b),
    or: () => b,
    ilike: (c: string, v: string) => (filters.push((r) => String(r[c] ?? "").toLowerCase().includes(v.replace(/%/g, "").toLowerCase())), b),
    order: () => b,
    limit: () => b,
    maybeSingle: async () => {
      const { data } = run();
      return { data: (data as Row[])[0] ?? null, error: null };
    },
    single: async () => {
      const { data } = run();
      return { data: (data as Row[])[0] ?? null, error: null };
    },
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  };
  return b;
}

vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => ({ from: (t: string) => query(t) }) }));
vi.mock("@/lib/auth/account", () => ({
  requireRole: async () => ({ userId: "user-1", accountId: "acc-1", role: db.role, supabase: { from: (t: string) => query(t) } }),
  toErrorResponse: () => new Response("err", { status: 500 }),
}));

import { POST as pair } from "./pair/route";
import { POST as registerDevice } from "./devices/route";
import { POST as sendActivity } from "./activity/route";
import { GET as listJobs } from "./jobs/route";
import { GET as listWork } from "./work/route";
import { GET as report } from "./report/route";
import { GET as jobTime } from "./job-time/route";
import { GET as listDevices } from "./devices/route";
import { __resetRateLimitForTests } from "@/lib/rate-limit";

const JOB_MINE = "11111111-1111-4111-8111-111111111111";
const JOB_OTHER_ACCOUNT = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  __resetRateLimitForTests();
  db.role = "agent";
  db.tables = {
    profiles: [{ user_id: "user-1", account_id: "acc-1", full_name: "Asha" }],
    jobs: [
      { id: JOB_MINE, account_id: "acc-1", assignee_id: "user-1", service_name: "GSTR-3B", website_order_id: "DCF-1", stage: "preparing", due_date: null, contact: { name: "ABC Traders", company: null } },
      { id: JOB_OTHER_ACCOUNT, account_id: "acc-2", assignee_id: null, service_name: "ITR", website_order_id: "DCF-2", stage: "new", due_date: null, contact: null },
    ],
  };
});

const post = (url: string, body: unknown, token?: string) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });

async function pairDevice(): Promise<string> {
  const { code } = await (await pair()).json();
  const res = await registerDevice(post("http://x/api/workspace/devices", { code, device_name: "Front desk" }));
  expect(res.status).toBe(201);
  return (await res.json()).token;
}

const segment = (over: Row = {}) => ({
  id: crypto.randomUUID(),
  job_id: JOB_MINE,
  domain: "services.gst.gov.in",
  path: "/returns?pan=ABCDE1234F",
  title: "Return ABCDE1234F",
  category: "portal",
  started_at: new Date(Date.now() - 120_000).toISOString(),
  ended_at: new Date(Date.now() - 60_000).toISOString(),
  active_seconds: 60,
  idle_seconds: 0,
  ...over,
});

describe("pairing", () => {
  it("stores only hashes and makes a code single-use", async () => {
    const { code } = await (await pair()).json();
    expect(JSON.stringify(db.tables.workspace_pairing_codes)).not.toContain(code);

    const first = await registerDevice(post("http://x", { code }));
    expect(first.status).toBe(201);
    const { token } = await first.json();
    expect(token).toMatch(/^dfw_/);
    expect(JSON.stringify(db.tables.workspace_devices)).not.toContain(token);

    const again = await registerDevice(post("http://x", { code }));
    expect(again.status).toBe(400);
  });

  it("refuses an expired code", async () => {
    const { code } = await (await pair()).json();
    db.tables.workspace_pairing_codes[0].expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await registerDevice(post("http://x", { code }))).status).toBe(400);
  });
});

describe("Chrome extension devices", () => {
  it("are named Chrome · … and only store work sites by name", async () => {
    const { code } = await (await pair()).json();
    const res = await registerDevice(post("http://x", { code, device_name: "Asha's PC", kind: "chrome" }));
    expect(res.status).toBe(201);
    const { token } = await res.json();
    expect(db.tables.workspace_devices[0].device_name).toBe("Chrome · Asha's PC");

    const gmail = segment({ domain: "mail.google.com", category: "work", job_id: null });
    const yt = segment({ domain: "www.youtube.com", category: "work", job_id: null, clicks: 12 });
    const out = await (await sendActivity(post("http://x", { segments: [gmail, yt] }, token))).json();
    expect(out.accepted).toEqual([gmail.id, yt.id]);
    const rows = db.tables.workspace_activity;
    expect(rows.find((r: Row) => r.id === gmail.id)).toMatchObject({ domain: "mail.google.com", category: "work" });
    expect(rows.find((r: Row) => r.id === yt.id)).toMatchObject({ domain: "other", category: "other", clicks: 0, title: null, path: null });
  });

  it("a Workspace app device keeps its own name (no Chrome rules)", async () => {
    const { code } = await (await pair()).json();
    await registerDevice(post("http://x", { code, device_name: "Front desk" }));
    expect(db.tables.workspace_devices[0].device_name).toBe("Front desk");
  });
});

describe("activity", () => {
  it("needs a valid, unrevoked device token", async () => {
    expect((await sendActivity(post("http://x", { segments: [] }))).status).toBe(401);
    const token = await pairDevice();
    db.tables.workspace_devices[0].revoked_at = new Date().toISOString();
    expect((await sendActivity(post("http://x", { segments: [] }, token))).status).toBe(401);
  });

  it("stores segments once, masked, and drops jobs from other accounts", async () => {
    const token = await pairDevice();
    const a = segment();
    const b = segment({ job_id: JOB_OTHER_ACCOUNT });
    const bad = segment({ active_seconds: 99999 });

    const res = await sendActivity(post("http://x", { segments: [a, b, bad] }, token));
    const out = await res.json();
    expect(out.accepted).toEqual([a.id, b.id]);
    expect(out.rejected).toHaveLength(1);

    const rows = db.tables.workspace_activity;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ path: "/returns", title: "Return [PAN]", job_id: JOB_MINE, user_id: "user-1", account_id: "acc-1" });
    expect(rows[1].job_id).toBeNull();

    // Same batch again: nothing new, still reported as accepted.
    const again = await (await sendActivity(post("http://x", { segments: [a, b] }, token))).json();
    expect(again.accepted).toEqual([a.id, b.id]);
    expect(db.tables.workspace_activity).toHaveLength(2);
  });

  it("stores the click count", async () => {
    const token = await pairDevice();
    const a = segment({ clicks: 85 });
    const out = await (await sendActivity(post("http://x", { segments: [a] }, token))).json();
    expect(out.accepted).toEqual([a.id]);
    expect(db.tables.workspace_activity[0].clicks).toBe(85);
  });

  it("still stores the time before migration 090 (no clicks column)", async () => {
    db.noClicksColumn = true;
    try {
      const token = await pairDevice();
      const a = segment({ clicks: 85 });
      const out = await (await sendActivity(post("http://x", { segments: [a] }, token))).json();
      expect(out.accepted).toEqual([a.id]);
      expect(db.tables.workspace_activity).toHaveLength(1);
      expect("clicks" in db.tables.workspace_activity[0]).toBe(false);
    } finally {
      db.noClicksColumn = false;
    }
  });

  it("refuses batches over 500", async () => {
    const token = await pairDevice();
    const res = await sendActivity(post("http://x", { segments: Array.from({ length: 501 }, () => segment()) }, token));
    expect(res.status).toBe(413);
  });
});

describe("tasks and clients (app 0.1.11, migration 102)", () => {
  const TASK = "33333333-3333-4333-8333-333333333333";
  const TASK_OTHER = "44444444-4444-4444-8444-444444444444";
  const CLIENT = "55555555-5555-4555-8555-555555555555";
  const CLIENT2 = "66666666-6666-4666-8666-666666666666";
  const CLIENT_OTHER = "77777777-7777-4777-8777-777777777777";
  beforeEach(() => {
    db.tables.jobs[0].contact_id = CLIENT2;
    db.tables.action_items = [
      { id: TASK, account_id: "acc-1", title: "Collect bank statements", status: "todo", target_date: "2026-12-12", assignee_id: "user-1", job_id: JOB_MINE, contact_id: CLIENT, contact: { name: "Ravi", company: "Ravi Foods" }, job: { service_name: "GSTR-3B" } },
      { id: "88888888-8888-4888-8888-888888888888", account_id: "acc-1", title: "Done one", status: "completed", target_date: "2026-12-01", assignee_id: "user-1", job_id: null, contact_id: null },
      { id: TASK_OTHER, account_id: "acc-2", title: "Elsewhere", status: "todo", assignee_id: "user-9", job_id: null, contact_id: null },
    ];
    db.tables.contacts = [
      { id: CLIENT, account_id: "acc-1", name: "Ravi", company: "Ravi Foods", phone: "9000000001", handled_by: "user-1" },
      { id: CLIENT2, account_id: "acc-1", name: "ABC Traders", company: null, phone: "9000000002", handled_by: null },
      { id: CLIENT_OTHER, account_id: "acc-2", name: "Not ours", company: null, phone: null, handled_by: "user-1" },
    ];
  });
  const auth = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });

  it("a task fills in its job and client; another account's task and client are dropped", async () => {
    const token = await pairDevice();
    const a = segment({ job_id: null, action_item_id: TASK });
    const b = segment({ job_id: null, action_item_id: TASK_OTHER, contact_id: CLIENT_OTHER });
    const c = segment({ job_id: null, contact_id: CLIENT2 });
    const out = await (await sendActivity(post("http://x", { segments: [a, b, c] }, token))).json();
    expect(out.accepted).toEqual([a.id, b.id, c.id]);
    const [ra, rb, rc] = db.tables.workspace_activity;
    expect(ra).toMatchObject({ action_item_id: TASK, job_id: JOB_MINE, contact_id: CLIENT });
    expect(rb).toMatchObject({ action_item_id: null, contact_id: null, job_id: null });
    expect(rc).toMatchObject({ contact_id: CLIENT2, job_id: null });
  });

  it("job time from older apps counts for the job's client", async () => {
    const token = await pairDevice();
    await sendActivity(post("http://x", { segments: [segment()] }, token));
    expect(db.tables.workspace_activity[0]).toMatchObject({ job_id: JOB_MINE, contact_id: CLIENT2 });
  });

  it("still stores the time before migration 102", async () => {
    db.noTaskColumns = true;
    try {
      const token = await pairDevice();
      const a = segment({ action_item_id: TASK });
      const out = await (await sendActivity(post("http://x", { segments: [a] }, token))).json();
      expect(out.accepted).toEqual([a.id]);
      const row = db.tables.workspace_activity[0];
      expect(row.job_id).toBe(JOB_MINE);
      expect("action_item_id" in row || "contact_id" in row).toBe(false);
    } finally {
      db.noTaskColumns = false;
    }
  });

  it("refuses a malformed task id", async () => {
    const token = await pairDevice();
    const out = await (await sendActivity(post("http://x", { segments: [segment({ action_item_id: "nope" })] }, token))).json();
    expect(out.rejected[0].error).toContain("action_item_id");
  });

  it("the picker lists my open tasks, my clients, and jobs", async () => {
    const token = await pairDevice();
    const work = async (qs: string) => (await listWork(new Request(`http://x/api/workspace/work?${qs}`, auth(token)))).json();

    const tasks = (await work("kind=task")).items;
    expect(tasks).toEqual([
      expect.objectContaining({ kind: "task", id: TASK, title: "Collect bank statements", detail: "To do · GSTR-3B", client_name: "Ravi Foods", job_id: JOB_MINE, contact_id: CLIENT, mine: true }),
    ]);

    const clients = (await work("kind=client")).items;
    expect(clients.map((c: Row) => c.id)).toEqual([CLIENT]);
    expect(clients[0]).toMatchObject({ title: "Ravi Foods", detail: "Ravi · 9000000001", contact_id: CLIENT });
    expect((await work("kind=client&scope=all")).items.map((c: Row) => c.id).sort()).toEqual([CLIENT, CLIENT2].sort());

    const jobs = (await work("kind=job")).items;
    expect(jobs).toEqual([expect.objectContaining({ kind: "job", id: JOB_MINE, job_id: JOB_MINE, contact_id: CLIENT2, client_name: "ABC Traders" })]);

    // Restoring the last session: one item by id, never another account's.
    expect((await work(`kind=task&id=${TASK}`)).items).toHaveLength(1);
    expect((await work(`kind=task&id=${TASK_OTHER}`)).items).toEqual([]);
    expect((await listWork(new Request("http://x/api/workspace/work?kind=deal", auth(token)))).status).toBe(400);
    expect((await listWork(new Request("http://x/api/workspace/work?kind=task"))).status).toBe(401);
  });

  it("the owner's report adds time per client and per task", async () => {
    db.role = "owner";
    db.tables.workspace_activity = [
      { user_id: "user-1", account_id: "acc-1", job_id: JOB_MINE, action_item_id: TASK, contact_id: CLIENT, domain: "services.gst.gov.in", category: "portal", started_at: "2026-12-04T05:00:00Z", active_seconds: 600, idle_seconds: 0 },
      { user_id: "user-1", account_id: "acc-1", job_id: null, action_item_id: null, contact_id: CLIENT, domain: "mail.google.com", category: "work", started_at: "2026-12-04T06:00:00Z", active_seconds: 300, idle_seconds: 0 },
    ];
    const body = await (await report(new Request("http://x/api/workspace/report"))).json();
    expect(body.clients).toEqual([{ id: CLIENT, active: 900, portal: 600, name: "Ravi Foods" }]);
    expect(body.tasks).toEqual([{ id: TASK, active: 600, portal: 600, title: "Collect bank statements", client: "Ravi Foods" }]);
  });
});

describe("jobs for the picker", () => {
  it("lists only the device's account", async () => {
    const token = await pairDevice();
    const res = await listJobs(
      new Request(`http://x/api/workspace/jobs?id=${JOB_OTHER_ACCOUNT}`, { headers: { authorization: `Bearer ${token}` } }),
    );
    expect((await res.json()).jobs).toEqual([]);
  });
});

describe("tracked time is owner-only", () => {
  const get = (url: string) => new Request(url);
  it("refuses the report and job time to staff and Team Leaders", async () => {
    for (const role of ["viewer", "agent", "admin"]) {
      db.role = role;
      expect((await report(get("http://x/api/workspace/report"))).status).toBe(403);
      expect((await report(get("http://x/api/workspace/report?format=csv&view=sites"))).status).toBe(403);
      expect((await jobTime(get(`http://x/api/workspace/job-time?job_id=${JOB_MINE}`))).status).toBe(403);
    }
  });

  it("lets the owner see everyone's time", async () => {
    db.role = "owner";
    db.tables.workspace_activity = [
      { user_id: "user-2", account_id: "acc-1", job_id: JOB_MINE, domain: "services.gst.gov.in", category: "portal", started_at: "2026-12-04T05:00:00Z", active_seconds: 600, idle_seconds: 0 },
    ];
    const res = await report(get("http://x/api/workspace/report"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.sites[0]).toMatchObject({ user_id: "user-2", site: "GST portal", active: 600 });
    expect((await jobTime(get(`http://x/api/workspace/job-time?job_id=${JOB_MINE}`))).status).toBe(200);
  });

  it("shows staff and Team Leaders only their own devices", async () => {
    db.tables.workspace_devices = [
      { id: "d1", user_id: "user-1", account_id: "acc-1", device_name: "Mine" },
      { id: "d2", user_id: "user-2", account_id: "acc-1", device_name: "Theirs" },
    ];
    db.role = "admin";
    expect((await (await listDevices()).json()).devices.map((d: Row) => d.id)).toEqual(["d1"]);
    db.role = "owner";
    expect((await (await listDevices()).json()).devices).toHaveLength(2);
  });
});
