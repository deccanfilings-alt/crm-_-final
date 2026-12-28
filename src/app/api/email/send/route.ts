// Write email (docs/email.md, "Write email").
//   GET   everyone but viewers: { configured, from } (the firm mailbox it sends from)
//   POST  everyone but viewers, multipart form:
//         to, cc?, subject, message, contact_id?, files (up to 5, 8 MB in all)
//         Sends from the firm mailbox (SMTP_USER); replies come back there.
//         Logged on the Emails tab of every client it went to, and of
//         contact_id (the client it was written from). Files aren't kept,
//         only their names and sizes.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { checkAttachments, cleanFileName, buildMessageEmail, MAX_MESSAGE_CHARS } from "@/lib/email/compose";
import { recordSentEmail } from "@/lib/email/contact-emails";
import { emailConfig, EmailNotConfiguredError, parseEmailList, sendEmail } from "@/lib/email/mailer";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET() {
  try {
    await requireRole("agent");
    const cfg = emailConfig();
    return NextResponse.json({ configured: cfg.configured, from: cfg.configured ? cfg.user : null });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole("agent");
    if (!emailConfig().configured) return NextResponse.json({ error: new EmailNotConfiguredError().message }, { status: 503 });
    const limit = checkRateLimit(`email:write:${ctx.userId}`, { limit: 20, windowMs: 10 * 60_000 });
    if (!limit.success) return rateLimitResponse(limit);

    const form = await request.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "Bad request" }, { status: 400 });
    const field = (k: string) => {
      const v = form.get(k);
      return typeof v === "string" ? v : "";
    };

    const to = parseEmailList(field("to"), 5);
    const cc = parseEmailList(field("cc"), 5);
    if (!to || !to.length) return NextResponse.json({ error: "Enter a valid email address in To (up to 5)" }, { status: 400 });
    if (!cc) return NextResponse.json({ error: "One of the CC addresses isn't valid (up to 5)" }, { status: 400 });
    const subject = field("subject").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
    const message = field("message").trim();
    if (!subject) return NextResponse.json({ error: "Write a subject" }, { status: 400 });
    if (!message) return NextResponse.json({ error: "Write a message" }, { status: 400 });
    if (message.length > MAX_MESSAGE_CHARS) return NextResponse.json({ error: "The message is too long" }, { status: 400 });

    const contactId = field("contact_id");
    if (contactId) {
      if (!UUID.test(contactId)) return NextResponse.json({ error: "Bad client" }, { status: 400 });
      const { data: contact } = await ctx.supabase.from("contacts").select("id").eq("id", contactId).eq("account_id", ctx.accountId).maybeSingle();
      if (!contact) return NextResponse.json({ error: "Client not found" }, { status: 404 });
    }

    const files = form.getAll("files").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f && (f as File).size > 0);
    const problem = checkAttachments(files.map((f) => ({ name: f.name, size: f.size })));
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    const attachments = await Promise.all(
      files.map(async (f) => ({ filename: cleanFileName(f.name), content: Buffer.from(await f.arrayBuffer()), contentType: f.type || undefined })),
    );

    const { html, text } = buildMessageEmail(message);
    const fromName = process.env.SMTP_FROM_NAME?.trim() || "Deccan Filings";
    try {
      const sent = await sendEmail({ to, cc, subject, html, text, fromName, attachments });
      await recordSentEmail(supabaseAdmin, {
        accountId: ctx.accountId,
        userId: ctx.userId,
        from: emailConfig().user,
        fromName,
        to,
        cc,
        subject,
        text,
        messageId: sent.messageId,
        attachments: attachments.map((a) => ({ name: a.filename, size: a.content.length })),
        contactIds: contactId ? [contactId] : [],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("[email/send] send failed:", msg);
      const auth = /invalid login|username and password|535/i.test(msg);
      return NextResponse.json(
        {
          error: auth
            ? "The mail server rejected the login. Check SMTP_USER and SMTP_PASS (for Gmail, a Google App Password; for Hostinger, the mailbox password)."
            : "The email couldn't be sent. Please try again in a minute.",
        },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: true, to });
  } catch (err) {
    return toErrorResponse(err);
  }
}
