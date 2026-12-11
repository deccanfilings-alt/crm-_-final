// Jobs list as CSV (for Google Sheets export).
import { toCsv } from "@/lib/wam/report";

import { jobPayment } from "./payment";
import { STAGE_INFO } from "./stages";
import { clientLabel, orderLabel, type Job } from "./types";

export function jobsToCsv(jobs: Job[]): string {
  return toCsv(
    ["Order", "Service", "Client", "Phone", "Stage", "Assigned to", "Due date", "Amount", "Currency", "Payment", "Acknowledgement", "Created", "Closed"],
    jobs.map((j) => [
      orderLabel(j),
      j.service_name,
      clientLabel(j),
      j.contact?.phone ?? "",
      STAGE_INFO[j.stage]?.label ?? j.stage,
      j.assignee?.full_name ?? "",
      j.due_date ?? "",
      j.amount ?? "",
      j.currency ?? "",
      jobPayment(j).hint,
      j.ack_number ?? "",
      j.created_at.slice(0, 10),
      j.closed_at ? j.closed_at.slice(0, 10) : "",
    ]),
  );
}
