import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notifications/push", () => ({ sendPush: vi.fn(async () => 0) }));

import { notifyRoomMessage, roomAlertText, roomPreview, type RoomMessage } from "./notify";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    const checks: Array<(r: Row) => boolean> = [];
    let op = "select";
    let payload: Row = {};
    const get = (r: Row, c: string) => (c.startsWith("metadata->>") ? (r.metadata as Row | undefined)?.[c.slice(11)] : r[c]);
    const rows = () =>
      (tables[table] ?? []).filter((r) => filters.every(([c, v]) => get(r, c) === v) && checks.every((f) => f(r)));
    const run = () => {
      if (op === "insert") {
        (tables[table] ??= []).push({ id: `n${(tables[table]?.length ?? 0) + 1}`, ...payload });
        return { data: null, error: null };
      }
      if (op === "update") {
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
      in: (c: string, v: unknown[]) => (checks.push((r) => v.includes(r[c])), b),
      gt: (c: string, v: string) => (checks.push((r) => String(r[c] ?? "") > v), b),
      order: () => b,
      limit: () => b,
      maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
      then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
    };
    return b;
  };
  return { db: { from } as never, tables };
}

const people = ["asha", "ravi", "lead", "owner"].map((user_id) => ({ user_id, account_id: "acc" }));
const base: RoomMessage = {
  accountId: "acc",
  roomId: "general",
  roomName: "general",
  isDirect: false,
  isPrivate: false,
  dmUserIds: null,
  senderId: "asha",
  senderName: "Asha",
  content: "Lunch at 1?",
  messageId: "m1",
  mentionedUserIds: [],
};

describe("team chat alerts", () => {
  it("text: channel shows who wrote; direct shows the person", () => {
    expect(roomAlertText(base, 1, "Hi")).toEqual({ title: "💬 #general", body: "Asha: Hi" });
    expect(roomAlertText({ ...base, isDirect: true }, 3, "Hi")).toEqual({ title: "💬 Asha", body: "3 new messages · Hi" });
    expect(roomPreview("Call @{contact:0f0e-1a:Ravi Foods}  now")).toBe("Call @Ravi Foods now");
  });

  it("channel: everyone but the sender and the @mentioned, one alert each, counting", async () => {
    const f = fakeDb({ profiles: people, notifications: [] });
    expect(await notifyRoomMessage(f.db, { ...base, mentionedUserIds: ["lead"] })).toBe(2);
    await notifyRoomMessage(f.db, { ...base, senderId: "ravi", senderName: "Ravi", content: "Yes", messageId: "m2" });
    const forOwner = f.tables.notifications.filter((n) => n.user_id === "owner");
    expect(forOwner).toHaveLength(1);
    expect(forOwner[0]).toMatchObject({
      type: "team_message",
      title: "💬 #general",
      body: "2 new messages · Ravi: Yes",
      link: "/team-chat?room=general&m=m2",
      metadata: { room_id: "general", count: 2 },
    });
    expect(f.tables.notifications.some((n) => n.user_id === "asha" && (n.metadata as Row).count === 1)).toBe(true);
  });

  it("direct: only the other person; private channel: only its members", async () => {
    const f = fakeDb({ profiles: people, notifications: [], team_room_members: [{ room_id: "secret", user_id: "lead" }, { room_id: "secret", user_id: "asha" }] });
    await notifyRoomMessage(f.db, { ...base, isDirect: true, roomId: "dm1", dmUserIds: ["asha", "ravi"] });
    await notifyRoomMessage(f.db, { ...base, isPrivate: true, roomId: "secret", roomName: "secret" });
    expect(f.tables.notifications.map((n) => `${n.user_id}:${(n.metadata as Row).room_id}`).sort()).toEqual(["lead:secret", "ravi:dm1"]);
  });

  it("a read alert is not reused", async () => {
    const f = fakeDb({ profiles: people, notifications: [] });
    await notifyRoomMessage(f.db, { ...base, isDirect: true, roomId: "dm1", dmUserIds: ["asha", "ravi"] });
    f.tables.notifications[0].read = true;
    await notifyRoomMessage(f.db, { ...base, isDirect: true, roomId: "dm1", dmUserIds: ["asha", "ravi"] });
    expect(f.tables.notifications).toHaveLength(2);
  });

  it("muted people get no alert (until the mute ends)", async () => {
    const { db, tables } = fakeDb({
      profiles: people,
      notifications: [],
      team_room_prefs: [
        { user_id: "ravi", room_id: "general", muted_until: "9999-12-31T00:00:00.000Z" },
        { user_id: "lead", room_id: "general", muted_until: "2000-01-01T00:00:00.000Z" },
      ],
    });
    await notifyRoomMessage(db, base);
    expect(tables.notifications.map((n) => n.user_id).sort()).toEqual(["lead", "owner"]);
  });

  it("thread reply: only the people in the thread, one alert per thread", async () => {
    const f = fakeDb({ profiles: people, notifications: [] });
    const reply = { ...base, threadId: "root1", audience: ["ravi", "owner"], content: "*Done*", messageId: "r1" };
    expect(await notifyRoomMessage(f.db, reply)).toBe(2);
    await notifyRoomMessage(f.db, { ...reply, messageId: "r2", content: "Filed" });
    const forOwner = f.tables.notifications.filter((n) => n.user_id === "owner");
    expect(forOwner).toHaveLength(1);
    expect(forOwner[0]).toMatchObject({
      type: "team_thread",
      title: "🧵 Thread in #general",
      body: "2 new replies · Asha: Filed",
      link: "/team-chat?room=general&m=root1&thread=root1",
      metadata: { thread_id: "root1", count: 2 },
    });
    expect(f.tables.notifications.some((n) => n.user_id === "lead")).toBe(false);
    expect(roomPreview("*Due* _today_")).toBe("Due today");
  });
});
