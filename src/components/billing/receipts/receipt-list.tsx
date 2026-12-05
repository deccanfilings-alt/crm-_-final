"use client";

// Receipts list: No · Date · Received From · Invoices · Mode · Amount ·
// Status · ⋯ (View / Print, Cancel). Receipts are made from the Invoices
// tab ("Make receipt"); here they're found, printed and cancelled.

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Download, Loader2, MoreHorizontal, Search, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { BillingTabs } from "@/components/billing/billing-tabs";

export interface ReceiptRow {
  id: string;
  receipt_number: string;
  receipt_date: string;
  received_from: { name?: string | null; phone?: string | null } | null;
  payment_mode: string;
  remark: string | null;
  amount: number | string;
  status: "issued" | "cancelled";
  cancel_reason: string | null;
  lines: Array<{ invoice_id: string | null; invoice_number: string; receipt_amount: number | string; position: number }> | null;
}

const STATUS_LABEL = { all: "All Receipts", issued: "Issued Receipts", cancelled: "Cancelled Receipts" } as const;
type StatusFilter = keyof typeof STATUS_LABEL;

const fmtDate = (d: string | null | undefined) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");
const fmtINR = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "DF-TI-0001, DF-TI-0002" in line order. */
export function invoiceNumbers(r: Pick<ReceiptRow, "lines">): string {
  return [...(r.lines ?? [])].sort((a, b) => a.position - b.position).map((l) => l.invoice_number).join(", ");
}

export function ReceiptList() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const status: StatusFilter = sp.get("status") === "issued" || sp.get("status") === "cancelled" ? (sp.get("status") as StatusFilter) : "all";
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const q = sp.get("q") ?? "";

  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(q);

  const setParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === "") next.delete(k);
        else next.set(k, v);
      }
      if (resetPage && !("page" in patch)) next.delete("page");
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [sp, router, pathname],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page) });
      if (status !== "all") qs.set("status", status);
      if (q) qs.set("q", q);
      const res = await fetch(`/api/billing/receipts?${qs}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error ?? "Could not load receipts");
        return;
      }
      setError(null);
      setRows(json.rows ?? []);
      setTotal(json.total ?? 0);
      setPageSize(json.page_size ?? 25);
    } catch {
      setError("Network error — please refresh");
    } finally {
      setLoading(false);
    }
  }, [page, status, q]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (search === q) return;
    const t = window.setTimeout(() => setParams({ q: search.trim() || null }), 350);
    return () => window.clearTimeout(t);
  }, [search, q, setParams]);

  const cancelReceipt = async (r: ReceiptRow) => {
    const reason = window.prompt(`Cancel receipt ${r.receipt_number}? Give a reason:`);
    if (reason === null) return;
    if (!reason.trim()) {
      toast.error("Give a reason for cancelling");
      return;
    }
    const res = await fetch(`/api/billing/receipts/${r.id}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(json.error ?? "Could not cancel the receipt");
      return;
    }
    toast.success(`${r.receipt_number} cancelled`);
    void load();
  };

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const open = (r: ReceiptRow) => window.open(`/api/billing/receipts/${r.id}/pdf`, "_blank", "noopener");

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <BillingTabs active="receipts" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <DropdownMenu>
          <DropdownMenuTrigger className="flex items-center gap-1.5 rounded-md text-xl font-semibold tracking-tight hover:text-primary focus:outline-none cursor-pointer">
            {STATUS_LABEL[status]}
            <span className="text-base font-normal text-muted-foreground">({total})</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            {(Object.keys(STATUS_LABEL) as StatusFilter[]).map((s) => (
              <DropdownMenuItem key={s} onClick={() => setParams({ status: s === "all" ? null : s })} className="cursor-pointer">
                {STATUS_LABEL[s]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search receipt no., client, remark" className="h-9 pl-8" />
          </div>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        To make a receipt, record the payment on the invoice, then choose <strong>Make receipt</strong> in its ⋯ menu on the Invoices tab.
      </p>

      {error && <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm">{error}</div>}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-muted/40 text-[11px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Receipt No.</th>
              <th className="px-3 py-2 text-left font-medium">Date</th>
              <th className="px-3 py-2 text-left font-medium">Received From</th>
              <th className="px-3 py-2 text-left font-medium">Invoices</th>
              <th className="px-3 py-2 text-left font-medium">Mode</th>
              <th className="px-3 py-2 text-right font-medium">Amount</th>
              <th className="px-3 py-2 text-left font-medium">Status</th>
              <th className="w-12 px-3 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading && !rows.length ? (
              <tr>
                <td colSpan={8} className="py-10 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-sm text-muted-foreground">
                  {q || status !== "all" ? "No receipts match." : "No receipts yet."}
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const cancelled = r.status === "cancelled";
                return (
                  <tr key={r.id} className={cn("border-t hover:bg-muted/30", loading && "opacity-60", cancelled && "text-muted-foreground")}>
                    <td className="whitespace-nowrap px-3 py-2">
                      <button
                        type="button"
                        onClick={() => open(r)}
                        className={cn("font-mono text-xs font-semibold hover:underline cursor-pointer", cancelled ? "line-through" : "text-primary")}
                      >
                        {r.receipt_number}
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{fmtDate(r.receipt_date)}</td>
                    <td className="max-w-[220px] px-3 py-2">
                      <div className="truncate font-medium">{r.received_from?.name || "—"}</div>
                      {cancelled && r.cancel_reason && <div className="truncate text-[10px] text-rose-600">{r.cancel_reason}</div>}
                    </td>
                    <td className="max-w-[200px] truncate px-3 py-2 font-mono text-xs">{invoiceNumbers(r)}</td>
                    <td className="px-3 py-2">
                      <div>{r.payment_mode}</div>
                      {r.remark && <div className="max-w-[180px] truncate text-[10px] text-muted-foreground">{r.remark}</div>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">{fmtINR(Number(r.amount))}</td>
                    <td className="px-3 py-2">
                      {cancelled ? (
                        <Badge variant="outline" className="border-rose-500/30 text-rose-600">Cancelled</Badge>
                      ) : (
                        <Badge variant="outline" className="border-emerald-500/30 text-emerald-600">Issued</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0" aria-label={`Actions for ${r.receipt_number}`}>
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          }
                        />
                        <DropdownMenuContent align="end" className="w-48 text-xs">
                          <DropdownMenuItem onClick={() => open(r)}>
                            <Download className="mr-2 h-3.5 w-3.5" /> View / Print
                          </DropdownMenuItem>
                          {!cancelled && (
                            <DropdownMenuItem onClick={() => cancelReceipt(r)} className="text-destructive">
                              <XCircle className="mr-2 h-3.5 w-3.5" /> Cancel receipt
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>{total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}` : "0 receipts"}</span>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setParams({ page: String(page - 1) }, false)} aria-label="Previous page">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="px-2 tabular-nums">
            Page {page} of {pages}
          </span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setParams({ page: String(page + 1) }, false)} aria-label="Next page">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
