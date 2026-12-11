"use client";

// "How long did it take?" when marking a task done (migration 100).
// One click on a quick pick saves; "Other" takes hours + minutes.
// Give it a `key` per task so the inputs start empty each time.

import { useState } from "react";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { QUICK_MINUTES, formatMinutes, toMinutes } from "@/lib/tasks/time-spent";

export function TimeSpentDialog({
  title,
  open,
  saving,
  onClose,
  onSave,
}: {
  /** The task's title, shown in the heading. */
  title: string;
  open: boolean;
  saving: boolean;
  onClose: () => void;
  /** minutes, or null for "didn't track". */
  onSave: (minutes: number | null) => void;
}) {
  const [hours, setHours] = useState("");
  const [minutes, setMinutes] = useState("");

  const custom = toMinutes(hours, minutes);
  const typed = hours.trim() !== "" || minutes.trim() !== "";

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>How long did it take?</DialogTitle>
          <DialogDescription className="truncate">“{title}”</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-3 gap-2 py-1">
          {QUICK_MINUTES.map((m) => (
            <Button key={m} variant="outline" className="h-11 text-base" disabled={saving} onClick={() => onSave(m)}>
              {formatMinutes(m)}
            </Button>
          ))}
        </div>

        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (custom !== null) onSave(custom);
          }}
        >
          <div className="flex-1 space-y-1">
            <label className="text-xs text-muted-foreground">Other: hours</label>
            <Input type="number" min={0} max={100} step="0.5" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="0" className="h-9" disabled={saving} />
          </div>
          <div className="flex-1 space-y-1">
            <label className="text-xs text-muted-foreground">minutes</label>
            <Input type="number" min={0} max={59} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="0" className="h-9" disabled={saving} />
          </div>
          <Button type="submit" className="h-9" disabled={saving || custom === null}>
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Save{custom !== null ? ` ${formatMinutes(custom)}` : ""}
          </Button>
        </form>
        {typed && custom === null && <p className="text-xs text-destructive">Enter more than 0 and up to 100 hours.</p>}

        <div className="flex items-center justify-between pt-1">
          <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" disabled={saving} onClick={() => onSave(null)}>
            Mark done without a time
          </button>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
