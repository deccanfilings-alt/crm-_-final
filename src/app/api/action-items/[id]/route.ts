import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { claimClientIfUnhandled } from "@/lib/contacts/handled-by";
import { needsDueReason, parseDueChange, type DueChange } from "@/lib/due-change";
import { logTaskEvents } from "@/lib/tasks/events";
import { parseTimeSpent } from "@/lib/tasks/time-spent";
import { NextResponse } from "next/server";
import { insertNotifications } from "@/lib/notifications/insert";

const ALLOWED_UPDATE_FIELDS = new Set([
  'title',
  'description',
  'status',
  'priority',
  'assignee_id',
  'target_date',
  'due_at',
  'subtasks',
  'contact_id',
  'deal_id',
  'conversation_id',
  'estimated_hours',
  'cancel_reason',
  'requires_review',
  'review_feedback',
  'time_spent_minutes',
  // Compliance board (migration 107)
  'docs_received_on',
  'filed_on',
  'arn',
]);

const ASSIGNEE_ALLOWED_FIELDS = new Set([
  'status',
  'description',
  'subtasks',
  'estimated_hours',
  'review_feedback',
  'time_spent_minutes',
  'docs_received_on',
  'filed_on',
  'arn',
]);

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const FORBIDDEN_FIELDS = new Set([
  'account_id',
  'agent_id',
  'id',
  'created_at',
  'source',
]);

const IGNORED_FIELDS = new Set([
  'agent',
  'assignee',
  'events',
]);

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Everyone in the account may open any of its tasks (read only for people
  // who aren't on it; PATCH still checks who may change what). RLS shows staff
  // only their own, so read with the service client, limited to my account.
  const { data: me } = await supabase.from('profiles').select('account_id').eq('user_id', user.id).maybeSingle();
  if (!me?.account_id) return NextResponse.json({ error: "Account not found" }, { status: 403 });
  const db = supabaseAdmin();

  // 1. Fetch task with joined agent and assignee
  const { data: task, error: taskErr } = await db
    .from('action_items')
    .select(`
      *,
      agent:profiles!action_items_agent_id_fkey(full_name, avatar_url),
      assignee:profiles!action_items_assignee_id_fkey(full_name, avatar_url),
      contact:contacts(id, name, phone),
      job:jobs(id, service_name)
    `)
    .eq('id', id)
    .eq('account_id', me.account_id)
    .maybeSingle();

  if (taskErr) {
    return NextResponse.json({ error: taskErr.message }, { status: 500 });
  }
  if (!task) {
    return NextResponse.json({ error: "Task not found" }, { status: 404 });
  }

  // 2. Fetch history events ordered by created_at ascending
  const { data: events, error: eventsErr } = await db
    .from('action_item_events')
    .select('*')
    .eq('action_item_id', id)
    .order('created_at', { ascending: true });

  if (eventsErr) {
    console.error("Failed to fetch action item events:", eventsErr);
  }

  // 3. Resolve actor names and profile references for reassignment/creation
  const userIds = new Set<string>();
  for (const ev of events || []) {
    if (ev.actor_id) userIds.add(ev.actor_id);
    if (ev.event === 'reassigned') {
      if (ev.from_value) userIds.add(ev.from_value);
      if (ev.to_value) userIds.add(ev.to_value);
    } else if (ev.event === 'created' && ev.to_value) {
      userIds.add(ev.to_value);
    }
  }

  const profileMap: Record<string, { full_name: string | null; avatar_url: string | null }> = {};
  if (userIds.size > 0) {
    const { data: profiles } = await db
      .from('profiles')
      .select('user_id, full_name, avatar_url')
      .eq('account_id', me.account_id)
      .in('user_id', Array.from(userIds));

    if (profiles) {
      for (const p of profiles) {
        profileMap[p.user_id] = { full_name: p.full_name, avatar_url: p.avatar_url };
      }
    }
  }

  const enrichedEvents = (events || []).map((ev: any) => ({
    ...ev,
    actor: ev.actor_id ? (profileMap[ev.actor_id] || { full_name: "Unknown", avatar_url: null }) : null,
    from_profile: ev.from_value && profileMap[ev.from_value] ? profileMap[ev.from_value] : null,
    to_profile: ev.to_value && profileMap[ev.to_value] ? profileMap[ev.to_value] : null,
  }));

  return NextResponse.json({
    ...task,
    events: enrichedEvents,
  });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const rawBody = await req.json();

    // Why the due date moved: not columns, logged as a 'due_reason' event.
    const dueReasonRaw = rawBody?.due_reason;
    const dueNoteRaw = rawBody?.due_note;
    delete rawBody?.due_reason;
    delete rawBody?.due_note;

    // "Audited" tick (Tasks -> Team -> Audit, migration 099): true/false.
    // Team Leaders/owners only; the database fills in who and when.
    const auditedRaw = rawBody?.audited;
    delete rawBody?.audited;
    if (auditedRaw !== undefined && typeof auditedRaw !== 'boolean') {
      return NextResponse.json({ error: "audited must be true or false" }, { status: 400 });
    }

    // Reject attempts to update protected columns
    for (const key of Object.keys(rawBody)) {
      if (FORBIDDEN_FIELDS.has(key)) {
        return NextResponse.json(
          { error: `Cannot modify protected field: ${key}` },
          { status: 400 }
        );
      }
    }

    const updates: Record<string, any> = {};
    for (const [key, value] of Object.entries(rawBody)) {
      if (IGNORED_FIELDS.has(key)) {
        continue;
      }
      if (!ALLOWED_UPDATE_FIELDS.has(key)) {
        return NextResponse.json(
          { error: `Unknown field: ${key}` },
          { status: 400 }
        );
      }
      updates[key] = value;
    }

    if (typeof auditedRaw === 'boolean') {
      updates.audited_at = auditedRaw ? new Date().toISOString() : null;
    }

    // Time spent in minutes (migration 100): whole number 0..6000, or null to clear.
    if ('time_spent_minutes' in updates) {
      const t = parseTimeSpent(updates.time_spent_minutes);
      if (!t.ok) return NextResponse.json({ error: t.error }, { status: 400 });
      updates.time_spent_minutes = t.value;
    }

    // Compliance board (migration 107): dates or null; ARN up to 60 characters.
    for (const k of ['docs_received_on', 'filed_on'] as const) {
      if (k in updates && updates[k] !== null && !(typeof updates[k] === 'string' && DATE_ONLY.test(updates[k]))) {
        return NextResponse.json({ error: `${k} must be a date (YYYY-MM-DD) or empty` }, { status: 400 });
      }
    }
    if ('arn' in updates) {
      const arn = typeof updates.arn === 'string' ? updates.arn.trim() : updates.arn;
      if (arn !== null && (typeof arn !== 'string' || arn.length > 60)) {
        return NextResponse.json({ error: "ARN must be text, up to 60 characters" }, { status: 400 });
      }
      updates.arn = arn || null;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: "No valid fields provided for update" },
        { status: 400 }
      );
    }

    // Load existing task to check permissions and roles
    const { data: existing, error: fetchErr } = await supabase
      .from('action_items')
      .select('id, title, account_id, agent_id, assignee_id, status, target_date, due_at, requires_review, agent:agent_id(full_name)')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return NextResponse.json({ error: "Task not found" }, { status: 404 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id, account_role')
      .eq('user_id', user.id)
      .maybeSingle();

    if (!profile || profile.account_id !== existing.account_id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const isCreator = existing.agent_id === user.id;
    const isAssignee = existing.assignee_id === user.id;
    const isAdmin = profile.account_role === 'owner' || profile.account_role === 'admin';

    if (!isCreator && !isAssignee && !isAdmin) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (typeof auditedRaw === 'boolean' && !isAdmin) {
      return NextResponse.json({ error: "Only Team Leaders and owners can mark tasks as audited" }, { status: 403 });
    }

    // Assignee-only check (neither creator nor admin)
    if (isAssignee && !isCreator && !isAdmin) {
      for (const field of Object.keys(updates)) {
        if (field === 'audited_at') continue; // checked above
        if (!ASSIGNEE_ALLOWED_FIELDS.has(field)) {
          const creatorName = (existing.agent as any)?.full_name || "the creator";
          return NextResponse.json(
            { error: `Only ${creatorName} or an admin can change this.` },
            { status: 403 }
          );
        }
      }
    }

    // Moving or clearing a due date that was set needs a reason.
    let dueChange: DueChange | null = null;
    if (updates.target_date !== undefined && needsDueReason(existing.target_date, updates.target_date)) {
      const parsed = parseDueChange(dueReasonRaw, dueNoteRaw);
      if ('error' in parsed) {
        return NextResponse.json({ error: parsed.error, code: 'due_reason_required' }, { status: 400 });
      }
      dueChange = parsed;
    }

    // Cancelling rules: only creator or admin may cancel; cancel_reason is required
    if (updates.status === 'cancelled') {
      if (!isCreator && !isAdmin) {
        return NextResponse.json(
          { error: "Only the person who created this task or an admin can cancel it" },
          { status: 403 }
        );
      }
      if (!updates.cancel_reason || typeof updates.cancel_reason !== 'string' || !updates.cancel_reason.trim()) {
        return NextResponse.json(
          { error: "Cancellation reason is required" },
          { status: 400 }
        );
      }
      updates.cancelled_at = new Date().toISOString();
    }

    // Task 12: Review before completion workflow
    if (updates.status === 'completed') {
      if (existing.requires_review && !isCreator && !isAdmin) {
        // Assignee completing a task that requires review -> reroute to 'review' status
        updates.status = 'review';
        updates.completed_at = null;

        // Notify creator / admin that review is needed
        try {
          const recipientId = existing.agent_id || existing.account_id;
          if (recipientId && recipientId !== user.id) {
            await insertNotifications(supabaseAdmin(), {
              user_id: recipientId,
              account_id: existing.account_id,
              type: 'task_review_needed',
              title: 'Task submitted for review',
              body: `"${existing.title}" is ready for your review.`,
              link: `/action-items?task=${id}`,
              read: false,
              created_at: new Date().toISOString(),
            });
          }
        } catch (e) {
          console.error('Failed to notify review:', e);
        }
      } else {
        // Approved/completed by admin or creator
        updates.completed_at = new Date().toISOString();
      }
    } else if (updates.status && updates.status !== 'completed') {
      updates.completed_at = null;
    }

    // If task was in review and admin/creator sends it back to in_progress
    if (existing.status === 'review' && updates.status === 'in_progress') {
      const feedback = updates.review_feedback || updates.description || 'Changes requested';
      try {
        await supabase.from('task_comments').insert({
          action_item_id: id,
          author_id: user.id,
          body: `Review Feedback: ${feedback}`,
        });

        if (existing.assignee_id && existing.assignee_id !== user.id) {
          await insertNotifications(supabaseAdmin(), {
            user_id: existing.assignee_id,
            account_id: existing.account_id,
            type: 'task_review_rejected',
            title: 'Task sent back for revision',
            body: `"${existing.title}": ${feedback}`,
            link: `/action-items?task=${id}`,
            read: false,
            created_at: new Date().toISOString(),
          });
        }
      } catch (e) {
        console.error('Failed to send review rejection feedback:', e);
      }
    }
    delete updates.review_feedback;

    // Reassigning: if assignee changes, notify the new assignee
    const isReassigned = updates.assignee_id && updates.assignee_id !== existing.assignee_id;

    let { data, error } = await supabase
      .from('action_items')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    // Before migration 100 is applied: save the rest, skip the time.
    if (error && 'time_spent_minutes' in updates && /time_spent_minutes/.test(error.message ?? '')) {
      delete updates.time_spent_minutes;
      if (Object.keys(updates).length === 0) {
        return NextResponse.json({ error: "Time spent can't be saved yet" }, { status: 409 });
      }
      ({ data, error } = await supabase
        .from('action_items')
        .update(updates)
        .eq('id', id)
        .select()
        .single());
    }

    if (error) throw error;

    if (typeof auditedRaw === 'boolean') {
      await logTaskEvents(supabaseAdmin(), [{
        action_item_id: id,
        account_id: existing.account_id,
        actor_id: user.id,
        event: auditedRaw ? 'audited' : 'audit_cleared',
      }]);
    }

    if (dueChange) {
      await logTaskEvents(supabaseAdmin(), [{
        action_item_id: id,
        account_id: existing.account_id,
        actor_id: user.id,
        event: 'due_reason',
        from_value: dueChange.reason,
        to_value: dueChange.note,
      }]);
    }

    // Handed to someone else for a new client: they now handle the client.
    const taskContactId = (data as { contact_id?: string | null } | null)?.contact_id;
    if (isReassigned && updates.assignee_id !== user.id && taskContactId) {
      await claimClientIfUnhandled(supabaseAdmin(), existing.account_id, taskContactId, updates.assignee_id as string);
    }

    if (isReassigned) {
      try {
        await insertNotifications(supabaseAdmin(), {
          user_id: updates.assignee_id,
          account_id: existing.account_id,
          type: 'task_assigned',
          title: 'New task assigned to you',
          body: updates.title || existing.title || 'A task was reassigned to you',
          link: `/action-items?task=${id}`,
          read: false,
          created_at: new Date().toISOString(),
        });
      } catch (notifErr) {
        console.error("Failed to insert reassign notification:", notifErr);
      }
    }

    return NextResponse.json(data);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Fetch task to verify delete permissions
  const { data: existing, error: fetchErr } = await supabase
    .from('action_items')
    .select('id, account_id, agent_id, assignee_id, compliance_type_id')
    .eq('id', id)
    .maybeSingle();

  if (fetchErr || !existing) {
    return NextResponse.json({ error: "Task not found" }, { status: 404 });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('account_id, account_role')
    .eq('user_id', user.id)
    .maybeSingle();

  if (!profile || profile.account_id !== existing.account_id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const isCreator = existing.agent_id === user.id;
  const isAdmin = profile.account_role === 'owner' || profile.account_role === 'admin';

  if (!isCreator && !isAdmin) {
    return NextResponse.json(
      { error: "Ask the person who created this task, or an admin." },
      { status: 403 }
    );
  }

  // A compliance task is cancelled, not deleted: the nightly run makes a task
  // for every period that has none (catch-up goes a year back), so a deleted
  // one would come back the next night. Cancelled tasks are never made again.
  if (existing.compliance_type_id) {
    const { error: cancelErr } = await supabase
      .from('action_items')
      .update({ status: 'cancelled', cancel_reason: 'Deleted (compliance task: kept as cancelled so it is not made again)' })
      .eq('id', id);
    if (cancelErr) {
      return NextResponse.json({ error: cancelErr.message }, { status: 500 });
    }
    return NextResponse.json({ success: true, cancelled: true });
  }

  const { error } = await supabase
    .from('action_items')
    .delete()
    .eq('id', id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
