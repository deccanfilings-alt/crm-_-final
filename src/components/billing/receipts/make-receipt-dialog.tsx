"use client";

// "Make receipt" for one tax invoice. Pre-filled from the recorded payment:
// the amount not yet on a receipt, the payment date, method and reference.
// The server checks the amount again (billing_create_receipt).

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PAYMENT_MODES, receiptDefaults, todayIST } from "@/lib/billing/receipts";

export interface ReceiptableInvoice {
  id: string;
  invoice_number: string;
  total_amount: number | string | null;
  paid_amount: number | string | null;
  receipted_amount?: number | null;
  paid_at?: string | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  client: string;
}

interface Props {
  invoice: ReceiptableInvoice | null;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}

const fmtINR = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function MakeReceiptDialog({ invoice, onOpenChange, onDone }: Props) {
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayIST());
  const [mode, setMode] = useState<string>("UPI");
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const available = invoice ? receiptDefaults(invoice, Number(invoice.receipted_amount ?? 0)).amount : 0;

  useEffect(() => {
    if (!invoice) return;
    const d = receiptDefaults(invoice, Number(invoice.receipted_amount ?? 0));
    setAmount(d.amount ? String(d.amount) : "");
    setDate(d.date);
    setMode(d.mode);
    setRemark(d.remark);
  }, [invoice]);

  const submit = async () => {
    if (!invoice) return;
    setBusy(true);
    try {
      const res = await fetch("/api/billing/receipts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lines: [{ invoice_id: invoice.id, amount: Number(amount) }], date, mode, remark }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? "Could not make the receipt");
        return;
      }
      const r = json.receipt as { id: string; receipt_number?: string };
      toast.success(`Receipt ${r.receipt_number ?? ""} made`, {
        action: { label: "Open", onClick: () => window.open(`/api/billing/receipts/${r.id}/pdf`, "_blank", "noopener") },
      });
      onDone();
      onOpenChange(false);
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setBusy(false);
    }
  };

  const n = Number(amount);
  const tooMuch = n > available + 0.005;
  const invalid = !amount || !Number.isFinite(n) || n <= 0 || tooMuch || !date || !mode.trim();

  return (
    <Dialog open={!!invoice} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Make receipt</DialogTitle>
          <DialogDescription>
            {invoice ? `${invoice.invoice_number} · ${invoice.client}` : ""}
          </DialogDescription>
        </DialogHeader>

        {invoice && (
          <div className="grid grid-cols-3 gap-2 rounded-lg border bg-muted/30 p-3 text-xs">
            <div>
              <div className="text-muted-foreground">Invoice</div>
              <div className="font-medium tabular-nums">{fmtINR(Number(invoice.total_amount ?? 0))}</div>
            </div>
            <div>
              <div className="text-muted-foreground">Paid</div>
              <div className="font-medium tabular-nums">{fmtINR(Number(invoice.paid_amount ?? 0))}</div>
            </div>
            <div>
              <div className="text-muted-foreground">Not on a receipt</div>
              <div className="font-semibold tabular-nums">{fmtINR(available)}</div>
            </div>
          </div>
        )}

        {available <= 0 ? (
          <p className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
            Everything paid on this invoice is already on a receipt. Record the next payment first.
          </p>
        ) : (
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="rc-amount">Amount (₹)</Label>
                <Input id="rc-amount" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
                {tooMuch && <p className="text-xs text-destructive">At most {fmtINR(available)}</p>}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="rc-date">Date received</Label>
                <Input id="rc-date" type="date" max={todayIST()} value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="rc-mode">Payment mode</Label>
              <select
                id="rc-mode"
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                {[...new Set([...PAYMENT_MODES, mode])].map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="rc-remark">Remark</Label>
              <Input id="rc-remark" maxLength={200} placeholder="e.g. Razorpay ID or UTR" value={remark} onChange={(e) => setRemark(e.target.value)} />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || invalid || available <= 0}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Make receipt
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
