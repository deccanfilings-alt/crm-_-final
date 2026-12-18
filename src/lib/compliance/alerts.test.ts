import { describe, expect, it } from "vitest";
import { unassignedAlert, type Unassigned } from "./alerts";

const u = (contact: string, period: string): Unassigned => ({ account_id: "acc", contact_id: contact, compliance_type_id: "t3b", period });
const names = { client: new Map([["c1", "Ravi Traders"], ["c2", "Asha Foods"]]), filing: new Map([["t3b", "GSTR-3B (monthly)"]]) };

describe("unassignedAlert", () => {
  it("one filing", () => {
    expect(unassignedAlert([u("c1", "Nov 2026")], names)).toEqual({
      title: "⚠️ 1 compliance filing has nobody to do it",
      body: "GSTR-3B (monthly) · Nov 2026 for Ravi Traders. No task was made. Set the client's Handled by, or a person on the filing, then press Make tasks now.",
    });
  });
  it("names three and counts the rest", () => {
    const a = unassignedAlert([u("c1", "Nov 2026"), u("c2", "Nov 2026"), u("c1", "Dec 2026"), u("c2", "Dec 2026"), u("x", "Dec 2026")], names);
    expect(a.title).toBe("⚠️ 5 compliance filings have nobody to do them");
    expect(a.body).toMatch(/^GSTR-3B \(monthly\) · Nov 2026 for Ravi Traders; .*Dec 2026 for Ravi Traders and 2 more\./);
  });
});
