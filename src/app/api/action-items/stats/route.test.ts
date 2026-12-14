import { beforeEach, describe, expect, it, vi } from "vitest";

const { role, tasks, people, loadTeamTasks } = vi.hoisted(() => {
  const tasks = [
    // Ravi: one overdue, one waiting for review, one on time, one born late
    { id: "1", assignee_id: "ravi", status: "pending", target_date: "2026-12-01", created_at: "2026-11-25T05:00:00Z", completed_at: null },
    { id: "2", assignee_id: "ravi", status: "review", target_date: "2026-12-01", created_at: "2026-11-25T05:00:00Z", completed_at: null },
    { id: "3", assignee_id: "ravi", status: "completed", target_date: "2026-12-13", created_at: "2026-12-10T05:00:00Z", completed_at: "2026-12-12T06:00:00Z" },
    { id: "4", assignee_id: "ravi", status: "completed", target_date: "2026-12-01", created_at: "2026-12-11T05:00:00Z", completed_at: "2026-12-12T06:00:00Z" },
  ];
  return {
    role: { value: "admin" },
    tasks,
    people: [
      { user_id: "ravi", full_name: "Ravi Staff", team: "gst", account_role: "agent" },
      { user_id: "priya", full_name: "Priya Lead", team: "it", account_role: "admin" },
    ],
    loadTeamTasks: vi.fn(),
  };
});

vi.mock("@/lib/auth/account", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/account")>("@/lib/auth/account");
  return {
    ...actual,
    requireRole: vi.fn(async () => {
      if (role.value !== "admin") throw new actual.ForbiddenError("This action requires the 'admin' role or higher");
      return { supabase: {}, accountId: "acc-1", role: role.value };
    }),
  };
});
vi.mock("@/lib/dates", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dates")>("@/lib/dates");
  return { ...actual, todayIST: () => "2026-12-14" };
});
vi.mock("@/lib/tasks/team-health-server", () => ({
  loadTeamTasks: (...a: unknown[]) => {
    loadTeamTasks(...a);
    return Promise.resolve(tasks);
  },
  loadTeamPeople: () => Promise.resolve(people),
}));

import { GET } from "./route";

describe("GET /api/action-items/stats", () => {
  beforeEach(() => {
    role.value = "admin";
    loadTeamTasks.mockClear();
  });

  it("refuses people below admin", async () => {
    role.value = "agent";
    const res = await GET(new Request("http://localhost/api/action-items/stats"));
    expect(res.status).toBe(403);
  });

  it("defaults to the last 7 days and applies the agreed rules", async () => {
    const res = await GET(new Request("http://localhost/api/action-items/stats"));
    expect(res.status).toBe(200);
    expect(loadTeamTasks).toHaveBeenCalledWith({}, "acc-1", "2026-12-08");
    const rows = await res.json();
    expect(rows).toHaveLength(2);
    const ravi = rows[0];
    expect(ravi).toMatchObject({
      user_id: "ravi",
      open_count: 2,
      overdue_count: 1, // the review one isn't overdue
      review_count: 1,
      completed_count: 1, // the born-late one is left out
      completed_on_time: 1,
      left_out_count: 1,
    });
    expect(rows[1]).toMatchObject({ user_id: "priya", open_count: 0, completed_count: 0 });
  });

  it("takes a custom period", async () => {
    await GET(new Request("http://localhost/api/action-items/stats?from=2026-10-01&to=2026-10-15"));
    expect(loadTeamTasks).toHaveBeenCalledWith({}, "acc-1", "2026-10-01");
  });
});
