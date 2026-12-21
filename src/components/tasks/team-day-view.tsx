'use client';

// Tasks -> Team -> "Team today" (replaces the old Daily Tasks cards).
// One screen for a leader: totals, what needs attention (late, waiting for
// review, urgent not started), and each person's day, including tasks left
// from earlier days, so nothing is missed without going back day by day.
// Data: GET /api/action-items/team-day. Logic: src/lib/tasks/team-day.ts.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Search,
  UserRoundCog,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { MoveDialog } from '@/components/tasks/my-day-view';
import { patchTask, priorityMeta } from '@/components/tasks/task-quick';
import type { ActionItem } from '@/components/tasks/types';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import { formatDateOnlyIST, todayIST } from '@/lib/dates';
import {
  buildTeamDay,
  rowLabel,
  type PersonDay,
  type TaskKind,
  type TeamDayMember,
  type TeamDayTask,
} from '@/lib/tasks/team-day';

type Task = TeamDayTask & ActionItem;

const SELECT_CLASS =
  'h-9 rounded-md border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary';
const STATUS_LABEL: Record<string, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  review: 'Waiting for review',
  completed: 'Done',
};

function shiftDay(day: string, by: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
}

function initials(name: string | null | undefined): string {
  return (name || '?')
    .split(' ')
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

// ── One task row ────────────────────────────────────────────────────────────
function Row({
  task,
  kind,
  day,
  members,
  showPerson,
  onOpen,
  onMove,
  onReassign,
  canChange = true,
}: {
  task: Task;
  kind: TaskKind;
  day: string;
  members: TeamDayMember[];
  showPerson?: string | null;
  /** False: someone else's task for a non-admin, so only Open is offered. */
  canChange?: boolean;
  onOpen: () => void;
  onMove: () => void;
  onReassign: (userId: string) => void;
}) {
  const pr = priorityMeta(task.priority);
  const where = [task.contact?.name, task.job?.service_name]
    .filter(Boolean)
    .join(' · ');
  const done = kind === 'done';
  return (
    <div
      className={cn(
        'group flex items-center gap-3 rounded-lg border px-3 py-2 text-sm',
        done
          ? 'bg-muted/40 border-transparent'
          : 'bg-background hover:border-primary/40'
      )}
    >
      {done ? (
        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
      ) : (
        <Circle className="text-muted-foreground h-4 w-4 shrink-0" />
      )}
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 flex-1 cursor-pointer text-left"
      >
        <div
          className={cn(
            'truncate',
            done ? 'text-muted-foreground line-through' : 'font-medium'
          )}
        >
          {task.title}
        </div>
        <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          {showPerson && (
            <span className="text-foreground/80 font-medium">{showPerson}</span>
          )}
          {where && <span className="truncate">{where}</span>}
          {kind === 'overdue' ? (
            <span className="text-destructive font-medium">
              {rowLabel(task, day, kind)} · was due{' '}
              {formatDateOnlyIST(task.target_date)}
            </span>
          ) : null}
          {!done && task.status !== 'todo' && (
            <span>{STATUS_LABEL[task.status] ?? task.status}</span>
          )}
        </div>
      </button>
      {!done && (task.priority === 'urgent' || task.priority === 'high') && (
        <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-[11px] font-medium">
          <span className={cn('h-2 w-2 rounded-full', pr.dot)} />
          {pr.label}
        </span>
      )}
      {!done && (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 shrink-0 p-0"
                aria-label={`Actions for ${task.title}`}
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="w-52 text-xs">
            <DropdownMenuItem onClick={onOpen}>Open</DropdownMenuItem>
            {canChange && (
            <DropdownMenuItem onClick={onMove}>
              <CalendarClock className="mr-2 h-3.5 w-3.5" /> Move date…
            </DropdownMenuItem>
            )}
            {canChange && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <UserRoundCog className="mr-2 h-3.5 w-3.5" /> Reassign
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-72 w-48 overflow-y-auto text-xs">
                {/* A label must sit inside a group, or Base UI throws error #31
                    and the whole page fails (21 Dec 2026). */}
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Give to</DropdownMenuLabel>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                {members
                  .filter((m) => m.user_id !== task.assignee_id)
                  .map((m) => (
                    <DropdownMenuItem
                      key={m.user_id}
                      onClick={() => onReassign(m.user_id)}
                    >
                      {m.full_name || 'Unnamed'}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

// ── One person ──────────────────────────────────────────────────────────────
function Person({
  p,
  open,
  onToggle,
  children,
}: {
  p: PersonDay<Task>;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const total = p.overdue.length + p.due.length + p.done.length;
  const pct = p.progress === null ? null : Math.round(p.progress * 100);
  return (
    <div className="bg-card rounded-xl border">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left"
      >
        {open ? (
          <ChevronDown className="text-muted-foreground h-4 w-4" />
        ) : (
          <ChevronRight className="text-muted-foreground h-4 w-4" />
        )}
        <span className="bg-primary/15 text-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
          {initials(p.member.full_name)}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">
          {p.member.full_name || 'Former member'}
        </span>
        {total === 0 ? (
          <span className="text-muted-foreground shrink-0 text-xs whitespace-nowrap">Nothing planned</span>
        ) : (
          <span className="flex items-center gap-3 text-xs">
            {p.overdue.length > 0 && (
              <span className="text-destructive font-semibold">
                {p.overdue.length} late
              </span>
            )}
            <span className="text-muted-foreground">{p.due.length} to do</span>
            <span className="text-emerald-500">{p.done.length} done</span>
            {pct !== null && (
              <span
                className="hidden w-24 items-center gap-2 sm:flex"
                title={`${pct}% of this day's work done`}
              >
                <span className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full">
                  <span
                    className="block h-full rounded-full bg-emerald-500"
                    style={{ width: `${pct}%` }}
                  />
                </span>
                <span className="text-muted-foreground w-8 text-right">
                  {pct}%
                </span>
              </span>
            )}
          </span>
        )}
      </button>
      {open && total > 0 && (
        <div className="space-y-4 border-t px-4 py-3">{children}</div>
      )}
    </div>
  );
}

function Group({
  title,
  tone,
  tasks,
  render,
}: {
  title: string;
  tone?: 'danger';
  tasks: Task[];
  render: (t: Task) => React.ReactNode;
}) {
  if (tasks.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <h4
        className={cn(
          'text-[11px] font-semibold tracking-wider uppercase',
          tone === 'danger' ? 'text-destructive' : 'text-muted-foreground'
        )}
      >
        {title} ({tasks.length})
      </h4>
      {tasks.map(render)}
    </div>
  );
}

// ── The view ────────────────────────────────────────────────────────────────
export function TeamDayView({
  reloadKey,
  onOpenTask,
}: {
  reloadKey?: number;
  onOpenTask: (t: ActionItem) => void;
}) {
  // Everyone sees the team's day; owners/admins (or the task's own people) change it.
  const { user, isOwner, isAdmin } = useAuth();
  const uid = user?.id ?? '';
  const canManage = isOwner || isAdmin;
  const [today] = useState(todayIST);
  const [day, setDay] = useState(todayIST);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [members, setMembers] = useState<TeamDayMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [person, setPerson] = useState('');
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [openPeople, setOpenPeople] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState<Task | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/action-items/team-day?date=${day}`, {
        cache: 'no-store',
      });
      const d = await res.json();
      if (!res.ok)
        throw new Error(d.error || "Could not load the team's tasks");
      setTasks(d.tasks ?? []);
      setMembers(d.members ?? []);
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not load the team's tasks"
      );
    } finally {
      setLoading(false);
    }
  }, [day]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const view = useMemo(
    () =>
      buildTeamDay(tasks, members, day, today, {
        query,
        person,
        status,
        priority,
      }),
    [tasks, members, day, today, query, person, status, priority]
  );
  const nameOf = useMemo(
    () => new Map(members.map((m) => [m.user_id, m.full_name])),
    [members]
  );
  const filtering = !!(query || person || status || priority);

  const reassign = async (task: Task, userId: string) => {
    try {
      await patchTask(task.id, { assignee_id: userId });
      toast.success(`Given to ${nameOf.get(userId) || 'teammate'}`);
      void load();
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Couldn't reassign the task"
      );
    }
  };

  const row = (kind: TaskKind, showPerson = false) =>
    function renderRow(t: Task) {
      return (
        <Row
          key={t.id}
          task={t}
          kind={kind}
          day={day}
          members={members}
          showPerson={
            showPerson
              ? nameOf.get(t.assignee_id ?? '') || 'Former member'
              : null
          }
          onOpen={() => onOpenTask(t)}
          onMove={() => setMoving(t)}
          onReassign={(u) => void reassign(t, u)}
          canChange={canManage || t.assignee_id === uid || t.agent_id === uid}
        />
      );
    };
  const togglePerson = (id: string) =>
    setOpenPeople((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const isToday = day === today;
  const kindOfAttention = (t: Task): TaskKind =>
    t.target_date < day && t.status !== 'review' ? 'overdue' : 'due';

  const stat = (label: string, n: number, tone?: string) => (
    <div className="bg-card rounded-xl border px-4 py-3">
      <div className={cn('text-2xl font-semibold tabular-nums', tone)}>{n}</div>
      <div className="text-muted-foreground text-xs">{label}</div>
    </div>
  );

  return (
    <div className="flex h-full w-full flex-col gap-4 overflow-hidden">
      {/* Day and filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div className="bg-muted/50 flex items-center gap-1 rounded-lg p-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setDay((d) => shiftDay(d, -1))}
            aria-label="Previous day"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="w-28 text-center text-sm font-medium">
            {isToday ? 'Today' : formatDateOnlyIST(day)}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => setDay((d) => shiftDay(d, 1))}
            aria-label="Next day"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        {!isToday && (
          <Button
            variant="link"
            size="sm"
            className="h-8 px-1"
            onClick={() => setDay(today)}
          >
            Back to today
          </Button>
        )}
        <div className="relative">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search task or client…"
            className="bg-muted h-9 w-56 pl-8"
            aria-label="Search"
          />
        </div>
        <select
          value={person}
          onChange={(e) => setPerson(e.target.value)}
          className={SELECT_CLASS}
          aria-label="Person"
        >
          <option value="">Everyone</option>
          {members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.full_name || 'Unnamed'}
            </option>
          ))}
        </select>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className={SELECT_CLASS}
          aria-label="Status"
        >
          <option value="">Any status</option>
          <option value="todo">To do</option>
          <option value="in_progress">In progress</option>
          <option value="review">Waiting for review</option>
          <option value="completed">Done</option>
        </select>
        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value)}
          className={SELECT_CLASS}
          aria-label="Priority"
        >
          <option value="">Any priority</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="normal">Normal</option>
          <option value="low">Low</option>
        </select>
        <Button
          variant="outline"
          size="icon"
          className="h-9 w-9"
          onClick={() => void load()}
          disabled={loading}
          title="Refresh"
          aria-label="Refresh"
        >
          <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
        </Button>
        {filtering && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuery('');
              setPerson('');
              setStatus('');
              setPriority('');
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      {loading && tasks.length === 0 ? (
        <div className="text-muted-foreground flex flex-1 items-center justify-center text-sm">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading the
          team&apos;s day…
        </div>
      ) : (
        <div className="min-h-0 min-w-0 flex-1 space-y-5 overflow-x-hidden overflow-y-auto pr-1">
          {/* Totals */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {stat(
              'Late (from earlier days)',
              view.totals.overdue,
              view.totals.overdue ? 'text-destructive' : undefined
            )}
            {stat(
              isToday ? 'Still to do today' : 'Still to do that day',
              view.totals.due
            )}
            {stat(
              isToday ? 'Done today' : 'Done that day',
              view.totals.done,
              'text-emerald-500'
            )}
            {stat(
              'Waiting for your review',
              view.totals.review,
              view.totals.review ? 'text-amber-500' : undefined
            )}
          </div>
          {(view.nothingPlanned.length > 0 || view.noneDone.length > 0) && (
            <div className="min-w-0 space-y-1 text-sm break-words">
              {view.nothingPlanned.length > 0 && (
                <p className="text-muted-foreground">
                  <span className="text-foreground font-medium">
                    Nothing planned:
                  </span>{' '}
                  {view.nothingPlanned
                    .map((m) => m.full_name || 'Unnamed')
                    .join(', ')}
                </p>
              )}
              {view.noneDone.length > 0 && (
                <p className="text-amber-600 dark:text-amber-400">
                  <span className="font-medium">No task done yet today:</span>{' '}
                  {view.noneDone
                    .map((m) => m.full_name || 'Unnamed')
                    .join(', ')}
                </p>
              )}
            </div>
          )}

          {/* Needs attention */}
          {view.attention.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-destructive flex items-center gap-1.5 text-xs font-semibold tracking-wider uppercase">
                <AlertTriangle className="h-3.5 w-3.5" /> Needs attention (
                {view.attention.length})
              </h3>
              <p className="text-muted-foreground text-xs">
                Late from earlier days, waiting for your review, or urgent and
                not started.
              </p>
              <div className="space-y-1.5">
                {view.attention.map((t) => row(kindOfAttention(t), true)(t))}
              </div>
            </section>
          )}

          {/* By person */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                By person
              </h3>
              {view.people.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() =>
                    setOpenPeople((prev) =>
                      prev.size
                        ? new Set()
                        : new Set(view.people.map((p) => p.member.user_id))
                    )
                  }
                >
                  {openPeople.size ? 'Close all' : 'Open all'}
                </Button>
              )}
            </div>
            {view.people.length === 0 ? (
              <div className="text-muted-foreground rounded-xl border border-dashed py-10 text-center text-sm">
                {filtering
                  ? 'Nothing matches these filters.'
                  : 'No tasks for this day.'}
              </div>
            ) : (
              view.people.map((p) => (
                <Person
                  key={p.member.user_id}
                  p={p}
                  open={openPeople.has(p.member.user_id) || !!person}
                  onToggle={() => togglePerson(p.member.user_id)}
                >
                  <Group
                    title="Late from earlier days"
                    tone="danger"
                    tasks={p.overdue}
                    render={row('overdue')}
                  />
                  <Group
                    title={isToday ? 'Due today' : 'Due that day'}
                    tasks={p.due}
                    render={row('due')}
                  />
                  <Group title="Done" tasks={p.done} render={row('done')} />
                </Person>
              ))
            )}
          </section>
        </div>
      )}

      <MoveDialog
        task={moving}
        today={today}
        onClose={() => setMoving(null)}
        onMoved={() => {
          setMoving(null);
          void load();
        }}
      />
    </div>
  );
}
