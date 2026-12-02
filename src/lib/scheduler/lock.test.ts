import { afterEach, describe, expect, it, vi } from "vitest";

import { createDbCronLock } from "./db-lock";
import { createCronScheduler, type CronClaim, type CronLock, type CronScheduler } from "./scheduler";

const T = new Date("2026-12-02T03:30:27Z"); // due for "*/5"; slot = 03:30:00
let scheduler: CronScheduler | null = null;
afterEach(() => {
  scheduler?.stop();
  scheduler = null;
});

function makeScheduler(lock: CronLock, fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }))) {
  const log = vi.fn();
  scheduler = createCronScheduler({
    jobs: [{ path: "/api/cron/a", schedule: "*/5 * * * *" }],
    baseUrl: "http://x",
    secret: "s",
    fetchImpl: fetchImpl as unknown as typeof fetch,
    log,
    lock,
  });
  return { scheduler, log, fetchImpl };
}

describe("scheduler with a shared lock", () => {
  it("claims the run for the whole minute, runs it, then records the result", async () => {
    const claim = vi.fn(async (): Promise<CronClaim> => ({ ok: true, runId: "run-1" }));
    const finish = vi.fn(async () => undefined);
    const { scheduler, fetchImpl } = makeScheduler({ claim, finish });

    await scheduler.tick(T);

    expect(claim).toHaveBeenCalledWith("/api/cron/a", new Date("2026-12-02T03:30:00Z"));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith("run-1", expect.objectContaining({ status: 200 }));
  });

  it("skips the job when another process holds it", async () => {
    const { scheduler, fetchImpl, log } = makeScheduler({
      claim: async () => ({ ok: false, reason: "taken" }),
      finish: vi.fn(),
    });
    await scheduler.tick(T);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("[cron] /api/cron/a skipped: claimed by another process or still running");
  });

  it("never runs unprotected: skips when the lock is unavailable or throws", async () => {
    const a = makeScheduler({
      claim: async () => ({ ok: false, reason: "unavailable", detail: "migration 083 not applied" }),
      finish: vi.fn(),
    });
    await a.scheduler.tick(T);
    expect(a.fetchImpl).not.toHaveBeenCalled();
    expect(a.log).toHaveBeenCalledWith("[cron] /api/cron/a skipped: lock unavailable (migration 083 not applied)");
    a.scheduler.stop();

    const b = makeScheduler({
      claim: async () => {
        throw new Error("network down");
      },
      finish: vi.fn(),
    });
    await b.scheduler.tick(T);
    expect(b.fetchImpl).not.toHaveBeenCalled();
    expect(b.log).toHaveBeenCalledWith("[cron] /api/cron/a skipped: lock unavailable (network down)");
    expect(b.scheduler.running()).toEqual([]);
  });

  it("records failures too, and survives a failed result write", async () => {
    const finish = vi.fn(async () => {
      throw new Error("db write failed");
    });
    const { scheduler, log } = makeScheduler(
      { claim: async () => ({ ok: true, runId: "run-2" }), finish },
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      }),
    );
    await scheduler.tick(T);
    expect(finish).toHaveBeenCalledWith("run-2", expect.objectContaining({ status: null, error: "ECONNREFUSED" }));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("could not record the run result"));
    expect(scheduler.running()).toEqual([]);
  });
});

describe("createDbCronLock", () => {
  const rpcClient = (result: { data: unknown; error: unknown }) => {
    const rpc = vi.fn(async () => result);
    return { rpc, client: { rpc } as never };
  };

  it("maps a run id to a successful claim and passes the slot, holder and timeout", async () => {
    const { rpc, client } = rpcClient({ data: "run-9", error: null });
    const lock = createDbCronLock(client, { holder: "host:1", timeoutSeconds: 300 });
    expect(await lock.claim("/api/cron/a", new Date("2026-12-02T03:30:00Z"))).toEqual({ ok: true, runId: "run-9" });
    expect(rpc).toHaveBeenCalledWith("cron_claim_run", {
      p_job: "/api/cron/a",
      p_slot: "2026-12-02T03:30:00.000Z",
      p_holder: "host:1",
      p_timeout_seconds: 300,
    });
  });

  it("treats NULL as taken and errors as unavailable", async () => {
    expect(await createDbCronLock(rpcClient({ data: null, error: null }).client).claim("/a", T)).toEqual({
      ok: false,
      reason: "taken",
    });
    expect(
      await createDbCronLock(rpcClient({ data: null, error: { code: "PGRST202", message: "x" } }).client).claim("/a", T),
    ).toEqual({ ok: false, reason: "unavailable", detail: "migration 083 not applied" });
    expect(
      await createDbCronLock(rpcClient({ data: null, error: { code: "57014", message: "timeout" } }).client).claim("/a", T),
    ).toEqual({ ok: false, reason: "unavailable", detail: "timeout" });
  });
});
