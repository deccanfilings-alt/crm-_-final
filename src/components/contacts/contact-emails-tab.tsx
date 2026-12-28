"use client";

// Client emails on a contact (migration 097, docs/email.md): the list comes
// from the mailbox sync and from emails sent by the CRM. Bodies are plain
// text, loaded when a row is opened. Write email / Reply send from the firm
// mailbox (POST /api/email/send) and the sent email shows here.

import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronRight, Loader2, Mail, Paperclip, PenLine, Reply } from "lucide-react";

import { Button } from "@/components/ui/button";
import { WriteEmailDialog, type WriteEmailDefaults } from "@/components/email/write-email-dialog";
import { quoteEmail, replySubject } from "@/lib/email/compose";

import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

interface EmailRow {
  id: string;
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
}

const PAGE = 50;

function size(n: number | null): string {
  if (!n) return "";
  return n > 1_000_000 ? ` · ${(n / 1_000_000).toFixed(1)} MB` : ` · ${Math.max(1, Math.round(n / 1000))} KB`;
}

export function ContactEmailsTab({ contactId, contactEmail, contactName }: { contactId: string; contactEmail: string | null; contactName?: string | null }) {
  const [writing, setWriting] = useState<WriteEmailDefaults | null>(null);
  const [rows, setRows] = useState<EmailRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notReady, setNotReady] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [bodies, setBodies] = useState<Record<string, string | null>>({});
  const [names, setNames] = useState<Record<string, string>>({});

  const load = useCallback(
    async (offset: number) => {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("contact_emails")
        .select("id, direction, source, from_address, from_name, to_addresses, cc_addresses, subject, snippet, attachments, sent_at, via_user_id")
        .eq("contact_id", contactId)
        .order("sent_at", { ascending: false })
        .range(offset, offset + PAGE - 1);
      setLoading(false);
      if (error) {
        if (["42P01", "PGRST205", "PGRST200"].includes(error.code ?? "")) setNotReady(true);
        return;
      }
      const list = (data ?? []) as EmailRow[];
      setRows((prev) => (offset === 0 ? list : [...prev, ...list]));
      setHasMore(list.length === PAGE);
      const ids = [...new Set(list.map((r) => r.via_user_id).filter(Boolean))] as string[];
      if (ids.length) {
        const { data: people } = await supabase.from("profiles").select("user_id, full_name").in("user_id", ids);
        setNames((n) => ({ ...n, ...Object.fromEntries((people ?? []).map((p) => [p.user_id as string, p.full_name as string])) }));
      }
    },
    [contactId],
  );

  // The parent keys this tab by contact, so state starts fresh per contact.
  useEffect(() => {
    void load(0);
  }, [load]);

  const toggle = async (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    if (id in bodies) return;
    const { data } = await createClient().from("contact_emails").select("body_text").eq("id", id).maybeSingle();
    setBodies((b) => ({ ...b, [id]: (data?.body_text as string | null) ?? null }));
  };

  if (notReady) {
    return <p className="py-6 text-center text-sm text-muted-foreground">Client emails aren&apos;t switched on yet.</p>;
  }

  return (
    <div className="space-y-2">
      <div className="flex justify-end">
        <Button size="sm" className="h-8 gap-1.5" onClick={() => setWriting({ to: contactEmail ?? "", contactId, contactName })}>
          <PenLine className="h-3.5 w-3.5" /> Write email
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {contactEmail
          ? `Emails to and from ${contactEmail}, from the team's connected mailboxes and the CRM. New mail shows within about 5 minutes.`
          : "Add an email address on the Details tab to see this client's emails here."}
      </p>

      {!loading && rows.length === 0 && (
        <div className="flex flex-col items-center gap-2 py-8 text-sm text-muted-foreground">
          <Mail className="size-6 opacity-50" />
          No emails yet.
        </div>
      )}

      <ul className="divide-y divide-border rounded-lg border border-border">
        {rows.map((r) => {
          const isOpen = open === r.id;
          const who =
            r.direction === "in"
              ? r.from_name || r.from_address || "Client"
              : `To ${[...r.to_addresses, ...r.cc_addresses].slice(0, 2).join(", ")}`;
          return (
            <li key={r.id}>
              <button type="button" onClick={() => void toggle(r.id)} className="flex w-full gap-2 px-3 py-2 text-left hover:bg-muted/50">
                {isOpen ? <ChevronDown className="mt-0.5 size-3.5 shrink-0" /> : <ChevronRight className="mt-0.5 size-3.5 shrink-0" />}
                {r.direction === "in" ? (
                  <ArrowDownLeft className="mt-0.5 size-3.5 shrink-0 text-emerald-600" aria-label="Received" />
                ) : (
                  <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-sky-600" aria-label="Sent" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-sm font-medium">{r.subject || "(no subject)"}</span>
                    {r.attachments?.length > 0 && <Paperclip className="size-3 shrink-0 text-muted-foreground" />}
                    <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
                      {format(new Date(r.sent_at), "d MMM yyyy, h:mm a")}
                    </span>
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {who}
                    {r.source === "crm" && " · sent from the CRM"}
                    {r.source === "imap" && r.via_user_id && names[r.via_user_id] && ` · via ${names[r.via_user_id]}'s mailbox`}
                    {!isOpen && r.snippet ? ` — ${r.snippet}` : ""}
                  </span>
                </span>
              </button>
              {isOpen && (
                <div className="space-y-2 px-3 pb-3 pl-10 text-sm">
                  <div className="text-xs text-muted-foreground">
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
                    <pre className={cn("max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2 font-sans text-sm")}>
                      {bodies[r.id] || "(no text: open the mailbox to see this email)"}
                    </pre>
                  )}
                  {r.direction === "in" && r.from_address && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1.5 text-xs"
                      onClick={() =>
                        setWriting({ to: r.from_address ?? "", subject: replySubject(r.subject), quote: quoteEmail(r, bodies[r.id]), contactId, contactName })
                      }
                    >
                      <Reply className="h-3.5 w-3.5" /> Reply
                    </Button>
                  )}
                  {r.attachments?.length > 0 && (
                    <ul className="text-xs text-muted-foreground">
                      {r.attachments.map((a, i) => (
                        <li key={i} className="flex items-center gap-1">
                          <Paperclip className="size-3" />
                          {a.name}
                          {size(a.size)}
                        </li>
                      ))}
                      <li className="pt-0.5">
                        {r.source === "crm" ? "Sent from the CRM: the files aren't kept here." : "Attachments stay in the mailbox: open it there to download them."}
                      </li>
                    </ul>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {loading && <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />}
      {!loading && hasMore && (
        <button type="button" onClick={() => {
            setLoading(true);
            void load(rows.length);
          }} className="w-full text-center text-xs text-primary hover:underline">
          Show older emails
        </button>
      )}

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
