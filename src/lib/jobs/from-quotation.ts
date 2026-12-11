// "Start work" on a quotation (pre-orders, migration 101): one job per
// quotation line, before the client pays. Pure planning here; the route
// is src/app/api/quotations/[id]/start-work/route.ts.

export interface QuotationLine {
  id: string;
  title: string | null;
  service_name: string | null;
  position: number | null;
  line_total: number | string | null;
  taxable_amount: number | string | null;
  linked_task_ids: string[] | null;
}

export interface PlannedJob {
  itemId: string;
  serviceName: string;
  amount: number | null;
  taskIds: string[];
}

const MAX_SERVICE = 200;

export function lineServiceName(line: Pick<QuotationLine, "title" | "service_name">): string {
  return (line.service_name?.trim() || line.title?.trim() || "").slice(0, MAX_SERVICE);
}

const key = (s: string) => s.trim().toLowerCase();

const money = (v: number | string | null): number | null => {
  if (v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

/**
 * Jobs to create for these lines. Lines with no name are skipped, and so
 * is a service that already has a job from this quotation (clicking twice
 * doesn't double up; a line added later still gets its job).
 */
export function planQuotationJobs(lines: QuotationLine[], existingServices: string[]): PlannedJob[] {
  const taken = new Set(existingServices.map(key));
  const out: PlannedJob[] = [];
  for (const line of [...lines].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))) {
    const serviceName = lineServiceName(line);
    if (!serviceName || taken.has(key(serviceName))) continue;
    taken.add(key(serviceName));
    out.push({
      itemId: line.id,
      serviceName,
      amount: money(line.line_total) ?? money(line.taxable_amount),
      taskIds: (line.linked_task_ids ?? []).filter((t) => typeof t === "string"),
    });
  }
  return out;
}
