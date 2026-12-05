import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { ReceiptList } from "@/components/billing/receipts/receipt-list";

// /billing/receipts — payment receipts (DF-RC-####), made from an invoice.
export default function BillingReceiptsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-64 items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <ReceiptList />
    </Suspense>
  );
}
