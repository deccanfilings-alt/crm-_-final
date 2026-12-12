import { describe, expect, it } from "vitest";
import { mergeRead, seenForMyLatest, seenLabel } from "./seen";

const msg = (id: string, sender_id: string, created_at: string) => ({ id, sender_id, created_at });

describe("seenForMyLatest", () => {
  const messages = [
    msg("1", "me", "2026-12-12T10:00:00Z"),
    msg("2", "ravi", "2026-12-12T10:01:00Z"),
    msg("3", "me", "2026-12-12T10:05:00Z"),
  ];

  it("lists who read at or after my newest message, first reader first", () => {
    const r = seenForMyLatest(
      messages,
      [
        { user_id: "meena", last_read_at: "2026-12-12T10:09:00Z" },
        { user_id: "ravi", last_read_at: "2026-12-12T10:05:00Z" },
        { user_id: "old", last_read_at: "2026-12-12T10:04:59Z" },
        { user_id: "me", last_read_at: "2026-12-12T10:10:00Z" },
      ],
      "me",
    );
    expect(r?.messageId).toBe("3");
    expect(r?.readers.map((x) => x.user_id)).toEqual(["ravi", "meena"]);
  });

  it("is null when nobody has seen it, or I sent nothing", () => {
    expect(seenForMyLatest(messages, [{ user_id: "ravi", last_read_at: "2026-12-12T10:02:00Z" }], "me")).toBeNull();
    expect(seenForMyLatest([msg("2", "ravi", "2026-12-12T10:01:00Z")], [], "me")).toBeNull();
    expect(seenForMyLatest(messages, [], null)).toBeNull();
  });
});

describe("seenLabel", () => {
  it("says Seen in a DM and names people in a channel", () => {
    expect(seenLabel(["Ravi"], true)).toBe("Seen");
    expect(seenLabel([], false)).toBe("");
    expect(seenLabel(["Ravi"], false)).toBe("Seen by Ravi");
    expect(seenLabel(["Ravi", "Meena"], false)).toBe("Seen by Ravi and Meena");
    expect(seenLabel(["Ravi", "Meena", "Jay"], false)).toBe("Seen by Ravi, Meena and 1 other");
    expect(seenLabel(["Ravi", "Meena", "Jay", "Asha"], false)).toBe("Seen by Ravi, Meena and 2 others");
  });
});

describe("mergeRead", () => {
  it("only moves a read time forward", () => {
    const reads = [{ user_id: "ravi", last_read_at: "2026-12-12T10:05:00Z" }];
    expect(mergeRead(reads, { user_id: "ravi", last_read_at: "2026-12-12T10:01:00Z" })).toBe(reads);
    expect(mergeRead(reads, { user_id: "ravi", last_read_at: "2026-12-12T10:06:00Z" })[0].last_read_at).toBe("2026-12-12T10:06:00Z");
    expect(mergeRead(reads, { user_id: "jay", last_read_at: "2026-12-12T10:06:00Z" })).toHaveLength(2);
  });
});
