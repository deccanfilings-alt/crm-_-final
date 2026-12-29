import { describe, expect, it } from "vitest";
import { isTick, matchFiling, matchFilings, parseStart, planComplianceImport, type ImportType } from "./import";

const types: ImportType[] = [
  { id: "g1m", code: "GSTR1_M", name: "GSTR-1 (monthly)", active: true, rule: { kind: "monthly" } },
  { id: "g1q", code: "GSTR1_Q", name: "GSTR-1 (QRMP, quarterly)", active: true, rule: { kind: "quarterly" } },
  { id: "g3m", code: "GSTR3B_M", name: "GSTR-3B (monthly)", active: true, rule: { kind: "monthly" } },
  { id: "tds", code: "TDS_PAY", name: "TDS payment", active: true, rule: { kind: "monthly" } },
  { id: "old", code: "OLD", name: "Old filing", active: false, rule: { kind: "yearly" } },
];

describe("matchFiling", () => {
  it("by code or full name, any case and punctuation", () => {
    expect(matchFiling("gstr1_q", types).type_id).toBe("g1q");
    expect(matchFiling("GSTR-1 (QRMP, quarterly)", types).type_id).toBe("g1q");
    expect(matchFiling("tds payment", types).type_id).toBe("tds");
  });
  it("short name: monthly when several fit, marked as a guess", () => {
    expect(matchFiling("GSTR-1", types)).toMatchObject({ type_id: "g1m", guessed: true });
    expect(matchFiling("GSTR 3B", types)).toMatchObject({ type_id: "g3m", guessed: false });
  });
  it("switched-off and unknown filings don't match", () => {
    expect(matchFiling("Old filing", types).type_id).toBeNull();
    expect(matchFiling("Shop licence", types).type_id).toBeNull();
  });
});

describe("matchFilings", () => {
  it("splits on ; | and new lines, keeps commas inside names", () => {
    expect(matchFilings("GSTR-1 (QRMP, quarterly); TDS payment", types).map((f) => f.type_id)).toEqual(["g1q", "tds"]);
  });
  it("falls back to commas", () => {
    expect(matchFilings("GSTR 3B, TDS payment", types).map((f) => f.type_id)).toEqual(["g3m", "tds"]);
  });
});

describe("parseStart / isTick", () => {
  it("reads dates", () => {
    expect(parseStart("", "2026-12-14")).toBe("2026-12-14");
    expect(parseStart("2026-04-01", "x")).toBe("2026-04-01");
    expect(parseStart("1/4/2026", "x")).toBe("2026-04-01");
    expect(parseStart("31/02/2026", "x")).toBeNull();
    expect(parseStart("April", "x")).toBeNull();
  });
  it("ticks", () => {
    expect(["Y", "yes", "1", "✓", "x"].every(isTick)).toBe(true);
    expect(["", "no", "0", "n"].some(isTick)).toBe(false);
  });
});

describe("planComplianceImport", () => {
  const contacts = [
    { id: "c1", name: "Ravi Traders", phone: "+91 98480 22338" },
    { id: "c2", name: "Sita Stores", phone: "9000000001" },
    { id: "c3", name: "Sita Stores", phone: "9000000002" },
  ];
  const members = [{ user_id: "u1", full_name: "Anil Kumar", email: "anil@x.in" }];
  const row = (x: Partial<Parameters<typeof planComplianceImport>[0][number]>) => ({ line: 2, client: "", phone: "", filings: "", person: "", starts_on: "", ...x });
  const plan = planComplianceImport(
    [
      row({ line: 2, phone: "09848022338", filings: "GSTR 3B; TDS payment", person: "Anil" }),
      row({ line: 3, client: "Sita Stores", filings: "GSTR 3B" }),
      row({ line: 4, client: "Sita Stores", phone: "9000000002", filings: "GSTR 3B", starts_on: "01/01/2027" }),
      row({ line: 5, client: "Nobody Ltd", filings: "GSTR 3B" }),
      row({ line: 6, client: "Ravi Traders", filings: "Shop licence" }),
      row({ line: 7, client: "Ravi Traders", filings: "GSTR 3B", person: "Zara" }),
    ],
    { types, contacts, members, today: "2026-12-14" },
  );
  it("matches by phone (any format) and by name, with the person", () => {
    expect(plan.rows[0]).toMatchObject({ contact: { id: "c1" }, problem: null, person_id: "u1" });
    expect(plan.rows[2]).toMatchObject({ contact: { id: "c3" }, problem: null, starts_on: "2027-01-01" });
  });
  it("explains each problem", () => {
    expect(plan.rows[1].problem).toMatch(/Two clients have this name/);
    expect(plan.rows[3].problem).toMatch(/not found/);
    expect(plan.rows[4].problem).toMatch(/None of these filings/);
    expect(plan.rows[5].problem).toMatch(/isn't on the team/);
  });
  it("only good rows become links", () => {
    expect(plan.links).toEqual([
      { contact_id: "c1", type_id: "g3m", assignee_id: "u1", starts_on: "2026-12-14" },
      { contact_id: "c1", type_id: "tds", assignee_id: "u1", starts_on: "2026-12-14" },
      { contact_id: "c3", type_id: "g3m", assignee_id: null, starts_on: "2027-01-01" },
    ]);
  });
});

describe("planComplianceImport: monthly vs QRMP and old start dates", () => {
  const contacts = [
    { id: "c1", name: "Ravi Traders", phone: "9848022338" },
    { id: "c2", name: "Asha Foods", phone: "9000000003" },
  ];
  const row = (x: Partial<Parameters<typeof planComplianceImport>[0][number]>) => ({ line: 2, client: "", phone: "", filings: "", person: "", starts_on: "", ...x });
  const plan = planComplianceImport(
    [
      row({ line: 2, client: "Ravi Traders", filings: "GSTR1_M; GSTR1_Q" }),
      row({ line: 3, client: "Asha Foods", filings: "GSTR1_Q" }),
      row({ line: 4, client: "Asha Foods", filings: "GSTR 3B" }),
      row({ line: 5, client: "Asha Foods", filings: "TDS payment", starts_on: "01/04/2025" }),
    ],
    { types, contacts, members: [], today: "2026-12-18", existing: new Map([["c2|", ["GSTR1_M"]]]) },
  );
  it("a row asking for both versions of a return is a problem", () => {
    expect(plan.rows[0].problem).toBe("Would have both GSTR-1 (monthly) and GSTR-1 (QRMP, quarterly): pick one");
  });
  it("counts the filings the client already has", () => {
    expect(plan.rows[1].problem).toMatch(/Would have both GSTR-1 \(monthly\) and GSTR-1 \(QRMP/);
    expect(plan.rows[2].problem).toBeNull();
  });
  it("a start date over a year back is a problem", () => {
    expect(plan.rows[3].problem).toBe("Start date can be at most a year back");
  });
  it("only the good row becomes a link", () => {
    expect(plan.links).toEqual([{ contact_id: "c2", type_id: "g3m", assignee_id: null, starts_on: "2026-12-18" }]);
  });
});

describe("planComplianceImport: one mobile, several GSTINs (migration 109)", () => {
  const contacts = [{ id: "c1", name: "Ravi Kumar", phone: "9848022338" }];
  const row = (x: Partial<Parameters<typeof planComplianceImport>[0][number]>) => ({ line: 2, client: "", phone: "", filings: "", person: "", starts_on: "", ...x });
  const plan = planComplianceImport(
    [
      row({ line: 2, phone: "9848022338", gstin: "36abcde1234f1z5", business: "Sri Sai Traders", filings: "GSTR1_M; GSTR 3B" }),
      row({ line: 3, phone: "9848022338", gstin: "36ABCDE1234F2Z4", business: "Sai Foods", filings: "GSTR1_Q" }),
      row({ line: 4, phone: "9848022338", gstin: "36ABCDE1234F3Z3", filings: "GSTR1_M; GSTR1_Q" }),
      row({ line: 5, phone: "9848022338", gstin: "not-a-gstin", filings: "GSTR1_M" }),
    ],
    { types, contacts, members: [], today: "2026-12-28" },
  );
  it("each GSTIN gets its own filings, and monthly vs quarterly is checked per GSTIN", () => {
    expect(plan.rows.map((r) => r.problem)).toEqual([null, null, "Would have both GSTR-1 (monthly) and GSTR-1 (QRMP, quarterly): pick one", 'GSTIN "not-a-gstin" doesn\'t look right']);
    expect(plan.rows[0]).toMatchObject({ gstin: "36ABCDE1234F1Z5", business_name: "Sri Sai Traders" });
    expect(plan.links.map((l) => [l.type_id, l.gstin, l.business_name])).toEqual([
      ["g1m", "36ABCDE1234F1Z5", "Sri Sai Traders"],
      ["g3m", "36ABCDE1234F1Z5", "Sri Sai Traders"],
      ["g1q", "36ABCDE1234F2Z4", "Sai Foods"],
    ]);
  });
  it("won't add a filing for a GSTIN when the client already has it with no GSTIN", () => {
    const p = planComplianceImport([row({ phone: "9848022338", gstin: "36ABCDE1234F1Z5", filings: "GSTR 3B" })], {
      types,
      contacts,
      members: [],
      today: "2026-12-28",
      existingLinks: new Set(["c1|g3m|"]),
    });
    expect(p.rows[0].problem).toMatch(/^Already has GSTR-3B \(monthly\) with no GSTIN/);
    expect(p.links).toEqual([]);
  });
});

describe("one mobile, several clients (one person, several businesses)", () => {
  const G1 = "36AAAAA0000A1Z5";
  const G2 = "36BBBBB0000B1Z5";
  const contacts = [
    { id: "p1", name: "Siva Sai Ganesh", phone: "9111111111", gstin: null, company: null },
    { id: "p2", name: "Sri Ganesh Agencies", phone: "9111111111", gstin: G2, company: "Ganesh Agencies" },
    { id: "q1", name: "Latha", phone: "9222222222" },
    { id: "q2", name: "Venkat", phone: "9222222222" },
  ];
  const ctx = { types, contacts, members: [], today: "2026-12-29" };
  const row = (x: Partial<Parameters<typeof planComplianceImport>[0][number]>) => ({ line: 2, client: "", phone: "", filings: "GSTR 3B", person: "", starts_on: "", ...x });

  it("uses the client's own GSTIN", () => {
    const r = planComplianceImport([row({ client: "Ganesh", phone: "9111111111", gstin: G2 })], ctx).rows[0];
    expect(r.problem).toBeNull();
    expect(r.contact?.id).toBe("p2");
    expect(r.note).toMatch(/Same mobile as Siva Sai Ganesh; matched by GSTIN/);
  });

  it("uses a GSTIN the client already has filings for", () => {
    const r = planComplianceImport([row({ client: "x", phone: "9111111111", gstin: G1 })], {
      ...ctx,
      existingLinks: new Set([`p1|g1m|${G1}`]),
    }).rows[0];
    expect(r.contact?.id).toBe("p1");
  });

  it("otherwise the closest name", () => {
    const r = planComplianceImport([row({ client: "siva sai ganesh traders", phone: "9111111111", gstin: G1 })], ctx).rows[0];
    expect(r.contact?.id).toBe("p1");
    expect(r.note).toMatch(/closest name/);
  });

  it("no way to tell: names both clients", () => {
    const r = planComplianceImport([row({ client: "Ramesh", phone: "9222222222", gstin: G1 })], ctx).rows[0];
    expect(r.contact).toBeNull();
    expect(r.problem).toBe("2 clients have this phone (Latha / Venkat); put one of these names in Client Name");
  });

  it("an exact name still wins, with no note", () => {
    const r = planComplianceImport([row({ client: "Venkat", phone: "9222222222", gstin: G1 })], ctx).rows[0];
    expect(r.contact?.id).toBe("q2");
    expect(r.note).toBeNull();
  });
});
