import { describe, expect, it } from "vitest";

import { guessColumns, matchStaff, parseCsv, phoneKey, planImport, type ContactRow } from "./handler-import";

describe("parseCsv", () => {
  it("reads quotes, escaped quotes, line breaks in quotes and a BOM", () => {
    const rows = parseCsv('﻿Name,Phone,Handled By\r\n"Rao, K","98480 22338",Renuka\n"Say ""hi""","line\nbreak",Ravi\n\n');
    expect(rows).toEqual([
      ["Name", "Phone", "Handled By"],
      ["Rao, K", "98480 22338", "Renuka"],
      ['Say "hi"', "line\nbreak", "Ravi"],
    ]);
  });
  it("reads semicolon and tab files", () => {
    expect(parseCsv("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("guessColumns", () => {
  it("prefers phone, then email, then name", () => {
    expect(guessColumns(["Client Name", "Mobile No", "Handled By"])).toEqual({ client: 1, matchBy: "phone", staff: 2 });
    expect(guessColumns(["Customer", "E-mail", "Staff"])).toEqual({ client: 1, matchBy: "email", staff: 2 });
    expect(guessColumns(["Client", "Executive"])).toEqual({ client: 0, matchBy: "name", staff: 1 });
    expect(guessColumns(["x", "y"]).staff).toBe(-1);
  });
});

it("phoneKey keeps the last 10 digits", () => {
  expect(phoneKey("+91 98480-22338")).toBe("9848022338");
  expect(phoneKey("09848022338")).toBe("9848022338");
  expect(phoneKey("12345")).toBeNull();
});

const members = [
  { user_id: "u-ren", full_name: "Renuka Sharma", email: "renuka@x.in" },
  { user_id: "u-ravi", full_name: "Ravi Kumar", email: "ravi@x.in" },
  { user_id: "u-ravt", full_name: "Ravi Teja", email: "rt@x.in" },
];

describe("matchStaff", () => {
  it("matches full name, email, a unique first name, or a chosen person", () => {
    expect(matchStaff("renuka  sharma", members)).toEqual({ user_id: "u-ren", how: "name" });
    expect(matchStaff("RT@x.in", members)).toEqual({ user_id: "u-ravt", how: "email" });
    expect(matchStaff("Renuka", members)).toEqual({ user_id: "u-ren", how: "first name" });
    expect(matchStaff("Ravi", members)).toEqual({ user_id: null, how: null }); // two Ravis
    expect(matchStaff("Ravi", members, { Ravi: "u-ravi" })).toEqual({ user_id: "u-ravi", how: "chosen" });
    expect(matchStaff("Renuka", members, { Renuka: "skip" })).toEqual({ user_id: null, how: "skipped" });
    expect(matchStaff("Old Staff", members, { "Old Staff": "not-a-member" })).toEqual({ user_id: null, how: null });
  });
});

describe("planImport", () => {
  const contacts: ContactRow[] = [
    { id: "c1", name: "A", phone: "919848022338", email: null, handled_by: null },
    { id: "c2", name: "B", phone: "9000000002", email: null, handled_by: "u-ravi" },
    { id: "c3", name: "C", phone: "9000000003", email: null, handled_by: "u-ren" },
    { id: "c4", name: "D", phone: "9000000004", email: null, handled_by: null },
    { id: "c5", name: "E1", phone: "9000000005", email: null, handled_by: null },
    { id: "c6", name: "E2", phone: "+91 90000 00005", email: null, handled_by: null },
  ];
  const rows = [
    { client: "98480 22338", staff: "Renuka" }, // c1: set
    { client: "98480 22338", staff: "Renuka Sharma" }, // same again: fine
    { client: "9000000002", staff: "Renuka" }, // c2: has a handler
    { client: "9000000003", staff: "Renuka" }, // c3: already
    { client: "9000000004", staff: "Renuka" }, // c4: conflict…
    { client: "9000000004", staff: "Ravi Kumar" }, // …with this
    { client: "9000000005", staff: "Renuka" }, // two clients share it
    { client: "9111111111", staff: "Renuka" }, // not in CRM
    { client: "9000000004", staff: "Gone Person" }, // unknown staff
    { client: "", staff: "Renuka" }, // blank
  ];

  it("plans only safe changes and explains every skip", () => {
    const p = planImport(rows, { matchBy: "phone", contacts, members, replaceExisting: false });
    expect(p.changes).toEqual([{ contact_id: "c1", name: "A", from: null, to: "u-ren" }]);
    expect(p.skipped).toEqual({ blank: 1, not_found: 1, ambiguous: 1, unknown_staff: 1, conflict: 2, already: 1, has_handler: 1 });
    expect(p.not_found_sample).toEqual(["9111111111"]);
    expect(p.conflict_sample).toEqual(["D"]);
    expect(p.staff.find((s) => s.text === "Gone Person")).toMatchObject({ rows: 1, user_id: null });
  });

  it("replaces existing handlers only when asked", () => {
    const p = planImport(rows, { matchBy: "phone", contacts, members, replaceExisting: true });
    expect(p.changes.map((c) => c.contact_id).sort()).toEqual(["c1", "c2"]);
  });

  it("matches by name and email too", () => {
    const byName = planImport([{ client: " a ", staff: "Ravi Kumar" }], { matchBy: "name", contacts, members, replaceExisting: false });
    expect(byName.changes).toEqual([{ contact_id: "c1", name: "A", from: null, to: "u-ravi" }]);
    const byEmail = planImport([{ client: "X@Y.com", staff: "Ravi Kumar" }], {
      matchBy: "email",
      contacts: [{ id: "e", name: null, phone: null, email: "x@y.com", handled_by: null }],
      members,
      replaceExisting: false,
    });
    expect(byEmail.changes).toHaveLength(1);
  });
});
