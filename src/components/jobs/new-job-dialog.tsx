"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Job, TeamMember } from "@/lib/jobs/types";

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary";

interface ContactHit {
  id: string;
  name: string | null;
  phone: string | null;
}

/** Pre-fill from a task ("Make this a job"). */
export interface NewJobFromTask {
  taskId: string;
  title: string;
  contact: ContactHit | null;
  assigneeId: string | null;
}

export function NewJobDialog({
  open,
  onOpenChange,
  members,
  onCreated,
  fromTask = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members: TeamMember[];
  onCreated: (job: Job) => void;
  fromTask?: NewJobFromTask | null;
}) {
  const [serviceName, setServiceName] = useState("");
  // Most hand-made jobs are offline orders (office, phone, walk-in);
  // website orders normally arrive by themselves.
  const [kind, setKind] = useState<"offline" | "website">("offline");
  const [offlineRef, setOfflineRef] = useState("");
  const [orderId, setOrderId] = useState("");
  const [itemId, setItemId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [amount, setAmount] = useState("");
  const [contactQuery, setContactQuery] = useState("");
  const [contactHits, setContactHits] = useState<ContactHit[]>([]);
  const [contact, setContact] = useState<ContactHit | null>(null);
  // Pre-orders: work often starts before the client pays.
  const [notPaid, setNotPaid] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setServiceName(fromTask?.title.slice(0, 200) ?? "");
    setNotPaid(false);
    setKind("offline");
    setOfflineRef("");
    setOrderId("");
    setItemId("");
    setAssigneeId(fromTask?.assigneeId ?? "");
    setDueDate("");
    setAmount("");
    setContactQuery("");
    setContactHits([]);
    setContact(fromTask?.contact ?? null);
  }, [open, fromTask]);

  // Client search, debounced.
  useEffect(() => {
    const q = contactQuery.trim();
    if (contact || q.length < 2) {
      setContactHits([]);
      return;
    }
    const t = setTimeout(async () => {
      const res = await fetch(`/api/contacts?search=${encodeURIComponent(q)}&limit=8`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json().catch(() => ({}));
      setContactHits((data.contacts ?? []) as ContactHit[]);
    }, 250);
    return () => clearTimeout(t);
  }, [contactQuery, contact]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          service_name: serviceName,
          ...(kind === "offline"
            ? { offline: true, offline_ref: offlineRef.trim() || null }
            : { website_order_id: orderId, website_item_id: itemId || null }),
          contact_id: contact?.id ?? null,
          assignee_id: assigneeId || null,
          due_date: dueDate || null,
          amount: amount || null,
          ...(notPaid ? { paid: false } : {}),
          ...(fromTask ? { task_id: fromTask.taskId } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Could not create the job");
        return;
      }
      toast.success("Job created");
      onCreated(data.job);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !saving && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{fromTask ? "Make this task a job" : "New job"}</DialogTitle>
            <DialogDescription>
              {fromTask
                ? "The task joins the new job, so the work shows in Jobs and in the Workspace app."
                : "Offline orders (office, phone, walk-in) are entered here. Website orders usually arrive by themselves; add one by hand only if it's missing."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="nj-service">Service</Label>
            <Input
              id="nj-service"
              value={serviceName}
              onChange={(e) => setServiceName(e.target.value)}
              maxLength={200}
              required
              placeholder="e.g. GST Registration"
            />
          </div>

          <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="radiogroup" aria-label="Order type">
            {(
              [
                ["offline", "Offline order"],
                ["website", "Website order"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={kind === value}
                onClick={() => setKind(value)}
                className={`rounded-md px-3 py-1.5 text-sm ${kind === value ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
              >
                {label}
              </button>
            ))}
          </div>

          {kind === "offline" ? (
            <div className="space-y-1.5">
              <Label htmlFor="nj-ref">Receipt / reference (optional)</Label>
              <Input
                id="nj-ref"
                value={offlineRef}
                onChange={(e) => setOfflineRef(e.target.value)}
                maxLength={50}
                placeholder="e.g. receipt no. 1024; leave blank to make one up"
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="nj-order">Website order #</Label>
                <Input id="nj-order" value={orderId} onChange={(e) => setOrderId(e.target.value)} maxLength={64} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="nj-item">Item # (optional)</Label>
                <Input id="nj-item" inputMode="numeric" value={itemId} onChange={(e) => setItemId(e.target.value)} />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="nj-client">Client (optional)</Label>
            {contact ? (
              <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">
                <span className="truncate">{contact.name || contact.phone}</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setContact(null)}>
                  Change
                </Button>
              </div>
            ) : (
              <div className="relative">
                <Input
                  id="nj-client"
                  value={contactQuery}
                  onChange={(e) => setContactQuery(e.target.value)}
                  placeholder="Search by name or phone"
                  autoComplete="off"
                />
                {contactHits.length > 0 && (
                  <ul className="absolute z-10 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-border bg-popover shadow-md">
                    {contactHits.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          className="w-full px-3 py-2 text-left text-sm hover:bg-muted"
                          onClick={() => setContact(c)}
                        >
                          <span className="block truncate">{c.name || "Unnamed"}</span>
                          <span className="block truncate text-xs text-muted-foreground">{c.phone}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="nj-assignee">Assign to</Label>
              <select id="nj-assignee" className={SELECT_CLASS} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">Unassigned</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name || m.email || "Unnamed"}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nj-due">Due date</Label>
              <Input id="nj-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="nj-amount">Amount (₹, optional)</Label>
            <Input id="nj-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>

          {kind === "offline" && (
            <label className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-primary"
                checked={notPaid}
                onChange={(e) => setNotPaid(e.target.checked)}
              />
              <span>
                <span className="font-medium">Not paid yet</span>
                <span className="block text-xs text-muted-foreground">
                  Work starts before payment. The job shows &quot;Not paid&quot; until it&apos;s marked paid or its invoice is paid.
                </span>
              </span>
            </label>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !serviceName.trim() || (kind === "website" && !orderId.trim())}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Create job
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
