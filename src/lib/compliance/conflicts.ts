/**
 * Compliance calendar: filings a client can't have together, and how far
 * back a filing may start (docs/work-assignment.md, "Compliance calendar").
 * Pure.
 *
 * A GST client files GSTR-1 and GSTR-3B either monthly or quarterly (QRMP),
 * never both, and a QRMP 3B filer is in one state group (22nd or 24th).
 * PMT-06 is the QRMP payment for the first two months of a quarter, so a
 * monthly 3B filer never has it. Codes are the standard ones
 * (src/lib/compliance/defaults.ts); filings added by hand never clash.
 */

/** Each group: at most one of these codes per client. */
export const CONFLICT_GROUPS: readonly (readonly string[])[] = [
  ["GSTR1_M", "GSTR1_Q"],
  ["GSTR3B_M", "GSTR3B_Q22", "GSTR3B_Q24"],
  ["GSTR3B_M", "PMT06"],
  ["ITC04_H", "ITC04_Y"],
];

/** The first pair of codes in `codes` that can't go together, or null. */
export function findConflict(codes: Iterable<string>): [string, string] | null {
  const have = new Set(codes);
  for (const group of CONFLICT_GROUPS) {
    const hit = group.filter((c) => have.has(c));
    if (hit.length > 1) return [hit[0], hit[1]];
  }
  return null;
}

/** "GSTR-1 (monthly) and GSTR-1 (QRMP, quarterly)": names when known, else codes. */
export function describeConflict(pair: [string, string], names: ReadonlyMap<string, string>): string {
  return `${names.get(pair[0]) ?? pair[0]} and ${names.get(pair[1]) ?? pair[1]}`;
}

/** How far back "start from" may go: catch-up tasks for up to a year of missed periods. */
export const MAX_CATCH_UP_DAYS = 366;

/** The earliest allowed start date for `today` (both YYYY-MM-DD). */
export function earliestStart(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - MAX_CATCH_UP_DAYS);
  return d.toISOString().slice(0, 10);
}
