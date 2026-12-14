import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { DEFAULT_CUSTOMIZABLE_HREFS } from "@/hooks/use-sidebar-preferences";

const state = vi.hoisted(() => ({ role: "agent", pinned: [] as string[], path: "/jobs" }));

vi.mock("next/navigation", () => ({ usePathname: () => state.path }));
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    profile: { full_name: "Test", email: "t@example.com" },
    profileLoading: false,
    account: { name: "Deccan Filings" },
    accountRole: state.role,
    signOut: () => undefined,
  }),
}));
vi.mock("@/hooks/use-total-unread", () => ({ useTotalUnread: () => 3 }));
vi.mock("@/hooks/use-sidebar-preferences", async (orig) => ({
  ...(await orig<typeof import("@/hooks/use-sidebar-preferences")>()),
  useSidebarPreferences: () => ({
    order: DEFAULT_CUSTOMIZABLE_HREFS,
    pinned: state.pinned,
    isCustomizing: false,
    setIsCustomizing: () => undefined,
    reorder: () => undefined,
    togglePin: () => undefined,
    resetToDefault: () => undefined,
    hasCustomization: false,
  }),
}));
vi.mock("@/components/brand/brand-mark", () => ({ BrandMark: () => null }));

import { Sidebar } from "./sidebar";

const text = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
const order = (html: string, words: string[]) => words.map((w) => text(html).indexOf(`|${w}|`));

describe("Sidebar categories", () => {
  it("shows the approved categories, in order, with their items", () => {
    state.role = "admin";
    const html = renderToString(<Sidebar />);
    const pos = order(html, [
      "Dashboard",
      "Communication", "Inbox", "Team Chat", "Broadcasts",
      "Clients &amp; Sales", "Contacts", "Pipelines", "Billing",
      "Work", "Tasks", "Compliance", "Needs an owner", "Jobs",
      "Productivity", "Attendance", "Workspace",
      "Automation", "Automations", "Flows", "Knowledge",
      "Settings",
    ]);
    expect(pos.every((p) => p >= 0), JSON.stringify(pos)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  it("Tasks, Team and Compliance for everyone, and Needs an owner (14 Dec 2026)", () => {
    state.role = "agent";
    const t = text(renderToString(<Sidebar />));
    expect(t).toContain("|Tasks|");
    expect(t).toContain("|Team|");
    expect(t).toContain("|Compliance|");
    expect(t).toContain("|Needs an owner|");
    expect(t).not.toContain("To assign");
    expect(t).not.toContain("Action Items");
  });

  it("pinned items sit above the categories", () => {
    state.role = "agent";
    state.pinned = ["/workspace"];
    const [pinned, ws, comm] = order(renderToString(<Sidebar />), ["Pinned", "Workspace", "Communication"]);
    expect(pinned).toBeGreaterThan(0);
    expect(ws).toBeGreaterThan(pinned);
    expect(comm).toBeGreaterThan(ws);
    state.pinned = [];
  });
});
