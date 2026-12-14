// Sidebar categories (approved 5 Dec 2026). Pure: works out what goes in
// each category from the person's saved order and pins.
//
//   (top)            Dashboard
//   Communication    Inbox, Emails, Team Chat, Broadcasts
//   Clients & Sales  Contacts, Pipelines, Billing
//   Work             Tasks, Team, Compliance, Needs an owner (/to-assign), Jobs
//   Productivity     Attendance, Workspace, Monthly report, Drive & Sheets
//   Automation       Automations, Flows, Knowledge
//   (bottom)         Settings
//
// Pinned items show in a "Pinned" group above the categories (and not again
// in their own). Reordering only moves items within their category.

export interface NavGroupDef {
  id: string;
  label: string;
  hrefs: readonly string[];
}

export const NAV_GROUPS: readonly NavGroupDef[] = [
  { id: "communication", label: "Communication", hrefs: ["/inbox", "/emails", "/team-chat", "/broadcasts"] },
  { id: "clients", label: "Clients & Sales", hrefs: ["/contacts", "/pipelines", "/billing"] },
  { id: "work", label: "Work", hrefs: ["/tasks", "/team", "/compliance", "/to-assign", "/jobs"] },
  { id: "productivity", label: "Productivity", hrefs: ["/attendance", "/workspace", "/reports", "/drive"] },
  { id: "automation", label: "Automation", hrefs: ["/automations", "/flows", "/knowledge-bases"] },
];

/** Inbox always stays first in Communication (it isn't draggable or pinnable). */
export const FIXED_FIRST = "/inbox";

export interface NavGroup {
  id: string;
  label: string;
  hrefs: string[];
}

/** The category an item belongs to, or null. */
export function groupOf(href: string, groups: readonly NavGroupDef[] = NAV_GROUPS): string | null {
  return groups.find((g) => g.hrefs.includes(href))?.id ?? null;
}

/**
 * Pinned items first, then each category's items in the person's saved
 * order. Items the person can't see (isVisible false) are left out, and so
 * are empty categories. Anything not in a category lands in "More".
 */
export function buildNavGroups(
  order: readonly string[],
  pinned: readonly string[],
  isVisible: (href: string) => boolean,
  groups: readonly NavGroupDef[] = NAV_GROUPS,
): { pinned: string[]; groups: NavGroup[] } {
  const rank = new Map(order.map((h, i) => [h, i]));
  const byOrder = (a: string, b: string) => (rank.get(a) ?? 1e6) - (rank.get(b) ?? 1e6);
  const pinnedVisible = pinned.filter((h) => h !== FIXED_FIRST && isVisible(h));
  const pinnedSet = new Set(pinnedVisible);

  const out: NavGroup[] = groups.map((g) => {
    const items = g.hrefs.filter((h) => isVisible(h) && !pinnedSet.has(h)).sort(byOrder);
    // Inbox first, whatever the saved order says.
    const i = items.indexOf(FIXED_FIRST);
    if (i > 0) items.unshift(...items.splice(i, 1));
    return { id: g.id, label: g.label, hrefs: items };
  });

  const known = new Set(groups.flatMap((g) => g.hrefs));
  const other = order.filter((h) => !known.has(h) && isVisible(h) && !pinnedSet.has(h));
  if (other.length) out.push({ id: "more", label: "More", hrefs: other });

  return { pinned: pinnedVisible, groups: out.filter((g) => g.hrefs.length > 0) };
}

/** Can active be dropped onto over? Only within the same category (or both pinned). */
export function canReorder(
  active: string,
  over: string,
  pinned: readonly string[],
  groups: readonly NavGroupDef[] = NAV_GROUPS,
): boolean {
  if (active === over || active === FIXED_FIRST || over === FIXED_FIRST) return false;
  const ap = pinned.includes(active);
  const op = pinned.includes(over);
  if (ap || op) return ap && op;
  const g = groupOf(active, groups);
  return g !== null && g === groupOf(over, groups);
}
