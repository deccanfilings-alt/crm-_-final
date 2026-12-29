// Team chat outbox: a sent message shows at once ("Sending…"), the box is free
// to type the next one, and if the server refuses it the message stays on
// screen as "Not sent" with Retry / Discard instead of vanishing. Pure list
// helpers; the page keeps the pending messages per chat.

import type { TeamMessage } from "@/types";

export const TEMP_PREFIX = "local-";

export const isLocal = (m: Pick<TeamMessage, "id">) => m.id.startsWith(TEMP_PREFIX);

/** The server's copy replaces the "Sending…" one in place (or the temp just goes, if realtime already added it). */
export function settleSent(list: TeamMessage[], tempId: string, real: TeamMessage): TeamMessage[] {
  if (list.some((m) => m.id === real.id)) return list.filter((m) => m.id !== tempId);
  if (!list.some((m) => m.id === tempId)) return [...list, real];
  return list.map((m) => (m.id === tempId ? real : m));
}

/** Mark a pending message failed (or sending again, for Retry). */
export function setLocalStatus(list: TeamMessage[], tempId: string, status: "sending" | "failed", error?: string): TeamMessage[] {
  return list.map((m) => (m.id === tempId ? { ...m, local_status: status, local_error: status === "failed" ? error : undefined } : m));
}

/**
 * Realtime brought my own message: is it one I'm still sending from this
 * screen? (Then the send's own answer puts it in place: no duplicate.)
 */
export function isEchoOfPending(list: TeamMessage[], incoming: Pick<TeamMessage, "sender_id" | "content">): boolean {
  return list.some((m) => isLocal(m) && m.local_status === "sending" && m.sender_id === incoming.sender_id && m.content === incoming.content);
}

/** Messages loaded from the server, plus this chat's messages still sending or failed (they'd vanish on a reload). */
export function withPending(server: TeamMessage[], pending: TeamMessage[]): TeamMessage[] {
  const ids = new Set(server.map((m) => m.id));
  return [...server, ...pending.filter((m) => !ids.has(m.id))];
}

/** My last message that can be edited (sent, not a file-only one), for ↑ in an empty box. */
export function lastEditable(list: TeamMessage[], userId: string | undefined): TeamMessage | null {
  if (!userId) return null;
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (m.sender_id === userId && !isLocal(m) && m.content && m.content !== "[Attachment]") return m;
  }
  return null;
}
