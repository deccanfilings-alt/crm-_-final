/**
 * The chat-media bucket (migration 023, made private in 080).
 *
 * Stored references stay exactly as they were written before the
 * bucket went private: the Supabase "public" object URL
 *   https://<project>.supabase.co/storage/v1/object/public/chat-media/<path>
 * That URL no longer serves bytes; it is only an identifier. These
 * helpers read the object path out of it so the file can be served
 * through a short-lived signed URL instead:
 *
 *   - in the browser, `toChatMediaDisplayUrl()` points <img>/<video>/
 *     <a> at /api/media/chat-media/<path>, which checks the viewer's
 *     account and redirects to a fresh signed URL;
 *   - on the server, `resolveChatMediaLink()` (chat-media-server.ts)
 *     signs the path before handing it to Meta or a public page.
 *
 * Everything here is pure and safe to import from client components.
 */

export const CHAT_MEDIA_BUCKET = "chat-media";

/** Signed URL lifetime: long enough for Meta to fetch, short enough to go stale. */
export const CHAT_MEDIA_SIGNED_URL_TTL_SECONDS = 60 * 60;

/** Same-origin route that serves a member's chat media via a signed URL. */
export const CHAT_MEDIA_PROXY_PREFIX = "/api/media/chat-media/";

// Object paths are always `account-<uuid>/<file>` (see buildMediaPath).
const SAFE_PATH_RE =
  /^account-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[^/\\\0]+(\/[^/\\\0]+)*$/i;

const STORAGE_OBJECT_RE =
  /^\/storage\/v1\/object\/(?:public|sign|authenticated)\/chat-media\/(.+)$/;

function safeDecode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** True for a well-formed, traversal-free chat-media object path. */
export function isSafeChatMediaPath(path: string): boolean {
  if (!SAFE_PATH_RE.test(path)) return false;
  return !path.split("/").some((seg) => seg === "." || seg === "..");
}

/**
 * The object path inside chat-media that `value` refers to, or null if
 * `value` isn't a reference to this project's chat-media bucket.
 *
 * Accepts the stored public URL, a signed URL, the proxy route, or a
 * bare object path. URLs on any other host are not ours and return
 * null, so external links pass through untouched.
 */
export function chatMediaPathFromUrl(
  value: string | null | undefined,
  supabaseUrl: string | undefined = process.env.NEXT_PUBLIC_SUPABASE_URL,
): string | null {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  let encodedPath: string | null = null;

  if (trimmed.startsWith(CHAT_MEDIA_PROXY_PREFIX)) {
    encodedPath = trimmed.slice(CHAT_MEDIA_PROXY_PREFIX.length).split(/[?#]/)[0];
  } else if (/^https?:\/\//i.test(trimmed)) {
    if (!supabaseUrl) return null;
    let url: URL;
    let base: URL;
    try {
      url = new URL(trimmed);
      base = new URL(supabaseUrl);
    } catch {
      return null;
    }
    if (url.origin !== base.origin) return null;
    const m = STORAGE_OBJECT_RE.exec(url.pathname);
    if (!m) return null;
    encodedPath = m[1];
  } else if (trimmed.startsWith("account-")) {
    encodedPath = trimmed;
  }

  if (!encodedPath) return null;
  const path = safeDecode(encodedPath);
  if (!path || !isSafeChatMediaPath(path)) return null;
  return path;
}

/** The account id encoded in a chat-media object path, or null. */
export function chatMediaAccountId(path: string): string | null {
  const m = SAFE_PATH_RE.exec(path);
  return m ? m[1].toLowerCase() : null;
}

/**
 * URL to use in the browser for a stored media reference. Chat-media
 * references go through the signed-URL proxy route; anything else
 * (inbound-media proxy, external links, other buckets) is unchanged.
 */
export function toChatMediaDisplayUrl(value: string): string;
export function toChatMediaDisplayUrl(value: null | undefined): null;
export function toChatMediaDisplayUrl(value: string | null | undefined): string | null;
export function toChatMediaDisplayUrl(value: string | null | undefined): string | null {
  if (!value) return value ?? null;
  const path = chatMediaPathFromUrl(value);
  if (!path) return value;
  return CHAT_MEDIA_PROXY_PREFIX + path.split("/").map(encodeURIComponent).join("/");
}
