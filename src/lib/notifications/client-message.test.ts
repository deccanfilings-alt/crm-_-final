import { describe, expect, it } from "vitest";

import { alertText, notifyClientMessage, pickRecipients, previewText } from "./client-message";
import { DEFAULT_PREFERENCES, inQuietHours, parsePreferences, shouldPopUp, fromRow } from "./preferences";

const members = [
  { user_id: "owner", account_role: "owner" },
  { user_id: "lead", account_role: "admin" },
  { user_id: "asha", account_role: "agent" },
  { user_id: "guest", account_role: "viewer" },
];

describe("pickRecipients", () => {
  it("the assigned person first, then the client's handler", () => {
    expect(pickRecipients({ assignedAgentId: "asha", handledBy: "lead", members })).toEqual({ reason: "my_chat", userIds: ["asha"] });
    expect(pickRecipients({ assignedAgentId: null, handledBy: "lead", members })).toEqual({ reason: "my_client", userIds: ["lead"] });
  });

  it("nobody: owner, Team Leaders and Team Members, not viewers", () => {
    expect(pickRecipients({ assignedAgentId: null, handledBy: null, members })).toEqual({ reason: "unassigned", userIds: ["owner", "lead", "asha"] });
    // Someone who left the team counts as nobody.
    expect(pickRecipients({ assignedAgentId: "gone", handledBy: null, members }).reason).toBe("unassigned");
  });
});

describe("alert text", () => {
  it("previews text and media", () => {
    expect(previewText("  Hello   there ", "text")).toBe("Hello there");
    expect(previewText(null, "image")).toBe("📷 Photo");
    expect(previewText("x".repeat(300), "text")).toHaveLength(140);
  });
  it("counts messages and marks unassigned chats", () => {
    expect(alertText("Ravi Foods", 1, "Hi", "my_chat")).toEqual({ title: "💬 Ravi Foods", body: "Hi" });
    expect(alertText("", 3, "Any update?", "unassigned")).toEqual({ title: "💬 Unassigned · A client", body: "3 new messages · Any update?" });
  });
});

describe("preferences", () => {
  it("checks settings from a request", () => {
    expect(parsePreferences({ tasks: false, quiet_from: "21:00", quiet_to: "08:00" })).toEqual({
      ok: true,
      value: { ...DEFAULT_PREFERENCES, tasks: false, quiet_from: "21:00", quiet_to: "08:00" },
    });
    expect(parsePreferences({ sound: "no" }).ok).toBe(false);
    expect(parsePreferences({ quiet_from: "21:00" }).ok).toBe(false);
    expect(parsePreferences({ quiet_from: "25:00", quiet_to: "08:00" }).ok).toBe(false);
    expect(parsePreferences({ quiet_from: "09:00", quiet_to: "09:00" }).ok).toBe(false);
  });

  it("reads database rows (time columns come back as HH:MM:SS)", () => {
    expect(fromRow({ sound: false, quiet_from: "21:00:00", quiet_to: "08:00:00" })).toMatchObject({ sound: false, quiet_from: "21:00", quiet_to: "08:00" });
    expect(fromRow(null)).toEqual(DEFAULT_PREFERENCES);
  });

  it("quiet hours, including overnight", () => {
    const night = { quiet_from: "21:00", quiet_to: "08:00" };
    expect(inQuietHours(night, "22:30")).toBe(true);
    expect(inQuietHours(night, "07:59")).toBe(true);
    expect(inQuietHours(night, "08:00")).toBe(false);
    expect(inQuietHours({ quiet_from: "13:00", quiet_to: "14:00" }, "13:30")).toBe(true);
    expect(inQuietHours({ quiet_from: null, quiet_to: null }, "13:30")).toBe(false);
  });

  it("pop-ups follow the switches and quiet hours", () => {
    const noon = new Date("2026-12-11T06:30:00Z"); // 12:00 India
    expect(shouldPopUp({ ...DEFAULT_PREFERENCES, team_chat: false }, "team_message", noon)).toBe(false);
    expect(shouldPopUp({ ...DEFAULT_PREFERENCES, tasks: false }, "task_assigned", noon)).toBe(false);
    expect(shouldPopUp({ ...DEFAULT_PREFERENCES, tasks: false }, "client_message", noon)).toBe(true);
    expect(shouldPopUp({ ...DEFAULT_PREFERENCES, quiet_from: "11:00", quiet_to: "13:00" }, "client_message", noon)).toBe(false);
  });
});

// ---------------------------------------------------------------
// notifyClientMessage against a small fake database
// ---------------------------------------------------------------
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>, opts: { noPrefsTable?: boolean } = {}) {
  const writes: Array<{ table: string; op: string; payload: Row; filters: Array<[string, unknown]> }> = [];
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    let op = "select";
    let payload: Row = {};
    const get = (r: Row, c: string) => (c.startsWith("metadata->>") ? (r.metadata as Row | undefined)?.[c.slice(11)] : r[c]);
    const rows = () => (tables[table] ?? []).filter((r) => filters.every(([c, v]) => (Array.isArray(v) ? v.includes(get(r, c)) : get(r, c) === v)));
    const run = () => {
      if (table === "notification_preferences" && opts.noPrefsTable) return { data: null, error: { code: "42P01", message: "missing" } };
      if (op === "insert") {
        writes.push({ table, op, payload, filters });
        (tables[table] ??= []).push({ id: `n${(tables[table]?.length ?? 0) + 1}`, ...payload });
        return { data: null, error: null };
      }
      if (op === "update") {
        writes.push({ table, op, payload, filters });
        rows().forEach((r) => Object.assign(r, payload));
        return { data: null, error: null };
      }
      return { data: rows(), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      insert: (p: Row) => ((op = "insert"), (payload = p), b),
      update: (p: Row) => ((op = "update"), (payload = p), b),
      eq: (c: string, v: unknown) => (filters.push([c, v]), b),
      in: (c: string, v: unknown[]) => (filters.push([c, v]), b),
      order: () => b,
      limit: () => b,
      maybeSingle: async () => {
        const r = run();
        return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error };
      },
      then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
    };
    return b;
  };
  return { db: { from } as never, writes, tables };
}

describe("notifyClientMessage", () => {
  const base = { accountId: "acc", conversationId: "conv-1", contactId: "c1", clientName: "Ravi Foods", text: "Hello", type: "text" };

  it("alerts the assigned person once per chat, counting messages", async () => {
    const f = fakeDb({ profiles: members.map((m) => ({ ...m, account_id: "acc" })), contacts: [{ id: "c1", handled_by: null }], notifications: [] });
    await notifyClientMessage(f.db, { ...base, assignedAgentId: "asha" });
    await notifyClientMessage(f.db, { ...base, assignedAgentId: "asha", text: "Any update?" });
    expect(f.tables.notifications).toHaveLength(1);
    expect(f.tables.notifications[0]).toMatchObject({
      user_id: "asha",
      type: "client_message",
      link: "/inbox?c=conv-1",
      title: "💬 Ravi Foods",
      body: "2 new messages · Any update?",
      metadata: { conversation_id: "conv-1", count: 2, reason: "my_chat" },
    });

    // Once read, the next message starts a fresh alert.
    f.tables.notifications[0].read = true;
    await notifyClientMessage(f.db, { ...base, assignedAgentId: "asha" });
    expect(f.tables.notifications).toHaveLength(2);
  });

  it("unassigned: the team, minus anyone who turned it off; works before migration 103", async () => {
    const f = fakeDb({
      profiles: members.map((m) => ({ ...m, account_id: "acc" })),
      contacts: [{ id: "c1", handled_by: null }],
      notifications: [],
      notification_preferences: [{ user_id: "lead", client_unassigned: false }],
    });
    const out = await notifyClientMessage(f.db, { ...base, assignedAgentId: null });
    expect(out).toEqual({ notified: 2, reason: "unassigned" });
    expect(f.tables.notifications.map((n) => n.user_id).sort()).toEqual(["asha", "owner"]);

    const g = fakeDb({ profiles: members.map((m) => ({ ...m, account_id: "acc" })), contacts: [{ id: "c1", handled_by: "lead" }], notifications: [] }, { noPrefsTable: true });
    expect(await notifyClientMessage(g.db, { ...base, assignedAgentId: null })).toEqual({ notified: 1, reason: "my_client" });
  });
});
