"use client";

// On a job: open my Drive folder for it, or upload a file there.
// Optional convenience (Settings → Google); the firm copy belongs on the in-house server.
import { useRef, useState } from "react";
import { FolderOpen, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useGoogle } from "@/hooks/use-google";
import { fetchWithTimeout, openPendingTab } from "@/lib/google/pending-tab";

export function JobDriveButtons({ jobId }: { jobId: string }) {
  const google = useGoogle();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"open" | "upload" | null>(null);
  if (!google.connected) return null;

  const open = async () => {
    const tab = openPendingTab("Opening this job's Drive folder.");
    setBusy("open");
    try {
      const res = await fetchWithTimeout("/api/google/drive/folder", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId }),
      });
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

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy("upload");
    let ok = 0;
    for (const f of Array.from(files)) {
      const form = new FormData();
      form.append("file", f);
      form.append("jobId", jobId);
      const res = await fetch("/api/google/drive/upload", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (res.ok) ok++;
      else toast.error(`${f.name}: ${data.error || "upload failed"}`);
    }
    setBusy(null);
    if (input.current) input.current.value = "";
    if (ok) toast.success(`${ok} file${ok > 1 ? "s" : ""} saved to your Google Drive`);
  };

  return (
    <section className="space-y-1.5 px-4" aria-label="Google Drive">
      <p className="text-sm font-medium">Google Drive</p>
      <p className="text-xs text-muted-foreground">Your own Drive: DF CRM / client / job. Optional, not the firm&apos;s file copy.</p>
      <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" onClick={() => void open()} disabled={!!busy}>
        {busy === "open" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <FolderOpen className="mr-1.5 h-3.5 w-3.5" />}
        My Drive folder
      </Button>
      <Button size="sm" variant="outline" onClick={() => input.current?.click()} disabled={!!busy}>
        {busy === "upload" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-1.5 h-3.5 w-3.5" />}
        Upload to my Drive
      </Button>
      <input ref={input} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} />
      </div>
    </section>
  );
}
