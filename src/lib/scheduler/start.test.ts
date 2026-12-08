import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { parseCron } from "./cron";
import { cronJobsFromVercelConfig, decideScheduler } from "./start";

const jobs = [{ path: "/api/cron/a", schedule: "*/5 * * * *" }];

describe("decideScheduler", () => {
  it("starts only in production with CRON_SECRET set", () => {
    expect(decideScheduler({ NODE_ENV: "production", CRON_SECRET: "x", PORT: "8080" }, jobs)).toEqual({
      start: true,
      baseUrl: "http://127.0.0.1:8080",
      secret: "x",
      jobs,
    });
  });

  it("CRON_JOBS runs only the named jobs", () => {
    const all = [
      { path: "/api/cron/task-reminders", schedule: "*/5 * * * *" },
      { path: "/api/cron/bridge-outbox", schedule: "* * * * *" },
      { path: "/api/cron/bridge-reconcile", schedule: "30 20 * * *" },
    ];
    const d = decideScheduler(
      { NODE_ENV: "production", CRON_SECRET: "x", CRON_JOBS: " bridge-outbox, bridge-reconcile " },
      all,
    );
    expect(d.start && d.jobs.map((j) => j.path)).toEqual(["/api/cron/bridge-outbox", "/api/cron/bridge-reconcile"]);
    expect(decideScheduler({ NODE_ENV: "production", CRON_SECRET: "x", CRON_JOBS: "nope" }, all).start).toBe(false);
  });

  it("CRON_BASE_URL calls the jobs at that address instead (origin only)", () => {
    const d = decideScheduler({ NODE_ENV: "production", CRON_SECRET: "x", PORT: "8080", CRON_BASE_URL: " https://crm.example.com/ " }, jobs);
    expect(d.start && d.baseUrl).toBe("https://crm.example.com");
    const p = decideScheduler({ NODE_ENV: "production", CRON_SECRET: "x", CRON_BASE_URL: "https://crm.example.com/x/y" }, jobs);
    expect(p.start && p.baseUrl).toBe("https://crm.example.com");
    for (const bad of ["crm.example.com", "ftp://crm.example.com", "https://u:p@crm.example.com"]) {
      expect(decideScheduler({ NODE_ENV: "production", CRON_SECRET: "x", CRON_BASE_URL: bad }, jobs).start).toBe(false);
    }
  });

  it("defaults the port to 3000", () => {
    const d = decideScheduler({ NODE_ENV: "production", CRON_SECRET: "x" }, jobs);
    expect(d.start && d.baseUrl).toBe("http://127.0.0.1:3000");
  });

  it("stays off in development and tests, when switched off, or without a secret", () => {
    expect(decideScheduler({ NODE_ENV: "development", CRON_SECRET: "x" }, jobs).start).toBe(false);
    expect(decideScheduler({ NODE_ENV: "test", CRON_SECRET: "x" }, jobs).start).toBe(false);
    expect(decideScheduler({ NODE_ENV: "production", CRON_SECRET: "x", CRON_SCHEDULER: "off" }, jobs).start).toBe(false);
    expect(decideScheduler({ NODE_ENV: "production", CRON_SCHEDULER: "OFF", CRON_SECRET: "x" }, jobs).start).toBe(false);
    expect(decideScheduler({ NODE_ENV: "production" }, jobs).start).toBe(false);
    expect(decideScheduler({ NODE_ENV: "production", CRON_SECRET: "x" }, []).start).toBe(false);
  });
});

describe("vercel.json schedules", () => {
  const configured = cronJobsFromVercelConfig();

  it("are all valid cron expressions", () => {
    for (const j of configured) expect(() => parseCron(j.schedule), j.path).not.toThrow();
  });

  it("cover every /api/cron route, each of which accepts GET (Vercel) and POST (Hostinger)", () => {
    const cronDir = join(process.cwd(), "src/app/api/cron");
    const routes = readdirSync(cronDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(cronDir, d.name, "route.ts")))
      .map((d) => `/api/cron/${d.name}`)
      .sort();
    expect(configured.map((j) => j.path).sort()).toEqual(routes);
    for (const r of routes) {
      const src = readFileSync(join(process.cwd(), "src/app", r.replace("/api", "api"), "route.ts"), "utf8");
      expect(src, r).toMatch(/export async function GET/);
      expect(src, r).toMatch(/export async function POST/);
    }
  });
});
