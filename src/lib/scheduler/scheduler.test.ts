import { afterEach, describe, expect, it, vi } from "vitest";

import { createCronScheduler, describeFetchError, type CronScheduler } from "./scheduler";

const T = new Date("2026-12-02T03:30:00Z"); // matches "*/5" and "30 3"
let scheduler: CronScheduler | null = null;

afterEach(() => {
  scheduler?.stop();
  scheduler = null;
});

function okResponse(status = 200) {
  return new Response(JSON.stringify({ secret_payload: "should not be logged" }), { status });
}

describe("createCronScheduler", () => {
  it("POSTs every due job with the cron secret and logs one line each, without bodies", async () => {
    const fetchImpl = vi.fn(async () => okResponse());
    const log = vi.fn();
    scheduler = createCronScheduler({
      jobs: [
        { path: "/api/cron/a", schedule: "*/5 * * * *" },
        { path: "/api/cron/b", schedule: "30 3 * * *" },
        { path: "/api/cron/c", schedule: "0 12 * * *" }, // not due
      ],
      baseUrl: "http://127.0.0.1:3000",
      secret: "s3cret",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      log,
    });

    await scheduler.tick(T);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const calls = fetchImpl.mock.calls as unknown as Array<[string, RequestInit]>;
    expect(calls.map((c) => c[0]).sort()).toEqual([
      "http://127.0.0.1:3000/api/cron/a",
      "http://127.0.0.1:3000/api/cron/b",
    ]);
    for (const [, init] of calls) {
      expect(init.method).toBe("POST");
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer s3cret");
    }
    expect(log).toHaveBeenCalledTimes(2);
    const lines = log.mock.calls.map((c) => c[0] as string).join("\n");
    expect(lines).toMatch(/\[cron\] \/api\/cron\/a ok 200 \d+ms/);
    expect(lines).not.toContain("secret_payload");
    expect(lines).not.toContain("s3cret");
  });

  it("skips a job whose previous run is still in progress", async () => {
    let release!: () => void;
    // First run hangs until released; later runs answer straight away.
    const fetchImpl = vi
      .fn(async () => okResponse())
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => { release = () => resolve(okResponse()); }),
      );
    const log = vi.fn();
    scheduler = createCronScheduler({
      jobs: [{ path: "/api/cron/slow", schedule: "*/5 * * * *" }],
      baseUrl: "http://x",
      secret: "s",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      log,
    });

    const first = scheduler.tick(T);
    await Promise.resolve();
    expect(scheduler.running()).toEqual(["/api/cron/slow"]);

    await scheduler.tick(T); // overlaps the first run
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("[cron] /api/cron/slow skipped: previous run still in progress");

    release();
    await first;
    expect(scheduler.running()).toEqual([]);
    await scheduler.tick(T); // free again
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("logs HTTP errors and network failures without throwing", async () => {
    const log = vi.fn();
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(okResponse(500))
      .mockRejectedValueOnce(new Error("ECONNREFUSED"));
    scheduler = createCronScheduler({
      jobs: [{ path: "/api/cron/a", schedule: "*/5 * * * *" }],
      baseUrl: "http://x",
      secret: "s",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      log,
    });
    await scheduler.tick(T);
    await scheduler.tick(T);
    expect(log.mock.calls[0][0]).toMatch(/\/api\/cron\/a error 500/);
    expect(log.mock.calls[1][0]).toMatch(/\/api\/cron\/a error ECONNREFUSED/);
    expect(scheduler.running()).toEqual([]);
  });

  it("aborts a run that exceeds the timeout so the job is freed", async () => {
    const log = vi.fn();
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    scheduler = createCronScheduler({
      jobs: [{ path: "/api/cron/hang", schedule: "*/5 * * * *" }],
      baseUrl: "http://x",
      secret: "s",
      timeoutMs: 20,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      log,
    });
    await scheduler.tick(T);
    expect(log.mock.calls[0][0]).toMatch(/hang error timed out after 20ms/);
    expect(scheduler.running()).toEqual([]);
  });

  it("refuses job paths outside /api", () => {
    expect(() =>
      createCronScheduler({ jobs: [{ path: "https://evil/x", schedule: "* * * * *" }], baseUrl: "x", secret: "s" }),
    ).toThrow();
  });
});

describe("describeFetchError", () => {
  it("adds the network reason to 'fetch failed'", () => {
    const err = new TypeError("fetch failed", { cause: { code: "ECONNREFUSED", address: "127.0.0.1", port: 3000 } });
    expect(describeFetchError(err)).toBe("fetch failed: ECONNREFUSED 127.0.0.1:3000");
    expect(describeFetchError(new Error("boom"))).toBe("boom");
    expect(describeFetchError("x")).toBe("x");
  });
});
