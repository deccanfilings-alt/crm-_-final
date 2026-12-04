import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { todayIST } from '@/lib/dates';
import { findExistingContact, canonicalPhone } from '@/lib/contacts/dedupe';
import { isValidBearer } from '@/lib/auth/bearer';
import { normalizeOrderRef, taskMatchesOrderRefs } from '@/lib/orders/order-task-match';
import { processBridgeEvent } from '@/lib/bridge/process';
import { loadBridgeContext } from '@/lib/bridge/account';
import { logTaskEvents } from '@/lib/tasks/events';

const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'review'];
// Open order tasks are few; this cap only guards against a runaway table.
const OPEN_ORDER_TASK_SCAN_LIMIT = 1000;

// Contract v1 limit (docs/bridge-events.md §1).
const MAX_BODY_BYTES = 256 * 1024;

export async function POST(req: Request) {
  try {
    const authHeader = req.headers.get('authorization');
    const secret = process.env.WEBHOOK_SECRET;

    if (!secret) {
      return NextResponse.json(
        { ok: false, code: 'not_ready', error: 'Webhook secret not configured on CRM server', retryable: true },
        { status: 503 }
      );
    }

    if (!isValidBearer(authHeader, secret)) {
      return NextResponse.json(
        { ok: false, code: 'unauthorized', error: 'Unauthorized', retryable: false },
        { status: 401 }
      );
    }

    const raw = await req.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json(
        { ok: false, code: 'payload_too_large', error: 'Body is over 256 KB', retryable: false },
        { status: 413 }
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = undefined;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json(
        { ok: false, code: 'invalid_payload', error: 'Body must be a JSON object', retryable: false },
        { status: 400 }
      );
    }
    // Same type req.json() gave the legacy code below: the old payload
    // format is untyped (contract-v1 bodies are validated separately).
    const body = parsed as Awaited<ReturnType<Request['json']>>;

    // Bridge contract v1 (docs/bridge-events.md): any body that declares
    // a schema_version. Bodies without one keep the legacy behaviour below.
    if ('schema_version' in body) {
      const res = await processBridgeEvent(supabaseAdmin(), body);
      return NextResponse.json(res.body, { status: res.status });
    }
    const {
      event,
      action,
      order_id,
      order_number,
      status,
      reason,
      service_name,
      customer_phone,
      customer_email,
      assignee_id: providedAssigneeId,
      account_id: providedAccountId,
      documents,
    } = body;

    if (!order_id && !order_number) {
      return NextResponse.json(
        { error: 'order_id or order_number is required' },
        { status: 400 }
      );
    }

    // Validate the references before they're used anywhere.
    const orderIdRef = order_id ? normalizeOrderRef(order_id) : null;
    const orderNumberRef = order_number ? normalizeOrderRef(order_number) : null;
    if ((order_id && !orderIdRef) || (order_number && !orderNumberRef)) {
      return NextResponse.json(
        { error: 'order_id / order_number must be short alphanumeric references' },
        { status: 400 }
      );
    }
    const orderRefs = [...new Set([orderIdRef, orderNumberRef].filter((r): r is string => !!r))];

    const admin = supabaseAdmin();

    // Website orders belong to one CRM account: BRIDGE_ACCOUNT_ID. A
    // different account_id in the body is refused rather than trusted.
    const bridge = await loadBridgeContext(admin);
    if (!bridge.ok) {
      return NextResponse.json(
        { ok: false, code: 'not_ready', error: bridge.error, retryable: true },
        { status: 503 }
      );
    }
    const bridgeAccountId = bridge.ctx.accountId;
    if (providedAccountId && providedAccountId !== bridgeAccountId) {
      return NextResponse.json({ error: 'account_id does not match this CRM' }, { status: 400 });
    }

    // ----------------------------------------------------
    // CASE A: Client uploaded documents -> Auto-complete task
    // ----------------------------------------------------
    const isDocUpload =
      event === 'documents_uploaded' ||
      action === 'documents_uploaded' ||
      status === 'documents_uploaded';

    if (isDocUpload) {
      // Find open action items associated with this order: load open
      // order tasks with a fixed query, then match the reference exactly.
      const { data: openOrderTasks, error: fetchErr } = await admin
        .from('action_items')
        .select('id, account_id, title, description')
        .eq('account_id', bridgeAccountId)
        .eq('source', 'order')
        .in('status', OPEN_TASK_STATUSES)
        .limit(OPEN_ORDER_TASK_SCAN_LIMIT);

      if (fetchErr) throw fetchErr;

      const openTasks = (openOrderTasks || []).filter((t) =>
        taskMatchesOrderRefs(t, orderRefs)
      );
      const completedIds: string[] = [];
      const now = new Date().toISOString();

      for (const t of openTasks) {
        await admin
          .from('action_items')
          .update({
            status: 'completed',
            completed_at: now,
            updated_at: now,
          })
          .eq('id', t.id);

        await logTaskEvents(admin, [
          {
            action_item_id: t.id,
            account_id: t.account_id,
            actor_id: null,
            event: 'completed_by_document_upload',
            to_value: `Order ${order_number ?? order_id}`,
          },
        ]);

        completedIds.push(t.id);
      }

      return NextResponse.json({
        success: true,
        action: 'tasks_completed',
        completed_count: completedIds.length,
        task_ids: completedIds,
      });
    }

    // ----------------------------------------------------
    // CASE B: Order moved to "Action Required" -> Create task
    // ----------------------------------------------------
    const isActionRequired =
      status === 'Action Required' ||
      event === 'action_required' ||
      action === 'action_required';

    if (isActionRequired) {
      // 1. Account: always BRIDGE_ACCOUNT_ID (checked above).
      const accountId = bridgeAccountId;

      // 2. Resolve Contact ID
      let contactId: string | null = null;
      let contactOwnerId: string | null = null;
      if (customer_phone) {
        const phone = canonicalPhone(customer_phone);
        const match = await findExistingContact(admin, accountId, phone);
        if (match) {
          contactId = match.id;
          const assignedUser = (match as Record<string, any>).assigned_to_user_id;
          contactOwnerId = typeof assignedUser === 'string' ? assignedUser : null;
        }
      }

      // 3. Resolve Assignee ID
      let assigneeId = providedAssigneeId || contactOwnerId;
      if (!assigneeId) {
        const { data: ownerProfile } = await admin
          .from('profiles')
          .select('user_id')
          .eq('account_id', accountId)
          .order('created_at', { ascending: true })
          .limit(1)
          .single();
        assigneeId = ownerProfile?.user_id;
      }

      if (!assigneeId) {
        return NextResponse.json(
          { error: 'No user found in account to assign task to' },
          { status: 400 }
        );
      }

      // 4. Idempotency Check: check if open task already exists for this order
      const { data: openOrderTasks, error: existingErr } = await admin
        .from('action_items')
        .select('id, title, description')
        .eq('account_id', accountId)
        .eq('source', 'order')
        .in('status', OPEN_TASK_STATUSES)
        .limit(OPEN_ORDER_TASK_SCAN_LIMIT);

      if (existingErr) throw existingErr;

      const existing = (openOrderTasks || []).filter((t) =>
        taskMatchesOrderRefs(t, orderRefs)
      );

      if (existing.length > 0) {
        return NextResponse.json({
          success: true,
          message: 'Active task for order already exists',
          task_id: existing[0].id,
        });
      }

      // 5. Create action item
      const taskTitle = `Action Required: Order #${order_number || order_id}${
        service_name ? ` - ${service_name}` : ''
      }`;
      const taskDesc = `Website order #${order_number || order_id} moved to Action Required.${
        reason ? `\nDetails: ${reason}` : ''
      }\nOrder ID: ${order_id || order_number}`;

      const { data: task, error: createError } = await admin
        .from('action_items')
        .insert({
          account_id: accountId,
          agent_id: assigneeId,
          assignee_id: assigneeId,
          contact_id: contactId,
          title: taskTitle,
          description: taskDesc,
          priority: 'high',
          status: 'todo',
          target_date: todayIST(),
          source: 'order',
          requires_review: false,
        })
        .select()
        .single();

      if (createError) throw createError;

      // 6. Record History
      await logTaskEvents(admin, [
        {
          action_item_id: task.id,
          account_id: accountId,
          actor_id: null,
          event: 'created_from_order',
          to_value: [`Order ${order_number ?? order_id}`, service_name, reason].filter(Boolean).join(' · '),
        },
      ]);

      return NextResponse.json({
        success: true,
        action: 'task_created',
        task_id: task.id,
      });
    }

    return NextResponse.json({
      success: true,
      message: 'Event acknowledged; no task action needed',
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
