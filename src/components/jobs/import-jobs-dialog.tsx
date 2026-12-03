"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface Counts {
  website_items: number;
  unpaid: number;
  already_in_crm: number;
  completed_skipped: number;
  no_phone: number;
  to_create: number;
}

interface Preview {
  since: string;
  counts: Counts;
  sample: Array<{ order: string; service: string; website_status: string; stage: string }>;
}

/**
 * One-time import of existing website orders as jobs (bridge plan 5.1):
 * check first (counts only), then import.
 */
export function ImportJobsDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: () => void;
}) {
  const [since, setSince] = useState("2024-01-01");
  const [includeCompleted, setIncludeCompleted] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const failText = (res: Response, data: { error?: string }, fallback: string) =>
    data.error || `${fallback} (HTTP ${res.status}${res.status === 504 || res.status === 502 ? ", the server timed out" : ""})`;

  const check = async () => {
    setBusy(true);
    setPreview(null);
    setError(null);
    try {
      const qs = new URLSearchParams({ since, ...(includeCompleted ? { include_completed: "1" } : {}) });
      const res = await fetch(`/api/jobs/import?${qs}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = failText(res, data, "Could not read the website orders");
        setError(msg);
        toast.error(msg);
        return;
      }
      setPreview(data);
    } catch {
      setError("Could not reach the CRM server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const runImport = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/jobs/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ since: preview.since, include_completed: includeCompleted }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = failText(res, data, "Import failed");
        setError(msg);
        toast.error(msg);
        return;
      }
      toast.success(`Imported ${data.created} job${data.created === 1 ? "" : "s"}${data.errors ? `, ${data.errors} failed` : ""}`);
      setPreview(null);
      onOpenChange(false);
      onImported();
    } catch {
      setError("Could not reach the CRM server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setPreview(null);
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import website orders</DialogTitle>
          <DialogDescription>
            Creates a job for every paid website order item that isn&apos;t in the CRM yet. Nothing is sent to
            clients. Check first, then import.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="import-since">Orders changed since</Label>
            <Input
              id="import-since"
              type="date"
              value={since}
              onChange={(e) => {
                setSince(e.target.value);
                setPreview(null);
              }}
            />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={includeCompleted}
              onChange={(e) => {
                setIncludeCompleted(e.target.checked);
                setPreview(null);
              }}
            />
            <span>
              Also import completed items
              <span className="block text-xs text-muted-foreground">
                They arrive as &quot;Filed&quot;; upload the acknowledgement to close each one.
              </span>
            </span>
          </label>

          {error && (
            <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
              {error}
            </p>
          )}

          {preview && (
            <div className="space-y-2 rounded-md border border-border p-3 text-sm">
              <p className="font-medium">{preview.counts.to_create} new jobs would be created</p>
              <ul className="space-y-0.5 text-xs text-muted-foreground">
                <li>{preview.counts.website_items} order items on the website since {preview.since}</li>
                <li>{preview.counts.already_in_crm} already in the CRM</li>
                <li>{preview.counts.unpaid} unpaid (skipped)</li>
                {preview.counts.completed_skipped > 0 && <li>{preview.counts.completed_skipped} completed (skipped)</li>}
                {preview.counts.no_phone > 0 && <li>{preview.counts.no_phone} without a phone number (skipped)</li>}
              </ul>
              {preview.sample.length > 0 && (
                <ul className="max-h-40 space-y-0.5 overflow-y-auto border-t border-border pt-2 text-xs">
                  {preview.sample.map((s, i) => (
                    <li key={i} className="truncate">
                      #{s.order} · {s.service} · website: {s.website_status} → {s.stage}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => void check()} disabled={busy}>
            {busy && !preview ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Check
          </Button>
          <Button onClick={() => void runImport()} disabled={busy || !preview || preview.counts.to_create === 0}>
            {busy && preview ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Import {preview ? preview.counts.to_create : ""} jobs
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
