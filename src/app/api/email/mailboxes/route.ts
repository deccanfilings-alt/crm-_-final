// GET  /api/email/mailboxes   my connected mailboxes (owners / Team Leaders: everyone's)
// POST /api/email/mailboxes   { email, password }  connect (or reconnect) my mailbox
// The password is checked by logging in once, then stored encrypted. It is
// never returned or logged. Only client emails are kept (docs/email.md).
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { hasMinRole } from "@/lib/auth/roles";
import { isEmailSchemaMissing } from "@/lib/email/contact-emails";
import { describeImapError, testMailboxLogin } from "@/lib/email/inbox";
import { parseMailboxInput } from "@/lib/email/mailboxes";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { encrypt } from "@/lib/whatsapp/encryption";

const COLS = "id, user_id, email_address, provider, status, last_error, last_sync_at, created_at";
const NOT_READY = { error: "Email connections aren't switched on yet (migration 097)." };

export async function GET() {
  try {
    const ctx = await requireRole("viewer");
    const { data, error } = await ctx.supabase
      .from("email_mailboxes")
      .select(COLS)
      .eq("account_id", ctx.accountId)
      .order("created_at", { ascending: true });
    if (error) {
      if (isEmailSchemaMissing(error)) return NextResponse.json({ ...NOT_READY, mailboxes: [], ready: false });
      return NextResponse.json({ error: "Couldn't load mailboxes" }, { status: 500 });
    }
    const rows = data ?? [];
    const ids = [...new Set(rows.map((r) => r.user_id as string))];
    const { data: people } = ids.length
      ? await ctx.supabase.from("profiles").select("user_id, full_name").in("user_id", ids)
      : { data: [] as { user_id: string; full_name: string }[] };
    const names = new Map((people ?? []).map((p) => [p.user_id as string, p.full_name as string]));
    return NextResponse.json({
      ready: true,
      seesAll: hasMinRole(ctx.role, "admin"),
      me: ctx.userId,
      mailboxes: rows.map((r) => ({ ...r, owner_name: names.get(r.user_id as string) || null, mine: r.user_id === ctx.userId })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("viewer");
    const limit = checkRateLimit(`email:connect:${ctx.userId}`, { limit: 6, windowMs: 10 * 60_000 });
    if (!limit.success) return rateLimitResponse(limit);

    const parsed = parseMailboxInput(await request.json().catch(() => null));
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const m = parsed.value;

    const admin = supabaseAdmin();
    const { data: existing, error: exErr } = await admin
      .from("email_mailboxes")
      .select("id, user_id")
      .eq("account_id", ctx.accountId)
      .eq("email_address", m.address)
      .maybeSingle();
    if (exErr) {
      if (isEmailSchemaMissing(exErr)) return NextResponse.json(NOT_READY, { status: 503 });
      return NextResponse.json({ error: "Couldn't check the mailbox" }, { status: 500 });
    }
    if (existing && existing.user_id !== ctx.userId) {
      return NextResponse.json({ error: "Someone else in the team has already connected this mailbox." }, { status: 409 });
    }

    try {
      await testMailboxLogin({ host: m.host, port: m.port, user: m.address, pass: m.password });
    } catch (err) {
      const { message } = describeImapError(err, m.provider);
      return NextResponse.json({ error: message }, { status: 400 });
    }

    let secret: string;
    try {
      secret = encrypt(m.password);
    } catch {
      return NextResponse.json({ error: "The server can't store passwords yet (ENCRYPTION_KEY)." }, { status: 503 });
    }

    const now = new Date().toISOString();
    const row = {
      account_id: ctx.accountId,
      user_id: ctx.userId,
      email_address: m.address,
      provider: m.provider,
      imap_host: m.host,
      imap_port: m.port,
      secret_enc: secret,
      status: "active",
      last_error: null,
      updated_at: now,
    };
    const { data, error } = existing
      ? await admin.from("email_mailboxes").update(row).eq("id", existing.id).select(COLS).single()
      : await admin.from("email_mailboxes").insert(row).select(COLS).single();
    if (error) return NextResponse.json({ error: "Couldn't save the mailbox" }, { status: 500 });
    return NextResponse.json({ ok: true, mailbox: data, reconnected: !!existing });
  } catch (err) {
    return toErrorResponse(err);
  }
}
