"use client";

// "Convert to Invoice — N of M selected": invoice date, due days and
// whether the payment is already in. One tax invoice per quotation
// (proformas are no longer issued).

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  ids: string[];
  total: number;
  onDone: () => void;
}

const todayIST = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export function ConvertDialog({ open, onOpenChange, ids, total, onDone }: Props) {
  const [date, setDate] = useState(todayIST());
  const [dueDays, setDueDays] = useState("7");
  const [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<string[]>([]);

  useEffect(() => {
    if (open) {
      setDate(todayIST());
      setFailures([]);
    }
  }, [open]);

  const submit = async () => {
    setBusy(true);
    setFailures([]);
    try {
      const res = await fetch("/api/billing/quotations/convert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, invoice_type: "tax_invoice", invoice_date: date, due_days: dueDays === "" ? null : Number(dueDays), payment_received: paid }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.error ?? "Could not convert");
        return;
      }
      const label = "tax invoice";
      if (json.converted) {
        const nums = (json.results as Array<{ ok: boolean; invoice_number?: string }>).filter((r) => r.ok).map((r) => r.invoice_number);
        toast.success(json.converted === 1 ? `Created ${label} ${nums[0]}` : `Created ${json.converted} ${label}s`);
      }
      const errs = (json.results as Array<{ ok: boolean; error?: string }>).filter((r) => !r.ok).map((r) => r.error ?? "Failed");
      onDone();
      if (errs.length) setFailures(errs);
      else onOpenChange(false);
    } catch {
      toast.error("Network error — please try again");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Convert to Invoice</DialogTitle>
          <DialogDescription>
            {ids.length} of {total} selected · one tax invoice per quotation
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="cv-date">Invoice Date</Label>
            <Input id="cv-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="cv-due">Due Days</Label>
            <Input
              id="cv-due"
              type="number"
              min={0}
              value={dueDays}
              disabled={paid}
              onChange={(e) => setDueDays(e.target.value)}
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
          Payment already received (mark PAID)
        </label>

        {failures.length > 0 && (
          <ul className="max-h-32 list-disc space-y-0.5 overflow-y-auto rounded-md border border-amber-500/30 bg-amber-500/10 py-2 pl-6 pr-2 text-xs">
            {failures.map((f, i) => (
              <li key={i}>{f}</li>
            ))}
          </ul>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {failures.length ? "Close" : "Cancel"}
          </Button>
          <Button onClick={submit} disabled={busy || !ids.length}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Update
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
