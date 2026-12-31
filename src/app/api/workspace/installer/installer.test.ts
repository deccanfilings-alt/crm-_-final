import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseInstallerMeta } from "@/lib/workspace/installer";

const SHA = "a".repeat(64);
const meta = (o: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: "0.1.3",
    name: "DF-Workspace-Setup-0.1.3.exe",
    size: 7,
    sha256: SHA,
    parts: [
      { path: "installers/0.1.3/DF-Workspace-Setup-0.1.3.exe.part01", size: 4 },
      { path: "installers/0.1.3/DF-Workspace-Setup-0.1.3.exe.part02", size: 3 },
    ],
    ...o,
  });

const state = vi.hoisted(() => ({ signedIn: true, meta: "" as string | null, signed: [] as string[], asked: [] as string[] }));
const req = (q = "") => new Request(`http://x/api/workspace/installer${q}`);
const macMeta = () =>
  JSON.stringify({
    version: "0.1.19",
    name: "DF-Workspace-0.1.19-mac.dmg",
    size: 7,
    sha256: SHA,
    parts: [
      { path: "installers/mac/0.1.19/DF-Workspace-0.1.19-mac.dmg.part01", size: 4 },
      { path: "installers/mac/0.1.19/DF-Workspace-0.1.19-mac.dmg.part02", size: 3 },
    ],
  });

vi.mock("@/lib/auth/account", async () => {
  const { NextResponse } = await import("next/server");
  return {
    requireRole: async () => {
      if (!state.signedIn) throw Object.assign(new Error("Unauthorized"), { status: 401 });
      return { userId: "me", accountId: "acc", role: "viewer" };
    },
    toErrorResponse: (e: { status?: number; message?: string }) => NextResponse.json({ error: e.message }, { status: e.status ?? 500 }),
  };
});
vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe("workspace-app");
        return {
          download: async (path: string) => (state.asked.push(path), 0) || (state.meta === null ? { data: null, error: { message: "not found" } } : { data: new Blob([state.meta]), error: null }),
          createSignedUrl: async (path: string) => {
            state.signed.push(path);
            return { data: { signedUrl: `https://signed/${path}` }, error: null };
          },
        };
      },
    },
  }),
}));

import { GET as info } from "./route";
import { GET as download } from "./download/route";

beforeEach(() => {
  state.signedIn = true;
  state.meta = meta();
  state.signed = [];
  state.asked = [];
  vi.stubGlobal("fetch", async (url: string) => new Response(url.endsWith("part01") ? "ABCD" : "EFG"));
});

describe("parseInstallerMeta", () => {
  it("accepts a consistent file", () => {
    expect(parseInstallerMeta(meta())?.parts).toHaveLength(2);
  });
  it("refuses bad or inconsistent metadata", () => {
    expect(parseInstallerMeta("{")).toBeNull();
    expect(parseInstallerMeta(meta({ size: 8 }))).toBeNull(); // parts don't add up
    expect(parseInstallerMeta(meta({ name: "evil.exe" }))).toBeNull();
    expect(parseInstallerMeta(meta({ parts: [{ path: "../secrets", size: 7 }] }))).toBeNull();
    expect(parseInstallerMeta(meta({ parts: [{ path: "installers/0.1.2/x", size: 7 }] }))).toBeNull(); // other version's folder
    expect(parseInstallerMeta(meta({ sha256: "nope" }))).toBeNull();
  });
});

describe("Mac", () => {
  it("reads the Mac file from its own folder, and serves it as a .dmg", async () => {
    state.meta = macMeta();
    const res = await info(req("?platform=mac"));
    expect(await res.json()).toMatchObject({ version: "0.1.19", download_url: "/api/workspace/installer/download?platform=mac" });
    expect(state.asked).toEqual(["installers/mac/latest.json"]);
    const dl = await download(req("?platform=mac"));
    expect(dl.headers.get("content-type")).toBe("application/x-apple-diskimage");
    expect(dl.headers.get("content-disposition")).toBe('attachment; filename="DF-Workspace-0.1.19-mac.dmg"');
    expect(await dl.text()).toBe("ABCDEFG");
  });
  it("a Windows file can't pass as the Mac one, or the other way round", () => {
    expect(parseInstallerMeta(meta(), "mac")).toBeNull();
    expect(parseInstallerMeta(macMeta(), "windows")).toBeNull();
    expect(parseInstallerMeta(macMeta(), "mac")?.name).toBe("DF-Workspace-0.1.19-mac.dmg");
  });
});

describe("GET /api/workspace/installer", () => {
  it("tells signed-in staff what's available", async () => {
    const res = await info(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ version: "0.1.3", size: 7, download_url: "/api/workspace/installer/download" });
  });
  it("404 when nothing is uploaded; 401 when signed out", async () => {
    state.meta = null;
    expect((await info(req())).status).toBe(404);
    state.signedIn = false;
    expect((await info(req())).status).toBe(401);
  });
});

describe("GET /api/workspace/installer/download", () => {
  it("streams the parts back to back as one .exe", async () => {
    const res = await download(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="DF-Workspace-Setup-0.1.3.exe"');
    expect(res.headers.get("content-length")).toBe("7");
    expect(await res.text()).toBe("ABCDEFG");
    expect(state.signed).toHaveLength(2);
  });
  it("signed out: 401 and no links made", async () => {
    state.signedIn = false;
    expect((await download(req())).status).toBe(401);
    expect(state.signed).toHaveLength(0);
  });
  it("404 when nothing is uploaded", async () => {
    state.meta = null;
    expect((await download(req())).status).toBe(404);
  });
});
