'use client';

// Contacts -> "Import Handled by" (Team Leaders and up). Past records:
// 1. Pick a CSV (in Excel: File > Save As > CSV) and which columns say the
//    client and who handled them. The file is read here; only those two
//    columns go to the server.
// 2. Preview: how many clients change, who they go to, and why rows were
//    skipped. Staff names the CRM doesn't recognise can be matched by hand.
// 3. Confirm: one batch, undoable in one click (also under Set Handled by ->
//    Recent bulk changes). Rules: src/lib/contacts/handler-import.ts.

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { FileUp, Loader2 } from 'lucide-react';

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { MAX_IMPORT_ROWS, guessColumns, parseCsv, type MatchBy } from '@/lib/contacts/handler-import';

const SELECT_CLASS =
  'h-9 w-full rounded-md border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary';

interface Preview {
  rows: number;
  will_change: number;
  skipped: {
    blank: number;
    not_found: number;
    ambiguous: number;
    unknown_staff: number;
    conflict: number;
    already: number;
    has_handler: number;
  };
  staff: Array<{ text: string; rows: number; user_id: string | null; how: string | null; name: string | null }>;
  by_person: Array<{ user_id: string; name: string | null; count: number }>;
  sample: Array<{ id: string; name: string | null; from: string | null; to: string | null }>;
  not_found_sample: string[];
  conflict_sample: string[];
}

const SKIP_TEXT: Array<[keyof Preview['skipped'], string]> = [
  ['has_handler', 'already have a different handler (tick "Replace existing" to change them)'],
  ['already', 'already have this handler'],
  ['not_found', "aren't in the CRM"],
  ['unknown_staff', "have a staff name the CRM doesn't recognise"],
  ['ambiguous', 'match more than one client in the CRM'],
  ['conflict', 'list the same client with different staff (left alone)'],
  ['blank', 'are missing the client or the staff name'],
];

export function HandlerImportDialog({
  open,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [fileName, setFileName] = useState('');
  const [table, setTable] = useState<string[][]>([]);
  const [clientCol, setClientCol] = useState(-1);
  const [staffCol, setStaffCol] = useState(-1);
  const [matchBy, setMatchBy] = useState<MatchBy>('phone');
  const [replace, setReplace] = useState(false);
  const [staffMap, setStaffMap] = useState<Record<string, string>>({});
  const [members, setMembers] = useState<Array<{ user_id: string; full_name: string | null; email: string | null }>>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'apply' | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!open) return;
    void fetch('/api/account/members', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d) => setMembers(d.members ?? []))
      .catch(() => setMembers([]));
  }, [open]);

  useEffect(() => {
    if (open) return;
    setFileName('');
    setTable([]);
    setPreview(null);
    setStaffMap({});
    setReplace(false);
    setConfirming(false);
  }, [open]);

  useEffect(() => {
    setPreview(null);
    setConfirming(false);
  }, [clientCol, staffCol, matchBy, replace, staffMap]);

  const headers = table[0] ?? [];
  const body = useMemo(() => table.slice(1), [table]);

  async function pickFile(file: File | undefined) {
    if (!file) return;
    if (/\.xlsx?$/i.test(file.name)) {
      toast.error('Save it as CSV first: in Excel, File > Save As > CSV (Comma delimited).');
      return;
    }
    const parsed = parseCsv(await file.text());
    if (parsed.length < 2) {
      toast.error('That file has no rows under the header.');
      return;
    }
    if (parsed.length - 1 > MAX_IMPORT_ROWS) {
      toast.error(`That's ${parsed.length - 1} rows; split it into files of at most ${MAX_IMPORT_ROWS}.`);
      return;
    }
    const g = guessColumns(parsed[0]);
    setFileName(file.name);
    setTable(parsed);
    setClientCol(g.client);
    setStaffCol(g.staff);
    setMatchBy(g.matchBy);
    setStaffMap({});
  }

  async function send(apply: boolean) {
    setBusy(apply ? 'apply' : 'preview');
    try {
      const rows = body.map((r) => ({ client: r[clientCol] ?? '', staff: r[staffCol] ?? '' }));
      const r = await fetch('/api/contacts/handler-import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          match_by: matchBy,
          rows,
          staff_map: staffMap,
          replace_existing: replace,
          file_name: fileName,
          ...(apply ? { apply: true, expected: preview?.will_change } : {}),
        }),
      });
      const d = await r.json();
      if (!r.ok) {
        if (d.preview) setPreview(d.preview);
        throw new Error(d.error || 'Could not read the file');
      }
      if (!apply) {
        setPreview(d as Preview);
        return;
      }
      const batchId = d.batch_id as string | null;
      toast.success(`Handled by set for ${d.changed} clients`, {
        duration: 15000,
        action: batchId ? { label: 'Undo', onClick: () => void undo(batchId) } : undefined,
      });
      onDone();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(null);
      setConfirming(false);
    }
  }

  async function undo(id: string) {
    const r = await fetch(`/api/contacts/handler-batches/${id}/undo`, { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) toast.error(d.error || 'Could not undo');
    else {
      toast.success(`Undone: ${d.reverted ?? 0} clients put back`);
      onDone();
    }
  }

  const ready = table.length > 1 && clientCol >= 0 && staffCol >= 0 && clientCol !== staffCol;
  const unknown = preview?.staff.filter((s) => !s.user_id) ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import Handled by from past records</DialogTitle>
          <DialogDescription>
            Use a CSV with one column for the client (phone, email or name) and one for who handled them. In Excel: File &gt;
            Save As &gt; CSV. Nothing changes until you confirm, and you can undo it in one click.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-border px-3 py-3 text-sm hover:bg-muted/50">
            <FileUp className="size-4 text-muted-foreground" />
            <span className="truncate">{fileName ? `${fileName} · ${body.length} rows` : 'Choose a CSV file…'}</span>
            <input type="file" accept=".csv,text/csv,.xlsx,.xls" className="hidden" onChange={(e) => void pickFile(e.target.files?.[0])} />
          </label>

          {table.length > 1 && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label className="text-muted-foreground">Client column</Label>
                <select value={clientCol} onChange={(e) => setClientCol(Number(e.target.value))} className={SELECT_CLASS}>
                  <option value={-1}>Choose…</option>
                  {headers.map((h, i) => (
                    <option key={i} value={i}>{h || `Column ${i + 1}`}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-muted-foreground">It holds the client&apos;s</Label>
                <select value={matchBy} onChange={(e) => setMatchBy(e.target.value as MatchBy)} className={SELECT_CLASS}>
                  <option value="phone">Phone number</option>
                  <option value="email">Email</option>
                  <option value="name">Name (exact)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-muted-foreground">Handled by column</Label>
                <select value={staffCol} onChange={(e) => setStaffCol(Number(e.target.value))} className={SELECT_CLASS}>
                  <option value={-1}>Choose…</option>
                  {headers.map((h, i) => (
                    <option key={i} value={i}>{h || `Column ${i + 1}`}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {table.length > 1 && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              Replace existing: also change clients who already have a different handler
            </label>
          )}

          {preview && (
            <div className="space-y-3 rounded-md border border-border p-3 text-sm">
              <p className="font-medium">
                {preview.will_change} of {preview.rows} rows will set Handled by
                {preview.by_person.length > 0 && (
                  <span className="font-normal text-muted-foreground">
                    {' '}
                    ({preview.by_person.map((p) => `${p.name}: ${p.count}`).join(', ')})
                  </span>
                )}
              </p>
              <ul className="space-y-0.5 text-muted-foreground">
                {SKIP_TEXT.filter(([k]) => preview.skipped[k] > 0).map(([k, text]) => (
                  <li key={k}>
                    {preview.skipped[k]} rows {text}
                  </li>
                ))}
              </ul>
              {preview.not_found_sample.length > 0 && (
                <p className="text-xs text-muted-foreground">Not found, e.g.: {preview.not_found_sample.slice(0, 8).join(', ')}</p>
              )}

              {unknown.length > 0 && (
                <div className="space-y-2">
                  <p className="font-medium">Staff names to match ({unknown.length})</p>
                  {unknown.map((s) => (
                    <div key={s.text} className="flex items-center gap-2">
                      <span className="w-40 shrink-0 truncate" title={s.text}>
                        {s.text} <span className="text-xs text-muted-foreground">({s.rows})</span>
                      </span>
                      <select
                        value={staffMap[s.text] ?? ''}
                        onChange={(e) => setStaffMap((m) => ({ ...m, [s.text]: e.target.value }))}
                        className={SELECT_CLASS}
                        aria-label={`Who is ${s.text}`}
                      >
                        <option value="">Not matched: skip these rows</option>
                        <option value="skip">Skip (left the firm, etc.)</option>
                        {members.map((m) => (
                          <option key={m.user_id} value={m.user_id}>{m.full_name || m.email || 'Unnamed'}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                  <p className="text-xs text-muted-foreground">After matching names, click Preview again.</p>
                </div>
              )}

              {preview.staff.some((s) => s.user_id) && (
                <details>
                  <summary className="cursor-pointer text-muted-foreground">How staff names were matched</summary>
                  <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                    {preview.staff
                      .filter((s) => s.user_id)
                      .map((s) => (
                        <li key={s.text}>
                          {s.text} → {s.name} ({s.how}, {s.rows} rows)
                        </li>
                      ))}
                  </ul>
                </details>
              )}

              {preview.sample.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-muted-foreground">First {preview.sample.length} changes</summary>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {preview.sample.map((c) => (
                      <li key={c.id}>
                        {c.name || 'Unnamed'}: {c.from ?? 'nobody'} → {c.to}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}

          {confirming && preview && (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
              Set Handled by for {preview.will_change} clients from {fileName}?
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button variant="outline" disabled={!ready || busy !== null} onClick={() => void send(false)}>
            {busy === 'preview' && <Loader2 className="size-4 animate-spin" />}
            Preview
          </Button>
          {preview && preview.will_change > 0 && (
            <Button
              disabled={busy !== null}
              onClick={() => (confirming ? void send(true) : setConfirming(true))}
            >
              {busy === 'apply' && <Loader2 className="size-4 animate-spin" />}
              {confirming ? `Yes, set for ${preview.will_change}` : `Set Handled by for ${preview.will_change}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
