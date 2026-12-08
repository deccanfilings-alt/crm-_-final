"use client";

// Tasks -> "All open": every open task across dates, oldest due first,
// filtered by person, status, due and client. Team Members see only their
// own tasks (the database allows no more); Team Leaders and owners can
// pick anyone or everyone.

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TaskList } from "@/components/tasks/task-list";
import { TaskSheet } from "@/components/tasks/task-sheet";
import type { ActionItem } from "@/components/tasks/types";
import { useCan } from "@/hooks/use-can";

const SELECT_CLASS =
  "h-9 rounded-md border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary";

export function OpenTasksView() {
  const isLead = useCan("bulk-assign-clients"); // Team Leader or owner
  const [members, setMembers] = useState<Array<{ user_id: string; full_name: string }>>([]);
  const [assignee, setAssignee] = useState("me");
  const [status, setStatus] = useState("");
  const [due, setDue] = useState("");
  const [client, setClient] = useState("");
  const [tasks, setTasks] = useState<ActionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<ActionItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    if (!isLead) return;
    void fetch("/api/account/members", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d: { members?: Array<{ user_id: string; full_name: string }> }) => setMembers(d.members ?? []))
      .catch(() => setMembers([]));
  }, [isLead]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams({ open: "true" });
      if (assignee) q.set("assignee", assignee);
      if (status) q.set("status", status);
      if (due) q.set("due", due);
      const r = await fetch(`/api/action-items?${q}`, { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Could not load tasks");
      setTasks(Array.isArray(d) ? d : []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load tasks");
    } finally {
      setLoading(false);
    }
  }, [assignee, status, due]);

  useEffect(() => {
    void load();
  }, [load]);

  // Client: typed text matched against the client's name.
  const shown = useMemo(() => {
    const c = client.trim().toLowerCase();
    return c ? tasks.filter((t) => t.contact?.name?.toLowerCase().includes(c)) : tasks;
  }, [tasks, client]);

  return (
    <div className="flex h-full w-full flex-col space-y-4 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {isLead ? (
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)} className={SELECT_CLASS} aria-label="Person">
            <option value="me">My tasks</option>
            <option value="">Everyone</option>
            {members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.full_name || "Unnamed"}
              </option>
            ))}
          </select>
        ) : null}
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={SELECT_CLASS} aria-label="Status">
          <option value="">Any open status</option>
          <option value="todo">To do</option>
          <option value="in_progress">In progress</option>
          <option value="review">Review</option>
        </select>
        <select value={due} onChange={(e) => setDue(e.target.value)} className={SELECT_CLASS} aria-label="Due">
          <option value="">Any due date</option>
          <option value="overdue">Overdue</option>
          <option value="today">Due today</option>
          <option value="week">Next 7 days</option>
          <option value="later">Later</option>
        </select>
        <Input
          value={client}
          onChange={(e) => setClient(e.target.value)}
          placeholder="Client name…"
          className="h-9 w-48 bg-muted"
          aria-label="Client"
        />
        <Button variant="outline" size="icon" onClick={() => void load()} disabled={loading} title="Refresh">
          <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
        </Button>
        <span className="ml-auto text-sm text-muted-foreground">
          {loading ? "" : `${shown.length} open ${shown.length === 1 ? "task" : "tasks"}${tasks.length >= 500 ? " (first 500)" : ""}`}
        </span>
      </div>

      <div className="flex-1 overflow-auto min-h-0">
        {loading ? (
          <div className="flex justify-center py-12 text-muted-foreground">
            <Loader2 className="size-5 animate-spin" />
          </div>
        ) : (
          <TaskList
            tasks={shown}
            showClient
            onEditTask={(t) => {
              setActive(t);
              setSheetOpen(true);
            }}
          />
        )}
      </div>

      <TaskSheet
        task={active}
        open={sheetOpen}
        onOpenChange={(o) => {
          setSheetOpen(o);
          if (!o) void load();
        }}
        onUpdate={(u) => setTasks((prev) => prev.map((t) => (t.id === u.id ? { ...t, ...u } : t)))}
        onDelete={(id) => setTasks((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
