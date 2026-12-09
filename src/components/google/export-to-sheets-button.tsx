"use client";

// "Export to Google Sheets" next to a CSV export. Shown only to people who
// connected Google (Settings → Google). Opens the new sheet in a new tab.
import { useState } from "react";
import { Loader2, Sheet } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useGoogle } from "@/hooks/use-google";

export function ExportToSheetsButton({
  title,
  getCsv,
  disabled,
  size = "sm",
  className,
}: {
  title: string;
  getCsv: () => string | Promise<string>;
  disabled?: boolean;
  size?: "sm" | "default";
  className?: string;
}) {
  const google = useGoogle();
  const [busy, setBusy] = useState(false);
  if (!google.connected) return null;

  const run = async () => {
    // Open the tab now (a click), fill it in when the sheet exists: avoids popup blockers.
    const win = window.open("about:blank", "_blank");
    setBusy(true);
    try {
      const csv = await getCsv();
      const res = await fetch("/api/google/sheets", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, csv }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't create the sheet");
      if (win) win.location.href = data.url;
      else window.open(data.url, "_blank");
      toast.success("Google Sheet created in your Drive (DF CRM folder)");
    } catch (err) {
      win?.close();
      toast.error(err instanceof Error ? err.message : "Couldn't create the sheet");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button size={size} variant="outline" onClick={() => void run()} disabled={disabled || busy} className={className} title="Open this list as a new Google Sheet in your Drive">
      {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Sheet className="mr-1.5 h-3.5 w-3.5 text-emerald-600" />}
      Google Sheets
    </Button>
  );
}
