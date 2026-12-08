import { describe, expect, it } from "vitest";

import { checkSegment } from "./segments";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const ID = "0b6f8d2e-3c4a-4f5b-9a6c-1d2e3f4a5b6c";
const JOB = "11111111-2222-4333-8444-555555555555";

const seg = (over: Record<string, unknown> = {}) => ({
  id: ID,
  job_id: JOB,
  domain: "services.gst.gov.in",
  path: "/returns/gstr3b?pan=ABCDE1234F",
  title: "GSTR-3B ABCDE1234F",
  category: "portal",
  started_at: "2026-12-04T09:00:00Z",
  ended_at: "2026-12-04T09:05:00Z",
  active_seconds: 280,
  idle_seconds: 20,
  ...over,
});

describe("checkSegment", () => {
  it("accepts a portal segment and re-masks path and title", () => {
    const c = checkSegment(seg(), NOW);
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect(c.row.path).toBe("/returns/gstr3b");
    expect(c.row.title).toBe("GSTR-3B [PAN]");
    expect(c.row.category).toBe("portal");
    expect(c.row.job_id).toBe(JOB);
  });

  it("drops path and title for non-portal domains, whatever the app said", () => {
    const c = checkSegment(seg({ domain: "www.youtube.com", category: "portal", path: "/watch", title: "Song" }), NOW);
    expect(c.ok && c.row).toMatchObject({ category: "non_work", path: null, title: null });
  });

  it("stores a private break as a duration only", () => {
    const c = checkSegment(seg({ category: "break", domain: "x.com", title: "t", path: "/p" }), NOW);
    expect(c.ok && c.row).toMatchObject({ category: "break", domain: "break", path: null, title: null, job_id: null, active_seconds: 300 });
  });

  it("keeps external opens as external", () => {
    const c = checkSegment(seg({ category: "external", active_seconds: 0, idle_seconds: 0 }), NOW);
    expect(c.ok && c.row.category).toBe("external");
  });

  it("rejects bad input", () => {
    expect(checkSegment(seg({ id: "nope" }), NOW).ok).toBe(false);
    expect(checkSegment(seg({ ended_at: "2026-12-04T08:00:00Z" }), NOW).ok).toBe(false);
    expect(checkSegment(seg({ ended_at: "2026-12-04T11:00:00Z" }), NOW).ok).toBe(false);
    expect(checkSegment(seg({ started_at: "2026-10-01T00:00:00Z", ended_at: "2026-10-01T00:01:00Z" }), NOW).ok).toBe(false);
    expect(checkSegment(seg({ active_seconds: 1000 }), NOW).ok).toBe(false);
    expect(checkSegment(seg({ active_seconds: -1 }), NOW).ok).toBe(false);
    expect(checkSegment(seg({ active_seconds: 1.5 }), NOW).ok).toBe(false);
    expect(checkSegment(seg({ domain: "bad domain/x" }), NOW).ok).toBe(false);
    expect(checkSegment(seg({ job_id: "x" }), NOW).ok).toBe(false);
    expect(checkSegment(null, NOW).ok).toBe(false);
  });

  it("treats an empty job id as no job", () => {
    const c = checkSegment(seg({ job_id: null }), NOW);
    expect(c.ok && c.row.job_id).toBe(null);
  });
});

describe("checkSegment clicks", () => {
  const ok = (over: Record<string, unknown>) => {
    const c = checkSegment(seg(over), NOW);
    if (!c.ok) throw new Error(c.error);
    return c.row;
  };
  it("keeps the count; older apps without it store 0", () => {
    expect(ok({ clicks: 85 }).clicks).toBe(85);
    expect(ok({}).clicks).toBe(0);
    expect(ok({ clicks: null }).clicks).toBe(0);
  });
  it("caps at 10 per second of the segment", () => {
    expect(ok({ clicks: 999_999 }).clicks).toBe(300 * 10);
  });
  it("refuses junk", () => {
    expect(checkSegment(seg({ clicks: -1 }), NOW).ok).toBe(false);
    expect(checkSegment(seg({ clicks: 2.5 }), NOW).ok).toBe(false);
    expect(checkSegment(seg({ clicks: "5" }), NOW).ok).toBe(false);
  });
  it("breaks and Open in Chrome never carry clicks", () => {
    expect(ok({ category: "break", clicks: 40 }).clicks).toBe(0);
    expect(ok({ category: "external", clicks: 40 }).clicks).toBe(0);
  });
});

describe("checkSegment for the Chrome extension (workOnly)", () => {
  const opts = { workOnly: true };

  it("keeps portals (masked) and work sites by name", () => {
    const p = checkSegment(seg(), NOW, undefined, opts);
    expect(p.ok && p.row).toMatchObject({ domain: "services.gst.gov.in", path: "/returns/gstr3b", title: "GSTR-3B [PAN]", category: "portal", clicks: 0 });
    const g = checkSegment(seg({ domain: "mail.google.com", category: "work", path: "/mail/u/0", title: "Inbox" }), NOW, undefined, opts);
    expect(g.ok && g.row).toMatchObject({ domain: "mail.google.com", path: null, title: null, category: "work" });
  });

  it("stores any other site as 'other', with no name, path, title or clicks", () => {
    for (const domain of ["www.youtube.com", "news.example.org"]) {
      const c = checkSegment(seg({ domain, category: "work", clicks: 40 }), NOW, undefined, opts);
      expect(c.ok && c.row).toMatchObject({ domain: "other", path: null, title: null, category: "other", clicks: 0, active_seconds: 280, idle_seconds: 20 });
    }
  });

  it("has no 'Open in Chrome' events", () => {
    const c = checkSegment(seg({ category: "external", domain: "mail.google.com" }), NOW, undefined, opts);
    expect(c.ok && c.row.category).toBe("work");
  });

  it("still stores a private break as a duration", () => {
    const c = checkSegment(seg({ category: "break" }), NOW, undefined, opts);
    expect(c.ok && c.row).toMatchObject({ category: "break", domain: "break" });
  });
});
