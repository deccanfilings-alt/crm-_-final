/**
 * Team chat "Seen" (docs/notifications.md, "Team chat: Seen").
 * Pure: messages + everyone's last read time in the room -> who has seen my
 * latest message. Built on team_room_reads (one "read up to" time per person
 * per room), so it says who has opened the chat since, not who read each word.
 */

export interface SeenRead {
  user_id: string;
  last_read_at: string;
}

export interface SeenMessage {
  id: string;
  sender_id: string;
  created_at: string;
}

export interface SeenResult {
  /** My newest message; "Seen" is shown under it only. */
  messageId: string;
  /** People (not me) whose read time is at or after it, first reader first. */
  readers: { user_id: string; at: string }[];
}

/** null when I have sent nothing in the loaded messages, or nobody has seen it yet. */
export function seenForMyLatest(messages: SeenMessage[], reads: SeenRead[], me: string | null | undefined): SeenResult | null {
  if (!me) return null;
  let mine: SeenMessage | null = null;
  for (const m of messages) {
    if (m.sender_id === me && (!mine || m.created_at >= mine.created_at)) mine = m;
  }
  if (!mine) return null;
  const sent = Date.parse(mine.created_at);
  const readers = reads
    .filter((r) => r.user_id !== me && Date.parse(r.last_read_at) >= sent)
    .map((r) => ({ user_id: r.user_id, at: r.last_read_at }))
    .sort((a, b) => a.at.localeCompare(b.at));
  return readers.length ? { messageId: mine.id, readers } : null;
}

/** "Seen", "Seen by Ravi", "Seen by Ravi and Meena", "Seen by Ravi, Meena and 2 others". */
export function seenLabel(readers: string[], direct: boolean): string {
  if (!readers.length) return "";
  if (direct) return "Seen";
  if (readers.length === 1) return `Seen by ${readers[0]}`;
  if (readers.length === 2) return `Seen by ${readers[0]} and ${readers[1]}`;
  const rest = readers.length - 2;
  return `Seen by ${readers[0]}, ${readers[1]} and ${rest} other${rest === 1 ? "" : "s"}`;
}

/** Keep the newer read time when a live "read" signal arrives. */
export function mergeRead(reads: SeenRead[], next: SeenRead): SeenRead[] {
  const i = reads.findIndex((r) => r.user_id === next.user_id);
  if (i < 0) return [...reads, next];
  if (reads[i].last_read_at >= next.last_read_at) return reads;
  const copy = reads.slice();
  copy[i] = next;
  return copy;
}
