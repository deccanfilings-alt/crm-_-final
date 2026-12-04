import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from './route';

const mockInsert = vi.fn();
const mockHistoryInsert = vi.fn().mockResolvedValue({ data: null, error: null });
const BRIDGE = '00000000-0000-4000-8000-0000000000aa';
const mockUpdate = vi.fn().mockReturnValue({
  eq: vi.fn().mockResolvedValue({ data: null, error: null }),
});

let mockExistingTasks: any[] = [];
let mockOpenTasksForDocUpload: any[] = [];
let seenAccountFilters: string[] = [];

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: vi.fn(() => ({
    from: vi.fn((table: string) => {
      if (table === 'accounts') {
        // loadBridgeContext: select -> eq(id, BRIDGE_ACCOUNT_ID) -> maybeSingle
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockImplementation((_c: string, v: string) => ({
              maybeSingle: vi.fn().mockResolvedValue({
                data: v === BRIDGE ? { id: BRIDGE, owner_user_id: 'user-owner' } : null,
                error: null,
              }),
            })),
          }),
        };
      }
      if (table === 'profiles') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              order: vi.fn().mockReturnValue({
                limit: vi.fn().mockReturnValue({
                  single: vi.fn().mockResolvedValue({ data: { user_id: 'user-admin' }, error: null }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'action_items') {
        // Both queries: select -> eq(account_id) -> eq(source) -> in(status) -> limit.
        // The doc-upload scan also selects account_id; that tells them apart.
        return {
          select: vi.fn().mockImplementation((cols: string) => ({
            eq: vi.fn().mockImplementation((col: string, val: string) => {
              if (col === 'account_id') seenAccountFilters.push(val);
              return {
                eq: vi.fn().mockReturnValue({
                  in: vi.fn().mockReturnValue({
                    limit: vi.fn().mockImplementation(() =>
                      Promise.resolve({
                        data: cols.includes('account_id') ? mockOpenTasksForDocUpload : mockExistingTasks,
                        error: null,
                      }),
                    ),
                  }),
                }),
              };
            }),
          })),
          insert: mockInsert,
          update: mockUpdate,
        };
      }
      if (table === 'action_item_events') {
        return {
          insert: mockHistoryInsert,
        };
      }
      return {};
    }),
  })),
}));

vi.mock('@/lib/contacts/dedupe', () => ({
  canonicalPhone: vi.fn((p) => p),
  findExistingContact: vi.fn().mockResolvedValue(null),
}));

describe('Orders Webhook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.WEBHOOK_SECRET = 'test-secret';
    process.env.BRIDGE_ACCOUNT_ID = BRIDGE;
    seenAccountFilters = [];
    mockExistingTasks = [];
    mockOpenTasksForDocUpload = [];
  });

  it('rejects unauthenticated requests', async () => {
    const req = new Request('http://localhost/api/webhooks/orders', {
      method: 'POST',
      headers: { authorization: 'Bearer wrong-secret' },
      body: JSON.stringify({ order_id: 'ord-1' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('creates task when order moves to Action Required', async () => {
    mockInsert.mockReturnValue({
      select: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: { id: 'task-order-1' },
          error: null,
        }),
      }),
    });

    const req = new Request('http://localhost/api/webhooks/orders', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret' },
      body: JSON.stringify({
        order_id: 'ord-100',
        order_number: 'ORD-100',
        status: 'Action Required',
        reason: 'Aadhar card copy unclear',
        service_name: 'GST Registration',
      }),
    });

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.action).toBe('task_created');
    expect(json.task_id).toBe('task-order-1');

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Action Required: Order #ORD-100 - GST Registration',
        source: 'order',
        priority: 'high',
        status: 'todo',
      })
    );

    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ account_id: BRIDGE }));
    expect(mockHistoryInsert).toHaveBeenCalledWith([
      expect.objectContaining({
        action_item_id: 'task-order-1',
        account_id: BRIDGE,
        event: 'created_from_order',
      }),
    ]);
  });

  it('completes open order tasks automatically when client uploads documents', async () => {
    mockOpenTasksForDocUpload = [
      { id: 'task-order-1', account_id: BRIDGE, title: 'Action Required: Order #ORD-100' },
    ];

    const req = new Request('http://localhost/api/webhooks/orders', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret' },
      body: JSON.stringify({
        order_id: 'ord-100',
        order_number: 'ORD-100',
        action: 'documents_uploaded',
        documents: ['aadhar_new.pdf'],
      }),
    });

    const res = await POST(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.action).toBe('tasks_completed');
    expect(json.completed_count).toBe(1);

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'completed',
      })
    );

    expect(mockHistoryInsert).toHaveBeenCalledWith([
      expect.objectContaining({
        action_item_id: 'task-order-1',
        event: 'completed_by_document_upload',
      }),
    ]);
    // Only the CRM's own account is searched.
    expect(seenAccountFilters).toEqual([BRIDGE]);
  });

  it('uses BRIDGE_ACCOUNT_ID, refuses another account, and waits when it is not set', async () => {
    const send = (body: object) =>
      POST(new Request('http://localhost/api/webhooks/orders', {
        method: 'POST',
        headers: { authorization: 'Bearer test-secret' },
        body: JSON.stringify(body),
      }));
    const other = await send({ order_id: 'ord-1', status: 'Action Required', account_id: 'someone-else' });
    expect(other.status).toBe(400);

    delete process.env.BRIDGE_ACCOUNT_ID;
    const notReady = await send({ order_id: 'ord-1', status: 'Action Required' });
    expect(notReady.status).toBe(503);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('only completes tasks for the exact order, not ones that merely contain its number', async () => {
    mockOpenTasksForDocUpload = [
      { id: 'task-12', title: 'Action Required: Order #ORD-12', description: 'x\nOrder ID: ord-12' },
      { id: 'task-123', title: 'Action Required: Order #ORD-123', description: 'x\nOrder ID: ord-123' },
    ];
    const req = new Request('http://localhost/api/webhooks/orders', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret' },
      body: JSON.stringify({ order_id: 'ord-12', order_number: 'ORD-12', action: 'documents_uploaded' }),
    });
    const json = await (await POST(req)).json();
    expect(json.task_ids).toEqual(['task-12']);
  });

  it('does not create a second task when one is already open for the order', async () => {
    mockExistingTasks = [
      { id: 'task-existing', title: 'Action Required: Order #ORD-100 - GST', description: 'Order ID: ord-100' },
    ];
    const req = new Request('http://localhost/api/webhooks/orders', {
      method: 'POST',
      headers: { authorization: 'Bearer test-secret' },
      body: JSON.stringify({ order_id: 'ord-100', order_number: 'ORD-100', status: 'Action Required' }),
    });
    const json = await (await POST(req)).json();
    expect(json.task_id).toBe('task-existing');
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('rejects order references that could be used to inject filters', async () => {
    for (const bad of ['x%,title.ilike.%', 'a)', '', 'o'.repeat(65), { not: 'a string' }]) {
      const req = new Request('http://localhost/api/webhooks/orders', {
        method: 'POST',
        headers: { authorization: 'Bearer test-secret' },
        body: JSON.stringify({ order_id: bad, order_number: 'ORD-1', action: 'documents_uploaded' }),
      });
      const res = await POST(req);
      expect(res.status).toBe(bad === '' ? 200 : 400);
    }
  });
});
