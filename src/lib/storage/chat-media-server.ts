import { supabaseAdmin } from "@/lib/flows/admin-client";
import {
  CHAT_MEDIA_BUCKET,
  CHAT_MEDIA_SIGNED_URL_TTL_SECONDS,
  chatMediaAccountId,
  chatMediaPathFromUrl,
} from "./chat-media";

/**
 * Server-only half of the chat-media helpers: signing uses the
 * service-role client, so callers must first establish which account
 * the request acts for.
 */

export class ChatMediaAccessError extends Error {
  constructor() {
    super("That media file was not found.");
    this.name = "ChatMediaAccessError";
  }
}

/** A signed URL for a chat-media object path (no account check). */
export async function signChatMediaPath(
  path: string,
  ttlSeconds: number = CHAT_MEDIA_SIGNED_URL_TTL_SECONDS,
  /** Save as this name (the link downloads instead of showing). */
  downloadAs?: string,
): Promise<string> {
  const { data, error } = await supabaseAdmin()
    .storage.from(CHAT_MEDIA_BUCKET)
    .createSignedUrl(path, ttlSeconds, downloadAs ? { download: downloadAs } : undefined);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message || "Could not sign media URL");
  }
  return data.signedUrl;
}

/**
 * Turn a stored media reference into a link someone outside the CRM
 * (Meta, a client opening a quote) can fetch.
 *
 * - Not a chat-media reference (external URL, other bucket): returned
 *   unchanged.
 * - Chat-media reference in `accountId`'s folder: a signed URL valid
 *   for about an hour.
 * - Chat-media reference in another account's folder, or no account
 *   given: ChatMediaAccessError. Signing uses the service role, so
 *   this check is what stops one account sending another's files.
 */
export async function resolveChatMediaLink(
  link: string,
  accountId: string | null | undefined,
): Promise<string> {
  const path = chatMediaPathFromUrl(link);
  if (!path) return link;
  if (!accountId || chatMediaAccountId(path) !== accountId.toLowerCase()) {
    throw new ChatMediaAccessError();
  }
  return signChatMediaPath(path);
}

/**
 * Like resolveChatMediaLink for display fields (logos, stamps,
 * signatures): never throws. A reference that can't be signed becomes
 * null so the page renders without the image instead of failing.
 */
export async function resolveChatMediaLinkOrNull(
  link: string | null | undefined,
  accountId: string | null | undefined,
): Promise<string | null> {
  if (!link) return null;
  try {
    return await resolveChatMediaLink(link, accountId);
  } catch (err) {
    console.warn(
      "[chat-media] could not sign display media:",
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

/** Sign the given string fields of `obj` (copy returned; input untouched). */
export async function signChatMediaFields<T extends Record<string, unknown>>(
  obj: T,
  fields: readonly (keyof T)[],
  accountId: string | null | undefined,
): Promise<T> {
  const out: Record<string, unknown> = { ...obj };
  await Promise.all(
    fields.map(async (f) => {
      const v = obj[f];
      if (typeof v === "string" && v) {
        out[f as string] = await resolveChatMediaLinkOrNull(v, accountId);
      }
    }),
  );
  return out as T;
}
