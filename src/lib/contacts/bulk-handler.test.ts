import { describe, expect, it } from "vitest";

import { countByPerson, matchesActivity, matchesBasic, parseFilters, planBulk, summarizeHistory, type ClientRow } from "./bulk-handler";

const R = "00000000-0000-4000-8000-00000000000a";
const S = "00000000-0000-4000-8000-00000000000b";
const GONE = "00000000-0000-4000-8000-00000000000f";
const NOW = Date.parse("2026-12-08T10:00:00Z");

describe("parseFilters", () => {
  it("defaults to clients nobody handles", () => {
    expect(parseFilters(undefined)).toEqual({ handled: "empty" });
  });
  it("reads every filter", () => {
    expect(parseFilters({ source: "ads", tag_id: R, active_within_months: 12, handled: "any" })).toEqual({
      source: "ads",
      tagId: R,
      activeWithinMonths: 12,
      handled: "any",
    });
  });
  it("refuses nonsense", () => {
    expect(parseFilters({ source: "tv" })).toBeNull();
    expect(parseFilters({ handled: "maybe" })).toBeNull();
    expect(parseFilters({ active_within_months: 0 })).toBeNull();
    expect(parseFilters({ active_within_months: 12, inactive_for_months: 12 })).toBeNull();
    expect(parseFilters({ tag_id: "x" })).toBeNull();
  });
});

describe("history and suggestions", () => {
  const h = summarizeHistory(
    [
      { contactId: "c1", at: "2026-01-05T00:00:00Z", kind: "job", userId: R },
      { contactId: "c1", at: "2026-06-01T00:00:00Z", kind: "chat", userId: S },
      { contactId: "c1", at: "2026-11-01T12:00:00Z", kind: "invoice", userId: null },
      { contactId: "c2", at: "2026-10-01T00:00:00Z", kind: "chat", userId: GONE },
      { contactId: "c2", at: "2024-01-01T00:00:00Z", kind: "job", userId: R },
      { contactId: "c3", at: "2025-01-01T00:00:00Z", kind: "chat", userId: null },
    ],
    new Set([R, S]),
  );

  it("suggests the person on the most recent job or chat; invoices name nobody", () => {
    expect(h.get("c1")?.suggested).toMatchObject({ userId: S, kind: "chat" });
    expect(h.get("c1")?.lastActivity).toBe(Date.parse("2026-11-01T12:00:00Z"));
  });
  it("skips people who left the team", () => {
    expect(h.get("c2")?.suggested).toMatchObject({ userId: R, kind: "job" });
  });
  it("no named person, no suggestion", () => {
    expect(h.get("c3")?.suggested).toBeNull();
  });

  it("last-activity filters", () => {
    expect(matchesActivity(h.get("c1")?.lastActivity, { handled: "any", activeWithinMonths: 12 }, NOW)).toBe(true);
    expect(matchesActivity(h.get("c3")?.lastActivity, { handled: "any", activeWithinMonths: 12 }, NOW)).toBe(false);
    expect(matchesActivity(undefined, { handled: "any", activeWithinMonths: 12 }, NOW)).toBe(false);
    expect(matchesActivity(h.get("c3")?.lastActivity, { handled: "any", inactiveForMonths: 12 }, NOW)).toBe(true);
    expect(matchesActivity(undefined, { handled: "any", inactiveForMonths: 12 }, NOW)).toBe(true);
  });
});

describe("matchesBasic", () => {
  const c = (over: Partial<ClientRow>): ClientRow => ({ id: "x", name: null, handled_by: null, source: null, ...over });
  it("handled and source", () => {
    expect(matchesBasic(c({ handled_by: R }), { handled: "empty" })).toBe(false);
    expect(matchesBasic(c({}), { handled: "set" })).toBe(false);
    expect(matchesBasic(c({ source: "ads" }), { handled: "any", source: "ads" })).toBe(true);
    expect(matchesBasic(c({ source: "ads" }), { handled: "any", source: "none" })).toBe(false);
    expect(matchesBasic(c({}), { handled: "any", source: "none" })).toBe(true);
  });
});

describe("planBulk", () => {
  const clients: ClientRow[] = [
    { id: "c1", name: "One", handled_by: null, source: null },
    { id: "c2", name: "Two", handled_by: S, source: null },
    { id: "c3", name: "Three", handled_by: R, source: null },
  ];

  it("never overwrites a handler unless asked", () => {
    const p = planBulk(clients, { mode: "set", handlerId: R, replaceExisting: false, history: new Map() });
    expect(p.changes.map((c) => c.contact_id)).toEqual(["c1"]);
    expect(p.skipped).toEqual({ has_handler: 1, already: 1, no_history: 0 });
  });

  it("replaces when 'replace existing' is ticked", () => {
    const p = planBulk(clients, { mode: "set", handlerId: R, replaceExisting: true, history: new Map() });
    expect(p.changes).toEqual([
      { contact_id: "c1", name: "One", from: null, to: R },
      { contact_id: "c2", name: "Two", from: S, to: R },
    ]);
  });

  it("suggested: each client's own person; no history = skipped", () => {
    const history = new Map([["c1", { lastActivity: 1, suggested: { userId: S, kind: "job" as const, at: "2026-01-01" } }]]);
    const p = planBulk(clients, { mode: "suggested", replaceExisting: false, history });
    expect(p.changes).toEqual([{ contact_id: "c1", name: "One", from: null, to: S, why: "job" }]);
    expect(p.skipped.no_history).toBe(2);
    expect(countByPerson(p.changes)).toEqual([{ user_id: S, count: 1 }]);
  });
});
