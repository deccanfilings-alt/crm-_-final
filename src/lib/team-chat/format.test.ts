import { describe, expect, it } from "vitest"
import { parseInline, splitBlocks, stripFormatting, wrapSelection } from "./format"

describe("parseInline", () => {
  it("reads bold, italic, strike and code", () => {
    expect(parseInline("a *b* _c_ ~d~ `e`")).toEqual([
      { t: "text", v: "a " },
      { t: "b", c: [{ t: "text", v: "b" }] },
      { t: "text", v: " " },
      { t: "i", c: [{ t: "text", v: "c" }] },
      { t: "text", v: " " },
      { t: "s", c: [{ t: "text", v: "d" }] },
      { t: "text", v: " " },
      { t: "code", v: "e" },
    ])
  })

  it("nests marks", () => {
    expect(parseInline("*_x_*")).toEqual([{ t: "b", c: [{ t: "i", c: [{ t: "text", v: "x" }] }] }])
  })

  it("leaves maths, names and loose stars alone", () => {
    for (const s of ["2*3*4", "snake_case_name", "5 * 6 * 7", "* not *", "**", "file_v2_final.pdf"]) {
      expect(parseInline(s)).toEqual([{ t: "text", v: s }])
    }
  })

  it("does not cross lines", () => {
    expect(parseInline("*a\nb*")).toEqual([{ t: "text", v: "*a\nb*" }])
  })

  it("does not format inside code", () => {
    expect(parseInline("`*x*`")).toEqual([{ t: "code", v: "*x*" }])
  })
})

describe("splitBlocks", () => {
  it("finds code blocks", () => {
    expect(splitBlocks("before\n```\nline 1\nline 2\n```\nafter")).toEqual([
      { t: "text", v: "before\n" },
      { t: "pre", v: "line 1\nline 2" },
      { t: "text", v: "\nafter" },
    ])
  })
  it("keeps plain text whole", () => {
    expect(splitBlocks("hi")).toEqual([{ t: "text", v: "hi" }])
  })
})

describe("stripFormatting", () => {
  it("drops the marks", () => {
    expect(stripFormatting("*Due* _today_ `GSTR-3B`")).toBe("Due today GSTR-3B")
  })
})

describe("wrapSelection", () => {
  it("wraps and unwraps", () => {
    const a = wrapSelection("hello world", 6, 11, "*")
    expect(a).toEqual({ value: "hello *world*", start: 7, end: 12 })
    expect(wrapSelection(a.value, a.start, a.end, "*")).toEqual({ value: "hello world", start: 6, end: 11 })
  })
})
