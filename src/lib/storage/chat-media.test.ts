import { describe, expect, it } from "vitest";

import {
  CHAT_MEDIA_PROXY_PREFIX,
  chatMediaAccountId,
  chatMediaPathFromUrl,
  isSafeChatMediaPath,
  toChatMediaDisplayUrl,
} from "./chat-media";

const SB = "https://abcd.supabase.co";
const ACC = "11111111-2222-4333-8444-555555555555";
const PATH = `account-${ACC}/1700000000000-photo.jpg`;
const PUBLIC_URL = `${SB}/storage/v1/object/public/chat-media/${PATH}`;

describe("chatMediaPathFromUrl", () => {
  it("reads the path from stored public, signed and proxy URLs, and bare paths", () => {
    expect(chatMediaPathFromUrl(PUBLIC_URL, SB)).toBe(PATH);
    expect(
      chatMediaPathFromUrl(`${SB}/storage/v1/object/sign/chat-media/${PATH}?token=abc`, SB),
    ).toBe(PATH);
    expect(chatMediaPathFromUrl(`${CHAT_MEDIA_PROXY_PREFIX}${PATH}`, SB)).toBe(PATH);
    expect(chatMediaPathFromUrl(PATH, SB)).toBe(PATH);
  });

  it("decodes percent-encoded names", () => {
    const enc = `${SB}/storage/v1/object/public/chat-media/account-${ACC}/a%20b.pdf`;
    expect(chatMediaPathFromUrl(enc, SB)).toBe(`account-${ACC}/a b.pdf`);
  });

  it("ignores other hosts, other buckets and non-URLs", () => {
    expect(chatMediaPathFromUrl(PUBLIC_URL.replace(SB, "https://evil.example"), SB)).toBeNull();
    expect(chatMediaPathFromUrl(PUBLIC_URL.replace("chat-media", "flow-media"), SB)).toBeNull();
    expect(chatMediaPathFromUrl("https://cdn.example.com/x.jpg", SB)).toBeNull();
    expect(chatMediaPathFromUrl("/api/whatsapp/media/123", SB)).toBeNull();
    expect(chatMediaPathFromUrl("", SB)).toBeNull();
    expect(chatMediaPathFromUrl(null, SB)).toBeNull();
  });

  it("rejects traversal and malformed account folders", () => {
    expect(chatMediaPathFromUrl(`${CHAT_MEDIA_PROXY_PREFIX}account-${ACC}/../x`, SB)).toBeNull();
    expect(chatMediaPathFromUrl(`${CHAT_MEDIA_PROXY_PREFIX}account-${ACC}/%2e%2e/x`, SB)).toBeNull();
    expect(chatMediaPathFromUrl(`${CHAT_MEDIA_PROXY_PREFIX}account-nope/x.jpg`, SB)).toBeNull();
    expect(chatMediaPathFromUrl(`${CHAT_MEDIA_PROXY_PREFIX}account-${ACC}`, SB)).toBeNull();
  });
});

describe("chatMediaAccountId / isSafeChatMediaPath", () => {
  it("extracts the lower-cased account id", () => {
    expect(chatMediaAccountId(PATH)).toBe(ACC);
    expect(chatMediaAccountId(PATH.toUpperCase().replace("ACCOUNT-", "account-"))).toBe(ACC);
    expect(chatMediaAccountId("account-x/y")).toBeNull();
  });

  it("flags unsafe paths", () => {
    expect(isSafeChatMediaPath(PATH)).toBe(true);
    expect(isSafeChatMediaPath(`account-${ACC}/./x`)).toBe(false);
    expect(isSafeChatMediaPath(`/account-${ACC}/x`)).toBe(false);
  });
});

describe("toChatMediaDisplayUrl", () => {
  it("routes chat-media references through the proxy and leaves others alone", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = SB;
    expect(toChatMediaDisplayUrl(PUBLIC_URL)).toBe(`${CHAT_MEDIA_PROXY_PREFIX}${PATH}`);
    expect(toChatMediaDisplayUrl(`${SB}/storage/v1/object/public/chat-media/account-${ACC}/a%20b.pdf`)).toBe(
      `${CHAT_MEDIA_PROXY_PREFIX}account-${ACC}/a%20b.pdf`,
    );
    expect(toChatMediaDisplayUrl("/api/whatsapp/media/99")).toBe("/api/whatsapp/media/99");
    expect(toChatMediaDisplayUrl(null)).toBeNull();
  });
});
