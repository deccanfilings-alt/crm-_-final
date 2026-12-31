"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useTeamChatUnread } from "@/hooks/use-team-chat-unread";
import { useMyOverdue } from "@/hooks/use-my-overdue";
import { useNeedsOwner } from "@/hooks/use-needs-owner";
import { PAGE_HINTS } from "@/lib/nav/page-hints";
import { useSidebarPreferences } from "@/hooks/use-sidebar-preferences";
import { toast } from "sonner";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Bot,
  BrainCircuit,
  CalendarRange,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crown,
  GitBranch,
  Briefcase,
  Inbox,
  BarChart3,
  Mail,
  FolderOpen,
  HardDrive,
  LayoutDashboard,
  LogOut,
  MonitorSmartphone,
  Megaphone,
  MessageSquare,
  Receipt,
  Settings,
  Shield,
  SlidersHorizontal,
  User,
  UserCog,
  Users,
  UsersRound,
  X,
  Zap,
} from "lucide-react";
import type { AccountRole } from "@/lib/auth/roles";
import { BrandMark } from "@/components/brand/brand-mark";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { SortableNavItem, type NavItem } from "./sortable-nav-item";
import { FIXED_FIRST, buildNavGroups, canReorder } from "@/lib/nav/sidebar-groups";

// Per-role chip metadata used in the sidebar's account strip + the
// Members tab roster. Keeping this near both consumers in a single
// place avoids drift between the two surfaces.
const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; label: string; className: string }
> = {
  owner: {
    icon: Crown,
    label: "Owner",
    className: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  },
  admin: {
    icon: Shield,
    label: "Team Leader",
    className: "border-primary/40 bg-primary/10 text-primary",
  },
  agent: {
    icon: UserCog,
    label: "Team Member",
    className: "border-border bg-muted text-foreground",
  },
  viewer: {
    icon: User,
    label: "Viewer",
    className: "border-border bg-card text-muted-foreground",
  },
};

const topFixedItem: NavItem = {
  href: "/dashboard",
  label: "Dashboard",
  icon: LayoutDashboard,
};

const customizableNavItems: NavItem[] = [
  { href: "/team-chat", label: "Team Chat", icon: UsersRound },
  { href: "/emails", label: "Emails", icon: Mail },
  { href: "/contacts", label: "Contacts", icon: Users },
  { href: "/pipelines", label: "Pipelines", icon: GitBranch },
  { href: "/to-assign", label: "Unassigned", icon: Inbox, hint: PAGE_HINTS["/to-assign"] },
  { href: "/jobs", label: "Jobs", icon: Briefcase, hint: PAGE_HINTS["/jobs"] },
  // One item: the billing pages have Quotations / Invoices / Receipts tabs.
  { href: "/billing", label: "Billing", icon: Receipt, target: "/billing/quotations", activePrefixes: ["/billing", "/quotations"] },
  { href: "/broadcasts", label: "Broadcasts", icon: Megaphone },
  { href: "/tasks", label: "Tasks", icon: CheckSquare, activePrefixes: ["/tasks", "/action-items"], hint: PAGE_HINTS["/tasks"] },
  { href: "/team", label: "Team", icon: Users, activePrefixes: ["/team", "/team-action-items"], hint: PAGE_HINTS["/team"] },
  { href: "/compliance", label: "Compliance", icon: CalendarRange, hint: PAGE_HINTS["/compliance"] },
  { href: "/automations", label: "Automations", icon: Zap },
  { href: "/flows", label: "Flows", icon: Bot },
  { href: "/attendance", label: "Attendance", icon: Clock },
  { href: "/workspace", label: "Workspace", icon: MonitorSmartphone, notPrefixes: ["/workspace/office-files"] },
  { href: "/workspace/office-files", label: "Office files", icon: FolderOpen },
  { href: "/reports", label: "Monthly report", icon: BarChart3 },
  { href: "/drive", label: "Drive & Sheets", icon: HardDrive },
  { href: "/knowledge-bases", label: "Knowledge", icon: BrainCircuit },
];

const customizableNavMap = new Map<string, NavItem>(
  customizableNavItems.map((item) => [item.href, item])
);

const bottomNavItems = [
  { href: "/settings", label: "Settings", icon: Settings },
];

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
}

export function Sidebar({ open = false, onClose, isCollapsed = false, onToggleCollapse }: SidebarProps) {
  const pathname = usePathname();
  const { user, profile, profileLoading, account, accountRole, signOut } = useAuth();
  const totalUnread = useTotalUnread();
  const teamChatUnread = useTeamChatUnread(user?.id);
  const myOverdue = useMyOverdue(user?.id);
  const needsOwner = useNeedsOwner(user?.id);

  const {
    order,
    pinned,
    isCustomizing,
    setIsCustomizing,
    reorder,
    togglePin,
    resetToDefault,
    hasCustomization,
  } = useSidebarPreferences(user?.id);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && canReorder(String(active.id), String(over.id), pinned)) {
      reorder(String(active.id), String(over.id));
      const activeItem = customizableNavMap.get(String(active.id));
      if (activeItem) {
        toast.success(`Moved "${activeItem.label}"`);
      }
    }
  };

  const handleTogglePin = (href: string) => {
    const item = customizableNavMap.get(href);
    const label = item?.label || "Item";
    const willBePinned = !pinned.includes(href);
    togglePin(href);
    if (willBePinned) {
      toast.success(`Pinned "${label}" to top favorites!`);
    } else {
      toast.info(`Unpinned "${label}" from favorites`);
    }
  };

  // Categories (lib/nav/sidebar-groups), in the person's saved order, by role.
  const navGroups = useMemo(() => {
    const isVisible = (href: string) => {
      if (href === FIXED_FIRST) return true;
      if (!customizableNavMap.has(href)) return false;
      return true;
    };
    return buildNavGroups(order, pinned, isVisible);
  }, [order, pinned, accountRole]);

  // Categories the person has closed (kept per person in this browser).
  const groupsKey = user?.id ? `wacrm_sidebar_groups_${user.id}` : null;
  // Read once per person; afterwards the state below is the source.
  const [stored, setStored] = useState<{ key: string | null; list: string[] }>({ key: null, list: [] });
  const closedGroups = useMemo(() => {
    if (stored.key === groupsKey) return stored.list;
    if (!groupsKey || typeof window === "undefined") return [];
    try {
      const v = JSON.parse(localStorage.getItem(groupsKey) ?? "[]");
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }, [stored, groupsKey]);
  const toggleGroup = useCallback(
    (id: string) => {
      const next = closedGroups.includes(id) ? closedGroups.filter((g) => g !== id) : [...closedGroups, id];
      setStored({ key: groupsKey, list: next });
      if (groupsKey) {
        try {
          localStorage.setItem(groupsKey, JSON.stringify(next));
        } catch {
          /* private mode: not remembered */
        }
      }
    },
    [closedGroups, groupsKey],
  );

  const isItemActive = (item: NavItem) =>
    item.notPrefixes?.some((p) => pathname === p || pathname.startsWith(`${p}/`))
      ? false
      : item.activePrefixes
      ? item.activePrefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`))
      : pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(item.href));

  const showAccountStrip =
    !profileLoading &&
    !!account?.name &&
    account.name !== profile?.full_name;

  useEffect(() => {
    onClose?.();
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const isDashboardActive = pathname === "/dashboard";
  const dashboardLinkContent = (
    <Link
      href="/dashboard"
      className={cn(
        "group relative flex items-center rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-150 lg:py-2 overflow-hidden",
        isCollapsed ? "justify-center lg:px-0" : "gap-3",
        isDashboardActive
          ? "bg-primary/12 text-primary font-semibold shadow-xs before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-1 before:rounded-r-full before:bg-primary before:shadow-[0_0_8px_var(--color-primary)]"
          : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
      )}
    >
      <div className="relative flex shrink-0 items-center justify-center transition-transform duration-150 group-hover:scale-105">
        <LayoutDashboard
          className={cn(
            "h-4 w-4 transition-colors",
            isDashboardActive ? "text-primary" : "text-muted-foreground group-hover:text-foreground"
          )}
        />
      </div>
      <span className={cn("flex-1 truncate tracking-tight", isCollapsed && "lg:hidden")}>
        Dashboard
      </span>
    </Link>
  );

  const isInboxActive = pathname === "/inbox" || pathname.startsWith("/inbox/");
  const inboxLinkContent = (
    <Link
      href="/inbox"
      className={cn(
        "group relative flex items-center rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-150 lg:py-2 overflow-hidden",
        isCollapsed ? "justify-center lg:px-0" : "gap-3",
        isInboxActive
          ? "bg-primary/12 text-primary font-semibold shadow-xs before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-1 before:rounded-r-full before:bg-primary before:shadow-[0_0_8px_var(--color-primary)]"
          : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
      )}
    >
      <div className="relative flex shrink-0 items-center justify-center transition-transform duration-150 group-hover:scale-105">
        <MessageSquare
          className={cn(
            "h-4 w-4 transition-colors",
            isInboxActive ? "text-primary" : "text-muted-foreground group-hover:text-foreground"
          )}
        />
        {totalUnread > 0 && !isInboxActive && (
          <span
            aria-label={`${totalUnread} unread conversation${totalUnread === 1 ? "" : "s"}`}
            className="absolute -right-1.5 -top-1.5 flex h-2 w-2"
          >
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-75" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
          </span>
        )}
      </div>
      <span className={cn("flex-1 truncate tracking-tight", isCollapsed && "lg:hidden")}>
        Inbox
      </span>
      {totalUnread > 0 && !isCollapsed && (
        <span className="ml-auto inline-flex items-center justify-center rounded-full bg-primary/20 px-2 py-0.5 text-xs font-semibold text-primary">
          {totalUnread > 99 ? "99+" : totalUnread}
        </span>
      )}
    </Link>
  );

  return (
    <>
      {/* Backdrop for mobile */}
      <button
        type="button"
        aria-label="Close menu"
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-[45] bg-background/70 backdrop-blur-sm transition-opacity lg:hidden",
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"
        )}
      />

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex h-full flex-col border-r border-border bg-card",
          "transition-transform duration-200 ease-out will-change-transform",
          open ? "translate-x-0" : "-translate-x-full",
          "lg:static lg:z-0 lg:translate-x-0 lg:transition-all lg:duration-300",
          "w-64",
          isCollapsed && "lg:w-[72px]"
        )}
        aria-label="Primary"
      >
        <div
          className={cn(
            "flex h-14 shrink-0 items-center gap-2 border-b border-border/80 px-4",
            isCollapsed ? "justify-center px-0 lg:px-0" : "justify-between"
          )}
        >
          <Link href="/dashboard" className="flex items-center gap-2.5 group">
            <BrandMark
              size={32}
              priority
              className="shadow-xs transition-transform duration-200 group-hover:scale-105"
            />
            <span
              className={cn(
                "text-sm font-bold tracking-tight text-foreground transition-opacity",
                isCollapsed && "lg:hidden"
              )}
            >
              Deccan Filings
            </span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Main navigation */}
        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4">
          <TooltipProvider delay={0}>
            {/* Top: Dashboard (Inbox is first under Communication) */}
            <ul className="flex flex-col gap-1 mb-2">
              <li>
                {isCollapsed ? (
                  <Tooltip>
                    <TooltipTrigger className="w-full">{dashboardLinkContent}</TooltipTrigger>
                    <TooltipContent side="right">Dashboard</TooltipContent>
                  </Tooltip>
                ) : (
                  dashboardLinkContent
                )}
              </li>
            </ul>

            {/* Customization header */}
            {!isCollapsed && (
              <div className="flex items-center justify-end gap-1 px-2.5 pt-1 pb-1 text-[11px] select-none">
                {hasCustomization && (
                  <button
                    type="button"
                    onClick={() => {
                      resetToDefault();
                      toast.info("Menu reset to default order");
                    }}
                    className="text-[10px] text-muted-foreground/70 hover:text-foreground hover:underline transition-colors font-normal px-1 py-0.5"
                    title="Reset menu order to default"
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsCustomizing((prev) => !prev)}
                  className={cn(
                    "flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium transition-colors border",
                    isCustomizing
                      ? "bg-primary/20 text-primary border-primary/30 font-semibold"
                      : "text-muted-foreground/70 hover:bg-muted hover:text-foreground border-transparent"
                  )}
                  title={isCustomizing ? "Done customizing" : "Reorder items within a category, or pin favourites"}
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>{isCustomizing ? "Done" : "Reorder"}</span>
                </button>
              </div>
            )}

            {/* Visual hint banner when customizing */}
            {!isCollapsed && isCustomizing && (
              <div className="mx-1 mb-2 px-2.5 py-1.5 rounded-lg bg-primary/10 border border-primary/20 text-[11px] text-primary flex items-center justify-between">
                <span>Drag to reorder within a category, or pin to favourite.</span>
                <button
                  type="button"
                  onClick={() => setIsCustomizing(false)}
                  className="font-bold underline text-[10px] ml-2 shrink-0 hover:text-primary/80"
                >
                  Done
                </button>
              </div>
            )}

            {/* Pinned, then the categories (lib/nav/sidebar-groups). */}
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              {[
                ...(navGroups.pinned.length > 0 ? [{ id: "pinned", label: "Pinned", hrefs: navGroups.pinned }] : []),
                ...navGroups.groups,
              ].map((group, gi) => {
                const items = group.hrefs
                  .map((h) => customizableNavMap.get(h))
                  .filter((i): i is NavItem => !!i);
                const hasInbox = group.hrefs.includes(FIXED_FIRST);
                const closed = !isCollapsed && closedGroups.includes(group.id);
                const inboxActive = hasInbox && isInboxActive;
                // A closed category still shows the page you're on.
                const shown = closed ? items.filter(isItemActive) : items;
                const showInbox = hasInbox && (!closed || inboxActive);
                return (
                  <div key={group.id} className={cn(gi > 0 && "mt-2")}>
                    {isCollapsed ? (
                      gi > 0 && <div className="mx-3 mb-2 border-t border-border/70" aria-hidden />
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        aria-expanded={!closed}
                        className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/60 transition-colors hover:text-foreground select-none cursor-pointer"
                      >
                        <span>
                          {group.label}
                          {group.id === "pinned" && <span className="ml-1 font-normal normal-case text-amber-500">({items.length})</span>}
                          {closed && hasInbox && totalUnread > 0 && !inboxActive && (
                            <span className="ml-1.5 rounded-full bg-primary/20 px-1.5 text-[10px] font-semibold normal-case text-primary">
                              {totalUnread > 99 ? "99+" : totalUnread}
                            </span>
                          )}
                        </span>
                        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", closed && "-rotate-90")} />
                      </button>
                    )}
                    <SortableContext items={shown.map((i) => i.href)} strategy={verticalListSortingStrategy}>
                      <ul className="flex flex-col gap-1">
                        {showInbox && (
                          <li>
                            {isCollapsed ? (
                              <Tooltip>
                                <TooltipTrigger className="w-full">{inboxLinkContent}</TooltipTrigger>
                                <TooltipContent side="right">
                                  <div className="flex items-center gap-1.5">
                                    <span>Inbox</span>
                                    {totalUnread > 0 && (
                                      <span className="rounded-full bg-primary/20 px-1.5 text-[10px] font-semibold text-primary">
                                        {totalUnread}
                                      </span>
                                    )}
                                  </div>
                                </TooltipContent>
                              </Tooltip>
                            ) : (
                              inboxLinkContent
                            )}
                          </li>
                        )}
                        {shown.map((item) => (
                          <SortableNavItem
                            key={item.href}
                            item={item}
                            isActive={isItemActive(item)}
                            isCollapsed={isCollapsed}
                            isPinned={pinned.includes(item.href)}
                            isCustomizing={isCustomizing}
                            showUnreadDot={false}
                            totalUnread={totalUnread}
                            badge={item.href === "/team-chat" ? teamChatUnread : item.href === "/tasks" ? myOverdue : item.href === "/to-assign" ? needsOwner : 0}
                            badgeTone={item.href === "/tasks" ? "danger" : "primary"}
                            badgeNoun={item.href === "/tasks" ? "overdue task" : item.href === "/to-assign" ? "unassigned item" : "unread message"}
                            onTogglePin={handleTogglePin}
                          />
                        ))}
                      </ul>
                    </SortableContext>
                  </div>
                );
              })}
            </DndContext>
          </TooltipProvider>

          <div className="my-4 border-t border-border" />

          {/* Bottom Nav: Settings */}
          <TooltipProvider delay={0}>
            <ul className="flex flex-col gap-1">
              {bottomNavItems.map((item) => {
                const isActive = pathname.startsWith(item.href);
                const linkContent = (
                  <Link
                    href={item.href}
                    className={cn(
                      "group relative flex items-center rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-150 lg:py-2 overflow-hidden",
                      isCollapsed ? "justify-center lg:px-0" : "gap-3",
                      isActive
                        ? "bg-primary/12 text-primary font-semibold shadow-xs before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-1 before:rounded-r-full before:bg-primary before:shadow-[0_0_8px_var(--color-primary)]"
                        : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                    )}
                  >
                    <item.icon
                      className={cn(
                        "h-4 w-4 shrink-0 transition-all duration-150 group-hover:scale-105",
                        isActive
                          ? "text-primary"
                          : "text-muted-foreground group-hover:text-foreground"
                      )}
                    />
                    <span className={cn("truncate tracking-tight", isCollapsed && "lg:hidden")}>
                      {item.label}
                    </span>
                  </Link>
                );

                return (
                  <li key={item.href}>
                    {isCollapsed ? (
                      <Tooltip>
                        <TooltipTrigger className="w-full">{linkContent}</TooltipTrigger>
                        <TooltipContent side="right">{item.label}</TooltipContent>
                      </Tooltip>
                    ) : (
                      linkContent
                    )}
                  </li>
                );
              })}
            </ul>
          </TooltipProvider>
        </nav>

        {/* User section */}
        <div className="shrink-0 border-t border-border p-3">
          {/* Collapse Toggle */}
          <div className="mb-2 hidden lg:flex">
            <button
              onClick={onToggleCollapse}
              className={cn(
                "flex h-8 w-full items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground",
                isCollapsed ? "justify-center" : "px-3 gap-3"
              )}
              aria-label="Toggle sidebar"
            >
              <div className="flex items-center justify-center">
                {isCollapsed ? (
                  <ChevronRight className="h-4 w-4" />
                ) : (
                  <ChevronLeft className="h-4 w-4" />
                )}
              </div>
              <span className={cn("text-xs font-medium", isCollapsed && "hidden")}>Collapse</span>
            </button>
          </div>

          {showAccountStrip && account?.name && !isCollapsed ? (
            <div className="mb-2 flex items-center gap-2 px-3 text-xs text-muted-foreground">
              <UsersRound className="size-3.5 shrink-0" />
              <span className="truncate" title={account.name}>
                {account.name}
              </span>
              {accountRole ? (
                (() => {
                  const meta = ROLE_CHIP[accountRole];
                  const Icon = meta.icon;
                  return (
                    <span
                      className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider ${meta.className}`}
                    >
                      <Icon className="size-3" />
                      {meta.label}
                    </span>
                  );
                })()
              ) : null}
            </div>
          ) : null}

          <DropdownMenu>
            <DropdownMenuTrigger
              className={cn(
                "flex w-full items-center rounded-lg py-2 text-left transition-colors hover:bg-muted/60 focus:bg-muted/60 focus:outline-none data-popup-open:bg-muted/60",
                isCollapsed ? "justify-center px-0" : "px-3 gap-3"
              )}
            >
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage src={profile.avatar_url} alt={profile.full_name ?? "Avatar"} />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
                  {profile?.full_name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    "U"}
                </AvatarFallback>
              </Avatar>
              <div className={cn("min-w-0 flex-1", isCollapsed && "lg:hidden")}>
                <p className="truncate text-sm font-medium text-foreground">
                  {profile?.full_name ?? "User"}
                </p>
                <p className="truncate text-xs text-muted-foreground">{profile?.email ?? ""}</p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={6}
              className="min-w-56 bg-popover text-popover-foreground ring-border"
            >
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=profile"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <User className="size-4" />
                Profile
              </DropdownMenuItem>
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=whatsapp"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <Settings className="size-4" />
                Settings
              </DropdownMenuItem>
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem
                onClick={signOut}
                className="text-destructive focus:bg-destructive/10 focus:text-destructive"
              >
                <LogOut className="size-4" />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
    </>
  );
}
