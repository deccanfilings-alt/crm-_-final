import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/flows/admin-client", () => ({ supabaseAdmin: vi.fn() }))
vi.mock("@/lib/notifications/insert", () => ({ insertNotifications: vi.fn() }))

import { callIceServers, cloudflareIce, resetRelayCacheForTests } from "./call-server"

const env = { CLOUDFLARE_TURN_KEY_ID: "key1", CLOUDFLARE_TURN_API_TOKEN: "tok" }
const answer = {
  iceServers: [
    { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] },
    {
      urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"],
      username: "u",
      credential: "c",
    },
  ],
}

beforeEach(() => resetRelayCacheForTests())

describe("call relay (Cloudflare TURN)", () => {
  it("drops port 53 and reads both answer shapes", () => {
    expect(cloudflareIce(answer)).toEqual([
      { urls: ["stun:stun.cloudflare.com:3478"] },
      { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" },
    ])
    expect(cloudflareIce({ iceServers: { urls: "turn:x:3478", username: "a", credential: "b" } })).toEqual([
      { urls: ["turn:x:3478"], username: "a", credential: "b" },
    ])
    expect(cloudflareIce({})).toEqual([])
  })

  it("asks Cloudflare once an hour, with the token", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 }))
    const a = await callIceServers(env, fetchFn as never, 1000)
    expect(a.some((s) => (s.urls as string[]).some((u) => u.startsWith("turns:")))).toBe(true)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://rtc.live.cloudflare.com/v1/turn/keys/key1/credentials/generate-ice-servers")
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok")
    await callIceServers(env, fetchFn as never, 1000 + 30 * 60_000)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    await callIceServers(env, fetchFn as never, 1000 + 61 * 60_000)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it("without the settings, or when Cloudflare fails: plain STUN, never an error", async () => {
    const fetchFn = vi.fn(async () => new Response("no", { status: 401 }))
    expect(await callIceServers({}, fetchFn as never)).toHaveLength(1)
    expect(fetchFn).not.toHaveBeenCalled()
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await callIceServers(env, fetchFn as never)).toHaveLength(1)
    const boom = vi.fn(async () => {
      throw new Error("offline")
    })
    expect(await callIceServers(env, boom as never)).toHaveLength(1)
  })
})
