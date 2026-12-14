"use client";

// Tasks -> "My tasks": one list of everything assigned to me (my-day-view.tsx),
// a slim targets row, "Also waiting for you" (chats, jobs, new clients; was
// the My work page), a List / Board switch, and "Plan my week" (the planner,
// in a side panel). docs/work-assignment.md, "Tasks".

import { useEffect, useState, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { CalendarRange, Kanban, List as ListIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/use-auth";
import { TaskSheet } from "@/components/tasks/task-sheet";
import { UserPlanner } from "@/components/tasks/user-planner";
import { KpiProgressCards } from "@/components/tasks/kpi-progress-cards";
import { MyDayView } from "@/components/tasks/my-day-view";
import { WaitingForYou } from "@/components/tasks/waiting-for-you";
import { ListSkeleton } from "@/components/tasks/list-skeleton";
import { cn } from "@/lib/utils";
import type { ActionItem } from "@/components/tasks/types";

type Layout = "list" | "board";
const LAYOUT_KEY = "tasks.my.layout";

function MyTasksContent() {
  const { user, isAdmin, isOwner } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();
  const taskParam = searchParams?.get("task");

  const [activeTask, setActiveTask] = useState<ActionItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const bump = () => setReload((n) => n + 1);
  const [layout, setLayoutState] = useState<Layout>("list");

  useEffect(() => {
    const saved = typeof window !== "undefined" ? window.localStorage.getItem(LAYOUT_KEY) : null;
    if (saved === "board") setLayoutState("board");
  }, []);
  const setLayout = (l: Layout) => {
    setLayoutState(l);
    try {
      window.localStorage.setItem(LAYOUT_KEY, l);
    } catch {
      /* private mode: just don't remember */
    }
  };

  // Deep link: ?task=<id>
  useEffect(() => {
    if (!taskParam) return;
    fetch(`/api/action-items/${taskParam}`)
      .then((res) => {
        if (!res.ok) throw new Error("Task not found");
        return res.json();
      })
      .then((task) => {
        // A Team Leader/owner opening someone else's task goes to the Team view.
        if (user && (isAdmin || isOwner) && task.agent_id !== user.id && task.assignee_id !== user.id) {
          router.replace(`/tasks?view=team&task=${task.id}`);
          return;
        }
        setActiveTask(task);
        setSheetOpen(true);
      })
      .catch((err) => console.error("Failed to load deep-linked task:", err));
  }, [taskParam, user, isAdmin, isOwner, router]);

  const openTask = (task: ActionItem) => {
    setActiveTask(task);
    setSheetOpen(true);
  };

  const toolbar = (
    <>
      <div className="inline-flex items-center rounded-lg bg-muted p-0.5 text-xs font-medium" role="group" aria-label="Layout">
        {(
          [
            ["list", ListIcon, "List"],
            ["board", Kanban, "Board"],
          ] as const
        ).map(([value, Icon, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setLayout(value)}
            aria-pressed={layout === value}
            className={cn(
              "flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-all",
              layout === value ? "bg-background font-semibold text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5" /> {label}
          </button>
        ))}
      </div>
      <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => setPlanOpen(true)}>
        <CalendarRange className="h-4 w-4" /> Plan my week
      </Button>
    </>
  );

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-hidden">
      <div className="shrink-0 rounded-xl border border-border/60 bg-card/40 px-3 py-2">
        <KpiProgressCards compact />
      </div>

      <WaitingForYou reloadKey={reload} />

      <div className="min-h-0 flex-1 overflow-hidden">
        <MyDayView reloadKey={reload} onOpenTask={openTask} mode={layout} toolbar={toolbar} />
      </div>

      <Sheet open={planOpen} onOpenChange={setPlanOpen}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-3xl data-[side=right]:sm:max-w-3xl">
          <SheetHeader>
            <SheetTitle>Plan my week</SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-6">
            <UserPlanner />
          </div>
        </SheetContent>
      </Sheet>

      <TaskSheet
        task={activeTask}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onUpdate={() => bump()}
        onDelete={() => bump()}
      />
    </div>
  );
}

/** Tasks -> "My tasks" (was the My Action Items page). */
export function MyTasksView() {
  return (
    <Suspense fallback={<ListSkeleton label="Loading your tasks" />}>
      <MyTasksContent />
    </Suspense>
  );
}
