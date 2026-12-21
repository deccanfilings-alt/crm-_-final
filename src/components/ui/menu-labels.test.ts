// Base UI throws error #31 (and the whole page fails) when a menu label is
// not inside a group. Guard every menu in the app (21 Dec 2026).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith(".tsx") ? [p] : [];
  });
}

describe("menu labels", () => {
  it("every DropdownMenuLabel sits inside a DropdownMenuGroup", () => {
    const bad: string[] = [];
    for (const f of files(join(process.cwd(), "src"))) {
      const src = readFileSync(f, "utf8");
      let depth = 0;
      for (const m of src.matchAll(/<(\/?)DropdownMenu(Group|Label)\b[^>]*?(\/?)>/g)) {
        if (m[2] === "Group") depth += m[1] ? -1 : m[3] ? 0 : 1;
        else if (!m[1] && depth <= 0) bad.push(f);
      }
    }
    expect(bad).toEqual([]);
  });
});
