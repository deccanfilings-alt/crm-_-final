"use client";

// Compliance -> Clients -> Import CSV. Pick the file (save the Excel sheet
// as CSV), check which column is which, see what will happen row by row,
// then add. Filings can be one column ("GSTR-1; GSTR-3B") or one column per
// filing with a tick. Clients must already be in Contacts (matched by phone,
// else exact name). Optional GSTIN and business name columns: one client can
// be on several rows, one per GSTIN (migration 109). POST /api/compliance/import.

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, FileUp, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { parseCsv } from "@/lib/contacts/handler-import";
import { isTick, MAX_COMPLIANCE_IMPORT_ROWS, type PlannedRow } from "@/lib/compliance/import";
import { SELECT_CLASS, api, useComplianceTypes } from "./shared";

type Field = "client" | "phone" | "filings" | "person" | "starts_on" | "gstin" | "business";
// start: the heading must begin with the word ("GSTR-9 (annual return)" is a filing, not the filings column).
const FIELDS: { key: Field; label: string; words: string[]; needed?: boolean; start?: boolean }[] = [
  { key: "client", label: "Client name", words: ["client", "customer", "company", "firm", "name"] },
  { key: "phone", label: "Phone", words: ["phone", "mobile", "whatsapp", "contact"] },
  { key: "filings", label: "Filings (one cell)", words: ["filing", "compliance", "return", "service"], start: true },
  { key: "person", label: "Who does them", words: ["person", "staff", "handled", "assigned", "executive", "employee"] },
  { key: "starts_on", label: "From date", words: ["start", "from", "since"] },
  { key: "gstin", label: "GSTIN (if a client has several)", words: ["gstin", "gst no", "gst number"] },
  { key: "business", label: "Business name (with the GSTIN)", words: ["business", "trade name"] },
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function guess(headers: string[]): Record<Field, number> {
  const used = new Set<number>();
  const out = {} as Record<Field, number>;
  for (const f of [...FIELDS].sort((a, b) => (a.key === "client" ? 1 : 0) - (b.key === "client" ? 1 : 0))) {
    const i = headers.findIndex((h, n) => !used.has(n) && f.words.some((w) => (f.start ? norm(h).startsWith(w) : norm(h).includes(w))));
    out[f.key] = i;
    if (i >= 0) used.add(i);
  }
  return out;
}

interface Preview {
  rows: (PlannedRow & { person_name: string | null })[];
  links: number;
}

export function ImportDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [fileName, setFileName] = useState("");
  const [table, setTable] = useState<string[][]>([]);
  const [cols, setCols] = useState<Record<Field, number>>({ client: -1, phone: -1, filings: -1, person: -1, starts_on: -1, gstin: -1, business: -1 });
  /** Columns that are one filing each (header = filing name, cell = tick). */
  const [tickCols, setTickCols] = useState<Set<number>>(new Set());
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const { types } = useComplianceTypes();

  const headers = useMemo(() => table[0] ?? [], [table]);
  const body = useMemo(() => table.slice(1), [table]);

  const reset = () => {
    setFileName("");
    setTable([]);
    setPreview(null);
    setTickCols(new Set());
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.(csv|txt)$/i.test(file.name)) return toast.error("Save the sheet as CSV first (File → Save as → CSV)");
    const rows = parseCsv(await file.text());
    if (rows.length < 2) return toast.error("The file has no rows under the headings");
    if (rows.length - 1 > MAX_COMPLIANCE_IMPORT_ROWS) return toast.error(`Up to ${MAX_COMPLIANCE_IMPORT_ROWS} rows at a time`);
    setFileName(file.name);
    setTable(rows);
    const guessed = guess(rows[0]);
    setCols(guessed);
    // Headings that are exactly a filing's name or code are tick columns (the team templates).
    const taken = new Set(Object.values(guessed));
    const exact = (h: string) => types.some((t) => t.active && (norm(t.name) === norm(h) || norm(t.code) === norm(h)));
    setTickCols(new Set(rows[0].flatMap((h, i) => (!taken.has(i) && h.trim() && exact(h) ? [i] : []))));
    setPreview(null);
  };

  const inputRows = useMemo(
    () =>
      body.map((r, i) => {
        const cell = (n: number) => (n >= 0 ? (r[n] ?? "") : "");
        const ticked = [...tickCols].filter((n) => isTick(r[n] ?? "")).map((n) => headers[n]);
        return {
          line: i + 2,
          client: cell(cols.client),
          phone: cell(cols.phone),
          filings: [cell(cols.filings), ...ticked].filter(Boolean).join("; "),
          person: cell(cols.person),
          starts_on: cell(cols.starts_on),
          gstin: cell(cols.gstin),
          business: cell(cols.business),
        };
      }),
    [body, cols, tickCols, headers],
  );

  const check = async () => {
    if (cols.client < 0 && cols.phone < 0) return toast.error("Pick the client name or phone column");
    if (cols.filings < 0 && !tickCols.size) return toast.error("Pick the filings column, or tick the filing columns");
    setBusy(true);
    try {
      setPreview(await api<Preview>("/api/compliance/import", { method: "POST", body: JSON.stringify({ rows: inputRows }) }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't read the file");
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setBusy(true);
    try {
      const r = await api<{ added: number; already: number; tasks_created: number; unassigned: number }>("/api/compliance/import", {
        method: "POST",
        body: JSON.stringify({ rows: inputRows, apply: true }),
      });
      toast.success(`${r.added} filing${r.added === 1 ? "" : "s"} added${r.already ? ` (${r.already} were already there)` : ""}, ${r.tasks_created} task${r.tasks_created === 1 ? "" : "s"} made`);
      if (r.unassigned) toast.warning(`${r.unassigned} task${r.unassigned === 1 ? " has" : "s have"} nobody to do ${r.unassigned === 1 ? "it" : "them"}: set Handled by, or a person on the filing.`);
      onDone();
      reset();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't add them");
    } finally {
      setBusy(false);
    }
  };

  const good = preview?.rows.filter((r) => !r.problem) ?? [];
  const bad = preview?.rows.filter((r) => r.problem) ?? [];
  const guessed = good.flatMap((r) => r.filings.filter((f) => f.guessed).map((f) => `${f.text} → ${f.type_name}`));
  const unknown = good.flatMap((r) => r.filings.filter((f) => !f.type_id).map((f) => f.text));

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import clients&apos; filings from a sheet</DialogTitle>
        </DialogHeader>

        {!table.length ? (
          <div className="space-y-3 py-1 text-sm">
            <p className="text-muted-foreground">
              One row per client. Columns: the client&apos;s <strong>name</strong> and/or <strong>phone</strong>, their <strong>filings</strong> (e.g. &quot;GSTR-1; GSTR-3B;
              TDS payment&quot;, or one column per filing with Y), and if you like <strong>who does them</strong> and a <strong>from date</strong>. Clients must already be in
              Contacts. Save the Excel sheet as CSV first.
            </p>
            <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-8 text-muted-foreground hover:bg-muted/40">
              <FileUp className="h-8 w-8" />
              <span>Choose the CSV file</span>
              <input type="file" accept=".csv,text/csv,.txt" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
            </label>
          </div>
        ) : !preview ? (
          <div className="space-y-4 py-1 text-sm">
            <p>
              <strong>{fileName}</strong> · {body.length} row{body.length === 1 ? "" : "s"}. Check which column is which:
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.map((f) => (
                <div key={f.key} className="space-y-1">
                  <Label className="text-xs">{f.label}</Label>
                  <select value={cols[f.key]} onChange={(e) => setCols({ ...cols, [f.key]: Number(e.target.value) })} className={`${SELECT_CLASS} w-full`}>
                    <option value={-1}>(none)</option>
                    {headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Column ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Or columns that are one filing each (tick them; a Y / Yes / 1 / ✓ in the cell means the client has it)</Label>
              <div className="flex flex-wrap gap-1.5">
                {headers.map((h, i) =>
                  Object.values(cols).includes(i) ? null : (
                    <button
                      key={i}
                      type="button"
                      onClick={() =>
                        setTickCols((prev) => {
                          const next = new Set(prev);
                          if (next.has(i)) next.delete(i);
                          else next.add(i);
                          return next;
                        })
                      }
                      className={`rounded-full border px-2 py-0.5 text-xs ${tickCols.has(i) ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground"}`}
                    >
                      {h || `Column ${i + 1}`}
                    </button>
                  ),
                )}
              </div>
            </div>
            <div className="rounded-md bg-muted/40 p-2 text-xs text-muted-foreground">
              First row: {inputRows[0] ? `${inputRows[0].client || inputRows[0].phone || "?"} · ${inputRows[0].filings || "no filings"}${inputRows[0].person ? ` · ${inputRows[0].person}` : ""}` : "—"}
            </div>
          </div>
        ) : (
          <div className="space-y-3 py-1 text-sm">
            <div className="flex flex-wrap gap-3">
              <span className="flex items-center gap-1 text-emerald-600">
                <CheckCircle2 className="h-4 w-4" /> {good.length} row{good.length === 1 ? "" : "s"} ready ({preview.links} filing{preview.links === 1 ? "" : "s"})
              </span>
              {bad.length > 0 && (
                <span className="flex items-center gap-1 text-amber-600">
                  <AlertTriangle className="h-4 w-4" /> {bad.length} will be skipped
                </span>
              )}
            </div>
            {guessed.length > 0 && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                Guessed (the monthly one): {[...new Set(guessed)].slice(0, 8).join(", ")}
                {new Set(guessed).size > 8 ? "…" : ""}. If a client files quarterly, write the full name, e.g. &quot;GSTR-1 (QRMP, quarterly)&quot;.
              </p>
            )}
            {unknown.length > 0 && (
              <p className="rounded-md border p-2 text-xs text-muted-foreground">
                Not in the calendar, so left out: {[...new Set(unknown)].slice(0, 10).join(", ")}
                {new Set(unknown).size > 10 ? "…" : ""}
              </p>
            )}
            {bad.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-md border">
                <table className="w-full text-xs">
                  <tbody className="divide-y">
                    {bad.map((r) => (
                      <tr key={r.line}>
                        <td className="w-12 px-2 py-1 text-muted-foreground">Row {r.line}</td>
                        <td className="px-2 py-1">{r.client_text || "—"}</td>
                        <td className="px-2 py-1 text-amber-700 dark:text-amber-400">{r.problem}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {good.length > 0 && (
              <div className="max-h-48 overflow-y-auto rounded-md border">
                <table className="w-full text-xs">
                  <tbody className="divide-y">
                    {good.slice(0, 200).map((r) => (
                      <tr key={r.line}>
                        <td className="px-2 py-1 font-medium">
                          {r.contact?.name || r.client_text}
                          {r.gstin && <span className="block font-normal text-muted-foreground">{r.business_name || r.gstin}</span>}
                          {r.note && <span className="block font-normal text-amber-700 dark:text-amber-400">{r.note}</span>}
                        </td>
                        <td className="px-2 py-1">{r.filings.filter((f) => f.type_name).map((f) => f.type_name).join(", ")}</td>
                        <td className="px-2 py-1 text-muted-foreground">{r.person_name || "Handled by"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          {table.length > 0 && (
            <Button variant="outline" onClick={() => (preview ? setPreview(null) : reset())} disabled={busy}>
              Back
            </Button>
          )}
          {table.length > 0 && !preview && (
            <Button onClick={() => void check()} disabled={busy}>
              {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Check the rows
            </Button>
          )}
          {preview && (
            <Button onClick={() => void apply()} disabled={busy || !preview.links}>
              {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Add {preview.links} filing{preview.links === 1 ? "" : "s"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
