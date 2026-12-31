"use client";

// Header button: back into the Workspace desktop app from any CRM page,
// optionally straight to a portal tab. Windows starts the app (or brings
// it to the front); the app reopens your last tabs and job.

import { useRouter } from "next/navigation";
import { ChevronDown, Clock, Download, MonitorSmartphone } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PORTAL_LINKS, workspaceOpenLink } from "@/lib/workspace/links";

export function WorkspaceAppMenu() {
  const router = useRouter();
  const go = (href: string) => {
    window.location.href = href;
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="hidden items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition-all hover:bg-primary/20 focus:outline-none focus:ring-2 focus:ring-ring cursor-pointer sm:flex"
        aria-label="Open the Workspace app"
        title="Open the Workspace app"
      >
        <MonitorSmartphone className="size-3.5" />
        <span className="hidden lg:inline">Workspace app</span>
        <ChevronDown className="size-3 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-60 bg-popover text-popover-foreground">
        <DropdownMenuItem onClick={() => go(workspaceOpenLink())} className="cursor-pointer font-medium">
          <MonitorSmartphone className="size-4" /> Open the app
        </DropdownMenuItem>
        <div className="px-2 pb-1 text-[11px] text-muted-foreground">Your tabs and job from last time reopen.</div>
        <DropdownMenuSeparator className="bg-border" />
        <div className="px-2 py-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Open a portal in the app</div>
        {PORTAL_LINKS.map((p) => (
          <DropdownMenuItem key={p.key} onClick={() => go(workspaceOpenLink(p.key))} className="cursor-pointer">
            {p.label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator className="bg-border" />
        <DropdownMenuItem onClick={() => router.push("/workspace")} className="cursor-pointer">
          <Clock className="size-4" /> My time and pairing
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => go("/api/workspace/installer/download")} className="cursor-pointer">
          <Download className="size-4" /> Download the app (Windows)
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => go("/api/workspace/installer/download?platform=mac")} className="cursor-pointer">
          <Download className="size-4" /> Download the app (Mac)
        </DropdownMenuItem>
        <div className="px-2 pb-1.5 pt-0.5 text-[11px] text-muted-foreground">
          Nothing happens when you open it? The app isn&apos;t installed on this PC yet: download it above, install, then pair.
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
