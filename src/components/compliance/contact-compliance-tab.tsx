"use client";

// A client's Compliance tab: their statutory filings from the compliance
// calendar (docs/work-assignment.md, "Compliance calendar"), with the next
// due date of each. Team Leaders and owners can add, pause or remove.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarRange, Pause, Play, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { todayIST } from "@/lib/dates";
import { formatDue, nextOccurrences } from "@/lib/compliance/schedule";
import { registrationLabel } from "@/lib/compliance/gstin";
import { cn } from "@/lib/utils";
import { AddFilingsDialog } from "./add-filings-dialog";
import { api, useComplianceTypes, useMembers, type ClientFiling } from "./shared";

export function ContactComplianceTab({ contactId, contactName, contactPhone }: { contactId: string; contactName: string | null; contactPhone: string | null }) {
  const { isAdmin, isOwner } = useAuth();
  const canEdit = isAdmin || isOwner;
  const { ready, types } = useComplianceTypes();
  const members = useMembers();
  const [rows, setRows] = useState<ClientFiling[]>([]);
  const [adding, setAdding] = useState(false);
  const typeById = useMemo(() => new Map(types.map((t) => [t.id, t])), [types]);
  const nameOf = useMemo(() => new Map(members.map((m) => [m.user_id, m.full_name || "Unnamed"])), [members]);
  const today = todayIST();

  const load = useCallback(async () => {
    try {
      const d = await api<{ ready: boolean; rows: ClientFiling[] }>(`/api/compliance/clients?contact_id=${contactId}`);
      setRows(d.rows);
    } catch {
      setRows([]);
    }
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const patch = async (r: ClientFiling, body: Record<string, unknown>, done: string) => {
    try {
      await api(`/api/compliance/clients/${r.id}`, { method: "PATCH", body: JSON.stringify(body) });
      toast.success(done);
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't change it");
    }
  };

  const remove = async (r: ClientFiling) => {
    if (!window.confirm(`Remove ${r.type?.name ?? "this filing"}? Tasks already made stay.`)) return;
    try {
      await api(`/api/compliance/clients/${r.id}`, { method: "DELETE" });
      toast.success("Removed");
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't remove it");
    }
  };

  if (ready === false) return null; // migration 106 not in yet: only the custom schedules below show

  return (
    <div className="space-y-2 p-1">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <CalendarRange className="h-3.5 w-3.5 text-primary" />
            Statutory filings
          </h3>
          <p className="text-[11px] text-muted-foreground">From the compliance calendar: tasks appear about 40 days before each due date.</p>
        </div>
        {canEdit && types.length > 0 && (
          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setAdding(true)}>
            <Plus className="h-3 w-3" /> Add filings
          </Button>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-3 text-center text-[11px] text-muted-foreground">
          {types.length ? "No filings for this client yet." : "The compliance calendar is empty. A Team Leader can set it up in Tasks → Compliance."}
        </p>
      ) : (
        <div className="space-y-1.5">
          {[...rows].sort((a, b) => (a.gstin ?? "").localeCompare(b.gstin ?? "")).map((r) => {
            const t = typeById.get(r.compliance_type_id);
            const from = r.starts_on > today ? r.starts_on : today;
            const next = t ? nextOccurrences(t.rule, from, 1)[0] : undefined;
            const ext = next ? t?.overrides?.find((o) => o.period_key === next.key) : undefined;
            const person = r.assignee_id ? r.assignee?.full_name || nameOf.get(r.assignee_id) : r.contact?.handled_by ? `${nameOf.get(r.contact.handled_by) ?? "Handled by"} (Handled by)` : "Whoever added it";
            return (
              <div key={r.id} className={cn("flex items-center justify-between rounded-lg border p-2.5 text-xs", r.active ? "bg-card" : "bg-muted/30 opacity-70")}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-semibold">{r.type?.name ?? "Filing"}</span>
                    {r.gstin && (
                      <span className="truncate rounded bg-primary/10 px-1 text-[10px] text-primary" title={`GSTIN ${r.gstin}`}>
                        {registrationLabel(r.gstin, r.business_name)}
                      </span>
                    )}
                    {r.type?.team && <span className="rounded border px-1 text-[10px] text-muted-foreground">{r.type.team}</span>}
                    {!r.active && <span className="text-[10px] text-muted-foreground">paused</span>}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {next ? `Next: ${next.label}, due ${formatDue(ext?.due_date ?? next.due)}${ext ? " (extended)" : ""}` : "No upcoming date"} · {person}
                  </div>
                </div>
                {canEdit && (
                  <div className="ml-2 flex shrink-0 items-center gap-1">
                    <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground" onClick={() => void patch(r, { active: !r.active }, r.active ? "Paused" : "Resumed")} title={r.active ? "Pause" : "Resume"}>
                      {r.active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    </Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => void remove(r)} title="Remove" aria-label="Remove this filing">
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <AddFilingsDialog
        open={adding}
        onClose={() => setAdding(false)}
        onAdded={() => void load()}
        types={types}
        members={members}
        client={{ id: contactId, name: contactName, phone: contactPhone }}
        existingLinks={rows.map((r) => `${r.compliance_type_id}|${r.gstin ?? ""}`)}
      />
    </div>
  );
}
