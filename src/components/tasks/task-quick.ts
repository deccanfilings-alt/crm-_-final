// Shared bits for the quick task screens (My tasks -> Today, Team -> Audit).
import type { ActionItem } from "@/components/tasks/types";

export const PRIORITIES = [
  { value: "urgent", label: "Urgent", dot: "bg-red-500" },
  { value: "high", label: "High", dot: "bg-amber-500" },
  { value: "normal", label: "Normal", dot: "bg-blue-500" },
  { value: "low", label: "Low", dot: "bg-muted-foreground/50" },
] as const;

export function priorityMeta(p: string) {
  return PRIORITIES.find((x) => x.value === p) ?? PRIORITIES[2];
}

export async function patchTask(id: string, body: Record<string, unknown>): Promise<ActionItem> {
  const res = await fetch(`/api/action-items/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Couldn't update the task");
  return data as ActionItem;
}

/** Runs `fn` over items a few at a time; returns how many failed and the first error. */
export async function runInBatches<T>(items: T[], fn: (item: T) => Promise<unknown>, size = 5): Promise<{ failed: number; firstError: string | null }> {
  let failed = 0;
  let firstError: string | null = null;
  for (let i = 0; i < items.length; i += size) {
    const results = await Promise.allSettled(items.slice(i, i + size).map(fn));
    for (const r of results) {
      if (r.status === "rejected") {
        failed++;
        firstError ??= r.reason instanceof Error ? r.reason.message : String(r.reason);
      }
    }
  }
  return { failed, firstError };
}
