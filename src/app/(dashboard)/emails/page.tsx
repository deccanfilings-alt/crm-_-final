"use client";

// Emails (docs/email.md): every client email kept by the CRM, newest first,
// across all connected mailboxes and emails sent from the CRM. Read-only.
// Only mail to/from a saved client is ever stored.

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { format, formatDistanceToNow } from "date-fns";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Loader2,
  Mail,
  Paperclip,
  PenLine,
  RefreshCw,
  Reply,
  Search,
  Settings2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ContactDetailView } from "@/components/contacts/contact-detail-view";
import { WriteEmailDialog, type WriteEmailDefaults } from "@/components/email/write-email-dialog";
import { quoteEmail, replySubject } from "@/lib/email/compose";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

interface Row {
  id: string;
  contact_id: string;
  direction: "in" | "out";
  source: "imap" | "crm";
  from_address: string | null;
  from_name: string | null;
  to_addresses: string[];
  cc_addresses: string[];
  subject: string | null;
  snippet: string | null;
  attachments: { name: string; size: number | null }[];
  sent_at: string;
  via_user_id: string | null;
  mailbox: string | null;
  contact: { id: string; name: string | null; phone: string | null; email: string | null } | null;
}

interface Mailbox {
  id: string;
  email_address: string;
  status: string;
  last_sync_at: string | null;
  last_error: string | null;
  owner_name: string | null;
  mine: boolean;
}

const PAGE = 50;
const selectCls = "h-9 rounded-md border border-border bg-muted px-2 text-sm";
const COLS =
  "id, contact_id, direction, source, from_address, from_name, to_addresses, cc_addresses, subject, snippet, attachments, sent_at, via_user_id, mailbox, contact:contacts(id, name, phone, email)";

export default function EmailsPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [notReady, setNotReady] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [direction, setDirection] = useState<"all" | "in" | "out">("all");
  const [who, setWho] = useState<string>("all");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [bodies, setBodies] = useState<Record<string, string | null>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [boxes, setBoxes] = useState<Mailbox[]>([]);
  const [contactId, setContactId] = useState<string | null>(null);
  const [writing, setWriting] = useState<WriteEmailDefaults | null>(null);

  const load = useCallback(
    async (offset: number) => {
      const supabase = createClient();
      let req = supabase.from("contact_emails").select(COLS).order("sent_at", { ascending: false });
      if (direction !== "all") req = req.eq("direction", direction);
      if (who === "crm") req = req.eq("source", "crm");
      else if (who !== "all") req = req.eq("via_user_id", who);
      const term = query.trim().replace(/[%,()]/g, " ");
      if (term) req = req.or(`subject.ilike.%${term}%,from_address.ilike.%${term}%,from_name.ilike.%${term}%,snippet.ilike.%${term}%`);
      const { data, error } = await req.range(offset, offset + PAGE - 1);
      setLoading(false);
      if (error) {
        if (["42P01", "PGRST205", "PGRST200"].includes(error.code ?? "")) setNotReady(true);
        return;
      }
      const list = (data ?? []) as unknown as Row[];
      setRows((prev) => (offset === 0 ? list : [...prev, ...list]));
      setHasMore(list.length === PAGE);
      const ids = [...new Set(list.map((r) => r.via_user_id).filter(Boolean))] as string[];
      if (ids.length) {
        const { data: people } = await supabase.from("profiles").select("user_id, full_name").in("user_id", ids);
        setNames((n) => ({ ...n, ...Object.fromEntries((people ?? []).map((p) => [p.user_id as string, p.full_name as string])) }));
      }
    },
    [direction, who, query],
  );

  useEffect(() => {
    void load(0);
  }, [load]);

  useEffect(() => {
    void fetch("/api/email/mailboxes")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setBoxes(d?.mailboxes ?? []));
  }, []);

  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const [id, n] of Object.entries(names)) m.set(id, n);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [names]);

  const refresh = () => {
    setLoading(true);
    void load(0);
  };

  const toggle = async (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    if (id in bodies) return;
    const { data } = await createClient().from("contact_emails").select("body_text").eq("id", id).maybeSingle();
    setBodies((b) => ({ ...b, [id]: (data?.body_text as string | null) ?? null }));
  };

  const mine = boxes.filter((b) => b.mine);

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Emails</h2>
          <p className="text-sm text-muted-foreground">
            Client emails from the team&apos;s connected mailboxes and the CRM, newest first. Only mail with a saved client is kept.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className="gap-1.5" onClick={() => setWriting({})}>
            <PenLine className="h-4 w-4" /> Write email
          </Button>
          <Button size="sm" variant="outline" onClick={refresh} disabled={loading} aria-label="Refresh">
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </Button>
          <Link href="/settings?tab=email" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-sm hover:bg-muted">
            <Settings2 className="h-4 w-4" /> My mailboxes
          </Link>
        </div>
      </div>

      {mine.length === 0 && !notReady && (
        <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 text-sm">
          You haven&apos;t connected a mailbox. <Link href="/settings?tab=email" className="font-medium text-primary underline">Connect your Hostinger or Gmail mailbox</Link>{" "}
          so your client emails show here too.
        </div>
      )}
      {mine.some((b) => b.status === "error") && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-300">
          One of your mailboxes stopped working (password changed?).{" "}
          <Link href="/settings?tab=email" className="font-medium underline">Connect it again</Link>.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setLoading(true);
            setQuery(q);
          }}
          className="relative min-w-60 flex-1"
        >
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search subject, sender or text, then Enter" className="h-9 pl-8" />
        </form>
        <select className={selectCls} value={direction} onChange={(e) => (setLoading(true), setDirection(e.target.value as typeof direction))} aria-label="Direction">
          <option value="all">Received and sent</option>
          <option value="in">Received</option>
          <option value="out">Sent</option>
        </select>
        <select className={selectCls} value={who} onChange={(e) => (setLoading(true), setWho(e.target.value))} aria-label="Mailbox">
          <option value="all">All mailboxes</option>
          <option value="crm">Sent from the CRM</option>
          {people.map(([id, n]) => (
            <option key={id} value={id}>
              {n}&apos;s mailbox
            </option>
          ))}
        </select>
      </div>

      {notReady ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Client emails aren&apos;t switched on yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {!loading && rows.length === 0 && (
            <li className="flex flex-col items-center gap-2 py-12 text-sm text-muted-foreground">
              <Mail className="size-6 opacity-50" />
              No client emails{query || direction !== "all" || who !== "all" ? " match these filters" : " yet"}.
            </li>
          )}
          {rows.map((r) => {
            const isOpen = open === r.id;
            const client = r.contact?.name || r.contact?.email || r.contact?.phone || "Client";
            return (
              <li key={r.id}>
                <div className="flex gap-2 px-3 py-2 hover:bg-muted/40">
                  <button type="button" onClick={() => void toggle(r.id)} className="flex min-w-0 flex-1 gap-2 text-left">
                    {isOpen ? <ChevronDown className="mt-1 size-3.5 shrink-0" /> : <ChevronRight className="mt-1 size-3.5 shrink-0" />}
                    {r.direction === "in" ? (
                      <ArrowDownLeft className="mt-1 size-3.5 shrink-0 text-emerald-600" aria-label="Received" />
                    ) : (
                      <ArrowUpRight className="mt-1 size-3.5 shrink-0 text-sky-600" aria-label="Sent" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="truncate text-sm font-medium">{r.subject || "(no subject)"}</span>
                        {r.attachments?.length > 0 && <Paperclip className="size-3 shrink-0 text-muted-foreground" />}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {r.direction === "in" ? `From ${r.from_name || r.from_address}` : `To ${[...r.to_addresses, ...r.cc_addresses].slice(0, 2).join(", ")}`}
                        {r.source === "crm" ? " · sent from the CRM" : r.via_user_id && names[r.via_user_id] ? ` · ${names[r.via_user_id]}'s mailbox` : ""}
                        {!isOpen && r.snippet ? ` — ${r.snippet}` : ""}
                      </span>
                    </span>
                  </button>
                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    <span className="text-[11px] text-muted-foreground" title={format(new Date(r.sent_at), "d MMM yyyy, h:mm a")}>
                      {formatDistanceToNow(new Date(r.sent_at), { addSuffix: true })}
                    </span>
                    <button type="button" onClick={() => setContactId(r.contact_id)} className="max-w-48 truncate text-xs font-medium text-primary hover:underline">
                      {client}
                    </button>
                  </div>
                </div>
                {isOpen && (
                  <div className="space-y-2 px-3 pb-3 pl-14 text-sm">
                    <div className="text-xs text-muted-foreground">
                      {format(new Date(r.sent_at), "d MMM yyyy, h:mm a")}
                      <br />
                      From {r.from_name ? `${r.from_name} <${r.from_address}>` : r.from_address}
                      <br />
                      To {r.to_addresses.join(", ") || "—"}
                      {r.cc_addresses.length > 0 && (
                        <>
                          <br />
                          Cc {r.cc_addresses.join(", ")}
                        </>
                      )}
                    </div>
                    {!(r.id in bodies) ? (
                      <Loader2 className="size-4 animate-spin text-muted-foreground" />
                    ) : (
                      <pre className="max-h-[28rem] overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 font-sans text-sm">
                        {bodies[r.id] || "(no text: open the mailbox to see this email)"}
                      </pre>
                    )}
                    {r.direction === "in" && r.from_address && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1.5 text-xs"
                        onClick={() =>
                          setWriting({
                            to: r.from_address ?? "",
                            subject: replySubject(r.subject),
                            quote: quoteEmail(r, bodies[r.id]),
                            contactId: r.contact_id,
                            contactName: r.contact?.name ?? null,
                          })
                        }
                      >
                        <Reply className="h-3.5 w-3.5" /> Reply
                      </Button>
                    )}
                    {r.attachments?.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        <Paperclip className="mr-1 inline size-3" />
                        {r.attachments.map((a) => a.name).join(", ")} · {r.source === "crm" ? "sent from the CRM (files aren't kept)" : "attachments stay in the mailbox"}.
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {loading && <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" />}
      {!loading && hasMore && (
        <div className="text-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLoading(true);
              void load(rows.length);
            }}
          >
            Show older emails
          </Button>
        </div>
      )}

      {boxes.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Mailboxes:{" "}
          {boxes
            .map(
              (b) =>
                `${b.owner_name ? `${b.owner_name} · ` : ""}${b.email_address} (${b.status === "error" ? "stopped" : b.last_sync_at ? `checked ${formatDistanceToNow(new Date(b.last_sync_at), { addSuffix: true })}` : "waiting for first check"})`,
            )
            .join(" · ")}
        </p>
      )}

      <ContactDetailView open={!!contactId} onOpenChange={(o) => !o && setContactId(null)} contactId={contactId} onUpdated={() => {}} />
      <WriteEmailDialog
        open={writing !== null}
        defaults={writing ?? undefined}
        onClose={() => setWriting(null)}
        onSent={() => {
          setLoading(true);
          void load(0);
        }}
      />
    </div>
  );
}
