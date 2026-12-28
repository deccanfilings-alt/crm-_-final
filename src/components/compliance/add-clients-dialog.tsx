"use client";

// Add many clients to one filing at once (Tasks -> Compliance).
// The other way round (many filings for one client) is AddFilingsDialog.

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Loader2, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { todayIST } from "@/lib/dates";
import { earliestStart } from "@/lib/compliance/conflicts";
import { describeRule } from "@/lib/compliance/schedule";
import { SELECT_CLASS, api, type ClientFiling, type ComplianceType, type Member } from "./shared";

interface Client {
  id: string;
  name: string | null;
  phone: string | null;
}

export function AddClientsDialog({
  open,
  onClose,
  onAdded,
  types,
  members,
  typeId,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: () => void;
  types: ComplianceType[];
  members: Member[];
  /** The filing to start with (from its row); otherwise pick one here. */
  typeId?: string;
}) {
  const [filing, setFiling] = useState(typeId ?? "");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Client[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Client[]>([]);
  const [already, setAlready] = useState<Set<string>>(new Set());
  const [person, setPerson] = useState("");
  const [startsOn, setStartsOn] = useState(todayIST());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFiling(typeId ?? "");
    setQuery("");
    setResults([]);
    setPicked([]);
    setPerson("");
    setStartsOn(todayIST());
  }, [open, typeId]);

  // Clients who already have this filing.
  useEffect(() => {
    if (!open || !filing) {
      setAlready(new Set());
      return;
    }
    let live = true;
    api<{ rows: ClientFiling[] }>(`/api/compliance/clients?type_id=${filing}`)
      .then((d) => live && setAlready(new Set(d.rows.filter((r) => !r.gstin).map((r) => r.contact_id))))
      .catch(() => live && setAlready(new Set()));
    return () => {
      live = false;
    };
  }, [open, filing]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => {
      setSearching(true);
      api<{ contacts: Client[] }>(`/api/contacts?search=${encodeURIComponent(q)}&limit=20`)
        .then((d) => setResults(d.contacts))
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 250);
    return () => clearTimeout(t);
  }, [query, open]);

  const pickedIds = useMemo(() => new Set(picked.map((c) => c.id)), [picked]);
  const type = types.find((t) => t.id === filing);

  const toggle = (c: Client) => setPicked((prev) => (prev.some((p) => p.id === c.id) ? prev.filter((p) => p.id !== c.id) : [...prev, c]));
  const addAllShown = () => setPicked((prev) => [...prev, ...results.filter((c) => !pickedIds.has(c.id) && !already.has(c.id))]);

  const save = async () => {
    if (!filing) return toast.error("Pick a filing");
    if (!picked.length) return toast.error("Pick at least one client");
    setSaving(true);
    try {
      const r = await api<{ added: number; tasks_created: number; unassigned: number }>("/api/compliance/clients", {
        method: "POST",
        body: JSON.stringify({ contact_ids: picked.map((c) => c.id), type_ids: [filing], assignee_id: person || null, starts_on: startsOn }),
      });
      const parts = [`${r.added} client${r.added === 1 ? "" : "s"} added to ${type?.name ?? "the filing"}`];
      if (r.tasks_created) parts.push(`${r.tasks_created} task${r.tasks_created === 1 ? "" : "s"} made`);
      toast.success(parts.join(", "));
      if (r.unassigned) toast.warning("Some tasks have nobody to do them: pick a person or set the client's Handled by.");
      onAdded();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't add the clients");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add clients{type ? ` to ${type.name}` : " to a filing"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {!typeId && (
            <div className="space-y-1.5">
              <Label className="text-xs">Filing</Label>
              <select value={filing} onChange={(e) => setFiling(e.target.value)} className={`${SELECT_CLASS} w-full`}>
                <option value="">Pick a filing…</option>
                {types
                  .filter((t) => t.active)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.team ? `${t.team} · ` : ""}
                      {t.name}
                    </option>
                  ))}
              </select>
            </div>
          )}
          {type && <p className="-mt-2 text-xs text-muted-foreground">Due {describeRule(type.rule)}.</p>}

          <div className="space-y-1.5">
            <Label className="text-xs">Clients</Label>
            {picked.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {picked.map((c) => (
                  <span key={c.id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2 pr-1 text-xs text-primary">
                    {c.name || "Client"}
                    <button type="button" onClick={() => toggle(c)} className="rounded-full p-0.5 hover:bg-primary/20" aria-label={`Remove ${c.name ?? "client"}`}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, phone or company…" className="h-9 pl-8" />
            </div>
            {searching && <p className="text-xs text-muted-foreground">Searching…</p>}
            {results.length > 0 && (
              <div className="rounded-md border">
                <div className="flex items-center justify-between border-b px-3 py-1 text-[11px] text-muted-foreground">
                  <span>Click to tick. Search again to add more.</span>
                  <button type="button" onClick={addAllShown} className="font-medium text-primary hover:underline">
                    Tick all shown
                  </button>
                </div>
                <div className="max-h-52 overflow-y-auto">
                  {results.map((c) => {
                    const has = already.has(c.id);
                    const on = pickedIds.has(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        disabled={has}
                        onClick={() => toggle(c)}
                        className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm", has ? "opacity-50" : "hover:bg-muted", on && "bg-primary/5")}
                      >
                        <span className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border", on && "border-primary bg-primary text-primary-foreground")}>
                          {(on || has) && <Check className="h-3 w-3" />}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{c.name || "Client"}</span>
                        <span className="text-xs text-muted-foreground">{has ? "already has it" : c.phone}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Who does them</Label>
              <select value={person} onChange={(e) => setPerson(e.target.value)} className={`${SELECT_CLASS} w-full`}>
                <option value="">Each client&apos;s Handled by person</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name || "Unnamed"}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Make tasks for due dates from</Label>
              <Input type="date" value={startsOn} min={earliestStart(todayIST())} max="9999-12-31" onChange={(e) => setStartsOn(e.target.value)} className="h-9" />
              <p className="text-[11px] text-muted-foreground">An earlier date also makes tasks for periods already due (catch-up, up to a year back).</p>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving || !filing || !picked.length}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Add {picked.length || ""} client{picked.length === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
