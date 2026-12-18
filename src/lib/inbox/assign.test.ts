import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ rows: [] as unknown[], error: null as null | { message: string } }));
vi.mock("@/lib/notifications/insert", () => ({
  insertNotifications: async (_db: unknown, rows: unknown) => {
    sent.rows.push(rows);
    return { error: sent.error };
  },
}));

import { assignConversation, assignedNotice } from "./assign";

const ACC = "acc-1";
const CONV = "c-1";
const ME = "u-me";
const ASHA = "u-asha";

interface World {
  conv: { id: string; account_id: string; assigned_agent_id: string | null; contact: { name: string | null; phone: string } } | null;
  members: Record<string, string>;
  rlsAllows: boolean;
  updates: unknown[];
}
let w: World;

/** A tiny stand-in for the query builder: records filters, answers from `w`. */
function client(kind: "admin" | "user") {
  return {
    from(table: string) {
      const f: Record<string, unknown> = {};
      let update: unknown = null;
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => ((f[col] = val), q),
        update: (u: unknown) => ((update = u), q),
        maybeSingle: async () => {
          if (table === "conversations" && update !== null) {
            if (kind !== "user") throw new Error("must save with the user's client");
            w.updates.push(update);
            return { data: w.rlsAllows ? { id: CONV } : null, error: null };
          }
          if (table === "conversations") {
            const ok = w.conv && f.id === w.conv.id && f.account_id === w.conv.account_id;
            return { data: ok ? w.conv : null, error: null };
          }
          if (table === "profiles") {
            const id = f.user_id as string;
            if (f.account_id && f.account_id !== ACC) return { data: null, error: null };
            return { data: id in w.members ? { user_id: id, full_name: w.members[id] } : null, error: null };
          }
          return { data: null, error: null };
        },
      };
      return q;
    },
  } as never;
}

const run = (agentId: string | null, actorId = ME) =>
  assignConversation({ db: client("user"), admin: client("admin"), accountId: ACC, actorId, conversationId: CONV, agentId });

beforeEach(() => {
  sent.rows = [];
  sent.error = null;
  w = {
    conv: { id: CONV, account_id: ACC, assigned_agent_id: null, contact: { name: "Ravi Traders", phone: "+91 98" } },
    members: { [ME]: "Front Desk", [ASHA]: "Asha" },
    rlsAllows: true,
    updates: [],
  };
});

describe("assignConversation", () => {
  it("saves the assignment and alerts the new person (bell + push)", async () => {
    expect(await run(ASHA)).toEqual({ ok: true, changed: true, notified: true });
    expect(w.updates).toEqual([{ assigned_agent_id: ASHA }]);
    expect(sent.rows).toEqual([
      expect.objectContaining({
        account_id: ACC,
        user_id: ASHA,
        type: "conversation_assigned",
        title: "Chat assigned to you: Ravi Traders",
        body: "Front Desk assigned this chat to you. Open it to reply.",
        link: `/inbox?c=${CONV}`,
        read: false,
        metadata: expect.objectContaining({ conversation_id: CONV, assigned_by: ME }),
      }),
    ]);
  });

  it("no alert when assigning to yourself, unassigning, or no change", async () => {
    expect(await run(ME)).toEqual({ ok: true, changed: true, notified: false });
    w.conv!.assigned_agent_id = ASHA;
    expect(await run(ASHA)).toEqual({ ok: true, changed: false, notified: false });
    expect(await run(null)).toEqual({ ok: true, changed: true, notified: false });
    expect(sent.rows).toEqual([]);
  });

  it("refuses someone outside the team, a chat from another account, or what RLS blocks", async () => {
    expect(await run("u-stranger")).toMatchObject({ ok: false, status: 400 });
    w.conv!.account_id = "acc-other";
    expect(await run(ASHA)).toMatchObject({ ok: false, status: 404 });
    w.conv!.account_id = ACC;
    w.rlsAllows = false;
    expect(await run(ASHA)).toMatchObject({ ok: false, status: 403 });
    expect(sent.rows).toEqual([]);
  });

  it("still counts as assigned when the alert can't be saved", async () => {
    sent.error = { message: "boom" };
    expect(await run(ASHA)).toEqual({ ok: true, changed: true, notified: false });
    expect(w.updates).toHaveLength(1);
  });

  it("names the chat by phone when there's no name", async () => {
    w.conv!.contact = { name: null, phone: "+91 98" };
    await run(ASHA);
    expect((sent.rows[0] as { title: string }).title).toBe("Chat assigned to you: +91 98");
  });
});

describe("assignedNotice", () => {
  it("falls back to 'A teammate'", () => {
    expect(assignedNotice("Ravi", null).body).toBe("A teammate assigned this chat to you. Open it to reply.");
  });
});
