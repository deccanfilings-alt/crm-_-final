import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET, PATCH, DELETE } from './route';

const {
  mockUser,
  mockProfile,
  mockExistingTask,
  mockEvents,
  mockProfilesList,
  mockUpdate,
  mockEq,
  mockSelect,
  mockSingle,
  mockInsertNotification,
} = vi.hoisted(() => {
  const mockSingle = vi.fn();
  const mockSelect = vi.fn(() => ({ single: mockSingle }));
  const mockEq = vi.fn(() => ({ select: mockSelect, maybeSingle: mockSingle }));
  const mockUpdate = vi.fn(() => ({ eq: mockEq }));
  const mockDelete = vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) }));
  const mockInsertNotification = vi.fn().mockResolvedValue({ data: null, error: null });

  const mockEvents = [
    {
      id: 'event-1',
      action_item_id: 'task-123',
      account_id: 'acc-1',
      actor_id: 'user-creator-9',
      event: 'created',
      to_value: 'user-assignee-1',
      created_at: '2026-10-24T10:00:00Z',
    },
    {
      id: 'event-2',
      action_item_id: 'task-123',
      account_id: 'acc-1',
      actor_id: 'user-assignee-1',
      event: 'status_changed',
      from_value: 'todo',
      to_value: 'completed',
      created_at: '2026-10-25T11:20:00Z',
    },
  ];

  const mockProfilesList = [
    { user_id: 'user-creator-9', full_name: 'Priya Leader', avatar_url: null },
    { user_id: 'user-assignee-1', full_name: 'Ravi Staff', avatar_url: null },
  ];

  return {
    mockUser: { id: 'user-assignee-1' },
    mockProfile: { account_id: 'acc-1', account_role: 'agent' },
    mockExistingTask: {
      id: 'task-123',
      account_id: 'acc-1',
      agent_id: 'user-creator-9',
      assignee_id: 'user-assignee-1',
      status: 'todo',
      title: 'Original Title',
      agent: { full_name: 'Priya Leader' },
    },
    mockEvents,
    mockProfilesList,
    mockUpdate,
    mockDelete,
    mockEq,
    mockSelect,
    mockSingle,
    mockInsertNotification,
  };
});

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: mockUser }, error: null }),
    },
    from: vi.fn((table: string) => {
      if (table === 'action_items') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: mockExistingTask, error: null }),
            })),
          })),
          update: mockUpdate,
          delete: vi.fn(() => ({
            eq: vi.fn().mockResolvedValue({ error: null }),
          })),
        };
      }
      if (table === 'action_item_events') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn().mockResolvedValue({ data: mockEvents, error: null }),
            })),
          })),
        };
      }
      if (table === 'profiles') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              maybeSingle: vi.fn().mockResolvedValue({ data: mockProfile, error: null }),
            })),
            in: vi.fn().mockResolvedValue({ data: mockProfilesList, error: null }),
          })),
        };
      }
      return {};
    }),
  }),
}));

// A query that returns itself for every filter and resolves to `result`.
function readChain(result: { data: unknown; error: null }) {
  const c: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'order', 'not', 'lt', 'gte', 'lte', 'limit']) c[m] = vi.fn(() => c);
  c.maybeSingle = vi.fn().mockResolvedValue(result);
  c.single = c.maybeSingle;
  c.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(result).then(ok, bad);
  return c;
}

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: vi.fn().mockReturnValue({
    // GET reads the task, its events and names with the service client.
    from: vi.fn((table: string) => ({
      ...(table === 'action_items'
        ? readChain({ data: mockExistingTask, error: null })
        : table === 'action_item_events'
          ? readChain({ data: mockEvents, error: null })
          : table === 'profiles'
            ? readChain({ data: mockProfilesList, error: null })
            : {}),
      insert: mockInsertNotification,
    })),
  }),
}));

describe('GET /api/action-items/[id] - Task 3 History & Events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns task with joined events and enriched actor profiles', async () => {
    const req = new Request('http://localhost/api/action-items/task-123');
    const res = await GET(req, { params: Promise.resolve({ id: 'task-123' }) });
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.id).toBe('task-123');
    expect(json.events).toBeDefined();
    expect(json.events.length).toBe(2);
    expect(json.events[0].actor?.full_name).toBe('Priya Leader');
    expect(json.events[1].actor?.full_name).toBe('Ravi Staff');
  });
});

describe('PATCH & DELETE /api/action-items/[id] - Task 2 Permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser.id = 'user-assignee-1';
    mockProfile.account_role = 'agent';
    mockExistingTask.agent_id = 'user-creator-9';
    mockExistingTask.assignee_id = 'user-assignee-1';
    mockExistingTask.status = 'todo';

    mockSingle.mockResolvedValue({
      data: { id: 'task-123', title: 'Updated task title' },
      error: null,
    });
  });

  it('an assignee-only user updating title returns 403', async () => {
    const req = new Request('http://localhost/api/action-items/task-123', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Assignee trying to rename task' }),
    });

    const res = await PATCH(req, { params: Promise.resolve({ id: 'task-123' }) });
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toContain('Only Priya Leader or an admin can change this');
  });

  it('an assignee-only user can update status and description', async () => {
    const req = new Request('http://localhost/api/action-items/task-123', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'in_progress', description: 'Progress note' }),
    });

    const res = await PATCH(req, { params: Promise.resolve({ id: 'task-123' }) });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'in_progress',
        description: 'Progress note',
      })
    );
  });

  it('an admin can reassign another person\'s task, notifying the new assignee', async () => {
    mockUser.id = 'admin-user-7';
    mockProfile.account_role = 'admin';

    const req = new Request('http://localhost/api/action-items/task-123', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assignee_id: 'new-member-88' }),
    });

    const res = await PATCH(req, { params: Promise.resolve({ id: 'task-123' }) });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ assignee_id: 'new-member-88' })
    );
    expect(mockInsertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'new-member-88',
        type: 'task_assigned',
      })
    );
  });

  it('an assignee trying to delete returns 403', async () => {
    mockUser.id = 'user-assignee-1';
    mockProfile.account_role = 'agent';

    const req = new Request('http://localhost/api/action-items/task-123', {
      method: 'DELETE',
    });

    const res = await DELETE(req, { params: Promise.resolve({ id: 'task-123' }) });
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error).toBe('Ask the person who created this task, or an admin.');
  });

  it('deleting a compliance task cancels it instead, so the nightly run does not make it again', async () => {
    mockUser.id = 'user-creator-9';
    (mockExistingTask as Record<string, unknown>).compliance_type_id = 'type-gstr1';
    try {
      const res = await DELETE(new Request('http://localhost/api/action-items/task-123', { method: 'DELETE' }), { params: Promise.resolve({ id: 'task-123' }) });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, cancelled: true });
      expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled', cancel_reason: expect.stringContaining('Deleted') }));
    } finally {
      delete (mockExistingTask as Record<string, unknown>).compliance_type_id;
    }
  });

  it('deleting an ordinary task still deletes it', async () => {
    mockUser.id = 'user-creator-9';
    const res = await DELETE(new Request('http://localhost/api/action-items/task-123', { method: 'DELETE' }), { params: Promise.resolve({ id: 'task-123' }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('cancelling without a reason returns 400', async () => {
    mockUser.id = 'user-creator-9'; // creator

    const req = new Request('http://localhost/api/action-items/task-123', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled' }),
    });

    const res = await PATCH(req, { params: Promise.resolve({ id: 'task-123' }) });
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Cancellation reason is required');
  });

  it('creator or admin can cancel with a reason', async () => {
    mockUser.id = 'user-creator-9'; // creator

    const req = new Request('http://localhost/api/action-items/task-123', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled', cancel_reason: 'Client cancelled deal' }),
    });

    const res = await PATCH(req, { params: Promise.resolve({ id: 'task-123' }) });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'cancelled',
        cancel_reason: 'Client cancelled deal',
        cancelled_at: expect.any(String),
      })
    );
  });
  it('when assignee marks task with requires_review: true as completed, it reroutes to review status', async () => {
    mockUser.id = 'user-assignee-1';
    mockProfile.account_role = 'agent';
    mockExistingTask.requires_review = true;

    const req = new Request('http://localhost/api/action-items/task-123', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });

    const res = await PATCH(req, { params: Promise.resolve({ id: 'task-123' }) });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'review',
      })
    );
  });

  it('when creator or admin completes task with requires_review, it completes and sets completed_at', async () => {
    mockUser.id = 'user-creator-9';
    mockProfile.account_role = 'admin';
    mockExistingTask.requires_review = true;

    const req = new Request('http://localhost/api/action-items/task-123', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'completed' }),
    });

    const res = await PATCH(req, { params: Promise.resolve({ id: 'task-123' }) });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'completed',
        completed_at: expect.any(String),
      })
    );
  });
});
describe('PATCH /api/action-items/[id] - due date reason', () => {
  const task = mockExistingTask as Record<string, unknown>;
  const patch = (body: unknown) =>
    PATCH(
      new Request('http://localhost/api/action-items/task-123', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: 'task-123' }) },
    );

  beforeEach(() => {
    vi.clearAllMocks();
    mockUser.id = 'user-creator-9';
    mockProfile.account_role = 'agent';
    mockExistingTask.agent_id = 'user-creator-9';
    task.target_date = '2026-12-08';
    mockSingle.mockResolvedValue({ data: { id: 'task-123' }, error: null });
  });

  it('refuses to move a due date without a reason', async () => {
    const res = await patch({ target_date: '2026-12-10' });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('due_reason_required');
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('moves it with a reason and logs the reason, not as a column', async () => {
    const res = await patch({ target_date: '2026-12-10', due_reason: 'client_delay', due_note: 'Form 16 awaited' });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith({ target_date: '2026-12-10' });
    expect(mockInsertNotification).toHaveBeenCalledWith([
      expect.objectContaining({ event: 'due_reason', from_value: 'client_delay', to_value: 'Form 16 awaited', actor_id: 'user-creator-9' }),
    ]);
  });

  it('needs no reason when the date stays the same or was never set', async () => {
    expect((await patch({ target_date: '2026-12-08', title: 'Same day' })).status).toBe(200);
    task.target_date = null;
    expect((await patch({ target_date: '2026-12-10' })).status).toBe(200);
    expect(mockInsertNotification).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/action-items/[id] - Audited tick (migration 099)', () => {
  const patch = (body: unknown) =>
    PATCH(
      new Request('http://localhost/api/action-items/task-123', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: 'task-123' }) },
    );

  beforeEach(() => {
    vi.clearAllMocks();
    mockUser.id = 'user-assignee-1';
    mockProfile.account_role = 'agent';
    mockExistingTask.agent_id = 'user-creator-9';
    mockExistingTask.assignee_id = 'user-assignee-1';
    (mockExistingTask as Record<string, unknown>).target_date = '2026-12-08';
    mockSingle.mockResolvedValue({ data: { id: 'task-123' }, error: null });
  });

  it('a team member cannot tick audited, even on their own task', async () => {
    const res = await patch({ audited: true });
    expect(res.status).toBe(403);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('the person who created the task cannot tick it either unless a Team Leader', async () => {
    mockUser.id = 'user-creator-9';
    expect((await patch({ audited: true })).status).toBe(403);
  });

  it('a Team Leader ticks it; the time is set and the tick is logged', async () => {
    mockUser.id = 'lead-1';
    mockProfile.account_role = 'admin';
    const res = await patch({ audited: true });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith({ audited_at: expect.any(String) });
    expect(mockInsertNotification).toHaveBeenCalledWith([
      expect.objectContaining({ event: 'audited', actor_id: 'lead-1' }),
    ]);
  });

  it('an owner can remove the tick', async () => {
    mockUser.id = 'owner-1';
    mockProfile.account_role = 'owner';
    expect((await patch({ audited: false })).status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith({ audited_at: null });
    expect(mockInsertNotification).toHaveBeenCalledWith([expect.objectContaining({ event: 'audit_cleared' })]);
  });

  it('refuses anything other than true/false, and audited_at sent directly', async () => {
    mockProfile.account_role = 'admin';
    expect((await patch({ audited: 'yes' })).status).toBe(400);
    expect((await patch({ audited_at: '2020-01-01' })).status).toBe(400);
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/action-items/[id] - time spent (migration 100)', () => {
  const patch = (body: unknown) =>
    PATCH(
      new Request('http://localhost/api/action-items/task-123', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: 'task-123' }) },
    );

  beforeEach(() => {
    vi.clearAllMocks();
    mockUser.id = 'user-assignee-1';
    mockProfile.account_role = 'agent';
    mockExistingTask.agent_id = 'user-creator-9';
    mockExistingTask.assignee_id = 'user-assignee-1';
    mockExistingTask.status = 'todo';
    (mockExistingTask as Record<string, unknown>).requires_review = false;
    mockSingle.mockResolvedValue({ data: { id: 'task-123' }, error: null });
  });

  it('the person doing the task saves the time when marking it done', async () => {
    const res = await patch({ status: 'completed', time_spent_minutes: 45 });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed', time_spent_minutes: 45 }));
  });

  it('refuses parts of a minute, negatives, text and more than 100 hours', async () => {
    for (const bad of [1.5, -5, '30', 6001]) {
      expect((await patch({ time_spent_minutes: bad })).status).toBe(400);
    }
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('can be cleared', async () => {
    expect((await patch({ time_spent_minutes: null })).status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledWith({ time_spent_minutes: null });
  });

  it('before the database has the column, marks done anyway without the time', async () => {
    mockSingle
      .mockResolvedValueOnce({ data: null, error: { message: "Could not find the 'time_spent_minutes' column of 'action_items'" } })
      .mockResolvedValueOnce({ data: { id: 'task-123', status: 'completed' }, error: null });
    const res = await patch({ status: 'completed', time_spent_minutes: 30 });
    expect(res.status).toBe(200);
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    expect(mockUpdate).toHaveBeenLastCalledWith(expect.not.objectContaining({ time_spent_minutes: 30 }));
  });
});
