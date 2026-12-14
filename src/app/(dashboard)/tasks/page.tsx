"use client";

// Tasks: one page for action items (docs/work-assignment.md, "Tasks").
//   ?view=mine (default)  My tasks: overdue, today, next 7 days, later, done today
//   ?view=open            All open: every open task across dates, with filters
//   ?view=team            Team: Today, Workload, Review (Team Leaders and owners)
//   ?view=compliance      Compliance calendar: filings, due dates, clients (Team Leaders and owners)
// The old /action-items and /team-action-items addresses redirect here.

import { Suspense, useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarRange, CheckSquare, ListTodo, Users } from "lucide-react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MyTasksView } from "@/components/tasks/my-tasks-view";
import { OpenTasksView } from "@/components/tasks/open-tasks-view";
import { TeamTasksView } from "@/components/tasks/team-tasks-view";
import { ComplianceView } from "@/components/compliance/compliance-view";
import { ListSkeleton } from "@/components/tasks/list-skeleton";
import { useAuth } from "@/hooks/use-auth";

type View = "mine" | "open" | "team" | "compliance";

function TasksContent() {
  const { isAdmin, isOwner, profileLoading } = useAuth();
  const canTeam = isAdmin || isOwner;
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params?.get("view");
  const view: View = raw === "open" || ((raw === "team" || raw === "compliance") && canTeam) ? raw : "mine";

  const setView = useCallback(
    (v: string) => {
      const sp = new URLSearchParams();
      if (v !== "mine") sp.set("view", v);
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname],
  );

  if (profileLoading) return <ListSkeleton label="Loading tasks" />;

  return (
    <div className="flex h-full w-full flex-col space-y-4 overflow-hidden">
      {/* The page title ("Tasks") is in the top bar; one row of tabs here. */}
      <div className="-mx-1 flex shrink-0 items-center gap-3 overflow-x-auto px-1 pb-0.5">
        <Tabs value={view} onValueChange={setView}>
          <TabsList>
            <TabsTrigger value="mine" className="gap-1.5">
              <CheckSquare className="h-4 w-4" /> My tasks
            </TabsTrigger>
            <TabsTrigger value="open" className="gap-1.5">
              <ListTodo className="h-4 w-4" /> All open
            </TabsTrigger>
            {canTeam && (
              <TabsTrigger value="team" className="gap-1.5">
                <Users className="h-4 w-4" /> Team
              </TabsTrigger>
            )}
            {canTeam && (
              <TabsTrigger value="compliance" className="gap-1.5">
                <CalendarRange className="h-4 w-4" /> Compliance
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        {view === "mine" && <MyTasksView />}
        {view === "open" && <OpenTasksView />}
        {view === "team" && <TeamTasksView />}
        {view === "compliance" && <ComplianceView />}
      </div>
    </div>
  );
}

export default function TasksPage() {
  return (
    <Suspense fallback={<div className="p-6 text-center text-muted-foreground">Loading tasks...</div>}>
      <TasksContent />
    </Suspense>
  );
}
