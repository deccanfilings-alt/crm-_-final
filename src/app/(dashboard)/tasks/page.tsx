"use client";

// Tasks (docs/work-assignment.md, "Tasks"). No tabs, one switch:
//   Mine (default)        My tasks: overdue, today, next 7 days, later, done today
//   ?view=open (Everyone) everybody's open tasks, with filters and bulk actions
// Team and Compliance have their own pages since 14 Dec 2026; the old
// ?view=team and ?view=compliance addresses go there (keeping ?task= etc.).
// The old /action-items and /team-action-items addresses redirect too.

import { Suspense, useCallback, useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CheckSquare, ListTodo } from "lucide-react";

import { MyTasksView } from "@/components/tasks/my-tasks-view";
import { OpenTasksView } from "@/components/tasks/open-tasks-view";
import { ListSkeleton } from "@/components/tasks/list-skeleton";
import { PAGE_HINTS } from "@/lib/nav/page-hints";
import { cn } from "@/lib/utils";

function TasksContent() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params?.get("view");
  const moved = raw === "team" ? "/team" : raw === "compliance" ? "/compliance" : null;
  const view = raw === "open" ? "open" : "mine";

  // Old addresses: Tasks -> Team / Compliance.
  useEffect(() => {
    if (!moved) return;
    const sp = new URLSearchParams(params?.toString() ?? "");
    sp.delete("view");
    const qs = sp.toString();
    router.replace(qs ? `${moved}?${qs}` : moved);
  }, [moved, params, router]);

  const setView = useCallback(
    (v: "mine" | "open") => router.replace(v === "open" ? `${pathname}?view=open` : pathname, { scroll: false }),
    [router, pathname],
  );

  if (moved) return <ListSkeleton label="Opening" />;

  return (
    <div className="flex h-full w-full flex-col space-y-3 overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center gap-3">
        <div className="inline-flex items-center rounded-lg bg-muted p-0.5 text-sm font-medium" role="group" aria-label="Whose tasks">
          {(
            [
              ["mine", CheckSquare, "Mine"],
              ["open", ListTodo, "Everyone"],
            ] as const
          ).map(([value, Icon, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => setView(value)}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1 transition-all",
                view === value ? "bg-background font-semibold text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">{PAGE_HINTS["/tasks"]}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">{view === "open" ? <OpenTasksView /> : <MyTasksView />}</div>
    </div>
  );
}

export default function TasksPage() {
  return (
    <Suspense fallback={<ListSkeleton label="Loading tasks" />}>
      <TasksContent />
    </Suspense>
  );
}
