'use client';

// Contacts -> "Set Handled by" (Team Leaders and up).
// 1. Filters (source, tag, last activity, Handled by empty) and who: a person,
//    or each client's suggested handler (their most recent job or chat).
// 2. Preview with the count: "Set Handled by = Renuka for 214 clients?"
// 3. Confirm: one batch, undoable in one click (Recent bulk changes).

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Loader2, Undo2 } from 'lucide-react';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { CONTACT_SOURCES, CONTACT_SOURCE_LABELS } from '@/lib/contacts/handled-by';
import type { Tag } from '@/types';

const SELECT_CLASS =
  'h-9 w-full rounded-md border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary';

interface Preview {
  matching: number;
  will_change: number;
  skipped: { has_handler: number; already: number; no_history: number };
  by_person: Array<{ user_id: string; name: string | null; count: number }>;
  sample: Array<{ id: string; name: string | null; from: string | null; to: string | null; why: 'job' | 'chat' | null }>;
}

interface Batch {
  id: string;
  label: string | null;
  created_at: string;
  created_by_name: string | null;
  change_count: number;
  undone_at: string | null;
  undone_by_name: string | null;
  undone_count: number | null;
}

type Activity = '' | 'a3' | 'a6' | 'a12' | 'a24' | 'i12' | 'i24';

const ACTIVITY_LABELS: Record<Activity, string> = {
  '': 'Any time',
  a3: 'Chatted or bought in the last 3 months',
  a6: 'Chatted or bought in the last 6 months',
  a12: 'Chatted or bought in the last 12 months',
  a24: 'Chatted or bought in the last 24 months',
  i12: 'Nothing in the last 12 months',
  i24: 'Nothing in the last 24 months',
};

function when(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function BulkHandledByDialog({
  open,
  onOpenChange,
  selectedIds,
  tags,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Ticked rows on the Contacts page; empty = all matching the filters. */
  selectedIds: string[];
  tags: Tag[];
  onDone: () => void;
}) {
  const [members, setMembers] = useState<Array<{ user_id: string; full_name: string }>>([]);
  const [scope, setScope] = useState<'selected' | 'all'>('all');
  const [source, setSource] = useState('');
  const [tagId, setTagId] = useState('');
  const [activity, setActivity] = useState<Activity>('');
  const [handled, setHandled] = useState<'empty' | 'set' | 'any'>('empty');
  const [mode, setMode] = useState<'set' | 'suggested'>('set');
  const [handlerId, setHandlerId] = useState('');
  const [replace, setReplace] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [undoing, setUndoing] = useState<string | null>(null);

  const loadBatches = useCallback(() => {
    void fetch('/api/contacts/handler-batches', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { batches: [] }))
      .then((d: { batches?: Batch[] }) => setBatches(d.batches ?? []))
      .catch(() => setBatches([]));
  }, []);

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setScope(selectedIds.length > 0 ? 'selected' : 'all');
    void fetch('/api/account/members', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d: { members?: Array<{ user_id: string; full_name: string }> }) => setMembers(d.members ?? []))
      .catch(() => setMembers([]));
    loadBatches();
  }, [open, selectedIds.length, loadBatches]);

  // Any change to the choices makes the preview stale.
  useEffect(() => setPreview(null), [scope, source, tagId, activity, handled, mode, handlerId, replace]);

  function body(apply: boolean) {
    return {
      filters: {
        source: source || undefined,
        tag_id: tagId || undefined,
        active_within_months: activity.startsWith('a') ? Number(activity.slice(1)) : undefined,
        inactive_for_months: activity.startsWith('i') ? Number(activity.slice(1)) : undefined,
        handled,
      },
      ids: scope === 'selected' ? selectedIds : undefined,
      mode,
      handler_id: mode === 'set' ? handlerId : undefined,
      replace_existing: replace,
      ...(apply ? { apply: true, expected: preview?.will_change } : {}),
    };
  }

  async function runPreview() {
    if (mode === 'set' && !handlerId) {
      toast.error('Choose who should handle these clients');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch('/api/contacts/bulk-handled-by', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body(false)),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Could not check');
      setPreview(d);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not check');
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    setBusy(true);
    try {
      const r = await fetch('/api/contacts/bulk-handled-by', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body(true)),
      });
      const d = await r.json();
      if (r.status === 409 && d.preview) {
        setPreview(d.preview);
        toast.warning(d.error);
        return;
      }
      if (!r.ok) throw new Error(d.error || 'Could not save');
      const batchId: string | null = d.batch_id;
      toast.success(`Handled by set for ${d.changed} clients`, {
        action: batchId ? { label: 'Undo', onClick: () => void undo(batchId) } : undefined,
        duration: 15000,
      });
      setPreview(null);
      loadBatches();
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  async function undo(id: string) {
    setUndoing(id);
    try {
      const r = await fetch(`/api/contacts/handler-batches/${id}/undo`, { method: 'POST' });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Could not undo');
      if (d.already_undone) toast.info('That change was already undone');
      else
        toast.success(
          `Undone: ${d.reverted} clients back as they were` +
            (d.kept ? `; ${d.kept} kept because someone changed them since` : ''),
        );
      loadBatches();
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not undo');
    } finally {
      setUndoing(null);
    }
  }

  const handlerName = members.find((m) => m.user_id === handlerId)?.full_name || 'this person';
  const question = preview
    ? mode === 'set'
      ? `Set Handled by = ${handlerName} for ${preview.will_change} ${preview.will_change === 1 ? 'client' : 'clients'}?`
      : `Set the suggested handler for ${preview.will_change} ${preview.will_change === 1 ? 'client' : 'clients'}?`
    : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Set Handled by</DialogTitle>
          <DialogDescription>
            Choose the clients with the filters, then who handles them. You&apos;ll see the count before anything changes,
            and every bulk change can be undone in one click.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {selectedIds.length > 0 && (
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="radio" checked={scope === 'selected'} onChange={() => setScope('selected')} />
                Only the {selectedIds.length} ticked {selectedIds.length === 1 ? 'client' : 'clients'}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} />
                All clients matching the filters
              </label>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bh-source" className="text-muted-foreground">Source</Label>
              <select id="bh-source" value={source} onChange={(e) => setSource(e.target.value)} className={SELECT_CLASS}>
                <option value="">Any source</option>
                {CONTACT_SOURCES.map((s) => (
                  <option key={s} value={s}>{CONTACT_SOURCE_LABELS[s]}</option>
                ))}
                <option value="none">Not recorded</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bh-tag" className="text-muted-foreground">Tag</Label>
              <select id="bh-tag" value={tagId} onChange={(e) => setTagId(e.target.value)} className={SELECT_CLASS}>
                <option value="">Any tag</option>
                {tags.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bh-activity" className="text-muted-foreground">Last activity</Label>
              <select id="bh-activity" value={activity} onChange={(e) => setActivity(e.target.value as Activity)} className={SELECT_CLASS}>
                {(Object.keys(ACTIVITY_LABELS) as Activity[]).map((k) => (
                  <option key={k} value={k}>{ACTIVITY_LABELS[k]}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bh-handled" className="text-muted-foreground">Handled by now</Label>
              <select id="bh-handled" value={handled} onChange={(e) => setHandled(e.target.value as typeof handled)} className={SELECT_CLASS}>
                <option value="empty">Empty (nobody yet)</option>
                <option value="set">Already someone</option>
                <option value="any">Either</option>
              </select>
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-border p-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" checked={mode === 'set'} onChange={() => setMode('set')} />
              Set to
              <select
                value={handlerId}
                onChange={(e) => {
                  setHandlerId(e.target.value);
                  setMode('set');
                }}
                className={`${SELECT_CLASS} max-w-xs`}
              >
                <option value="">Choose a person…</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>{m.full_name || 'Unnamed'}</option>
                ))}
              </select>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" className="mt-1" checked={mode === 'suggested'} onChange={() => setMode('suggested')} />
              <span>
                Use each client&apos;s suggested handler: the person on their most recent job or chat.
                <span className="block text-xs text-muted-foreground">Clients with no history are left out.</span>
              </span>
            </label>
            {handled !== 'empty' && (
              <label className="flex items-center gap-2 pt-1 text-sm">
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
                Replace existing handlers (otherwise clients who already have one are skipped)
              </label>
            )}
          </div>

          {preview && (
            <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-sm">
              <p className="font-medium text-foreground">{preview.will_change > 0 ? question : 'Nothing to change with these choices.'}</p>
              <p className="text-muted-foreground">
                {preview.matching} matching
                {preview.skipped.has_handler > 0 && ` · ${preview.skipped.has_handler} skipped (already have a handler)`}
                {preview.skipped.already > 0 && ` · ${preview.skipped.already} already set to that person`}
                {preview.skipped.no_history > 0 && ` · ${preview.skipped.no_history} with no job or chat history`}
              </p>
              {mode === 'suggested' && preview.by_person.length > 0 && (
                <ul className="text-foreground">
                  {preview.by_person.map((p) => (
                    <li key={p.user_id}>
                      {p.name}: {p.count}
                    </li>
                  ))}
                </ul>
              )}
              {preview.sample.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-muted-foreground">
                    Show {preview.sample.length < preview.will_change ? `the first ${preview.sample.length}` : 'them'}
                  </summary>
                  <ul className="mt-1 max-h-48 overflow-y-auto text-xs text-muted-foreground">
                    {preview.sample.map((s) => (
                      <li key={s.id}>
                        {s.name || 'Unnamed'}: {s.from ?? 'nobody'} → {s.to}
                        {s.why ? ` (most recent ${s.why})` : ''}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}

          {batches.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">Recent bulk changes ({batches.length})</summary>
              <ul className="mt-2 space-y-1.5">
                {batches.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 rounded border border-border px-2.5 py-1.5">
                    <span className="min-w-0">
                      <span className="block truncate text-foreground">{b.label ?? `${b.change_count} clients`}</span>
                      <span className="block text-xs text-muted-foreground">
                        {when(b.created_at)}
                        {b.created_by_name ? ` · ${b.created_by_name}` : ''}
                        {b.undone_at
                          ? ` · undone ${when(b.undone_at)}${b.undone_by_name ? ` by ${b.undone_by_name}` : ''} (${b.undone_count ?? 0} reverted)`
                          : ''}
                      </span>
                    </span>
                    {!b.undone_at && b.change_count > 0 && (
                      <Button size="sm" variant="outline" disabled={undoing === b.id} onClick={() => void undo(b.id)}>
                        {undoing === b.id ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5" />}
                        Undo
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {preview && preview.will_change > 0 ? (
            <Button onClick={() => void apply()} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Yes, set for {preview.will_change}
            </Button>
          ) : (
            <Button onClick={() => void runPreview()} disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" />}
              Check how many
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
