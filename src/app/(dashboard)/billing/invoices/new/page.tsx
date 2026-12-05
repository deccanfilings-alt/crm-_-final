import { QuotationForm } from "@/components/billing/quotation-form/quotation-form";

// /billing/invoices/new?contact=<id>&conversation=<id>  a new tax invoice.
// Proformas are no longer issued, so ?type=proforma opens a tax invoice too.
export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
  const kind = "tax_invoice" as const;
  return (
    <QuotationForm
      key={kind}
      kind={kind}
      initialContactId={one(sp.contact)}
      conversationId={one(sp.conversation)}
      dealId={one(sp.deal)}
    />
  );
}
