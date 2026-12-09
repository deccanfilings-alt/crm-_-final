// "DF CRM / <Client> / <Order – Service>" in the person's own Drive.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { GoogleAccess } from "./connection";
import { ensureChildFolder, ensureRootFolder, safeName } from "./drive";

export function jobFolderNames(job: { website_order_id: string | null; service_name: string | null }, client: string | null): [string, string] {
  const clientName = safeName(client || "", "No client");
  const order = (job.website_order_id || "").trim();
  const service = (job.service_name || "").trim();
  return [clientName, safeName([order, service].filter(Boolean).join(" – "), "Job")];
}

/** Folder id for a job the caller can see (RLS client), or null if not found. */
export async function jobFolder(
  supabase: SupabaseClient,
  accountId: string,
  jobId: string,
  access: GoogleAccess,
  saveFolderId: (id: string) => Promise<void>,
): Promise<string | null> {
  const { data: job } = await supabase
    .from("jobs")
    .select("id, website_order_id, service_name, contact_id")
    .eq("id", jobId)
    .eq("account_id", accountId)
    .maybeSingle();
  if (!job) return null;
  let client: string | null = null;
  if (job.contact_id) {
    const { data: c } = await supabase.from("contacts").select("name, company, phone").eq("id", job.contact_id).maybeSingle();
    client = (c?.name as string) || (c?.company as string) || (c?.phone as string) || null;
  }
  const [clientName, jobName] = jobFolderNames(job, client);
  const root = await ensureRootFolder(access, saveFolderId);
  const clientFolder = await ensureChildFolder(access.token, root, clientName);
  return ensureChildFolder(access.token, clientFolder, jobName);
}
