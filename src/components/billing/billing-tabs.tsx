import Link from "next/link";

// Billing: Quotations | Invoices | Receipts (one bar for all three lists).
export type BillingTab = "quotations" | "invoices" | "receipts";

export const BILLING_TABS: Array<{ id: BillingTab; label: string; href: string }> = [
  { id: "quotations", label: "Quotations", href: "/billing/quotations" },
  { id: "invoices", label: "Invoices", href: "/billing/invoices" },
  { id: "receipts", label: "Receipts", href: "/billing/receipts" },
];

export function BillingTabs({ active }: { active: BillingTab }) {
  return (
    <nav className="flex gap-1 border-b text-sm" aria-label="Billing documents">
      {BILLING_TABS.map((t) =>
        t.id === active ? (
          <span key={t.id} aria-current="page" className="-mb-px border-b-2 border-primary px-3 py-2 font-medium">
            {t.label}
          </span>
        ) : (
          <Link key={t.id} href={t.href} className="-mb-px border-b-2 border-transparent px-3 py-2 text-muted-foreground hover:text-foreground">
            {t.label}
          </Link>
        ),
      )}
    </nav>
  );
}
