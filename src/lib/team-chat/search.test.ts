import { describe, it, expect } from "vitest"
import { cleanQuery, ilikePattern, plainText, snippet } from "./search"

describe("team chat search helpers", () => {
  it("cleans the query", () => {
    expect(cleanQuery("  gst   return ")).toBe("gst return")
    expect(cleanQuery("a")).toBeNull()
    expect(cleanQuery(null)).toBeNull()
    expect(cleanQuery("x".repeat(300))?.length).toBe(100)
  })

  it("takes % _ and \\ literally", () => {
    expect(ilikePattern("50%_off\\")).toBe("%50\\%\\_off\\\\%")
    expect(ilikePattern("gst")).toBe("%gst%")
  })

  it("shows contact tags as names", () => {
    expect(plainText("call @{contact:abc-1:Ravi Traders} today")).toBe("call @Ravi Traders today")
  })

  it("cuts a snippet around the match", () => {
    const text = `${"a ".repeat(60)}GSTR-1 filed${" b".repeat(60)}`
    const s = snippet(text, "gstr-1", 10)
    expect(s.match).toBe("GSTR-1")
    expect(s.before.startsWith("…")).toBe(true)
    expect(s.after.endsWith("…")).toBe(true)
    expect(s.before.length).toBeLessThanOrEqual(11)
  })

  it("short text and no match", () => {
    expect(snippet("hello there", "there")).toEqual({ before: "hello ", match: "there", after: "" })
    expect(snippet("hello", "zz")).toEqual({ before: "hello", match: "", after: "" })
  })
})
