import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingTabs } from "./billing-tabs";

describe("BillingTabs", () => {
  it("shows Quotations / Invoices / Receipts, with no proforma tab", () => {
    const html = renderToStaticMarkup(<BillingTabs active="invoices" />);
    expect(html).toContain(">Quotations<");
    expect(html).toContain(">Invoices<");
    expect(html).toContain(">Receipts<");
    expect(html).not.toMatch(/proforma/i);
    expect(html).toContain('href="/billing/quotations"');
    expect(html).toContain('href="/billing/receipts"');
    // The active tab isn't a link.
    expect(html).not.toContain('href="/billing/invoices"');
    expect(html).toContain('aria-current="page"');
  });
});
