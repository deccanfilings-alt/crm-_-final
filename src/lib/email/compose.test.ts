import { describe, expect, it } from "vitest";
import { buildMessageEmail, checkAttachments, cleanFileName, quoteEmail, replySubject } from "./compose";

describe("buildMessageEmail", () => {
  it("keeps line breaks, escapes HTML and makes links clickable", () => {
    const { html, text } = buildMessageEmail("Dear Ravi,\r\n\r\nPlease see https://crm.example.com/q/1.\n<b>Thanks</b> & regards ");
    expect(text).toBe("Dear Ravi,\n\nPlease see https://crm.example.com/q/1.\n<b>Thanks</b> & regards");
    expect(html).toContain("Dear Ravi,<br><br>Please see");
    expect(html).toContain('<a href="https://crm.example.com/q/1">https://crm.example.com/q/1</a>.');
    expect(html).toContain("&lt;b&gt;Thanks&lt;/b&gt; &amp; regards");
    expect(html).not.toContain("<b>");
  });
});

describe("checkAttachments", () => {
  const mb = 1024 * 1024;
  it("allows up to 5 files and 8 MB", () => {
    expect(checkAttachments([])).toBeNull();
    expect(checkAttachments([{ name: "GSTR-3B.pdf", size: 3 * mb }, { name: "sheet.xlsx", size: 5 * mb }])).toBeNull();
  });
  it("explains what's wrong", () => {
    expect(checkAttachments(Array.from({ length: 6 }, (_, i) => ({ name: `${i}.pdf`, size: 1 })))).toBe("Up to 5 files per email");
    expect(checkAttachments([{ name: "a.pdf", size: 5 * mb }, { name: "b.pdf", size: 4 * mb }])).toBe("The files come to 9.0 MB: the limit is 8 MB in all");
    expect(checkAttachments([{ name: "setup.EXE", size: 10 }])).toMatch(/can't be sent/);
  });
});

describe("reply helpers", () => {
  it("adds Re: once", () => {
    expect(replySubject("GST documents")).toBe("Re: GST documents");
    expect(replySubject("RE: GST documents")).toBe("RE: GST documents");
    expect(replySubject(null)).toBe("");
  });
  it("quotes the received email", () => {
    const q = quoteEmail({ sent_at: "2027-01-02T04:35:00Z", from_name: "Ravi", from_address: "ravi@example.com", snippet: null }, "Hi\r\nDocs attached");
    expect(q.split("\n").slice(1)).toEqual(["> Hi", "> Docs attached"]);
    expect(q).toMatch(/^On 2 Jan 2027, .* Ravi <ravi@example.com> wrote:/);
  });
  it("cleans file names", () => {
    expect(cleanFileName('a"b\\c/d\r\n.pdf')).toBe("a b c d .pdf");
    expect(cleanFileName("  ")).toBe("attachment");
  });
});
