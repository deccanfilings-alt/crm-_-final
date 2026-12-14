"use client";

// Task panel: comments and files. Ctrl/Cmd+Enter posts.

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Download, FileText, Loader2, MessageSquare, Paperclip, Send, X } from "lucide-react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTimeIST } from "@/lib/dates";

interface Attachment {
  name: string;
  url: string;
  [k: string]: unknown;
}
interface Comment {
  id: string;
  body: string;
  created_at: string;
  attachments?: Attachment[] | null;
  author?: { full_name?: string | null; account_role?: string | null } | null;
}

export function TaskComments({ taskId, onPosted }: { taskId: string; onPosted: () => void }) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(false);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [posting, setPosting] = useState(false);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/action-items/${taskId}/comments`);
      if (res.ok) {
        const data = await res.json();
        setComments(Array.isArray(data) ? data : []);
      }
    } catch {
      /* the list just stays as it was */
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    setText("");
    setFiles([]);
    void load();
  }, [load]);

  const post = async () => {
    if (!text.trim() && files.length === 0) return;
    setPosting(true);
    try {
      const res = await fetch(`/api/action-items/${taskId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: text.trim() || "Uploaded attachments", attachments: files }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || "Couldn't post the comment");
      }
      const created = (await res.json()) as Comment;
      setComments((prev) => [...prev, created]);
      setText("");
      setFiles([]);
      onPosted();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't post the comment");
    } finally {
      setPosting(false);
    }
  };

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/action-items/upload", { method: "POST", body: fd });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error || "Upload failed");
      }
      const uploaded = (await res.json()) as Attachment;
      setFiles((prev) => [...prev, uploaded]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <MessageSquare className="h-3.5 w-3.5" /> Comments &amp; files ({comments.length})
        {loading && <span className="font-normal normal-case tracking-normal animate-pulse">loading…</span>}
      </h3>

      {comments.length > 0 && (
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {comments.map((c) => (
            <div key={c.id} className="space-y-1.5 rounded-lg border border-border/60 bg-muted/30 p-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Avatar className="h-5 w-5">
                    <AvatarFallback className="text-[9px]">{(c.author?.full_name || "U").substring(0, 2).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <span className="font-semibold">{c.author?.full_name || "Team member"}</span>
                  {c.author?.account_role && (
                    <Badge variant="outline" className="h-3.5 px-1 py-0 text-[9px] capitalize text-muted-foreground">
                      {c.author.account_role}
                    </Badge>
                  )}
                </div>
                <span className="text-[10px] text-muted-foreground">{formatDateTimeIST(c.created_at)}</span>
              </div>
              <p className="whitespace-pre-wrap pl-7 leading-relaxed">{c.body}</p>
              {Array.isArray(c.attachments) && c.attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pl-7">
                  {c.attachments.map((att, i) => (
                    <a
                      key={i}
                      href={att.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-[11px] font-medium text-primary hover:bg-muted/50 hover:underline"
                    >
                      <FileText className="h-3 w-3" />
                      <span className="max-w-[150px] truncate">{att.name}</span>
                      <Download className="h-2.5 w-2.5 text-muted-foreground" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2 rounded-lg border bg-card p-2">
        <Textarea
          placeholder="Write an update or a note… (Ctrl+Enter to post)"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void post();
            }
          }}
          className="min-h-[56px] resize-none border-none bg-background p-1.5 text-xs shadow-none focus-visible:ring-0"
        />
        {files.length > 0 && (
          <div className="flex flex-wrap gap-1.5 px-1">
            {files.map((f, i) => (
              <span key={i} className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                <Paperclip className="h-3 w-3" />
                <span className="max-w-[120px] truncate">{f.name}</span>
                <button type="button" onClick={() => setFiles((prev) => prev.filter((_, n) => n !== i))} className="hover:text-destructive" aria-label="Remove file">
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center justify-between border-t border-border/40 px-1 pt-1.5">
          <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground">
            <input type="file" className="hidden" onChange={(e) => void upload(e)} disabled={uploading} />
            {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
            {uploading ? "Uploading…" : "Attach a file"}
          </label>
          <Button size="sm" className="h-7 gap-1.5 px-3 text-xs" disabled={posting || (!text.trim() && files.length === 0)} onClick={() => void post()}>
            {posting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
            Post
          </Button>
        </div>
      </div>
    </section>
  );
}
