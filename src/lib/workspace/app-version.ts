/**
 * Workspace app versions (docs/workspace.md, "App versions"). The app sends
 * `X-DFW-Version: 0.1.10` with its requests (from 0.1.10); the CRM keeps it on
 * the device (migration 096) and shows who is behind the published version.
 */
export const APP_VERSION_HEADER = "x-dfw-version";

const VERSION_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/** A plain x.y.z version, or null for anything else. */
export function parseAppVersion(v: unknown): string | null {
  return typeof v === "string" && VERSION_RE.test(v.trim()) ? v.trim() : null;
}

/** <0 when a is older than b, 0 when equal, >0 when newer. */
export function compareAppVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/** True when the device reported a version older than the published one. */
export function isBehind(version: string | null, latest: string | null): boolean {
  const v = parseAppVersion(version);
  const l = parseAppVersion(latest);
  return !!v && !!l && compareAppVersions(v, l) < 0;
}
