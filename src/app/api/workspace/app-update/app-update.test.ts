import { generateKeyPairSync, sign, verify } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseInstallerMeta, updateMessage } from "@/lib/workspace/installer";

const state = vi.hoisted(() => ({ device: true as boolean, meta: "" as string | null }));

vi.mock("@/lib/workspace/tokens", () => ({
  deviceFromRequest: async () => (state.device ? { id: "d1", account_id: "acc", user_id: "u1" } : null),
}));
vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    storage: {
      from: () => ({
        download: async () => (state.meta === null ? { data: null, error: { message: "nf" } } : { data: new Blob([state.meta]), error: null }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed/${path}` }, error: null }),
      }),
    },
  }),
}));

import { GET } from "./route";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const base = {
  version: "0.1.8",
  name: "DF-Workspace-Setup-0.1.8.exe",
  size: 7,
  sha256: "b".repeat(64),
  parts: [
    { path: "installers/0.1.8/DF-Workspace-Setup-0.1.8.exe.part01", size: 4 },
    { path: "installers/0.1.8/DF-Workspace-Setup-0.1.8.exe.part02", size: 3 },
  ],
};
const signature = sign(null, Buffer.from(updateMessage(base)), privateKey).toString("base64");

beforeEach(() => {
  state.device = true;
  state.meta = JSON.stringify({ ...base, signature });
});

const req = () => new Request("http://x/api/workspace/app-update", { headers: { authorization: "Bearer dfw_x" } });

describe("update signing", () => {
  it("keeps a valid signature and drops a malformed one", () => {
    expect(parseInstallerMeta(JSON.stringify({ ...base, signature }))?.signature).toBe(signature);
    expect(parseInstallerMeta(JSON.stringify({ ...base, signature: "nope" }))?.signature).toBeNull();
    expect(parseInstallerMeta(JSON.stringify(base))?.signature).toBeNull();
  });

  it("signs exactly the name, version, size and checksum", () => {
    expect(updateMessage(base)).toBe(`DFW-UPDATE/1\n${base.name}\n0.1.8\n7\n${base.sha256}`);
    expect(verify(null, Buffer.from(updateMessage(base)), publicKey, Buffer.from(signature, "base64"))).toBe(true);
    expect(verify(null, Buffer.from(updateMessage({ ...base, size: 8 })), publicKey, Buffer.from(signature, "base64"))).toBe(false);
  });
});

describe("GET /api/workspace/app-update", () => {
  it("needs a paired device", async () => {
    state.device = false;
    expect((await GET(req())).status).toBe(401);
  });

  it("gives the signed update with links to each part, in order", async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      version: "0.1.8",
      name: base.name,
      size: 7,
      sha256: base.sha256,
      signature,
      parts: [
        { url: `https://signed/${base.parts[0].path}`, size: 4 },
        { url: `https://signed/${base.parts[1].path}`, size: 3 },
      ],
    });
  });

  it("offers nothing unsigned (older uploads) or missing", async () => {
    state.meta = JSON.stringify(base);
    expect((await GET(req())).status).toBe(404);
    state.meta = null;
    expect((await GET(req())).status).toBe(404);
  });
});
