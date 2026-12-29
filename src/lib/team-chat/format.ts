// WhatsApp-style text formatting for Team Chat messages:
//   *bold*  _italic_  ~strike~  `code`  and ```code block```
// A marker only counts at a word edge with no space just inside it (so
// 2*3*4, snake_case_names and "5 * 6" stay as typed), on one line.

export type FmtNode =
  | { t: "text"; v: string }
  | { t: "code"; v: string }
  | { t: "b" | "i" | "s"; c: FmtNode[] }

const MARK: Record<string, "b" | "i" | "s"> = { "*": "b", _: "i", "~": "s" }
const WORD = /[\p{L}\p{N}]/u

function push(out: FmtNode[], v: string) {
  if (!v) return
  const last = out[out.length - 1]
  if (last?.t === "text") last.v += v
  else out.push({ t: "text", v })
}

/** Inline formatting inside one piece of text. */
export function parseInline(text: string): FmtNode[] {
  const out: FmtNode[] = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    const prev = i > 0 ? text[i - 1] : ""
    const atEdge = !prev || !WORD.test(prev)

    if (ch === "`") {
      const j = text.indexOf("`", i + 1)
      if (j > i + 1 && !text.slice(i + 1, j).includes("\n")) {
        out.push({ t: "code", v: text.slice(i + 1, j) })
        i = j + 1
        continue
      }
    } else if (MARK[ch] && atEdge && text[i + 1] && !/\s/.test(text[i + 1]) && text[i + 1] !== ch) {
      let j = i + 2
      let found = -1
      while (j < text.length && text[j] !== "\n") {
        if (text[j] === ch && !/\s/.test(text[j - 1]) && (j + 1 >= text.length || !WORD.test(text[j + 1]))) {
          found = j
          break
        }
        j++
      }
      if (found > 0) {
        out.push({ t: MARK[ch], c: parseInline(text.slice(i + 1, found)) })
        i = found + 1
        continue
      }
    }
    push(out, ch)
    i++
  }
  return out
}

export type Block = { t: "text"; v: string } | { t: "pre"; v: string }

/** Split out ```code blocks``` (shown as-is, in a box). */
export function splitBlocks(text: string): Block[] {
  const out: Block[] = []
  const re = /```\n?([\s\S]*?)\n?```/g
  let last = 0
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ t: "text", v: text.slice(last, m.index) })
    out.push({ t: "pre", v: m[1] })
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push({ t: "text", v: text.slice(last) })
  return out.length ? out : [{ t: "text", v: "" }]
}

/** Text without formatting marks (for alerts, search snippets, pinned bar). */
export function stripFormatting(text: string): string {
  const flat = (nodes: FmtNode[]): string =>
    nodes.map((n) => (n.t === "text" || n.t === "code" ? n.v : flat(n.c))).join("")
  return splitBlocks(text)
    .map((b) => (b.t === "pre" ? b.v : flat(parseInline(b.v))))
    .join(" ")
}

/** Wrap the selected text with a marker (Ctrl+B etc.); returns the new text and selection. */
export function wrapSelection(
  value: string,
  start: number,
  end: number,
  mark: string,
): { value: string; start: number; end: number } {
  const sel = value.slice(start, end)
  // Toggle off when the selection is already wrapped.
  if (value.slice(start - mark.length, start) === mark && value.slice(end, end + mark.length) === mark) {
    return {
      value: value.slice(0, start - mark.length) + sel + value.slice(end + mark.length),
      start: start - mark.length,
      end: end - mark.length,
    }
  }
  return {
    value: value.slice(0, start) + mark + sel + mark + value.slice(end),
    start: start + mark.length,
    end: end + mark.length,
  }
}
