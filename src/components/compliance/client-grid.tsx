"use client";

// Compliance -> Clients -> Grid: clients down the side, one team's filings
// across the top, a tick where the client has that filing. Ticking adds it
// (and makes any due task straight away); unticking removes it (tasks
// already made stay). "Add a client" puts a new row in. A client with
// several GSTINs (migration 109) has one row per GSTIN.

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Search, UserPlus } from "lucide-react";

import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { linkKey, registrationLabel } from "@/lib/compliance/gstin";
import { OTHER_TEAM, api, type ClientFiling, type ComplianceType } from "./shared";

interface Client {
  id: string;
  name: string | null;
  phone: string | null;
}

/** One grid row: a client, or one of their other businesses (GSTIN). */
interface GridRow extends Client {
  key: string;
  gstin: string;
  business: string | null;
}

export function ClientGrid({
  types,
  rows,
  team,
  query,
  onChanged,
}: {
  types: ComplianceType[];
  rows: ClientFiling[];
  /** Which team's filings are the columns. */
  team: string;
  query: string;
  onChanged: () => void;
}) {
  const [extra, setExtra] = useState<Client[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [found, setFound] = useState<Client[]>([]);

  const cols = useMemo(() => types.filter((t) => t.active && (t.team || OTHER_TEAM) === team), [types, team]);
  const linkOf = useMemo(() => {
    const m = new Map<string, ClientFiling>();
    for (const r of rows) m.set(linkKey(r.contact_id, r.compliance_type_id, r.gstin), r);
    return m;
  }, [rows]);
  const clients = useMemo(() => {
    const by = new Map<string, GridRow>();
    for (const r of rows) {
      if (!r.contact) continue;
      const gstin = r.gstin ?? "";
      const key = `${r.contact_id}|${gstin}`;
      const prev = by.get(key);
      by.set(key, { key, id: r.contact_id, name: r.contact.name, phone: r.contact.phone, gstin, business: prev?.business || r.business_name || null });
    }
    for (const c of extra) if (!by.has(`${c.id}|`)) by.set(`${c.id}|`, { ...c, key: `${c.id}|`, gstin: "", business: null });
    const q = query.trim().toLowerCase();
    return [...by.values()]
      .filter((c) => !q || [c.name, c.phone, c.gstin, c.business].some((v) => v?.toLowerCase().includes(q)))
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "") || a.gstin.localeCompare(b.gstin));
  }, [rows, extra, query]);

  const toggle = async (c: GridRow, t: ComplianceType, on: boolean) => {
    const key = linkKey(c.id, t.id, c.gstin);
    setBusy(key);
    try {
      if (on) {
        const r = await api<{ tasks_created: number; unassigned: number }>("/api/compliance/clients", {
          method: "POST",
          body: JSON.stringify({ contact_id: c.id, type_ids: [t.id], ...(c.gstin ? { gstin: c.gstin, business_name: c.business } : {}) }),
        });
        toast.success(`${t.name} added for ${c.name || "the client"}${r.tasks_created ? ` · ${r.tasks_created} task made` : ""}`);
        if (r.unassigned) toast.warning("Nobody to give the task to: set the client's Handled by.");
      } else {
        const link = linkOf.get(key);
        if (!link) return;
        await api(`/api/compliance/clients/${link.id}`, { method: "DELETE" });
        toast.success(`${t.name} removed for ${c.name || "the client"} (tasks already made stay)`);
      }
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't change it");
    } finally {
      setBusy(null);
    }
  };

  const search = async (q: string) => {
    setFind(q);
    if (q.trim().length < 2) return setFound([]);
    try {
      const d = await api<{ contacts: Client[] }>(`/api/contacts?search=${encodeURIComponent(q.trim())}&limit=8`);
      setFound(d.contacts);
    } catch {
      setFound([]);
    }
  };

  if (!cols.length) return <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">Pick a team above to see its filings as columns.</div>;

  return (
    <div className="space-y-3">
      <div className="relative w-72">
        <UserPlus className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input value={find} onChange={(e) => void search(e.target.value)} placeholder="Add a client to the grid…" className="h-9 pl-8" />
        {found.length > 0 && (
          <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-md border bg-popover p-1 shadow-md">
            {found.map((c) => (
              <button
                key={c.id}
                type="button"
                className="flex w-full justify-between rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                onClick={() => {
                  setExtra((prev) => [c, ...prev]);
                  setFind("");
                  setFound([]);
                }}
              >
                <span>{c.name || "Client"}</span>
                <span className="text-xs text-muted-foreground">{c.phone}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="overflow-auto rounded-lg border bg-card">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-10 min-w-48 border-b bg-card px-3 py-2 text-left text-xs font-semibold text-muted-foreground">
                <span className="flex items-center gap-1">
                  <Search className="h-3 w-3" /> {clients.length} client{clients.length === 1 ? "" : "s"}
                </span>
              </th>
              {cols.map((t) => (
                <th key={t.id} className="sticky top-0 border-b bg-card px-2 py-2 text-center text-[11px] font-semibold leading-tight text-muted-foreground" title={t.name}>
                  <div className="mx-auto max-w-24">{t.name}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {clients.map((c) => (
              <tr key={c.key} className="hover:bg-muted/30">
                <td className="sticky left-0 border-b bg-card px-3 py-1.5">
                  <div className="truncate font-medium">{c.name || "Client"}</div>
                  {c.gstin && (
                    <div className="truncate text-[11px] text-primary" title={`GSTIN ${c.gstin}`}>
                      {registrationLabel(c.gstin, c.business)}
                    </div>
                  )}
                  <div className="text-[11px] text-muted-foreground">{c.phone}</div>
                </td>
                {cols.map((t) => {
                  const key = linkKey(c.id, t.id, c.gstin);
                  const link = linkOf.get(key);
                  return (
                    <td key={t.id} className="border-b px-2 py-1.5 text-center">
                      {busy === key ? (
                        <Loader2 className="mx-auto h-4 w-4 animate-spin text-muted-foreground" />
                      ) : (
                        <Checkbox
                          checked={Boolean(link)}
                          onCheckedChange={(v) => void toggle(c, t, Boolean(v))}
                          aria-label={`${t.name} for ${c.name ?? "client"}`}
                          className={link && !link.active ? "opacity-50" : undefined}
                          title={link && !link.active ? "Paused" : undefined}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!clients.length && <p className="px-3 py-6 text-center text-sm text-muted-foreground">No clients yet. Add one above.</p>}
      </div>
    </div>
  );
}
