import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sendNotification, setVapidDetails, insertSpy, admin } = vi.hoisted(() => ({
  sendNotification: vi.fn(),
  setVapidDetails: vi.fn(),
  insertSpy: vi.fn(),
  admin: { db: null as unknown },
}));
vi.mock("web-push", () => ({ default: { sendNotification, setVapidDetails } }));
vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => admin.db }));

import { resetPushConfigForTests, sendPush } from "./push";
import { insertNotifications } from "./insert";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[] | "missing">) {
  const deleted: Array<{ table: string; ids: unknown[] }> = [];
  const from = (table: string) => {
    let op = "select";
    let payload: unknown = null;
    const filters: Array<[string, unknown[]]> = [];
    const run = () => {
      const t = tables[table];
      if (t === "missing") return { data: null, error: { code: "PGRST205", message: "missing" } };
      if (op === "insert") {
        insertSpy(table, payload);
        return { data: null, error: null };
      }
      const rows = (t ?? []).filter((r) => filters.every(([c, v]) => v.includes(r[c])));
      if (op === "delete") {
        deleted.push({ table, ids: filters[0]?.[1] ?? [] });
        return { data: null, error: null };
      }
      return { data: rows, error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (p: unknown) => ((op = "insert"), (payload = p), b),
      delete: () => ((op = "delete"), b),
      in: (c: string, v: unknown[]) => (filters.push([c, v]), b),
      eq: (c: string, v: unknown) => (filters.push([c, [v]]), b),
      then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
    };
    return b;
  };
  return { db: { from } as never, deleted };
}

const noon = new Date("2026-12-11T06:30:00Z"); // 12:00 India
const subs = [
  { id: "s1", user_id: "asha", endpoint: "https://push.example/1", p256dh: "k1", auth: "a1" },
  { id: "s2", user_id: "asha", endpoint: "https://push.example/2", p256dh: "k2", auth: "a2" },
  { id: "s3", user_id: "lead", endpoint: "https://push.example/3", p256dh: "k3", auth: "a3" },
];

beforeEach(() => {
  process.env.VAPID_PUBLIC_KEY = "pub";
  process.env.VAPID_PRIVATE_KEY = "priv";
  resetPushConfigForTests();
  sendNotification.mockReset().mockResolvedValue({});
  setVapidDetails.mockReset();
  insertSpy.mockReset();
});
afterEach(() => {
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  resetPushConfigForTests();
});

describe("sendPush", () => {
  it("sends to every browser of each person, with a safe link", async () => {
    const f = fakeDb({ push_subscriptions: subs, notification_preferences: [] });
    const n = await sendPush(
      f.db,
      [{ userId: "asha", type: "client_message", title: "💬 Ravi", body: "Hi", link: "https://evil.example", tag: "chat-1" }],
      noon,
    );
    expect(n).toBe(2);
    const [sub, body, opts] = sendNotification.mock.calls[0];
    expect(sub).toEqual({ endpoint: "https://push.example/1", keys: { p256dh: "k1", auth: "a1" } });
    expect(JSON.parse(body)).toEqual({ title: "💬 Ravi", body: "Hi", link: "/dashboard", tag: "chat-1", silent: false });
    expect(opts).toMatchObject({ urgency: "high" });
  });

  it("follows each person's settings: switches, quiet hours, sound", async () => {
    const f = fakeDb({
      push_subscriptions: subs,
      notification_preferences: [
        { user_id: "asha", tasks: false },
        { user_id: "lead", sound: false },
      ],
    });
    await sendPush(
      f.db,
      [
        { userId: "asha", type: "task_assigned", title: "Task", link: "/tasks" },
        { userId: "lead", type: "task_assigned", title: "Task", link: "/tasks" },
      ],
      noon,
    );
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sendNotification.mock.calls[0][1])).toMatchObject({ link: "/tasks", silent: true });

    sendNotification.mockClear();
    const q = fakeDb({ push_subscriptions: subs, notification_preferences: [{ user_id: "lead", quiet_from: "11:00", quiet_to: "13:00" }] });
    expect(await sendPush(q.db, [{ userId: "lead", type: "client_message", title: "x" }], noon)).toBe(0);
  });

  it("forgets browsers that have gone away", async () => {
    sendNotification.mockImplementation(async (s: { endpoint: string }) => {
      if (s.endpoint.endsWith("/1")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      return {};
    });
    const f = fakeDb({ push_subscriptions: subs, notification_preferences: [] });
    expect(await sendPush(f.db, [{ userId: "asha", type: "system", title: "x" }], noon)).toBe(1);
    expect(f.deleted).toEqual([{ table: "push_subscriptions", ids: ["s1"] }]);
  });

  it("does nothing without keys or before migration 104, and never throws", async () => {
    delete process.env.VAPID_PRIVATE_KEY;
    resetPushConfigForTests();
    const f = fakeDb({ push_subscriptions: subs, notification_preferences: [] });
    expect(await sendPush(f.db, [{ userId: "asha", type: "system", title: "x" }], noon)).toBe(0);

    process.env.VAPID_PRIVATE_KEY = "priv";
    resetPushConfigForTests();
    const m = fakeDb({ push_subscriptions: "missing", notification_preferences: "missing" });
    expect(await sendPush(m.db, [{ userId: "asha", type: "system", title: "x" }], noon)).toBe(0);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});

describe("insertNotifications", () => {
  it("saves the rows like a plain insert, then pushes them", async () => {
    admin.db = fakeDb({ push_subscriptions: subs, notification_preferences: [] }).db;
    const f = fakeDb({ notifications: [] });
    const res = await insertNotifications(f.db, { user_id: "lead", type: "system", title: "Quote accepted", link: "/quotations" });
    expect(res.error).toBeNull();
    expect(insertSpy).toHaveBeenCalledWith("notifications", { user_id: "lead", type: "system", title: "Quote accepted", link: "/quotations" });
    await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
  });
});
