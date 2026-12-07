import { describe, expect, it } from "vitest";
import { DEFAULT_CUSTOMIZABLE_HREFS } from "@/hooks/use-sidebar-preferences";
import { NAV_GROUPS, buildNavGroups, canReorder, groupOf } from "./sidebar-groups";

const all = () => true;

describe("sidebar categories", () => {
  it("every menu item has exactly one category", () => {
    for (const h of DEFAULT_CUSTOMIZABLE_HREFS) {
      expect(NAV_GROUPS.filter((g) => g.hrefs.includes(h)), h).toHaveLength(1);
    }
  });

  it("matches the approved layout by default", () => {
    const { pinned, groups } = buildNavGroups(DEFAULT_CUSTOMIZABLE_HREFS, [], all);
    expect(pinned).toEqual([]);
    expect(groups.map((g) => [g.label, g.hrefs])).toEqual([
      ["Communication", ["/inbox", "/team-chat", "/broadcasts"]],
      ["Clients & Sales", ["/contacts", "/pipelines", "/billing"]],
      ["Work", ["/to-assign", "/jobs", "/action-items", "/team-action-items"]],
      ["Productivity", ["/attendance", "/workspace"]],
      ["Automation", ["/automations", "/flows", "/knowledge-bases"]],
    ]);
  });

  it("keeps the saved order inside a category, Inbox always first", () => {
    const order = ["/broadcasts", "/team-chat", "/inbox", "/billing", "/contacts"];
    const { groups } = buildNavGroups(order, [], all);
    expect(groups[0].hrefs).toEqual(["/inbox", "/broadcasts", "/team-chat"]);
    expect(groups[1].hrefs.slice(0, 2)).toEqual(["/billing", "/contacts"]);
  });

  it("pinned items move to Pinned and aren't repeated", () => {
    const { pinned, groups } = buildNavGroups(DEFAULT_CUSTOMIZABLE_HREFS, ["/jobs", "/inbox"], all);
    expect(pinned).toEqual(["/jobs"]); // Inbox can't be pinned
    expect(groups.find((g) => g.id === "work")?.hrefs).toEqual(["/to-assign", "/action-items", "/team-action-items"]);
  });

  it("hides what the person can't see, and empty categories", () => {
    const hidden = new Set(["/team-action-items", "/attendance", "/workspace"]);
    const { groups } = buildNavGroups(DEFAULT_CUSTOMIZABLE_HREFS, [], (h) => !hidden.has(h));
    expect(groups.find((g) => g.id === "work")?.hrefs).not.toContain("/team-action-items");
    expect(groups.find((g) => g.id === "productivity")).toBeUndefined();
  });

  it("new items without a category go to More", () => {
    const { groups } = buildNavGroups([...DEFAULT_CUSTOMIZABLE_HREFS, "/new-thing"], [], all);
    expect(groups.at(-1)).toEqual({ id: "more", label: "More", hrefs: ["/new-thing"] });
  });

  it("reordering only within a category", () => {
    expect(canReorder("/contacts", "/billing", [])).toBe(true);
    expect(canReorder("/contacts", "/jobs", [])).toBe(false);
    expect(canReorder("/team-chat", "/inbox", [])).toBe(false);
    expect(canReorder("/jobs", "/flows", ["/jobs", "/flows"])).toBe(true);
    expect(canReorder("/jobs", "/action-items", ["/jobs"])).toBe(false);
    expect(groupOf("/workspace")).toBe("productivity");
  });
});
