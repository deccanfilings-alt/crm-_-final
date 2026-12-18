// POST /api/conversations/:id/assign   { agentId: uuid | null }   (Agent and up)
//
// Assigns (or unassigns) a chat and alerts the new assignee: bell + push.
// src/lib/inbox/assign.ts.
import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { supabaseAdmin } from "@/lib/flows/admin-client";
import { assignConversation } from "@/lib/inbox/assign";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole("agent");
    const { id } = await params;
    if (!UUID_RE.test(id)) return NextResponse.json({ error: "Bad chat id" }, { status: 400 });

    const body = (await req.json().catch(() => null)) as { agentId?: unknown } | null;
    const agentId = body?.agentId ?? null;
    if (agentId !== null && (typeof agentId !== "string" || !UUID_RE.test(agentId))) {
      return NextResponse.json({ error: "Bad person id" }, { status: 400 });
    }

    const out = await assignConversation({
      db: ctx.supabase,
      admin: supabaseAdmin(),
      accountId: ctx.accountId,
      actorId: ctx.userId,
      conversationId: id,
      agentId,
    });
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json(out);
  } catch (err) {
    return toErrorResponse(err);
  }
}
