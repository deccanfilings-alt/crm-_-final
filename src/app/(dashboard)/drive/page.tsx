"use client";

// Drive & Sheets (docs/google.md): one place for the optional Google tools.
// Everything is in the person's own Drive, "DF CRM" folder. Convenience
// only: the firm's copy of client files belongs on the office server.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { ExternalLink, FileText, FolderOpen, Loader2, RefreshCw, Sheet, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ExportToSheetsButton } from "@/components/google/export-to-sheets-button";
import { useGoogle } from "@/hooks/use-google";
import { fetchWithTimeout, openPendingTab } from "@/lib/google/pending-tab";
import { createClient } from "@/lib/supabase/client";
import { jobsToCsv } from "@/lib/jobs/export";
import type { Job } from "@/lib/jobs/types";
import { todayIST } from "@/lib/dates";
import { toCsv } from "@/lib/wam/report";
import { cn } from "@/lib/utils";

interface DriveFile {
  id: string;
  name: string;
  kind: "sheet" | "file";
  url: string;
  modified: string;
  size: number | null;
}

async function csvFrom(url: string): Promise<string> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error("Couldn't load the data");
  return r.text();
}

async function jobsCsv(includeFinished: boolean): Promise<string> {
  const r = await fetch(`/api/jobs${includeFinished ? "?include_finished=1" : ""}`, { cache: "no-store" });
  if (!r.ok) throw new Error("Couldn't load jobs");
  const data = (await r.json()) as { jobs?: Job[] };
  return jobsToCsv(data.jobs ?? []);
}

async function contactsCsv(): Promise<string> {
  const supabase = createClient();
  const all: Record<string, unknown>[] = [];
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await supabase
      .from("contacts")
      .select("name, phone, email, company, created_at")
      .order("created_at", { ascending: false })
      .range(from, from + 999);
    if (error) throw new Error("Couldn't load contacts");
    all.push(...((data ?? []) as Record<string, unknown>[]));
    if (!data || data.length < 1000) break;
  }
  return toCsv(
    ["Name", "Phone", "Email", "Services", "Added"],
    all.map((c) => [c.name ?? "", c.phone ?? "", c.email ?? "", c.company ?? "", String(c.created_at ?? "").slice(0, 10)]),
  );
}

export default function DrivePage() {
  const google = useGoogle();
  const [files, setFiles] = useState<DriveFile[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"folder" | "upload" | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const today = todayIST();
  const month = today.slice(0, 7);

  const loadFiles = useCallback(async () => {
    const res = await fetch("/api/google/drive/files", { cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    if (!res.ok) {
      setError(data.error || "Couldn't list your Drive files");
      return;
    }
    setError(null);
    setFiles(data.files ?? []);
  }, []);

  useEffect(() => {
    if (google.connected) void loadFiles();
  }, [google.connected, loadFiles]);

  const openFolder = async () => {
    const tab = openPendingTab("Opening your DF CRM folder in Google Drive.");
    setBusy("folder");
    try {
      const res = await fetchWithTimeout("/api/google/drive/folder", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't open the folder");
      tab.go(data.url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Couldn't open the folder";
      tab.fail(msg);
      toast.error(msg);
    } finally {
      setBusy(null);
    }
  };

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy("upload");
    let ok = 0;
    for (const f of Array.from(list)) {
      const form = new FormData();
      form.append("file", f);
      const res = await fetch("/api/google/drive/upload", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (res.ok) ok++;
      else toast.error(`${f.name}: ${data.error || "upload failed"}`);
    }
    setBusy(null);
    if (input.current) input.current.value = "";
    if (ok) {
      toast.success(`${ok} file${ok > 1 ? "s" : ""} saved to your Drive (DF CRM folder)`);
      setLoading(true);
      void loadFiles();
    }
  };

  if (!google.loaded) return <Loader2 className="mx-auto mt-10 size-5 animate-spin text-muted-foreground" />;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Drive &amp; Sheets</h2>
        <p className="text-sm text-muted-foreground">
          Optional Google tools, in your own Drive (DF CRM folder). The firm&apos;s copy of client files belongs on the office server.
        </p>
      </div>

      {!google.connected ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Connect your Google account</CardTitle>
            <CardDescription>
              {google.configured
                ? "Sign in once with your work Gmail. The CRM can then create sheets and save files in a DF CRM folder in your Drive. It can't see your other files or your Gmail."
                : "Google isn't set up for the CRM yet. The owner or a Team Leader adds it in Settings → Google Drive & Sheets."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {google.configured ? (
              <a href="/api/google/connect" className={buttonVariants({ size: "sm" })}>
                Connect Google
              </a>
            ) : (
              <Link href="/settings?tab=google" className={buttonVariants({ size: "sm", variant: "outline" })}>
                Open Google settings
              </Link>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">
              Connected as <b className="text-foreground">{google.email}</b>
            </span>
            <span className="flex-1" />
            <Button size="sm" variant="outline" onClick={() => void openFolder()} disabled={!!busy}>
              {busy === "folder" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <FolderOpen className="mr-1.5 h-3.5 w-3.5" />}
              Open DF CRM folder
            </Button>
            <Button size="sm" onClick={() => input.current?.click()} disabled={!!busy}>
              {busy === "upload" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-1.5 h-3.5 w-3.5" />}
              Upload files
            </Button>
            <input ref={input} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} />
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Open in Google Sheets</CardTitle>
              <CardDescription>Each click makes a new sheet with today&apos;s data. Editing it doesn&apos;t change the CRM.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-2 sm:grid-cols-2">
              {[
                { label: "Open jobs", note: "Every job not yet finished", title: `Open jobs – ${today}`, get: () => jobsCsv(false) },
                { label: "All jobs", note: "Including completed and cancelled", title: `All jobs – ${today}`, get: () => jobsCsv(true) },
                { label: "Contacts", note: "All clients with phone and email", title: `Contacts – ${today}`, get: contactsCsv },
                { label: "Monthly report", note: `This month (${month})`, title: `Monthly report ${month}`, get: () => csvFrom(`/api/reports/monthly?month=${month}&format=csv`) },
              ].map((x) => (
                <div key={x.label} className="flex items-center gap-3 rounded-lg border border-border p-3">
                  <Sheet className="size-5 shrink-0 text-emerald-600" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{x.label}</p>
                    <p className="truncate text-xs text-muted-foreground">{x.note}</p>
                  </div>
                  <ExportToSheetsButton title={x.title} getCsv={x.get} />
                </div>
              ))}
              <p className="text-xs text-muted-foreground sm:col-span-2">
                Filtered lists: use the <b>Google Sheets</b> button on the Jobs, Contacts, Attendance and Workspace pages (it exports what
                you&apos;re looking at). Job files: <b>My Drive folder</b> / <b>Upload to my Drive</b> on each job.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="text-base">Recent files from the CRM</CardTitle>
                <CardDescription>Sheets and uploads the CRM made in your Drive.</CardDescription>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setLoading(true);
                  void loadFiles();
                }}
                disabled={loading}
                aria-label="Refresh"
              >
                <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
              </Button>
            </CardHeader>
            <CardContent>
              {error && <p className="text-sm text-red-600">{error}</p>}
              {!error && files === null && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
              {!error && files?.length === 0 && <p className="text-sm text-muted-foreground">Nothing yet. Export a sheet or upload a file.</p>}
              {!error && files && files.length > 0 && (
                <ul className="divide-y divide-border">
                  {files.map((f) => (
                    <li key={f.id}>
                      <a href={f.url} target="_blank" rel="noreferrer" className="flex items-center gap-3 py-2 hover:bg-muted/40">
                        {f.kind === "sheet" ? <Sheet className="size-4 shrink-0 text-emerald-600" /> : <FileText className="size-4 shrink-0 text-muted-foreground" />}
                        <span className="min-w-0 flex-1 truncate text-sm">{f.name}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">{formatDistanceToNow(new Date(f.modified), { addSuffix: true })}</span>
                        <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
