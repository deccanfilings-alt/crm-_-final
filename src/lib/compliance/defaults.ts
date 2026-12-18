/**
 * The standard Indian filings, loaded once with "Load the standard due dates"
 * (Tasks -> Compliance). From the office's DUE DATES sheet (Dec 2026), plus
 * the usual ROC annual filings. Every one can be edited or turned off after
 * loading; government extensions are set per period on the calendar.
 */

import type { ComplianceRule } from "./schedule";

export interface DefaultComplianceType {
  code: string;
  name: string;
  team: string | null;
  rule: ComplianceRule;
  target_days_before: number;
  notes?: string;
}

const monthly = (day: number, extra?: Partial<Extract<ComplianceRule, { kind: "monthly" }>>): ComplianceRule => ({ kind: "monthly", day, months_after: 1, ...extra });
const quarterly = (day: number, months_after = 1, by_quarter?: Extract<ComplianceRule, { kind: "quarterly" }>["by_quarter"]): ComplianceRule => ({
  kind: "quarterly",
  day,
  months_after,
  ...(by_quarter ? { by_quarter } : {}),
});
/** One fixed date a year; `y` = years after the financial year starts. */
const yearly = (day: number, month: number, y: number): ComplianceRule => ({ kind: "yearly", dates: [{ month, day, years_after_fy_start: y }] });

const MONTHLY_TARGET = 3;
const YEARLY_TARGET = 10;

/**
 * Standard filings added after the first set (18 Dec 2026 onwards). Accounts
 * that loaded the standard dates earlier are offered the ones they don't
 * have on the Filings screen (only these: other standard filings someone
 * deleted on purpose are not offered again).
 */
export const LATER_DEFAULT_CODES: readonly string[] = ["PMT06", "TCS_RET", "ITC04_H", "ITC04_Y", "DPT3", "MSME1", "ADT1", "ESI_M"];

export const DEFAULT_COMPLIANCE_TYPES: DefaultComplianceType[] = [
  // GST
  { code: "GSTR1_M", name: "GSTR-1 (monthly)", team: "GST", rule: monthly(11), target_days_before: MONTHLY_TARGET },
  { code: "GSTR3B_M", name: "GSTR-3B (monthly)", team: "GST", rule: monthly(20), target_days_before: MONTHLY_TARGET },
  { code: "GSTR1_Q", name: "GSTR-1 (QRMP, quarterly)", team: "GST", rule: quarterly(13), target_days_before: MONTHLY_TARGET },
  {
    code: "GSTR3B_Q22",
    name: "GSTR-3B (QRMP, 22nd states)",
    team: "GST",
    rule: quarterly(22),
    target_days_before: MONTHLY_TARGET,
    notes: "States in the 22nd group, including Telangana and Andhra Pradesh.",
  },
  { code: "GSTR3B_Q24", name: "GSTR-3B (QRMP, 24th states)", team: "GST", rule: quarterly(24), target_days_before: MONTHLY_TARGET },
  {
    // Added 18 Dec 2026 (existing accounts get it from "Add new standard filings").
    code: "PMT06",
    name: "PMT-06 (QRMP monthly tax payment)",
    team: "GST",
    rule: {
      kind: "yearly",
      // The first two months of each quarter, paid by the 25th of the next month.
      dates: [
        { label: "Apr", month: 5, day: 25, years_after_fy_start: 0 },
        { label: "May", month: 6, day: 25, years_after_fy_start: 0 },
        { label: "Jul", month: 8, day: 25, years_after_fy_start: 0 },
        { label: "Aug", month: 9, day: 25, years_after_fy_start: 0 },
        { label: "Oct", month: 11, day: 25, years_after_fy_start: 0 },
        { label: "Nov", month: 12, day: 25, years_after_fy_start: 0 },
        { label: "Jan", month: 2, day: 25, years_after_fy_start: 1 },
        { label: "Feb", month: 3, day: 25, years_after_fy_start: 1 },
      ],
    },
    target_days_before: MONTHLY_TARGET,
    notes: "QRMP clients only. Tax for months 1 and 2 of the quarter (fixed sum or self-assessment); the 3rd month is paid with GSTR-3B.",
  },
  { code: "GSTR7", name: "GSTR-7 (TDS under GST)", team: "GST", rule: monthly(10), target_days_before: MONTHLY_TARGET },
  { code: "GSTR8", name: "GSTR-8 (TCS under GST)", team: "GST", rule: monthly(10), target_days_before: MONTHLY_TARGET },
  { code: "CMP08", name: "CMP-08 (composition payment)", team: "GST", rule: quarterly(18), target_days_before: MONTHLY_TARGET },
  { code: "GSTR9", name: "GSTR-9 (annual return)", team: "GST", rule: yearly(31, 12, 1), target_days_before: YEARLY_TARGET },
  { code: "GSTR9C", name: "GSTR-9C (reconciliation, over ₹5 cr)", team: "GST", rule: yearly(31, 12, 1), target_days_before: YEARLY_TARGET },
  { code: "GSTR4", name: "GSTR-4 (composition annual)", team: "GST", rule: yearly(30, 6, 1), target_days_before: YEARLY_TARGET },
  {
    // Added 18 Dec 2026. Job work: goods sent to and received from job workers.
    code: "ITC04_H",
    name: "ITC-04 (job work, half-yearly, over ₹5 cr)",
    team: "GST",
    rule: {
      kind: "yearly",
      dates: [
        { label: "Apr–Sep", month: 10, day: 25, years_after_fy_start: 0 },
        { label: "Oct–Mar", month: 4, day: 25, years_after_fy_start: 1 },
      ],
    },
    target_days_before: MONTHLY_TARGET,
    notes: "Principals with turnover over ₹5 crore who send goods to job workers. Up to ₹5 crore: use ITC-04 (yearly).",
  },
  {
    code: "ITC04_Y",
    name: "ITC-04 (job work, yearly, up to ₹5 cr)",
    team: "GST",
    rule: yearly(25, 4, 1),
    target_days_before: YEARLY_TARGET,
    notes: "Principals with turnover up to ₹5 crore who send goods to job workers.",
  },

  // Income Tax
  { code: "TDS_PAY", name: "TDS payment", team: "Income Tax", rule: monthly(7, { by_month: { "3": { day: 30, months_after: 1 } } }), target_days_before: MONTHLY_TARGET },
  { code: "TDS_RET", name: "TDS return (24Q / 26Q)", team: "Income Tax", rule: quarterly(31, 1, { Q4: { day: 31, months_after: 2 } }), target_days_before: YEARLY_TARGET },
  {
    // Added 18 Dec 2026.
    code: "TCS_RET",
    name: "TCS return (27EQ)",
    team: "Income Tax",
    rule: quarterly(15, 1, { Q4: { day: 15, months_after: 2 } }),
    target_days_before: MONTHLY_TARGET,
  },
  { code: "FORM16A", name: "Form 16A (TDS certificates)", team: "Income Tax", rule: quarterly(15, 2, { Q4: { day: 15, months_after: 3 } }), target_days_before: MONTHLY_TARGET },
  {
    code: "ADV_TAX",
    name: "Advance tax",
    team: "Income Tax",
    rule: {
      kind: "yearly",
      dates: [
        { label: "1st instalment (15%)", month: 6, day: 15, years_after_fy_start: 0 },
        { label: "2nd instalment (45%)", month: 9, day: 15, years_after_fy_start: 0 },
        { label: "3rd instalment (75%)", month: 12, day: 15, years_after_fy_start: 0 },
        { label: "4th instalment (100%)", month: 3, day: 15, years_after_fy_start: 1 },
      ],
    },
    target_days_before: MONTHLY_TARGET,
  },
  { code: "ITR_IND", name: "ITR – individual / salaried", team: "Income Tax", rule: yearly(31, 7, 1), target_days_before: YEARLY_TARGET },
  { code: "ITR_BIZ", name: "ITR – business, no audit", team: "Income Tax", rule: yearly(31, 8, 1), target_days_before: YEARLY_TARGET },
  { code: "ITR_AUDIT", name: "ITR – audit cases (firm, LLP, company)", team: "Income Tax", rule: yearly(31, 10, 1), target_days_before: YEARLY_TARGET },
  { code: "ITR_TP", name: "ITR – transfer pricing", team: "Income Tax", rule: yearly(30, 11, 1), target_days_before: YEARLY_TARGET },
  { code: "TAX_AUDIT", name: "Tax audit report (3CA/3CB-3CD)", team: "Income Tax", rule: yearly(30, 9, 1), target_days_before: YEARLY_TARGET },

  // ROC (usual dates; check yours: they follow the AGM)
  { code: "ROC_AOC4", name: "AOC-4 (financial statements)", team: "ROC", rule: yearly(30, 10, 1), target_days_before: YEARLY_TARGET, notes: "Usually 30 days after the AGM (AGM by 30 Sep)." },
  { code: "ROC_MGT7", name: "MGT-7 / 7A (annual return)", team: "ROC", rule: yearly(29, 11, 1), target_days_before: YEARLY_TARGET, notes: "Usually 60 days after the AGM." },
  { code: "ROC_DIR3KYC", name: "DIR-3 KYC (directors)", team: "ROC", rule: yearly(30, 9, 1), target_days_before: YEARLY_TARGET },
  {
    // Added 18 Dec 2026.
    code: "DPT3",
    name: "DPT-3 (return of deposits)",
    team: "ROC",
    rule: yearly(30, 6, 1),
    target_days_before: YEARLY_TARGET,
    notes: "Companies (not LLPs): deposits and outstanding loans as on 31 March.",
  },
  {
    code: "MSME1",
    name: "MSME-1 (dues to micro and small suppliers)",
    team: "ROC",
    rule: {
      kind: "yearly",
      dates: [
        { label: "Apr–Sep", month: 10, day: 31, years_after_fy_start: 0 },
        { label: "Oct–Mar", month: 4, day: 30, years_after_fy_start: 1 },
      ],
    },
    target_days_before: MONTHLY_TARGET,
    notes: "Only companies with MSME supplier dues unpaid for over 45 days.",
  },
  {
    code: "ADT1",
    name: "ADT-1 (auditor appointment)",
    team: "ROC",
    rule: yearly(14, 10, 1),
    target_days_before: YEARLY_TARGET,
    notes: "Within 15 days of the AGM (AGM by 30 Sep). Usually only when the auditor is appointed or re-appointed (every 5 years): pause it in the other years.",
  },
  { code: "LLP_FORM11", name: "LLP Form 11 (annual return)", team: "ROC", rule: yearly(30, 5, 1), target_days_before: YEARLY_TARGET },
  { code: "LLP_FORM8", name: "LLP Form 8 (accounts and solvency)", team: "ROC", rule: yearly(30, 10, 1), target_days_before: YEARLY_TARGET },

  // Payroll (no team yet: goes to the client's Handled by person)
  { code: "PT_M", name: "Professional tax – monthly (Telangana)", team: null, rule: monthly(10), target_days_before: MONTHLY_TARGET, notes: "Payment and Form V return." },
  { code: "PT_Y", name: "Professional tax – annual (Telangana)", team: null, rule: yearly(30, 6, 0), target_days_before: YEARLY_TARGET },
  { code: "PF_M", name: "PF payment + ECR", team: null, rule: monthly(15), target_days_before: MONTHLY_TARGET },
  // Added 18 Dec 2026.
  { code: "ESI_M", name: "ESI contribution", team: null, rule: monthly(15), target_days_before: MONTHLY_TARGET },
];
