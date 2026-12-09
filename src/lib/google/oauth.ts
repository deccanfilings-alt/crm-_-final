// ============================================================
// Google sign-in for optional Drive / Sheets (migration 098, docs/google.md).
//   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET  from Google Cloud Console (OAuth client, "Web application")
//   Redirect URI registered there: <APP_URL>/api/google/callback
// Scope drive.file: only files the CRM creates or uploads. No Gmail access.
// Plain fetch, no SDK. Server-only. Tokens are never logged.
// ============================================================

type Env = Record<string, string | undefined>;

export const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/drive.file"];
export const STATE_COOKIE = "df_google_oauth";

export interface GoogleConfig {
  configured: boolean;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

/** The CRM's Google key: from Settings (override) if saved there, else the environment. */
export function googleConfig(env: Env = process.env, override?: { clientId: string; clientSecret: string } | null): GoogleConfig {
  const clientId = override?.clientId || env.GOOGLE_CLIENT_ID?.trim() || "";
  const clientSecret = override?.clientSecret || env.GOOGLE_CLIENT_SECRET?.trim() || "";
  const base = (env.GOOGLE_REDIRECT_BASE || env.APP_URL || env.NEXT_PUBLIC_SITE_URL || "https://crm.deccanfilings.com")
    .trim()
    .replace(/\/+$/, "");
  return { configured: !!clientId && !!clientSecret, clientId, clientSecret, redirectUri: `${base}/api/google/callback` };
}

/** "1234-abc.apps.googleusercontent.com" */
export function isValidClientId(v: unknown): v is string {
  return typeof v === "string" && /^[0-9A-Za-z._-]+.apps.googleusercontent.com$/.test(v) && v.length <= 200;
}

/** Google client secrets look like "GOCSPX-…" (older ones are 24 characters). */
export function isValidClientSecret(v: unknown): v is string {
  return typeof v === "string" && /^[0-9A-Za-z_-]{20,100}$/.test(v);
}

export function authUrl(cfg: GoogleConfig, state: string, loginHint?: string): string {
  const p = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent", // always returns a refresh token
    include_granted_scopes: "true",
    state,
  });
  if (loginHint) p.set("login_hint", loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p.toString()}`;
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date;
  scope: string;
  idToken?: string;
}

export class GoogleAuthError extends Error {
  constructor(
    message: string,
    readonly revoked: boolean,
  ) {
    super(message);
    this.name = "GoogleAuthError";
  }
}

async function tokenRequest(body: Record<string, string>, fetchImpl: typeof fetch): Promise<TokenSet> {
  const res = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== "string") {
    const code = String(data.error ?? res.status);
    // invalid_grant = the person removed access in Google, or the token expired.
    throw new GoogleAuthError(`Google sign-in failed (${code})`, code === "invalid_grant");
  }
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
    expiresAt: new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000),
    scope: String(data.scope ?? ""),
    idToken: typeof data.id_token === "string" ? data.id_token : undefined,
  };
}

export function exchangeCode(cfg: GoogleConfig, code: string, fetchImpl: typeof fetch = fetch): Promise<TokenSet> {
  return tokenRequest(
    { code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri, grant_type: "authorization_code" },
    fetchImpl,
  );
}

export function refreshAccess(cfg: GoogleConfig, refreshToken: string, fetchImpl: typeof fetch = fetch): Promise<TokenSet> {
  return tokenRequest(
    { refresh_token: refreshToken, client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "refresh_token" },
    fetchImpl,
  );
}

/** Best effort: tell Google to drop the token. */
export async function revokeToken(token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  try {
    await fetchImpl("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
  } catch {
    /* ignore */
  }
}

/** The signed-in Google address. */
export async function googleEmail(accessToken: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const res = await fetchImpl("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { email?: string; email_verified?: boolean };
  return data.email && data.email_verified !== false ? data.email.toLowerCase() : null;
}

/** Did the person tick the Drive permission on Google's screen? */
export function hasDriveScope(scope: string): boolean {
  return scope.split(/\s+/).includes("https://www.googleapis.com/auth/drive.file");
}
