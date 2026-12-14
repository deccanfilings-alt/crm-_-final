"use client";

// Compliance calendar (its own menu item since 14 Dec 2026; was Tasks ->
// Compliance). Everyone can use it; only owners and admins change a filing's
// due-date rule. docs/work-assignment.md, "Compliance calendar".

import { ComplianceView } from "@/components/compliance/compliance-view";
import { PAGE_HINTS } from "@/lib/nav/page-hints";

export default function CompliancePage() {
  return (
    <div className="flex h-full w-full flex-col gap-3 overflow-hidden">
      <p className="shrink-0 text-sm text-muted-foreground">{PAGE_HINTS["/compliance"]}</p>
      <div className="min-h-0 flex-1 overflow-hidden">
        <ComplianceView />
      </div>
    </div>
  );
}
