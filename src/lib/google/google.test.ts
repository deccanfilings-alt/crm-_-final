import { describe, expect, it, vi } from "vitest";

import { getGoogleAccess, GoogleNotConnectedError } from "./connection";
import { ensureChildFolder, safeName, uploadFile } from "./drive";
import { jobFolderNames } from "./job-folder";
import { authUrl, exchangeCode, GoogleAuthError, googleConfig, hasDriveScope } from "./oauth";
import { createSheet, parseCsv, sheetTitle } from "./sheets";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("oauth", () => {
  const cfg = googleConfig({ GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec", APP_URL: "https://crm.example.com/" });
  it("redirects back to the CRM's own address", () => {
    expect(cfg).toMatchObject({ configured: true, redirectUri: "https://crm.example.com/api/google/callback" });
    expect(googleConfig({}).configured).toBe(false);
  });
  it("asks only for drive.file (no Gmail), offline, with the state", () => {
    const u = new URL(authUrl(cfg, "st8"));
    expect(u.searchParams.get("scope")).toBe("openid email https://www.googleapis.com/auth/drive.file");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("state")).toBe("st8");
    expect(u.searchParams.get("scope")).not.toMatch(/gmail|drive(\s|$)|drive\.readonly/);
  });
  it("knows when the Drive box wasn't ticked", () => {
    expect(hasDriveScope("openid email")).toBe(false);
    expect(hasDriveScope("email https://www.googleapis.com/auth/drive.file openid")).toBe(true);
  });
  it("flags invalid_grant as revoked", async () => {
    const f = vi.fn().mockResolvedValue(json({ error: "invalid_grant" }, 400));
    await expect(exchangeCode(cfg, "c", f)).rejects.toMatchObject({ revoked: true });
    await expect(exchangeCode(cfg, "c", f)).rejects.toBeInstanceOf(GoogleAuthError);
  });
});

describe("getGoogleAccess", () => {
  const cfg = googleConfig({ GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec" });
  const crypto = { encrypt: (s: string) => `enc(${s})`, decrypt: (s: string) => s.replace(/^enc\((.*)\)$/, "$1") };
  function db(row: Record<string, unknown> | null) {
    const updates: Record<string, unknown>[] = [];
    const sel = { eq: () => sel, maybeSingle: () => Promise.resolve({ data: row, error: null }) };
    const admin = {
      from: () => ({
        select: () => sel,
        update: (u: Record<string, unknown>) => (updates.push(u), { eq: () => Promise.resolve({ error: null }) }),
      }),
    };
    return { admin: admin as never, updates };
  }
  const now = new Date("2026-12-09T10:00:00Z");
  it("uses the saved token while it's fresh", async () => {
    const { admin } = db({ id: "g1", status: "active", refresh_token_enc: "enc(r)", access_token_enc: "enc(a1)", access_expires_at: "2026-12-09T10:30:00Z", drive_folder_id: "f" });
    const f = vi.fn();
    expect(await getGoogleAccess(admin, "u", crypto, { cfg, fetchImpl: f, now })).toMatchObject({ token: "a1", driveFolderId: "f" });
    expect(f).not.toHaveBeenCalled();
  });
  it("refreshes an expired token and saves it encrypted", async () => {
    const { admin, updates } = db({ id: "g1", status: "active", refresh_token_enc: "enc(r)", access_token_enc: "enc(old)", access_expires_at: "2026-12-09T09:00:00Z" });
    const f = vi.fn().mockResolvedValue(json({ access_token: "a2", expires_in: 3600 }));
    expect((await getGoogleAccess(admin, "u", crypto, { cfg, fetchImpl: f, now })).token).toBe("a2");
    expect(updates[0].access_token_enc).toBe("enc(a2)");
  });
  it("marks the connection stopped when Google access was removed", async () => {
    const { admin, updates } = db({ id: "g1", status: "active", refresh_token_enc: "enc(r)", access_token_enc: null, access_expires_at: null });
    const f = vi.fn().mockResolvedValue(json({ error: "invalid_grant" }, 400));
    await expect(getGoogleAccess(admin, "u", crypto, { cfg, fetchImpl: f, now })).rejects.toBeInstanceOf(GoogleNotConnectedError);
    expect(updates[0]).toMatchObject({ status: "error" });
  });
  it("not connected / server not set up", async () => {
    await expect(getGoogleAccess(db(null).admin, "u", crypto, { cfg, now })).rejects.toBeInstanceOf(GoogleNotConnectedError);
    const row = { id: "g1", account_id: "acc", status: "active", refresh_token_enc: "enc(r)" };
    await expect(getGoogleAccess(db(row).admin, "u", crypto, { cfg: googleConfig({}), now })).rejects.toThrow(/isn't set up/);
    const loadCfg = vi.fn().mockResolvedValue(googleConfig({}));
    await expect(getGoogleAccess(db(row).admin, "u", crypto, { loadCfg, now })).rejects.toThrow(/Team Leader adds it/);
    expect(loadCfg).toHaveBeenCalledWith("acc");
  });
});

describe("sheets", () => {
  it("parses CSV with quotes, commas, newlines and a BOM", () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n"multi\nline",\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"'],
      ["multi\nline", ""],
    ]);
  });
  it("titles", () => {
    expect(sheetTitle("  Jobs\n2026 ")).toBe("Jobs 2026");
    expect(sheetTitle(null)).toBe("DF CRM export");
  });
  it("writes values RAW (no formulas run) and files it in DF CRM", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
      if (url.endsWith("/spreadsheets")) return json({ spreadsheetId: "S1", spreadsheetUrl: "https://docs.google.com/spreadsheets/d/S1/edit", sheets: [{ properties: { sheetId: 0 } }] });
      if (url.includes("/files/F1?fields=id,trashed")) return json({ id: "F1", trashed: false });
      if (url.includes("/files/S1?fields=parents")) return json({ parents: ["root"] });
      return json({});
    }) as unknown as typeof fetch;
    const out = await createSheet({ token: "t", connectionId: "g", driveFolderId: "F1" }, "Jobs", [["=1+1", "b"]], async () => {}, f);
    expect(out.url).toContain("S1");
    const put = calls.find((c) => c.method === "PUT")!;
    expect(put.url).toContain("valueInputOption=RAW");
    expect(JSON.parse(put.body!)).toEqual({ values: [["=1+1", "b"]] });
    expect(calls.some((c) => c.method === "PATCH" && c.url.includes("addParents=F1") && c.url.includes("removeParents=root"))).toBe(true);
  });
});

describe("drive", () => {
  it("safe folder names", () => {
    expect(safeName("A/B\\C\n")).toBe("A B C");
    expect(safeName("  ", "x")).toBe("x");
    expect(jobFolderNames({ website_order_id: "1234", service_name: "GST filing" }, "Ravi / Co")).toEqual(["Ravi Co", "1234 – GST filing"]);
    expect(jobFolderNames({ website_order_id: null, service_name: null }, null)).toEqual(["No client", "Job"]);
  });
  it("escapes quotes in the folder search", async () => {
    const f = vi.fn().mockResolvedValue(json({ files: [{ id: "X" }] }));
    expect(await ensureChildFolder("t", "P", "O'Brien", f as never)).toBe("X");
    expect(decodeURIComponent(String(f.mock.calls[0][0]))).toContain("name = 'O\\'Brien'");
  });
  it("uploads with a resumable session", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { location: "https://upload/session1" } }))
      .mockResolvedValueOnce(json({ id: "FILE", webViewLink: "https://drive.google.com/file/d/FILE/view" }));
    const r = await uploadFile("t", "FOLDER", "a.pdf", "application/pdf", new ArrayBuffer(3), f as never);
    expect(r.id).toBe("FILE");
    expect(f.mock.calls[1][0]).toBe("https://upload/session1");
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ name: "a.pdf", parents: ["FOLDER"] });
  });
});

describe("Google key from Settings", async () => {
  const { loadGoogleConfig } = await import("./app-settings");
  const { isValidClientId, isValidClientSecret } = await import("./oauth");
  const admin = (row: Record<string, unknown> | null) =>
    ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row, error: null }) }) }) }) }) as never;
  const dec = (s: string) => s.replace(/^enc:/, "");
  it("Settings win over the environment", async () => {
    const cfg = await loadGoogleConfig(admin({ client_id: "1-a.apps.googleusercontent.com", client_secret_enc: "enc:GOCSPX-abc" }), "acc", dec, {
      GOOGLE_CLIENT_ID: "env.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "envsecret",
    });
    expect(cfg).toMatchObject({ source: "settings", clientId: "1-a.apps.googleusercontent.com", clientSecret: "GOCSPX-abc", configured: true });
  });
  it("falls back to the environment, else not set up", async () => {
    expect(await loadGoogleConfig(admin(null), "acc", dec, { GOOGLE_CLIENT_ID: "e.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "s" })).toMatchObject({ source: "env" });
    expect(await loadGoogleConfig(admin(null), "acc", dec, {})).toMatchObject({ source: "none", configured: false });
    const broken = await loadGoogleConfig(admin({ client_id: "x.apps.googleusercontent.com", client_secret_enc: "bad" }), "acc", () => {
      throw new Error("bad key");
    }, {});
    expect(broken.source).toBe("none");
  });
  it("checks the pasted values", () => {
    expect(isValidClientId("123456-abc.apps.googleusercontent.com")).toBe(true);
    expect(isValidClientId("https://evil.example.com")).toBe(false);
    expect(isValidClientSecret("GOCSPX-AbCdEfGhIjKlMnOpQrStUvWx")).toBe(true);
    expect(isValidClientSecret("short")).toBe(false);
  });
});
