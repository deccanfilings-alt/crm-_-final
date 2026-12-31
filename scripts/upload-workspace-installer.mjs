// Upload a Workspace desktop app installer so staff can download it from
// the CRM (Workspace page / header menu -> "Download the app").
//
//   node scripts/upload-workspace-installer.mjs "C:\df-workspace\release\DF-Workspace-Setup-0.1.3.exe"
//
// Uses NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local
// (never printed). Puts the file in the PRIVATE bucket "workspace-app"
// (created if missing) under installers/<version>/ in 40 MB parts, then points
// installers/latest.json at it. Signed-in staff download it through the CRM.
// Older installers stay in the bucket; nothing is deleted.

import { createHash, createPrivateKey, sign } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const BUCKET = "workspace-app";
const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/upload-workspace-installer.mjs "<path to DF-Workspace-Setup-x.y.z.exe>"');
  process.exit(1);
}
const name = basename(file);
// Windows: DF-Workspace-Setup-<v>.exe -> installers/. Mac: DF-Workspace-<v>-mac.dmg -> installers/mac/.
const m = /^DF-Workspace-Setup-(\d+\.\d+\.\d+)\.exe$/.exec(name) ?? /^DF-Workspace-(\d+\.\d+\.\d+)-mac\.dmg$/.exec(name);
if (!m) {
  console.error(`Expected DF-Workspace-Setup-<version>.exe or DF-Workspace-<version>-mac.dmg, got ${name}`);
  process.exit(1);
}
const version = m[1];
const ROOT = name.endsWith(".dmg") ? "installers/mac" : "installers";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env };
for (const raw of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith("#") || !line.includes("=")) continue;
  const i = line.indexOf("=");
  const k = line.slice(0, i).trim();
  let v = line.slice(i + 1).trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  if (!(k in env)) env[k] = v;
}
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const key = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

const bytes = readFileSync(file);
const size = statSync(file).size;
const sha256 = createHash("sha256").update(bytes).digest("hex");
console.log(`Installer ${name}: ${(size / 1048576).toFixed(1)} MB, sha256 ${sha256.slice(0, 16)}…`);

const keyFile = env.DFW_SIGNING_KEY_FILE || join(homedir(), ".dfw-signing", "workspace-update-key.pem");
if (!existsSync(keyFile)) {
  console.error(`No signing key at ${keyFile}. Without it the apps can't update themselves; refusing to upload.`);
  process.exit(1);
}
const message = ["DFW-UPDATE/1", name, version, String(size), sha256].join("\n");
const signature = sign(null, Buffer.from(message), createPrivateKey(readFileSync(keyFile))).toString("base64");
console.log("Signed with the update key.");

const { data: bucket } = await db.storage.getBucket(BUCKET);
if (!bucket) {
  const { error } = await db.storage.createBucket(BUCKET, { public: false });
  if (error) throw new Error(`Could not create bucket ${BUCKET}: ${error.message}`);
  console.log(`Created private bucket ${BUCKET}.`);
} else if (bucket.public) {
  throw new Error(`Bucket ${BUCKET} is public; refusing to upload. Make it private first.`);
}

// Supabase caps one file at the project's upload limit (50 MB on the free
// plan), and the installer is bigger, so it's stored in parts. The CRM
// streams the parts back to back as one .exe (GET /api/workspace/installer/download).
const PART = 40 * 1024 * 1024;
const parts = [];
for (let i = 0, n = 1; i < size; i += PART, n++) {
  const path = `${ROOT}/${version}/${name}.part${String(n).padStart(2, "0")}`;
  const chunk = bytes.subarray(i, Math.min(size, i + PART));
  const up = await db.storage.from(BUCKET).upload(path, chunk, { contentType: "application/octet-stream", upsert: true });
  if (up.error) throw new Error(`Upload of ${path} failed: ${up.error.message}`);
  parts.push({ path, size: chunk.length });
  console.log(`Uploaded ${BUCKET}/${path} (${(chunk.length / 1048576).toFixed(1)} MB)`);
}

// Sign it, so the app (0.1.8+) can update itself: the app installs only what
// this key signed. The private key never leaves this PC: it's read from
// DFW_SIGNING_KEY_FILE or %USERPROFILE%\.dfw-signing\workspace-update-key.pem,
// and is never printed. Same message as updateMessage() in src/lib/workspace/installer.ts.
const latest = { version, name, size, sha256, parts, signature, uploaded_at: new Date().toISOString() };
const meta = await db.storage
  .from(BUCKET)
  .upload(`${ROOT}/latest.json`, Buffer.from(JSON.stringify(latest, null, 2)), { contentType: "application/json", upsert: true });
if (meta.error) throw new Error(`latest.json failed: ${meta.error.message}`);
console.log(`${ROOT}/latest.json now points at ${version} (${parts.length} parts). Staff can download it from the CRM.`);
