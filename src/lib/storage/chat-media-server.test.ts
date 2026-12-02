import { beforeEach, describe, expect, it, vi } from "vitest";

const sign = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; ttl: number }>,
  error: null as null | { message: string },
}));

vi.mock("@/lib/flows/admin-client", () => ({
  supabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, ttl: number) => {
          sign.calls.push({ path, ttl });
          if (sign.error) return { data: null, error: sign.error };
          return { data: { signedUrl: `https://signed/${bucket}/${path}?ttl=${ttl}` }, error: null };
        },
      }),
    },
  }),
}));

import {
  ChatMediaAccessError,
  resolveChatMediaLink,
  resolveChatMediaLinkOrNull,
  signChatMediaFields,
} from "./chat-media-server";

const SB = "https://abcd.supabase.co";
const ACC = "11111111-2222-4333-8444-555555555555";
const OTHER = "99999999-2222-4333-8444-555555555555";
const ref = (acc: string) =>
  `${SB}/storage/v1/object/public/chat-media/account-${acc}/1-photo.jpg`;

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SB;
  sign.calls = [];
  sign.error = null;
});

describe("resolveChatMediaLink", () => {
  it("signs the account's own file for an hour", async () => {
    const url = await resolveChatMediaLink(ref(ACC), ACC);
    expect(url).toBe(`https://signed/chat-media/account-${ACC}/1-photo.jpg?ttl=3600`);
    expect(sign.calls).toEqual([{ path: `account-${ACC}/1-photo.jpg`, ttl: 3600 }]);
  });

  it("passes external links through without signing", async () => {
    expect(await resolveChatMediaLink("https://cdn.example.com/a.jpg", ACC)).toBe(
      "https://cdn.example.com/a.jpg",
    );
    expect(sign.calls).toHaveLength(0);
  });

  it("refuses another account's file, or no account at all", async () => {
    await expect(resolveChatMediaLink(ref(OTHER), ACC)).rejects.toBeInstanceOf(ChatMediaAccessError);
    await expect(resolveChatMediaLink(ref(ACC), undefined)).rejects.toBeInstanceOf(ChatMediaAccessError);
    expect(sign.calls).toHaveLength(0);
  });
});

describe("display helpers", () => {
  it("resolveChatMediaLinkOrNull returns null instead of throwing", async () => {
    expect(await resolveChatMediaLinkOrNull(ref(OTHER), ACC)).toBeNull();
    sign.error = { message: "boom" };
    expect(await resolveChatMediaLinkOrNull(ref(ACC), ACC)).toBeNull();
    expect(await resolveChatMediaLinkOrNull(null, ACC)).toBeNull();
  });

  it("signChatMediaFields signs only the named string fields and copies the object", async () => {
    const input = { logo: ref(ACC), stamp: "https://cdn.example.com/s.png", name: "Deccan", empty: null };
    const out = await signChatMediaFields(input, ["logo", "stamp", "empty"], ACC);
    expect(out.logo).toContain("https://signed/");
    expect(out.stamp).toBe("https://cdn.example.com/s.png");
    expect(out.name).toBe("Deccan");
    expect(out.empty).toBeNull();
    expect(input.logo).toBe(ref(ACC));
  });
});
