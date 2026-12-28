"use client";

// Add filings to a client (Tasks -> Compliance -> Clients, and the client's Compliance tab).
// Optionally for one of the client's other businesses: its GSTIN and name
// (migration 109; one mobile can own several GSTINs).

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { todayIST } from "@/lib/dates";
import { earliestStart } from "@/lib/compliance/conflicts";
import { describeRule } from "@/lib/compliance/schedule";
import { cleanGstin } from "@/lib/compliance/gstin";
import { OTHER_TEAM, SELECT_CLASS, api, teamOrder, type ComplianceType, type Member } from "./shared";

interface Client {
  id: string;
  name: string | null;
  phone: string | null;
}

export function AddFilingsDialog({
  open,
  onClose,
  onAdded,
  types,
  members,
  client,
  existingTypeIds = [],
  existingLinks,
}: {
  open: boolean;
  onClose: () => void;
  onAdded: () => void;
  types: ComplianceType[];
  members: Member[];
  /** Fixed client (from the client page); otherwise pick one here. */
  client?: Client;
  existingTypeIds?: string[];
  /** `${typeId}|${gstin}` of the filings the client has (per GSTIN); wins over existingTypeIds. */
  existingLinks?: string[];
}) {
  const [picked, setPicked] = useState<Client | null>(client ?? null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Client[]>([]);
  const [searching, setSearching] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [person, setPerson] = useState("");
  const [startsOn, setStartsOn] = useState(todayIST());
  const [saving, setSaving] = useState(false);
  const [gstinText, setGstinText] = useState("");
  const [business, setBusiness] = useState("");

  useEffect(() => {
    if (!open) return;
    setPicked(client ?? null);
    setQuery("");
    setResults([]);
    setChosen(new Set());
    setPerson("");
    setStartsOn(todayIST());
    setGstinText("");
    setBusiness("");
  }, [open, client]);

  // Client search (only when no client is fixed).
  useEffect(() => {
    if (!open || client || picked) return;
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => {
      setSearching(true);
      api<{ contacts: Client[] }>(`/api/contacts?search=${encodeURIComponent(q)}&limit=10`)
        .then((d) => setResults(d.contacts))
        .catch(() => setResults([]))
        .finally(() => setSearching(false));
    }, 250);
    return () => clearTimeout(t);
  }, [query, open, client, picked]);

  const active = useMemo(() => types.filter((t) => t.active), [types]);
  const teams = useMemo(() => teamOrder(active.map((t) => t.team)), [active]);
  const gstin = cleanGstin(gstinText);
  const have = useMemo(
    () => (existingLinks ? new Set(existingLinks.filter((k) => k.endsWith(`|${gstin ?? ""}`)).map((k) => k.split("|")[0])) : new Set(existingTypeIds)),
    [existingLinks, existingTypeIds, gstin],
  );

  const toggle = (id: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const save = async () => {
    if (!picked) return toast.error("Pick a client");
    if (!chosen.size) return toast.error("Tick at least one filing");
    if (gstin === null) return toast.error("That GSTIN doesn't look right: 15 letters and digits, starting with the 2-digit state code");
    setSaving(true);
    try {
      const r = await api<{ added: number; tasks_created: number; unassigned: number }>("/api/compliance/clients", {
        method: "POST",
        body: JSON.stringify({
          contact_id: picked.id,
          type_ids: [...chosen].filter((id) => !have.has(id)),
          assignee_id: person || null,
          starts_on: startsOn,
          ...(gstin ? { gstin, business_name: business.trim() || null } : {}),
        }),
      });
      const parts = [`${r.added} filing${r.added === 1 ? "" : "s"} added`];
      if (r.tasks_created) parts.push(`${r.tasks_created} task${r.tasks_created === 1 ? "" : "s"} made`);
      toast.success(parts.join(", "));
      if (r.unassigned) toast.warning("Some tasks have nobody to do them: pick a person or set Handled by.");
      onAdded();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't add the filings");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add filings{picked ? ` for ${picked.name || "client"}` : ""}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {!client && (
            <div className="space-y-1.5">
              <Label className="text-xs">Client</Label>
              {picked ? (
                <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                  <span>
                    {picked.name || "Client"} <span className="text-muted-foreground">{picked.phone}</span>
                  </span>
                  <Button variant="ghost" size="sm" className="h-7" onClick={() => setPicked(null)}>
                    Change
                  </Button>
                </div>
              ) : (
                <>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, phone or company…" className="h-9 pl-8" />
                  </div>
                  {searching && <p className="text-xs text-muted-foreground">Searching…</p>}
                  {results.length > 0 && (
                    <div className="max-h-40 overflow-y-auto rounded-md border">
                      {results.map((c) => (
                        <button key={c.id} type="button" onClick={() => setPicked(c)} className="flex w-full justify-between px-3 py-1.5 text-left text-sm hover:bg-muted">
                          <span>{c.name || "Client"}</span>
                          <span className="text-xs text-muted-foreground">{c.phone}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs">GSTIN (only for another business of this client)</Label>
              <Input
                value={gstinText}
                onChange={(e) => setGstinText(e.target.value.toUpperCase())}
                placeholder="Leave blank for the main one"
                maxLength={20}
                className="h-9 font-mono"
                aria-invalid={gstin === null}
              />
              {gstin === null && <p className="text-[11px] text-destructive">15 letters and digits, starting with the 2-digit state code.</p>}
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Business name</Label>
              <Input value={business} onChange={(e) => setBusiness(e.target.value)} placeholder="Shown on its tasks" maxLength={200} disabled={!gstin} className="h-9" />
            </div>
          </div>

          <div className="space-y-2">
            <Label className="text-xs">Filings{gstin ? ` for ${business.trim() || gstin}` : ""}</Label>
            {teams.map((team) => (
              <div key={team} className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{team}</div>
                <div className="grid gap-1 sm:grid-cols-2">
                  {active
                    .filter((t) => (t.team || OTHER_TEAM) === team)
                    .map((t) => {
                      const already = have.has(t.id);
                      return (
                        <label
                          key={t.id}
                          className={`flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-sm ${already ? "opacity-50" : "hover:bg-muted"}`}
                          title={describeRule(t.rule)}
                        >
                          <Checkbox checked={already || chosen.has(t.id)} disabled={already} onCheckedChange={() => toggle(t.id)} className="mt-0.5" />
                          <span className="min-w-0">
                            <span className="block leading-tight">{t.name}</span>
                            <span className="block text-[11px] text-muted-foreground">{already ? "already added" : describeRule(t.rule)}</span>
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Who does them</Label>
              <select value={person} onChange={(e) => setPerson(e.target.value)} className={`${SELECT_CLASS} w-full`}>
                <option value="">The client&apos;s Handled by person</option>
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
          <p className="text-[11px] text-muted-foreground">
            Tasks appear about 40 days before each legal due date, with a target date a few days earlier. If nobody is picked, they go to the client&apos;s Handled by person, or to you.
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving || !picked || !chosen.size}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Add {chosen.size || ""} filing{chosen.size === 1 ? "" : "s"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
