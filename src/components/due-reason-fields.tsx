"use client";

// Reason picker shown when a set due date is moved or cleared
// (src/lib/due-change.ts). Used by the task sheet and the job drawer.

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DUE_CHANGE_REASONS, MAX_DUE_NOTE } from "@/lib/due-change";

const SELECT_CLASS =
  "h-9 w-full rounded-md border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary";

export interface DueReasonValue {
  reason: string;
  note: string;
}

export function DueReasonFields({
  from,
  to,
  value,
  onChange,
  disabled,
}: {
  from: string;
  to: string | null;
  value: DueReasonValue;
  onChange: (v: DueReasonValue) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
      <p className="text-xs text-muted-foreground">
        Due date {from} → {to || "no date"}. Why is it changing?
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label className="text-xs">Reason</Label>
          <select
            className={SELECT_CLASS}
            value={value.reason}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, reason: e.target.value })}
            aria-label="Reason for changing the due date"
          >
            <option value="">Pick a reason…</option>
            {DUE_CHANGE_REASONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Note{value.reason === "other" ? "" : " (optional)"}</Label>
          <Input
            value={value.note}
            maxLength={MAX_DUE_NOTE}
            disabled={disabled}
            placeholder={value.reason === "other" ? "Say why" : "e.g. waiting for Form 16"}
            onChange={(e) => onChange({ ...value, note: e.target.value })}
            className="h-9 bg-muted"
          />
        </div>
      </div>
    </div>
  );
}

/** Error to show before saving, or null when the reason is complete. */
export function dueReasonProblem(v: DueReasonValue): string | null {
  if (!v.reason) return "Pick a reason for changing the due date";
  if (v.reason === "other" && !v.note.trim()) return "Add a note when the reason is Other";
  return null;
}
