"use client";

// The Team page (/team): Today and Workload for everyone, Plans and Review for owners and admins. docs/work-assignment.md.
//   Today     who's doing what today (team-day-view), plus what's waiting for a person
//   Workload  open tasks per person, day by day (team-workload-view)
//   Plans     weekly / quarterly plans (owners and admins)
//   Review    the numbers for a date range (accountability, overdue) | Audit (owners and admins)
// ?tab=today|workload|plans|review&sub=audit ; the old ?tab= names still work.

import { useEffect, useState, useMemo, Suspense, useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  format,
  addDays,
  startOfWeek,
  subWeeks,
  startOfMonth,
  endOfMonth,
} from "date-fns";
import {
  CheckCircle2,
  LayoutDashboard,
  CalendarDays,
  CheckSquare,
  AlertTriangle,
  Clock,
  TrendingUp,
  Crown,
  ShieldCheck,
  Target,
} from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ListSkeleton } from "@/components/tasks/list-skeleton";
import { TeamHealthBanner } from "@/components/tasks/team-health-banner";
import { onTimeFigure } from "@/lib/tasks/team-health";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TeamPlanner } from "@/components/tasks/team-planner";
import { KpiProgressCards } from "@/components/tasks/kpi-progress-cards";
import { TaskSheet } from "@/components/tasks/task-sheet";
import { TeamDayView } from "@/components/tasks/team-day-view";
import { MemberTasksSheet } from "@/components/tasks/member-tasks-sheet";
import { TeamAuditView } from "@/components/tasks/team-audit-view";
import { TeamWorkloadView } from "@/components/tasks/team-workload-view";
import { ToAssignSummary } from "@/components/tasks/to-assign-summary";
import type { ActionItem } from "@/components/tasks/types";
import { todayIST } from "@/lib/dates";

const PRIORITY_COLORS: Record<string, string> = {
  low: "bg-muted text-muted-foreground",
  normal: "bg-blue-500/10 text-blue-500 border-blue-500/20",
  high: "bg-amber-500/10 text-amber-500 border-amber-500/20",
  urgent: "bg-destructive/10 text-destructive border-destructive/20",
};

interface PersonStats {
  user_id: string;
  full_name: string;
  team: string | null;
  open_count: number;
  overdue_count: number;
  due_today_count: number;
  completed_count: number;
  completed_on_time: number;
  avg_days_late: number | null;
  oldest_overdue_date: string | null;
}

function TeamActionItemsContent() {
  const { isOwner, isAdmin, user } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const taskParam = searchParams?.get("task");
  // Member drill-down: ?member=<user_id> opens their full action-item history.
  const memberParam = searchParams?.get("member") ?? null;
  const [memberRefresh, setMemberRefresh] = useState(0);
  const [auditRefresh, setAuditRefresh] = useState(0);

  const setMemberInUrl = useCallback(
    (userId: string | null) => {
      const sp = new URLSearchParams(searchParams?.toString() ?? "");
      if (userId) sp.set("member", userId);
      else sp.delete("member");
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams],
  );

  // Tabs from the address: today | workload | plans | review (&sub=audit).
  // Old names still work: daily, dashboard, audit, workload&sub=plans.
  // Everyone sees Today and Workload; Plans and Review (per-person numbers,
  // audit) are for owners and admins (agreed 14 Dec 2026).
  const canManage = isOwner || isAdmin;
  const rawTab = searchParams?.get("tab") ?? "";
  const rawSub = searchParams?.get("sub") ?? "";
  const OLD: Record<string, [string, string]> = { daily: ["today", ""], dashboard: ["review", "numbers"], audit: ["review", "audit"] };
  const [named, sub] = OLD[rawTab] ?? [["today", "workload", "plans", "review"].includes(rawTab) ? rawTab : "today", rawSub];
  let tab = named;
  if (tab === "workload" && sub === "plans") tab = "plans";
  if (!canManage && (tab === "plans" || tab === "review")) tab = "today";
  const reviewSub = sub === "audit" ? "audit" : "numbers";
  const activeTab = tab === "review" ? (reviewSub === "audit" ? "audit" : "dashboard") : tab === "workload" ? "workload" : tab === "plans" ? "plans" : "daily";
  const setTabs = useCallback(
    (t: string, s = "") => {
      const q = new URLSearchParams(searchParams?.toString() ?? "");
      q.set("tab", t);
      if (s) q.set("sub", s);
      else q.delete("sub");
      router.replace(`${pathname}?${q}`, { scroll: false });
    },
    [router, pathname, searchParams],
  );

  // Dashboard range and team filter
  const [rangePreset, setRangePreset] = useState("last_7");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [teamFilter, setTeamFilter] = useState("all");

  // Dashboard data
  const [stats, setStats] = useState<PersonStats[]>([]);
  const [teamOverdueTasks, setTeamOverdueTasks] = useState<ActionItem[]>([]);
  // Whole-team counts (the banner's): open and overdue on the tiles come from
  // here so every screen shows the same numbers.
  const [teamTotals, setTeamTotals] = useState<{ open: number; overdue: number } | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(false);


  // Task editor state
  const [activeTask, setActiveTask] = useState<ActionItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Compute active date range (from / to) in IST format YYYY-MM-DD
  const dateRange = useMemo(() => {
    const today = todayIST();
    const todayDate = new Date(today);

    if (rangePreset === "this_week") {
      const mon = startOfWeek(todayDate, { weekStartsOn: 1 });
      return { from: format(mon, "yyyy-MM-dd"), to: today };
    }
    if (rangePreset === "last_week") {
      const mon = subWeeks(startOfWeek(todayDate, { weekStartsOn: 1 }), 1);
      const sun = addDays(mon, 6);
      return { from: format(mon, "yyyy-MM-dd"), to: format(sun, "yyyy-MM-dd") };
    }
    if (rangePreset === "this_month") {
      const start = startOfMonth(todayDate);
      const end = endOfMonth(todayDate);
      return { from: format(start, "yyyy-MM-dd"), to: format(end, "yyyy-MM-dd") };
    }
    if (rangePreset === "custom" && customFrom && customTo) {
      return { from: customFrom, to: customTo };
    }

    // Default: the last 7 days, today included (so a Monday isn't judged on one morning)
    return { from: format(addDays(todayDate, -6), "yyyy-MM-dd"), to: today };
  }, [rangePreset, customFrom, customTo]);

  // Fetch Dashboard Stats & Overdue Tasks
  const fetchDashboardData = useCallback(async () => {
    setLoadingDashboard(true);
    try {
      const [statsRes, overdueRes, totalsRes] = await Promise.all([
        fetch(`/api/action-items/stats?from=${dateRange.from}&to=${dateRange.to}`),
        fetch(`/api/action-items?overdue=true&scope=team`),
        fetch(`/api/action-items/team-summary`, { cache: "no-store" }),
      ]);
      if (totalsRes.ok) {
        const t = await totalsRes.json();
        setTeamTotals(t?.summary ? { open: Number(t.summary.open ?? 0), overdue: Number(t.summary.overdue ?? 0) } : null);
      }

      if (statsRes.ok) {
        const statsData = await statsRes.json();
        setStats(Array.isArray(statsData) ? statsData : []);
      }
      if (overdueRes.ok) {
        const overdueData = await overdueRes.json();
        // Waiting for review isn't the doer's lateness (src/lib/tasks/team-health.ts).
        setTeamOverdueTasks(Array.isArray(overdueData) ? overdueData.filter((t: ActionItem) => t.status !== "review") : []);
      }
    } catch (err: any) {
      console.error("Failed to load dashboard data:", err);
      toast.error(err.message || "Failed to load dashboard stats");
    } finally {
      setLoadingDashboard(false);
    }
  }, [dateRange]);

  useEffect(() => {
    if (activeTab === "dashboard") {
      fetchDashboardData();
    }
  }, [activeTab, fetchDashboardData]);

  // From the banner: open one task in the panel.
  const openTaskById = useCallback((id: string) => {
    fetch(`/api/action-items/${id}`)
      .then((res) => {
        if (!res.ok) throw new Error("Couldn't open that task");
        return res.json();
      })
      .then((task) => {
        setActiveTask(task);
        setSheetOpen(true);
      })
      .catch((err) => toast.error(err.message));
  }, []);

  // Deep-link handling: ?task=<id>
  useEffect(() => {
    if (!taskParam) return;
    fetch(`/api/action-items/${taskParam}`)
      .then((res) => {
        if (!res.ok) throw new Error("Task not found");
        return res.json();
      })
      .then((task) => {
        setActiveTask(task);
        setSheetOpen(true);
      })
      .catch((err) => {
        console.error("Failed to load deep linked task in team view:", err);
      });
  }, [taskParam]);


  // Distinct teams for team filter dropdown
  const availableTeams = useMemo(() => {
    const set = new Set<string>();
    stats.forEach((s) => {
      if (s.team && s.team.trim()) set.add(s.team.trim());
    });
    return Array.from(set);
  }, [stats]);

  // Filtered stats by selected team
  const filteredStats = useMemo(() => {
    if (teamFilter === "all") return stats;
    return stats.filter(
      (s) => s.team?.toLowerCase() === teamFilter.toLowerCase()
    );
  }, [stats, teamFilter]);

  // Filtered overdue tasks by selected team
  const filteredOverdueTasks = useMemo(() => {
    if (teamFilter === "all") return teamOverdueTasks;
    return teamOverdueTasks.filter(
      (t) => (t.assignee as any)?.team?.toLowerCase() === teamFilter.toLowerCase()
    );
  }, [teamOverdueTasks, teamFilter]);

  // Summary tiles computation
  const summaryMetrics = useMemo(() => {
    let totalOpen = 0;
    let totalOverdue = 0;
    let totalCompleted = 0;
    let totalOnTime = 0;

    for (const row of filteredStats) {
      totalOpen += Number(row.open_count || 0);
      totalOverdue += Number(row.overdue_count || 0);
      totalCompleted += Number(row.completed_count || 0);
      totalOnTime += Number(row.completed_on_time || 0);
    }

    const onTime = onTimeFigure(totalOnTime, totalCompleted);
    // Whole team: use the shared counts (they also include tasks of people who
    // left or with nobody on them, which no person's row has).
    if (teamFilter === "all" && teamTotals) {
      totalOpen = teamTotals.open;
      totalOverdue = teamTotals.overdue;
    }

    return { totalOpen, totalOverdue, totalCompleted, onTime };
  }, [filteredStats, teamFilter, teamTotals]);

  // Per-person table sorted by overdue count desc, then on-time %
  const sortedPersonStats = useMemo(() => {
    return [...filteredStats].sort((a, b) => {
      const oA = Number(a.overdue_count || 0);
      const oB = Number(b.overdue_count || 0);
      if (oB !== oA) return oB - oA;

      const rateA =
        Number(a.completed_count || 0) > 0
          ? Number(a.completed_on_time || 0) / Number(a.completed_count)
          : 1;
      const rateB =
        Number(b.completed_count || 0) > 0
          ? Number(b.completed_on_time || 0) / Number(b.completed_count)
          : 1;
      return rateA - rateB;
    });
  }, [filteredStats]);


  const handleUpdateTask = (updated: ActionItem) => {
    setAuditRefresh((n) => n + 1);
    setTeamOverdueTasks((prev) =>
      updated.status === "completed" || updated.status === "cancelled"
        ? prev.filter((item) => item.id !== updated.id)
        : prev.map((item) => (item.id === updated.id ? updated : item))
    );
    setActiveTask(updated);
    setMemberRefresh((n) => n + 1);
    if (activeTab === "dashboard") {
      fetchDashboardData();
    }
  };

  const handleDeleteTask = (id: string) => {
    setAuditRefresh((n) => n + 1);
    setTeamOverdueTasks((prev) => prev.filter((item) => item.id !== id));
    setActiveTask(null);
    setMemberRefresh((n) => n + 1);
    if (activeTab === "dashboard") {
      fetchDashboardData();
    }
  };

  return (
    <>
      <div className="flex h-full w-full flex-col space-y-6 overflow-hidden">
        <TeamHealthBanner reloadKey={auditRefresh + memberRefresh} onOpenTask={openTaskById} />
        {/* Tabs */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:gap-3">
          <Tabs value={tab} onValueChange={(v) => setTabs(String(v))}>
            <TabsList>
              <TabsTrigger value="today" className="gap-1.5">
                <CheckSquare className="h-4 w-4" /> Today
              </TabsTrigger>
              <TabsTrigger value="workload" className="gap-1.5">
                <CalendarDays className="h-4 w-4" /> Workload
              </TabsTrigger>
              {canManage && (
                <TabsTrigger value="plans" className="gap-1.5">
                  <Target className="h-4 w-4" /> Plans
                </TabsTrigger>
              )}
              {canManage && (
                <TabsTrigger value="review" className="gap-1.5">
                  <LayoutDashboard className="h-4 w-4" /> Review
                </TabsTrigger>
              )}
            </TabsList>
          </Tabs>
          {tab === "review" && (
            <div className="inline-flex items-center rounded-lg bg-muted p-0.5 text-xs font-medium" role="group" aria-label="View">
              {[
                ["numbers", "Numbers"],
                ["audit", "Audit"],
              ].map(([value, label]) => {
                const on = reviewSub === value;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setTabs(tab, value === "numbers" ? "" : value)}
                    className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-all ${on ? "bg-background font-semibold text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    {value === "audit" && <ShieldCheck className="h-3.5 w-3.5" />}
                    {label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* TAB 1: DASHBOARD */}
        {activeTab === "dashboard" && (
          <div className="flex-1 overflow-y-auto space-y-6 pr-1">
            {/* Range and Team Filter Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-muted/40 rounded-xl border">
              <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                <span className="text-xs font-medium text-muted-foreground">Dates</span>
                <Select
                  value={rangePreset}
                  onValueChange={(val) => setRangePreset(val || "last_7")}
                  items={{ last_7: "Last 7 days", this_week: "This week", last_week: "Last week", this_month: "This month", custom: "Custom range" }}
                >
                  <SelectTrigger className="w-[150px] h-8 text-xs bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="last_7">Last 7 days</SelectItem>
                    <SelectItem value="this_week">This week</SelectItem>
                    <SelectItem value="last_week">Last week</SelectItem>
                    <SelectItem value="this_month">This month</SelectItem>
                    <SelectItem value="custom">Custom range</SelectItem>
                  </SelectContent>
                </Select>

                {rangePreset === "custom" && (
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={customFrom}
                      onChange={(e) => setCustomFrom(e.target.value)}
                      className="h-8 px-2 text-xs rounded border bg-background"
                    />
                    <span className="text-xs text-muted-foreground">to</span>
                    <input
                      type="date"
                      value={customTo}
                      onChange={(e) => setCustomTo(e.target.value)}
                      className="h-8 px-2 text-xs rounded border bg-background"
                    />
                  </div>
                )}
                <span className="text-xs text-muted-foreground">
                  ({dateRange.from} to {dateRange.to})
                </span>
              </div>

              <div className="flex items-center gap-3">
                <span className="text-xs font-medium text-muted-foreground">Team</span>
                <Select
                  value={teamFilter}
                  onValueChange={(val) => setTeamFilter(val || "all")}
                  items={{ all: "All teams", ...Object.fromEntries(availableTeams.map((tm) => [tm, tm.charAt(0).toUpperCase() + tm.slice(1)])) }}
                >
                  <SelectTrigger className="w-[150px] h-8 text-xs bg-background">
                    <SelectValue placeholder="All teams" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All teams</SelectItem>
                    {availableTeams.map((tm) => (
                      <SelectItem key={tm} value={tm}>
                        {tm.charAt(0).toUpperCase() + tm.slice(1)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* 4 Summary Tiles */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card size="sm" className="shadow-none">
                <CardHeader className="px-3 pb-1 flex flex-row items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">Open</span>
                  <Clock className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent className="px-3 pt-0">
                  <div className="text-xl font-semibold">{summaryMetrics.totalOpen}</div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">{teamFilter === "all" ? "Not finished yet, whole team" : "Not finished yet, this team"}</p>
                </CardContent>
              </Card>

              <Card size="sm" className={`shadow-none ${summaryMetrics.totalOverdue > 0 ? "ring-destructive/40 bg-destructive/5" : ""}`}>
                <CardHeader className="px-3 pb-1 flex flex-row items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">Overdue</span>
                  <AlertTriangle className={`h-4 w-4 ${summaryMetrics.totalOverdue > 0 ? "text-destructive" : "text-muted-foreground"}`} />
                </CardHeader>
                <CardContent className="px-3 pt-0">
                  <div className={`text-xl font-semibold ${summaryMetrics.totalOverdue > 0 ? "text-destructive" : ""}`}>
                    {summaryMetrics.totalOverdue}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">Date passed (waiting for review not counted)</p>
                </CardContent>
              </Card>

              <Card size="sm" className="shadow-none">
                <CardHeader className="px-3 pb-1 flex flex-row items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">Finished</span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                </CardHeader>
                <CardContent className="px-3 pt-0">
                  <div className="text-xl font-semibold text-emerald-600 dark:text-emerald-400">
                    {summaryMetrics.totalCompleted}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">In these dates</p>
                </CardContent>
              </Card>

              <Card size="sm" className="shadow-none">
                <CardHeader className="px-3 pb-1 flex flex-row items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">On time</span>
                  <TrendingUp className="h-4 w-4 text-primary" />
                </CardHeader>
                <CardContent className="px-3 pt-0">
                  <div className="text-xl font-semibold">{summaryMetrics.onTime.pct === null ? "—" : `${summaryMetrics.onTime.pct}%`}</div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">{summaryMetrics.onTime.text}</p>
                  <p className="text-[10px] text-muted-foreground/80 mt-1">Done on or before its date. Tasks created with a date already passed are left out.</p>
                </CardContent>
              </Card>
            </div>

            {/* Team Measurable KPI Targets Progress (Task 9) */}
            <div className="bg-card/40 rounded-2xl border border-border/60 p-4">
              <KpiProgressCards isTeamView={true} />
            </div>

            {/* Per-Person Accountability Table */}
            <Card className="border bg-card">
              <CardHeader className="p-4 border-b flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold">By person</CardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">Sorted by overdue count and on-time performance · click a member to see all their action items</p>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {loadingDashboard ? (
                  <ListSkeleton rows={4} label="Loading team stats" />
                ) : sortedPersonStats.length === 0 ? (
                  <div className="py-12 text-center text-xs text-muted-foreground">No member records found</div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow className="text-xs">
                        <TableHead>Person</TableHead>
                        <TableHead>Team</TableHead>
                        <TableHead className="text-center">Open</TableHead>
                        <TableHead className="text-center">Overdue</TableHead>
                        <TableHead className="text-center">Due today</TableHead>
                        <TableHead className="text-center">Finished</TableHead>
                        <TableHead className="text-center">On time</TableHead>
                        <TableHead className="text-right">Avg days late</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {sortedPersonStats.map((person) => {
                        const hasNoTasksToday =
                          Number(person.due_today_count || 0) === 0 &&
                          Number(person.open_count || 0) === 0;

                        const compCount = Number(person.completed_count || 0);
                        const onTimeCount = Number(person.completed_on_time || 0);
                        const onTimePercent = onTimeFigure(onTimeCount, compCount).pct;

                        const overdue = Number(person.overdue_count || 0);

                        return (
                          <TableRow
                            key={person.user_id}
                            className="text-xs hover:bg-muted/40 cursor-pointer"
                            onClick={() => setMemberInUrl(person.user_id)}
                          >
                            <TableCell className="font-medium">
                              <div className="flex items-center gap-2">
                                <Avatar className="h-6 w-6">
                                  <AvatarFallback className="text-[10px]">
                                    {(person.full_name || "U").substring(0, 2).toUpperCase()}
                                  </AvatarFallback>
                                </Avatar>
                                <button
                                  type="button"
                                  className="hover:underline text-left"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMemberInUrl(person.user_id);
                                  }}
                                  aria-label={`View all action items for ${person.full_name}`}
                                >
                                  {person.full_name}
                                </button>
                                {hasNoTasksToday && (
                                  <Badge variant="outline" className="text-[9px] h-4 px-1 text-muted-foreground border-dashed">
                                    No tasks today
                                  </Badge>
                                )}
                              </div>
                            </TableCell>

                            <TableCell>
                              {person.team ? (
                                <Badge variant="secondary" className="capitalize text-[10px]">
                                  {person.team}
                                </Badge>
                              ) : (
                                <span className="text-muted-foreground text-[11px] italic">—</span>
                              )}
                            </TableCell>

                            <TableCell className="text-center font-medium">
                              {person.open_count}
                            </TableCell>

                            <TableCell className="text-center">
                              {overdue > 0 ? (
                                <span className="font-semibold text-destructive">
                                  {overdue}
                                  {person.oldest_overdue_date && (
                                    <span className="text-[10px] text-muted-foreground font-normal ml-1">
                                      (since {format(new Date(person.oldest_overdue_date), "MMM d")})
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">0</span>
                              )}
                            </TableCell>

                            <TableCell className="text-center font-medium">
                              {person.due_today_count}
                            </TableCell>

                            <TableCell className="text-center font-medium">
                              {person.completed_count}
                            </TableCell>

                            <TableCell className="text-center">
                              {onTimePercent !== null ? (
                                <Badge
                                  variant="outline"
                                  className={
                                    onTimePercent >= 80
                                      ? "text-emerald-600 border-emerald-500/30 font-semibold"
                                      : onTimePercent >= 50
                                      ? "text-amber-500 border-amber-500/30"
                                      : "text-destructive border-destructive/30"
                                  }
                                >
                                  {onTimePercent}%
                                </Badge>
                              ) : compCount > 0 ? (
                                <span className="text-muted-foreground text-[11px]" title="Under 5 finished: too few to tell">
                                  {onTimeCount} of {compCount}
                                </span>
                              ) : (
                                <span className="text-muted-foreground text-[11px]">—</span>
                              )}
                            </TableCell>

                            <TableCell className="text-right text-muted-foreground">
                              {person.avg_days_late !== null && Number(person.avg_days_late) > 0
                                ? `${Number(person.avg_days_late).toFixed(1)} d`
                                : "0 d"}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>

            {/* Overdue Tasks List Across Days */}
            <Card className="border bg-card">
              <CardHeader className="p-4 border-b flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base font-semibold flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-destructive" />
                    Overdue, all days
                    <Badge variant="destructive" className="ml-1 text-xs">
                      {filteredOverdueTasks.length}
                    </Badge>
                  </CardTitle>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Click any task to reassign, move deadline, or cancel with a reason.
                  </p>
                </div>
              </CardHeader>
              <CardContent className="p-4">
                {filteredOverdueTasks.length === 0 ? (
                  <div className="py-8 text-center text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                    ✓ All clear! No open overdue tasks in the account.
                  </div>
                ) : (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {filteredOverdueTasks.map((task) => {
                      const today = todayIST();
                      const daysOverdue = Math.max(
                        1,
                        Math.round(
                          (new Date(today).getTime() - new Date(task.target_date).getTime()) /
                            (1000 * 60 * 60 * 24)
                        )
                      );
                      const priorityColor = PRIORITY_COLORS[task.priority] || PRIORITY_COLORS.normal;

                      return (
                        <div
                          key={task.id}
                          onClick={() => {
                            setActiveTask(task);
                            setSheetOpen(true);
                          }}
                          className="p-3 rounded-lg border border-border bg-background hover:border-destructive/50 transition-all cursor-pointer space-y-2 shadow-xs group"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-semibold line-clamp-1 group-hover:text-primary transition-colors">
                              {task.title}
                            </span>
                            <Badge variant="outline" className={`text-[9px] h-4 px-1 capitalize shrink-0 ${priorityColor}`}>
                              {task.priority}
                            </Badge>
                          </div>

                          <div className="flex items-center justify-between text-[11px] pt-1 border-t border-border/40">
                            <span className="font-medium text-foreground truncate">
                              {(task.assignee as any)?.full_name || "Unassigned"}
                            </span>
                            <span className="text-destructive font-semibold shrink-0">
                              {daysOverdue} day{daysOverdue > 1 ? "s" : ""} overdue
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {/* TAB 2: PLANS */}
        {activeTab === "audit" && (
          <div className="min-h-0 flex-1">
            <TeamAuditView
              reloadKey={auditRefresh}
              onOpenTask={(task) => {
                setActiveTask(task);
                setSheetOpen(true);
              }}
            />
          </div>
        )}

        {activeTab === "plans" && <TeamPlanner />}

        {activeTab === "workload" && (
          <div className="min-h-0 flex-1">
            <TeamWorkloadView
              reloadKey={auditRefresh}
              onOpenTask={(t) => {
                setActiveTask(t);
                setSheetOpen(true);
              }}
            />
          </div>
        )}

        {/* TAB 3: DAILY TASKS */}
        {activeTab === "daily" && <ToAssignSummary reloadKey={auditRefresh} />}
        {activeTab === "daily" && (
          <TeamDayView
            reloadKey={auditRefresh}
            onOpenTask={(t) => {
              setActiveTask(t);
              setSheetOpen(true);
            }}
          />
        )}

        <MemberTasksSheet
          userId={memberParam}
          fallbackName={stats.find((s) => s.user_id === memberParam)?.full_name}
          open={Boolean(memberParam)}
          onOpenChange={(o) => {
            if (!o) setMemberInUrl(null);
          }}
          onOpenTask={(task) => {
            setActiveTask(task);
            setSheetOpen(true);
          }}
          refreshKey={memberRefresh}
        />

        <TaskSheet
          task={activeTask}
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          onUpdate={handleUpdateTask}
          onDelete={handleDeleteTask}
        />
      </div>
    </>
  );
}

/** The Team page (/team): Today and Workload for everyone; Plans and Review for owners and admins. */
export function TeamTasksView() {
  return (
    <Suspense fallback={<ListSkeleton label="Loading team tasks" />}>
      <TeamActionItemsContent />
    </Suspense>
  );
}
