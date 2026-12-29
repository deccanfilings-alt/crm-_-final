// Team chat drafts: what someone has typed (and attached) in a chat but not
// sent yet, kept per chat in this browser, so switching chats never carries
// text or files over to the wrong person, and nothing is lost on a reload.
// Only on this device (localStorage); dropped after DRAFT_DAYS.

import type { TeamChatAttachment } from "@/types";

export const DRAFT_DAYS = 14;
const PREFIX = "team-chat-draft:";

export interface DraftMention {
  user_id: string;
  full_name: string;
}

export interface ChatDraft {
  text: string;
  mentions: DraftMention[];
  /** Files already uploaded for this chat (path, name, size, type: no preview URLs). */
  attachments: TeamChatAttachment[];
  savedAt: number;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function store(): Store | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

const isEmpty = (d: Pick<ChatDraft, "text" | "attachments">) => !d.text.trim() && d.attachments.length === 0;

/** The draft for a chat, or null (none, broken, or older than DRAFT_DAYS). */
export function loadDraft(roomId: string, now = Date.now(), s: Store | null = store()): ChatDraft | null {
  if (!roomId || !s) return null;
  try {
    const raw = s.getItem(PREFIX + roomId);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<ChatDraft>;
    if (typeof d.text !== "string" || typeof d.savedAt !== "number" || now - d.savedAt > DRAFT_DAYS * 86_400_000) {
      s.removeItem(PREFIX + roomId);
      return null;
    }
    return {
      text: d.text,
      mentions: Array.isArray(d.mentions) ? d.mentions.filter((m) => m && typeof m.user_id === "string" && typeof m.full_name === "string") : [],
      attachments: Array.isArray(d.attachments) ? d.attachments.filter((a) => a && typeof a.path === "string" && typeof a.name === "string") : [],
      savedAt: d.savedAt,
    };
  } catch {
    return null;
  }
}

/** Save (or, when empty, forget) a chat's draft. */
export function saveDraft(roomId: string, draft: Omit<ChatDraft, "savedAt">, now = Date.now(), s: Store | null = store()): void {
  if (!roomId || !s) return;
  try {
    if (isEmpty(draft)) {
      s.removeItem(PREFIX + roomId);
      return;
    }
    const clean: ChatDraft = {
      text: draft.text.slice(0, 20_000),
      mentions: draft.mentions.slice(0, 50),
      attachments: draft.attachments.slice(0, 10).map(({ path, name, size, type, mime_type, thumb_path, width, height }) => ({ path, name, size, type, mime_type, thumb_path, width, height })),
      savedAt: now,
    };
    s.setItem(PREFIX + roomId, JSON.stringify(clean));
  } catch {
    // Storage full or blocked: drafts are a convenience only.
  }
}

export function clearDraft(roomId: string, s: Store | null = store()): void {
  if (!roomId || !s) return;
  try {
    s.removeItem(PREFIX + roomId);
  } catch {
    /* ignore */
  }
}
