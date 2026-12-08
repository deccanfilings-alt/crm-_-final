// The Workspace desktop app installer, kept in the PRIVATE storage bucket
// "workspace-app" (scripts/upload-workspace-installer.mjs). Supabase caps
// one file at the upload limit, so the .exe is stored in parts and the CRM
// streams them back to back (api/workspace/installer/download).

export const INSTALLER_BUCKET = "workspace-app";
export const INSTALLER_META = "installers/latest.json";

export interface InstallerInfo {
  version: string;
  name: string;
  size: number;
  sha256: string;
  parts: Array<{ path: string; size: number }>;
  /** Ed25519 signature of updateMessage() (base64), from the upload script. Null on old uploads. */
  signature: string | null;
}

/**
 * What the upload script signs and the app checks before installing an
 * update. KEEP IN SYNC with ERP_DCF/src/shared/update.ts.
 */
export function updateMessage(i: { name: string; version: string; size: number; sha256: string }): string {
  return ["DFW-UPDATE/1", i.name, i.version, String(i.size), i.sha256].join("\n");
}

/** Reads latest.json; null if it's missing or doesn't add up. */
export function parseInstallerMeta(text: string): InstallerInfo | null {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  if (!j || typeof j !== "object") return null;
  const o = j as Record<string, unknown>;
  const version = typeof o.version === "string" && /^\d+\.\d+\.\d+$/.test(o.version) ? o.version : null;
  const name = typeof o.name === "string" && /^DF-Workspace-Setup-\d+\.\d+\.\d+\.exe$/.test(o.name) ? o.name : null;
  const size = typeof o.size === "number" && Number.isSafeInteger(o.size) && o.size > 0 ? o.size : null;
  const sha256 = typeof o.sha256 === "string" && /^[0-9a-f]{64}$/.test(o.sha256) ? o.sha256 : null;
  if (!version || !name || !size || !sha256 || !Array.isArray(o.parts) || o.parts.length === 0) return null;
  const parts: InstallerInfo["parts"] = [];
  for (const p of o.parts) {
    const r = p as Record<string, unknown>;
    if (typeof r?.path !== "string" || !r.path.startsWith(`installers/${version}/`) || r.path.includes("..")) return null;
    if (typeof r.size !== "number" || !Number.isSafeInteger(r.size) || r.size <= 0) return null;
    parts.push({ path: r.path, size: r.size });
  }
  if (parts.reduce((a, p) => a + p.size, 0) !== size) return null;
  // An Ed25519 signature is 64 bytes: 88 base64 characters.
  const signature = typeof o.signature === "string" && /^[A-Za-z0-9+/]{86}==$/.test(o.signature) ? o.signature : null;
  return { version, name, size, sha256, parts, signature };
}
