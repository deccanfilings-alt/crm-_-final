import { redirect } from "next/navigation";

// The old billing hub. Its pages now live under /billing:
//   ?tab=quotes      -> /billing/quotations
//   otherwise        -> /billing/invoices
export default async function OldBillingHub({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const tab = (await searchParams).tab;
  if (tab === "quotes" || tab === "quotations") redirect("/billing/quotations");
  redirect("/billing/invoices");
}
