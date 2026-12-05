import { describe, expect, it } from "vitest";
import { parseInvoiceListFilters } from "./invoice-list";

const parse = (qs: string) => parseInvoiceListFilters(new URLSearchParams(qs));

describe("parseInvoiceListFilters type", () => {
  it("defaults to all invoices (tax invoices and old proformas)", () => {
    expect(parse("").type).toBe("all");
    expect(parse("type=junk").type).toBe("all");
  });
  it("can still narrow to one kind", () => {
    expect(parse("type=tax_invoice").type).toBe("tax_invoice");
    expect(parse("type=proforma").type).toBe("proforma");
  });
});
