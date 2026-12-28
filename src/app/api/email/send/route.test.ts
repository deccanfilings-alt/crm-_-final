import { beforeEach, describe, expect, it, vi } from "vitest";

const CID = "44444444-4444-4444-8444-444444444444";
const state = vi.hoisted(() => ({
  configured: true,
  sendError: null as null | Error,
  sent: [] as Array<Record<string, unknown>>,
  logged: [] as Array<Record<string, unknown>>,
  contact: { id: "x" } as null | Record<string, unknown>,
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
}));

vi.mock("@/lib/email/mailer", async (orig) => {
  const real = await orig<typeof import("@/lib/email/mailer")>();
  return {
    ...real,
    emailConfig: () => ({ configured: state.configured, user: "deccanfilings@gmail.com", pass: "x", host: "smtp.gmail.com", port: 465 }),
    sendEmail: vi.fn(async (m: Record<string, unknown>) => {
      if (state.sendError) throw state.sendError;
      state.sent.push(m);
      return { messageId: "m1" };
    }),
  };
});

vi.mock("@/lib/email/contact-emails", () => ({
  recordSentEmail: vi.fn(async (_admin: unknown, m: Record<string, unknown>) => {
    state.logged.push(m);
    return 1;
  }),
}));

vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: () => ({}) }));

vi.mock("@/lib/auth/account", async () => {
  const { NextResponse } = await import("next/server");
  const chain = () => {
    const q: Record<string, unknown> = {};
    Object.assign(q, { select: () => q, eq: () => q, maybeSingle: async () => ({ data: state.contact, error: null }) });
    return q;
  };
  return {
    requireRole: async () => ({ userId: "me", accountId: "acc-1", role: "agent", supabase: { from: chain } }),
    toErrorResponse: (e: { status?: number; message?: string }) => NextResponse.json({ error: e.message }, { status: e.status ?? 500 }),
  };
});

import { GET, POST } from "./route";

function form(fields: Record<string, string>, files: File[] = []) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  for (const file of files) f.append("files", file, file.name);
  return POST(new Request("http://crm.test/api/email/send", { method: "POST", body: f }));
}
const good = { to: "client@acme.in", subject: "GST documents", message: "Dear Ravi,\nPlease send the bills." };

beforeEach(() => {
  state.configured = true;
  state.sendError = null;
  state.sent = [];
  state.logged = [];
  state.contact = { id: CID };
});

describe("write email route", () => {
  it("GET says which mailbox it sends from", async () => {
    expect(await (await GET()).json()).toEqual({ configured: true, from: "deccanfilings@gmail.com" });
  });

  it("sends with the files and logs it on the client it was written from", async () => {
    const res = await form({ ...good, cc: "boss@acme.in", contact_id: CID }, [new File(["%PDF"], "GSTR-3B Nov.pdf", { type: "application/pdf" })]);
    expect(res.status).toBe(200);
    expect(state.sent[0]).toMatchObject({ to: ["client@acme.in"], cc: ["boss@acme.in"], subject: "GST documents", text: "Dear Ravi,\nPlease send the bills." });
    const att = (state.sent[0].attachments as { filename: string; content: Buffer }[])[0];
    expect(att.filename).toBe("GSTR-3B Nov.pdf");
    expect(att.content.toString()).toBe("%PDF");
    expect(state.logged[0]).toMatchObject({ contactIds: [CID], attachments: [{ name: "GSTR-3B Nov.pdf", size: 4 }] });
  });

  it("refuses bad input before sending", async () => {
    expect((await form({ ...good, to: "not-an-email" })).status).toBe(400);
    expect((await form({ ...good, subject: " " })).status).toBe(400);
    expect((await form({ ...good, message: "" })).status).toBe(400);
    expect((await form(good, [new File(["x"], "run.exe")])).status).toBe(400);
    state.contact = null;
    expect((await form({ ...good, contact_id: CID })).status).toBe(404);
    expect(state.sent).toEqual([]);
  });

  it("says when email isn't set up or the server refuses the login", async () => {
    state.configured = false;
    expect((await form(good)).status).toBe(503);
    state.configured = true;
    state.sendError = new Error("535 Invalid login");
    const res = await form(good);
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/rejected the login/);
  });
});
