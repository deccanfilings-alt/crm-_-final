import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { todayIST } from "@/lib/dates";
import { claimClientIfUnhandled, getHandledBy } from "@/lib/contacts/handled-by";
import { supabaseAdmin } from "@/lib/flows/admin-client";

import { openTaskFilters } from '@/lib/tasks/open-filters';
import { insertNotifications } from '@/lib/notifications/insert';

export async function GET(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const targetDate = searchParams.get('date') || todayIST();

  const { data: profile } = await supabase
    .from('profiles')
    .select('account_id, account_role')
    .eq('user_id', user.id)
    .single();

  if (!profile?.account_id) {
    return NextResponse.json({ error: "Account not found" }, { status: 403 });
  }

  const overdue = searchParams.get('overdue') === 'true';
  const scope = searchParams.get('scope');
  const targetId = searchParams.get('target_id');
  const weekStart = searchParams.get('week_start'); // fetch all plan-linked tasks for a week
  // Tasks -> Everyone ("All open") and Team -> Workload: every open task in
  // the account, for every member (agreed 14 Dec 2026: the office has no
  // fixed team leaders, so everyone may see everyone's work). Read with the
  // service client because RLS only shows staff their own; the account filter
  // below keeps it to this account. Changing a task is still checked on PATCH.
  const open = searchParams.get('open') === 'true';
  // My tasks -> Today, "Done today": tasks I finished on this India day.
  const doneOn = searchParams.get('done_on');
  if (doneOn !== null && !/^\d{4}-\d{2}-\d{2}$/.test(doneOn)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }
  const withClient = open || doneOn !== null;

  let query = (open ? supabaseAdmin() : supabase)
    .from('action_items')
    .select(`
      *,
      agent:profiles!action_items_agent_id_fkey(full_name, avatar_url, team),
      assignee:profiles!action_items_assignee_id_fkey(full_name, avatar_url, team)${withClient ? ', contact:contacts(id, name), job:jobs(id, service_name)' : ''}
    `)
    .eq('account_id', profile.account_id);

  if (open) {
    const f = openTaskFilters(searchParams, user.id, targetDate);
    if ('error' in f) return NextResponse.json({ error: f.error }, { status: 400 });
    query = query.not('status', 'in', '("completed","cancelled")');
    if (f.assignee) query = query.eq('assignee_id', f.assignee);
    if (f.contact) query = query.eq('contact_id', f.contact);
    if (f.status) query = query.eq('status', f.status);
    if (f.before) query = query.lt('target_date', f.before);
    if (f.from) query = query.gte('target_date', f.from);
    if (f.to) query = query.lte('target_date', f.to);
    query = query.order('target_date', { ascending: true }).limit(500);
  } else if (doneOn !== null) {
    const start = new Date(`${doneOn}T00:00:00+05:30`);
    const end = new Date(start.getTime() + 86_400_000);
    query = query
      .eq('assignee_id', user.id)
      .eq('status', 'completed')
      .gte('completed_at', start.toISOString())
      .lt('completed_at', end.toISOString())
      .order('completed_at', { ascending: false })
      .limit(200);
  } else if (overdue && scope === 'team') {
    const isAdmin = profile.account_role === 'owner' || profile.account_role === 'admin';
    if (!isAdmin) {
      return NextResponse.json({ error: "Forbidden: Admins only" }, { status: 403 });
    }
    // All open overdue tasks across all members and days
    query = query
      .lt('target_date', targetDate)
      .not('status', 'in', '("completed","cancelled")');
  } else if (targetId) {
    query = query.eq('target_id', targetId);
  } else if (weekStart) {
    // Fetch tasks linked to any goal within this week (target_id is not null, target_date in the week)
    const startDate = new Date(weekStart);
    const endDate = new Date(startDate);
    endDate.setDate(startDate.getDate() + 6);
    const weekEnd = endDate.toISOString().split('T')[0];
    query = query.not('target_id', 'is', null)
      .gte('target_date', weekStart)
      .lte('target_date', weekEnd);
  } else if (overdue) {
    query = query
      .lt('target_date', targetDate)
      .not('status', 'in', '("completed","cancelled")');
  } else {
    query = query.eq('target_date', targetDate);
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (open || doneOn !== null) return NextResponse.json(data ?? []);

  // Sort order: priority (urgent -> low), then due_at (nulls last), then created_at
  const priorityRank: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
  const sortedData = (data || []).sort((a: any, b: any) => {
    const pDiff = (priorityRank[a.priority] ?? 2) - (priorityRank[b.priority] ?? 2);
    if (pDiff !== 0) return pDiff;
    if (a.due_at && b.due_at) {
      const dDiff = new Date(a.due_at).getTime() - new Date(b.due_at).getTime();
      if (dDiff !== 0) return dDiff;
    } else if (a.due_at) {
      return -1;
    } else if (b.due_at) {
      return 1;
    }
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  });

  return NextResponse.json(sortedData);
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await supabase
    .from('profiles')
    .select('account_id, full_name, account_role')
    .eq('user_id', user.id)
    .single();

  if (!profile?.account_id) {
    return NextResponse.json({ error: "Account not found" }, { status: 403 });
  }

  try {
    const body = await req.json();
    const { title, description, priority, assignee_id, target_date, status, subtasks, deal_id, target_id, estimated_hours, requires_review, job_id } = body;
    let contact_id: string | null = body.contact_id || null;
    if (!title) {
      return NextResponse.json({ error: "Title is required" }, { status: 400 });
    }

    // Added from a job's Tasks section: the job must be in this account; the
    // task takes the job's client unless one was given.
    let jobId: string | null = null;
    if (job_id !== undefined && job_id !== null) {
      if (typeof job_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(job_id)) {
        return NextResponse.json({ error: "Invalid job" }, { status: 400 });
      }
      const { data: job } = await supabase
        .from('jobs')
        .select('id, contact_id')
        .eq('id', job_id)
        .eq('account_id', profile.account_id)
        .maybeSingle();
      if (!job) return NextResponse.json({ error: "Job not found" }, { status: 404 });
      jobId = job.id;
      if (!contact_id) contact_id = job.contact_id ?? null;
    }

    const tDate = target_date || todayIST();
    // Nobody picked: the person who handles the client, else the creator.
    const handler = assignee_id ? null : await getHandledBy(supabase, profile.account_id, contact_id);
    const finalAssigneeId = assignee_id || handler || user.id;

    const { data, error } = await supabase
      .from('action_items')
      .insert({
        account_id: profile.account_id,
        agent_id: user.id,
        assignee_id: finalAssigneeId,
        title,
        description: description || null,
        priority: priority || 'normal',
        target_date: tDate,
        status: status || 'todo',
        subtasks: subtasks || [],
        contact_id: contact_id || null,
        deal_id: deal_id || null,
        target_id: target_id || null,
        estimated_hours: estimated_hours || null,
        ...(jobId ? { job_id: jobId } : {}),
        requires_review: requires_review !== undefined
          ? Boolean(requires_review)
          : (['admin', 'owner'].includes(profile.account_role || '') && finalAssigneeId !== user.id)
      })
      .select()
      .single();

    if (error) throw error;

    // Work handed to someone else for a new client: they now handle the client.
    // (A task you make for yourself, e.g. "call this lead", doesn't claim it.)
    if (assignee_id && assignee_id !== user.id && contact_id) {
      await claimClientIfUnhandled(supabaseAdmin(), profile.account_id, contact_id, assignee_id);
    }

    if (finalAssigneeId !== user.id) {
      try {
        await insertNotifications(supabase, {
          account_id: profile.account_id,
          user_id: finalAssigneeId,
          type: 'task_assigned',
          title: `📋 New Task Assigned: "${title}"`,
          body: priority === 'urgent' || priority === 'high'
            ? `Priority: ${priority.toUpperCase()} • Due: ${tDate}`
            : `Assigned by ${profile.full_name || 'a teammate'} • Due: ${tDate}`,
          link: `/action-items?task=${data.id}`,
          read: false,
          metadata: { task_id: data.id, priority, target_date: tDate }
        });
      } catch (notifErr) {
        console.debug('[action-items] Notification insert ignored:', notifErr);
      }
    }

    return NextResponse.json(data);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
