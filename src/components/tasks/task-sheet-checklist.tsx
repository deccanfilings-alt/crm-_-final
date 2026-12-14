"use client";

// Task panel: the checklist (subtasks), with progress. Every change is
// handed to onChange, which saves it straight away.

import { useState } from "react";
import { ListChecks, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";

export interface ChecklistItem {
  id: string;
  title: string;
  completed: boolean;
}

export function TaskChecklist({ items, onChange }: { items: ChecklistItem[]; onChange: (next: ChecklistItem[]) => void }) {
  const [draft, setDraft] = useState("");
  const done = items.filter((i) => i.completed).length;
  const pct = items.length ? Math.round((done / items.length) * 100) : 0;

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    onChange([...items, { id: crypto.randomUUID(), title, completed: false }]);
    setDraft("");
  };

  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <ListChecks className="h-3.5 w-3.5" /> Checklist
        {items.length > 0 && (
          <span className={`font-normal normal-case tracking-normal ${done === items.length ? "text-emerald-600" : ""}`}>
            {done} of {items.length} done
          </span>
        )}
      </h3>
      {items.length > 0 && (
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className={`h-full rounded-full transition-all ${done === items.length ? "bg-emerald-500" : "bg-primary"}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      <div className="space-y-1">
        {items.map((st) => (
          <div key={st.id} className="group flex items-center gap-2.5 rounded-md px-1.5 py-1 hover:bg-muted/40">
            <Checkbox
              checked={st.completed}
              onCheckedChange={() => onChange(items.map((i) => (i.id === st.id ? { ...i, completed: !i.completed } : i)))}
              aria-label={st.title}
            />
            <span className={`flex-1 text-sm ${st.completed ? "text-muted-foreground line-through" : ""}`}>{st.title}</span>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 opacity-0 focus:opacity-100 group-hover:opacity-100"
              onClick={() => onChange(items.filter((i) => i.id !== st.id))}
              aria-label={`Remove ${st.title}`}
            >
              <Trash2 className="h-3 w-3 text-destructive" />
            </Button>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Input
          placeholder="Add a step and press Enter…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && add()}
          className="h-8 text-sm"
        />
        <Button variant="secondary" size="sm" className="h-8" onClick={add} disabled={!draft.trim()} aria-label="Add step">
          <Plus className="h-4 w-4" />
        </Button>
      </div>
    </section>
  );
}
