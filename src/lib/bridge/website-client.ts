import { createHmac, randomBytes } from "node:crypto";

/**
 * Signed calls from the CRM to the website (docs/bridge-events.md §12).
 *
 *   X-DF-Timestamp: unix seconds
 *   X-DF-Signature: hex HMAC-SHA256 of `${timestamp}.${payload}` keyed with
 *                   CRM_TO_WEBSITE_SECRET
 *
 * payload = the exact body bytes (POST) or the path + query (GET).
 * Every call is signed right before it is sent; a retry is signed again.
 */

type Env = Record<string, string | undefined>;

export const MIN_SECRET_LENGTH = 32;
export const WEBSITE_TIMEOUT_MS = 30_000;

export interface WebsiteConfig {
  baseUrl: string;
  secret: string;
}

/** Null when the CRM → website direction isn't configured (nothing is sent). */
export function websiteConfig(env: Env = process.env): WebsiteConfig | null {
  const baseUrl = env.WEBSITE_API_BASE_URL?.trim().replace(/\/+$/, "");
  const secret = env.CRM_TO_WEBSITE_SECRET?.trim();
  if (!baseUrl || !secret || secret.length < MIN_SECRET_LENGTH) return null;
  if (!/^https?:\/\//.test(baseUrl)) return null;
  return { baseUrl, secret };
}

export function computeSignature(secret: string, timestamp: number | string, payload: Buffer | string): string {
  return createHmac("sha256", secret)
    .update(`${timestamp}.`, "utf8")
    .update(typeof payload === "string" ? Buffer.from(payload, "utf8") : payload)
    .digest("hex");
}

export function signedHeaders(secret: string, payload: Buffer | string, nowMs: number = Date.now()) {
  const ts = Math.floor(nowMs / 1000);
  return { "X-DF-Timestamp": String(ts), "X-DF-Signature": computeSignature(secret, ts, payload) };
}

/** What a call to the website came to. */
export type WebsiteOutcome =
  | { kind: "done"; status: number; result: string; body: Record<string, unknown> }
  | { kind: "error"; status: number | null; code: string; error: string; retryable: boolean };

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface CallOptions {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  nowMs?: number;
}

/** Read the website's answer per §12.4. */
export async function classifyResponse(res: Response): Promise<WebsiteOutcome> {
  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    body = null;
  }
  if (res.status === 200 && body?.ok === true) {
    return { kind: "done", status: 200, result: typeof body.result === "string" ? body.result : "processed", body };
  }
  const code = typeof body?.code === "string" ? body.code : `http_${res.status}`;
  const error = typeof body?.error === "string" ? body.error.slice(0, 300) : `Website answered HTTP ${res.status}`;
  const retryable =
    typeof body?.retryable === "boolean" ? body.retryable : res.status === 429 || res.status >= 500;
  return { kind: "error", status: res.status, code, error, retryable };
}

async function send(url: string, init: RequestInit, opts: CallOptions): Promise<WebsiteOutcome> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(url, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(opts.timeoutMs ?? WEBSITE_TIMEOUT_MS),
    });
    return await classifyResponse(res);
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return {
      kind: "error",
      status: null,
      code: timeout ? "timeout" : "network_error",
      error: timeout ? "The website didn't answer in time" : "Could not reach the website",
      retryable: true,
    };
  }
}

export function postJson(cfg: WebsiteConfig, path: string, data: unknown, opts: CallOptions = {}) {
  const body = Buffer.from(JSON.stringify(data), "utf8");
  return send(
    cfg.baseUrl + path,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...signedHeaders(cfg.secret, body, opts.nowMs) },
      body: new Uint8Array(body),
    },
    opts,
  );
}

export interface MultipartFile {
  name: string;
  contentType: string;
  data: Buffer;
}

/** multipart/form-data built by hand so the signed bytes are exactly the bytes sent. */
export function buildMultipart(fields: Record<string, string>, file: MultipartFile, boundary?: string) {
  const b = boundary ?? `----dfcrm${randomBytes(12).toString("hex")}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`, "utf8"));
  }
  const safeName = file.name.replace(/["\r\n]/g, "_");
  parts.push(
    Buffer.from(
      `--${b}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
      "utf8",
    ),
    file.data,
    Buffer.from(`\r\n--${b}--\r\n`, "utf8"),
  );
  return { boundary: b, body: Buffer.concat(parts) };
}

export function postMultipart(
  cfg: WebsiteConfig,
  path: string,
  fields: Record<string, string>,
  file: MultipartFile,
  opts: CallOptions = {},
) {
  const { boundary, body } = buildMultipart(fields, file);
  return send(
    cfg.baseUrl + path,
    {
      method: "POST",
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        ...signedHeaders(cfg.secret, body, opts.nowMs),
      },
      body: new Uint8Array(body),
    },
    opts,
  );
}

/** Signed GET; `pathAndQuery` is signed exactly as sent. */
export async function getJson(
  cfg: WebsiteConfig,
  pathAndQuery: string,
  opts: CallOptions = {},
): Promise<WebsiteOutcome> {
  return send(
    cfg.baseUrl + pathAndQuery,
    { method: "GET", headers: { Accept: "application/json", ...signedHeaders(cfg.secret, pathAndQuery, opts.nowMs) } },
    opts,
  );
}

export const WEBSITE_PATHS = {
  itemStatus: "/api/integrations/crm/order-items/status",
  acknowledgement: (orderId: string) => `/api/integrations/crm/orders/${encodeURIComponent(orderId)}/acknowledgement`,
  orders: "/api/integrations/crm/orders",
} as const;
