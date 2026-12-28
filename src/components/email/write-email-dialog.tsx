"use client";

// Write email (docs/email.md, "Write email"): To, CC, Subject, Message and
// files, sent from the firm mailbox by POST /api/email/send. Opened from a
// client's page (To filled in), a received email (Reply) or the Emails page.

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, Paperclip, Send, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { checkAttachments, MAX_MESSAGE_CHARS } from "@/lib/email/compose";

export interface WriteEmailDefaults {
  to?: string;
  cc?: string;
  subject?: string;
  /** Text under the signature (the quoted email, for a reply). */
  quote?: string;
  /** The client it's written from: the email is saved on their Emails tab. */
  contactId?: string;
  /** Shown in the title: "Email to Ravi Kumar". */
  contactName?: string | null;
}

const kb = (n: number) => (n > 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);

export function WriteEmailDialog({
  open,
  onClose,
  onSent,
  defaults,
}: {
  open: boolean;
  onClose: () => void;
  onSent?: () => void;
  defaults?: WriteEmailDefaults;
}) {
  const { profile } = useAuth();
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [mailbox, setMailbox] = useState<{ configured: boolean; from: string | null } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    // Blank first line to type on, then the signature, then any quoted email.
    const name = profile?.full_name?.trim();
    const sign = `\n\nRegards,\n${name ? `${name}\n` : ""}Deccan Filings`;
    setTo(defaults?.to ?? "");
    setCc(defaults?.cc ?? "");
    setShowCc(Boolean(defaults?.cc));
    setSubject(defaults?.subject ?? "");
    setMessage(`${sign}${defaults?.quote ? `\n\n${defaults.quote}` : ""}`.replace(/^\n+/, "\n"));
    setFiles([]);
    let live = true;
    fetch("/api/email/send")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && setMailbox(d))
      .catch(() => live && setMailbox(null));
    return () => {
      live = false;
    };
    // Only when it opens: typing shouldn't be reset by a profile refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const fileProblem = checkAttachments(files.map((f) => ({ name: f.name, size: f.size })));

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    setFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}|${f.size}`));
      return [...prev, ...[...list].filter((f) => !seen.has(`${f.name}|${f.size}`))];
    });
    if (fileRef.current) fileRef.current.value = "";
  };

  const send = async () => {
    if (!to.trim()) return toast.error("Who is it to? Fill in To");
    if (!subject.trim()) return toast.error("Write a subject");
    if (!message.trim()) return toast.error("Write a message");
    if (fileProblem) return toast.error(fileProblem);
    setSending(true);
    try {
      const form = new FormData();
      form.set("to", to);
      form.set("cc", cc);
      form.set("subject", subject);
      form.set("message", message);
      if (defaults?.contactId) form.set("contact_id", defaults.contactId);
      for (const f of files) form.append("files", f, f.name);
      const res = await fetch("/api/email/send", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || "The email couldn't be sent");
      toast.success(`Email sent to ${to.split(/[,;\s]+/).filter(Boolean)[0]}`);
      onSent?.();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The email couldn't be sent");
    } finally {
      setSending(false);
    }
  };

  const notSetUp = mailbox !== null && !mailbox.configured;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !sending && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{defaults?.contactName ? `Email to ${defaults.contactName}` : "Write email"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 py-1 text-sm">
          {notSetUp ? (
            <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">Email sending isn&apos;t set up on the server yet (SMTP settings), so this can&apos;t be sent.</p>
          ) : (
            mailbox?.from && (
              <p className="text-xs text-muted-foreground">
                From <strong>{mailbox.from}</strong> (the firm mailbox). Replies come back there, and this email is saved on the client&apos;s Emails tab.
              </p>
            )
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="we-to" className="text-xs">
                To
              </Label>
              {!showCc && (
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => setShowCc(true)}>
                  Add CC
                </button>
              )}
            </div>
            <Input id="we-to" value={to} onChange={(e) => setTo(e.target.value)} placeholder="client@example.com (several: separate with commas)" autoComplete="off" />
          </div>
          {showCc && (
            <div className="space-y-1">
              <Label htmlFor="we-cc" className="text-xs">
                CC
              </Label>
              <Input id="we-cc" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Optional" autoComplete="off" />
            </div>
          )}
          <div className="space-y-1">
            <Label htmlFor="we-subject" className="text-xs">
              Subject
            </Label>
            <Input id="we-subject" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="we-msg" className="text-xs">
              Message
            </Label>
            <Textarea id="we-msg" rows={10} value={message} maxLength={MAX_MESSAGE_CHARS} onChange={(e) => setMessage(e.target.value)} />
          </div>

          <div className="space-y-1.5">
            <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => addFiles(e.target.files)} />
            <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => fileRef.current?.click()} disabled={sending}>
              <Paperclip className="h-3.5 w-3.5" /> Attach files
            </Button>
            {files.length > 0 && (
              <ul className="space-y-1">
                {files.map((f, i) => (
                  <li key={`${f.name}|${f.size}`} className="flex items-center gap-2 rounded-md border px-2 py-1 text-xs">
                    <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <span className="shrink-0 text-muted-foreground">{kb(f.size)}</span>
                    <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((prev) => prev.filter((_, n) => n !== i))} className="text-muted-foreground hover:text-destructive">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {fileProblem ? <p className="text-xs text-destructive">{fileProblem}</p> : <p className="text-[11px] text-muted-foreground">Up to 5 files, 8 MB in all.</p>}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={sending}>
            Cancel
          </Button>
          <Button onClick={() => void send()} disabled={sending || notSetUp || Boolean(fileProblem)}>
            {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}
            Send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
