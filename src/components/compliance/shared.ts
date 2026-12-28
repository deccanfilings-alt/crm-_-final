"use client";

// Shared bits for the Compliance screens (docs/work-assignment.md, "Compliance calendar").

import { useEffect, useState } from "react";
import type { ComplianceRule } from "@/lib/compliance/schedule";

export interface ComplianceOverride {
  id: string;
  compliance_type_id: string;
  period_key: string;
  due_date: string;
  note: string | null;
}

export interface ComplianceType {
  id: string;
  code: string;
  name: string;
  team: string | null;
  rule: ComplianceRule;
  target_days_before: number;
  priority: string;
  active: boolean;
  notes: string | null;
  clients?: number;
  overrides?: ComplianceOverride[];
}

export interface ClientFiling {
  id: string;
  contact_id: string;
  compliance_type_id: string;
  assignee_id: string | null;
  starts_on: string;
  active: boolean;
  notes: string | null;
  /** Migration 109: '' / missing = the client's main registration. */
  gstin?: string | null;
  business_name?: string | null;
  contact: { id: string; name: string | null; phone: string | null; handled_by: string | null } | null;
  type: { id: string; name: string; team: string | null } | null;
  assignee: { full_name: string | null } | null;
}

export interface Member {
  user_id: string;
  full_name: string | null;
  account_role?: string;
}

export const SELECT_CLASS = "h-9 rounded-md border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary";

export const OTHER_TEAM = "No team";

/** Teams in a fixed, familiar order, then any others. */
export function teamOrder(teams: (string | null)[]): string[] {
  const known = ["GST", "Income Tax", "ROC", "RO", "Startup registration"];
  const names = [...new Set(teams.map((t) => t || OTHER_TEAM))];
  return names.sort((a, b) => {
    const ia = a === OTHER_TEAM ? 99 : known.indexOf(a) < 0 ? 50 : known.indexOf(a);
    const ib = b === OTHER_TEAM ? 99 : known.indexOf(b) < 0 ? 50 : known.indexOf(b);
    return ia - ib || a.localeCompare(b);
  });
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init ? { ...init, headers: { "Content-Type": "application/json", ...(init.headers ?? {}) } } : undefined);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || "Something went wrong");
  return body as T;
}

/** Account members (for "who does it"). */
export function useMembers(): Member[] {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    let live = true;
    fetch("/api/account/members")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const list = Array.isArray(d) ? d : Array.isArray(d?.members) ? d.members : [];
        if (live) setMembers(list.filter((m: Member) => m.account_role !== "viewer"));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return members;
}

/** The filing types, plus whether migration 106 is in. failed = couldn't load (show Try again, not "no filings"). */
export function useComplianceTypes(reloadKey = 0): { ready: boolean | null; types: ComplianceType[]; failed: boolean; reload: () => void } {
  const [state, setState] = useState<{ ready: boolean | null; types: ComplianceType[]; failed: boolean }>({ ready: null, types: [], failed: false });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    api<{ ready: boolean; types: ComplianceType[] }>("/api/compliance/types")
      .then((d) => live && setState({ ready: d.ready, types: d.types, failed: false }))
      .catch(() => live && setState((s) => ({ ready: s.ready ?? true, types: s.types, failed: true })));
    return () => {
      live = false;
    };
  }, [n, reloadKey]);
  return { ...state, reload: () => setN((x) => x + 1) };
}
