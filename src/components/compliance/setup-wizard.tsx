"use client";

// Compliance -> "Set up clients": the one main way to say which clients file
// what (docs/work-assignment.md, "Compliance calendar").
//   Step 1  how: pick clients here, or upload a spreadsheet (opens ImportDialog)
//   Step 2  which filings (one or many)
//   Step 3  which clients (search Contacts, one or many)
//   Step 4  who does them and from when, then Add
// One POST /api/compliance/clients adds every client x filing pair; pairs that
// already exist are skipped, and the due tasks are made straight away.
// Mount it only while open, so each opening starts fresh.

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Check, FileSpreadsheet, Loader2, MousePointerClick, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { todayIST } from "@/lib/dates";
import { earliestStart } from "@/lib/compliance/conflicts";
import { describeRule } from "@/lib/compliance/schedule";
import { OTHER_TEAM, SELECT_CLASS, api, teamOrder, type ComplianceType, type Member } from "./shared";

interface Client {
  id: string;
  name: string | null;
  phone: string | null;
}

type Step = "how" | "filings" | "clients" | "who";
const STEPS: Step[] = ["filings", "clients", "who"];
const STEP_LABEL: Record<Step, string> = { how: "How", filings: "Filings", clients: "Clients", who: "Who does them" };

export function SetupWizard({
  onClose,
  onAdded,
  onUpload,
  types,
  members,
}: {
  onClose: () => void;
  onAdded: () => void;
  /** Close this and open the spreadsheet import instead. */
  onUpload: () => void;
  types: ComplianceType[];
  members: Member[];
}) {
  const [step, setStep] = useState<Step>("how");
  const [filings, setFilings] = useState<Set<string>>(new Set());
  const [filingQuery, setFilingQuery] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Client[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<Client[]>([]);
  const [person, setPerson] = useState("");
  const [startsOn, setStartsOn] = useState(todayIST());
  const [saving, setSaving] = useState(false);

  const active = useMemo(() => types.filter((t) => t.active), [types]);
  const shownFilings = useMemo(() => {
    const q = filingQuery.trim().toLowerCase();
    return q ? active.filter((t) => [t.name, t.team, t.code].some((v) => v?.toLowerCase().includes(q))) : active;
  }, [active, filingQuery]);
  const teams = useMemo(() => teamOrder(shownFilings.map((t) => t.team)), [shownFilings]);

  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      setSearching(true);
      api<{ contacts: Client[] }>(`/api/contacts?search=${encodeURIComponent(q)}&limit=20`)
        .then((d) => live && setResults(d.contacts))
        .catch(() => live && setResults([]))
        .finally(() => live && setSearching(false));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  const shownClients = q.length >= 2 ? results : [];
  const pickedIds = useMemo(() => new Set(picked.map((c) => c.id)), [picked]);

  const toggleFiling = (id: string) =>
    setFilings((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleTeam = (team: string, on: boolean) =>
    setFilings((prev) => {
      const next = new Set(prev);
      for (const t of shownFilings.filter((x) => (x.team || OTHER_TEAM) === team)) {
        if (on) next.add(t.id);
        else next.delete(t.id);
      }
      return next;
    });
  const toggleClient = (c: Client) => setPicked((prev) => (prev.some((p) => p.id === c.id) ? prev.filter((p) => p.id !== c.id) : [...prev, c]));
  const addAllShown = () => setPicked((prev) => [...prev, ...shownClients.filter((c) => !pickedIds.has(c.id))]);

  const pairs = filings.size * picked.length;
  const tooMany = picked.length > 500 || filings.size > 50 || pairs > 5000;

  const save = async () => {
    setSaving(true);
    try {
      const r = await api<{ added: number; tasks_created: number; unassigned: number }>("/api/compliance/clients", {
        method: "POST",
        body: JSON.stringify({ contact_ids: picked.map((c) => c.id), type_ids: [...filings], assignee_id: person || null, starts_on: startsOn }),
      });
      const parts = [`${r.added} filing${r.added === 1 ? "" : "s"} set up`];
      if (pairs > r.added) parts.push(`${pairs - r.added} were already there`);
      if (r.tasks_created) parts.push(`${r.tasks_created} task${r.tasks_created === 1 ? "" : "s"} made`);
      toast.success(parts.join(", "));
      if (r.unassigned) toast.warning("Some tasks have nobody to do them: pick a person, or set the client's Handled by.");
      onAdded();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't set them up");
    } finally {
      setSaving(false);
    }
  };

  const index = STEPS.indexOf(step);
  const back = () => setStep(index <= 0 ? "how" : STEPS[index - 1]);
  const canNext = step === "filings" ? filings.size > 0 : step === "clients" ? picked.length > 0 : true;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Set up clients for filings</DialogTitle>
          {step !== "how" && (
            <ol className="flex items-center gap-1.5 pt-1 text-xs" aria-label="Steps">
              {STEPS.map((s, i) => (
                <li key={s} className="flex items-center gap-1.5">
                  {i > 0 && <span className="text-muted-foreground/50">›</span>}
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5",
                      s === step ? "bg-primary/10 font-semibold text-primary" : i < index ? "text-foreground" : "text-muted-foreground",
                    )}
                    aria-current={s === step ? "step" : undefined}
                  >
                    {i + 1}. {STEP_LABEL[s]}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {step === "how" && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Tell the CRM which clients file what. It then makes each task about 40 days before the due date, every period, on its own.
              </p>
              <button
                type="button"
                onClick={() => setStep("filings")}
                className="flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:border-primary hover:bg-primary/5"
              >
                <MousePointerClick className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <span>
                  <span className="block text-sm font-medium">Pick them here</span>
                  <span className="block text-xs text-muted-foreground">Choose filings, then search for the clients. Good for a few at a time.</span>
                </span>
              </button>
              <button
                type="button"
                onClick={onUpload}
                className="flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors hover:border-primary hover:bg-primary/5"
              >
                <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <span>
                  <span className="block text-sm font-medium">Upload a spreadsheet (CSV)</span>
                  <span className="block text-xs text-muted-foreground">One row per client with the filings they have. Good for the whole client list at once.</span>
                </span>
              </button>
            </div>
          )}

          {step === "filings" && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input value={filingQuery} onChange={(e) => setFilingQuery(e.target.value)} placeholder="Find a filing…" className="h-9 pl-8" autoFocus />
              </div>
              {!shownFilings.length && <p className="py-4 text-center text-sm text-muted-foreground">No filing matches.</p>}
              {teams.map((team) => {
                const list = shownFilings.filter((t) => (t.team || OTHER_TEAM) === team);
                const allOn = list.every((t) => filings.has(t.id));
                return (
                  <section key={team} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{team}</h4>
                      <button type="button" onClick={() => toggleTeam(team, !allOn)} className="text-xs text-primary hover:underline">
                        {allOn ? "Untick all" : "Tick all"}
                      </button>
                    </div>
                    {list.map((t) => (
                      <label key={t.id} className="flex cursor-pointer items-start gap-2 rounded-md border px-2 py-1.5 text-sm hover:bg-muted">
                        <input type="checkbox" checked={filings.has(t.id)} onChange={() => toggleFiling(t.id)} className="mt-1" />
                        <span>
                          <span className="block">{t.name}</span>
                          <span className="block text-[11px] text-muted-foreground">due {describeRule(t.rule)}</span>
                        </span>
                      </label>
                    ))}
                  </section>
                );
              })}
            </div>
          )}

          {step === "clients" && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search clients by name or phone…" className="h-9 pl-8" autoFocus />
                {searching && <Loader2 className="absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />}
              </div>
              {picked.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {picked.map((c) => (
                    <span key={c.id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary">
                      {c.name || c.phone}
                      <button type="button" onClick={() => toggleClient(c)} aria-label={`Remove ${c.name || c.phone}`}>
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {q.length < 2 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">Type at least 2 letters of a client&apos;s name or phone.</p>
              ) : !shownClients.length && !searching ? (
                <p className="py-4 text-center text-sm text-muted-foreground">No client found. Clients must be in Contacts first.</p>
              ) : (
                <div className="space-y-1">
                  {shownClients.some((c) => !pickedIds.has(c.id)) && (
                    <button type="button" onClick={addAllShown} className="text-xs text-primary hover:underline">
                      Pick all {shownClients.length} shown
                    </button>
                  )}
                  {shownClients.map((c) => {
                    const on = pickedIds.has(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleClient(c)}
                        className={cn("flex w-full items-center justify-between rounded-md border px-2 py-1.5 text-left text-sm", on ? "border-primary bg-primary/5" : "hover:bg-muted")}
                      >
                        <span>{c.name || "(no name)"}</span>
                        <span className="flex items-center gap-2 text-xs text-muted-foreground">
                          {c.phone}
                          {on && <Check className="h-3.5 w-3.5 text-primary" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {step === "who" && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-xs">Who does them</Label>
                <select value={person} onChange={(e) => setPerson(e.target.value)} className={`${SELECT_CLASS} w-full`}>
                  <option value="">Each client&apos;s Handled by person (or me)</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name || "Unnamed"}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Starting from</Label>
                <Input type="date" value={startsOn} min={earliestStart(todayIST())} max="9999-12-31" onChange={(e) => setStartsOn(e.target.value)} className="h-9 w-44" />
                <p className="text-[11px] text-muted-foreground">Periods due before this date are skipped. An earlier date makes catch-up tasks for periods already due (up to a year back).</p>
              </div>
              <div className="rounded-md bg-muted/60 p-3 text-sm">
                <strong>{picked.length}</strong> client{picked.length === 1 ? "" : "s"} × <strong>{filings.size}</strong> filing{filings.size === 1 ? "" : "s"} ={" "}
                <strong>{pairs}</strong> to set up. Ones already set up are skipped.
                {tooMany && <p className="mt-1 text-destructive">That&apos;s too many at once (up to 500 clients, 50 filings, 5000 in all). Use the spreadsheet upload instead.</p>}
              </div>
            </div>
          )}
        </div>

        {step !== "how" && (
          <DialogFooter className="flex-row items-center gap-2 sm:justify-between">
            <Button variant="ghost" onClick={back} disabled={saving} className="gap-1">
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {step === "filings" ? `${filings.size} picked` : step === "clients" ? `${picked.length} picked` : ""}
              </span>
              {step === "who" ? (
                <Button onClick={() => void save()} disabled={saving || !pairs || tooMany}>
                  {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                  Set up {pairs}
                </Button>
              ) : (
                <Button onClick={() => setStep(STEPS[index + 1])} disabled={!canNext}>
                  Next
                </Button>
              )}
            </div>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
